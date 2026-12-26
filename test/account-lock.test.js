// What the app says to the account about the locked cloud copy, and how it hears the answers. The shapes are the ones of the account server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { AccountLink } from '../src/rexdesk-account.js';
import { Store } from '../src/store.js';
import { temporary } from './helpers.js';

const API = 'https://accounts.test', PLACE = { locked: false, url: 'libsql://old.example.invalid', no: 0, print: '', recovery: [], goneBy: '', locking: null };
function linked(t, answer, { signedIn = true } = {}) {
  const directory = temporary('account-lock'); writeFileSync(path.join(directory, 'workspace.id'), 'desk-1'); const store = new Store(directory, { key: Buffer.alloc(32, 7) }); store.cloud.closed = true; t.after(() => store.close());
  const asked = [], account = new AccountLink(store, { base: API, fetcher: async (url, { method, headers, body }) => {
    asked.push([`${method} ${url.slice(API.length)}`, body ? JSON.parse(body) : null, headers.authorization]); const { status = 200, data = {} } = await answer(asked.at(-1), asked.length) || {}; return { status, ok: status < 300, json: async () => data };
  } });
  if (signedIn) account.save({ token: 'token-1', user: { id: 'u-1' } }, { url: PLACE.url, expiresAt: new Date(Date.now() + 86400000).toISOString() });
  return { account, asked, said: () => asked.map(([call, body]) => [call, body]) };
}
const refusal = (status, code, more = {}) => ({ status, data: { error: { code, message: `The account said ${code}.`, ...more } } });

test('each call of the lock goes to its own address with what the account reads, and gives back what it says', async t => {
  const own = { url: 'libsql://new.example.invalid', authToken: 'key-2' }, { account, asked, said } = linked(t, () => ({ data: { ...PLACE, ...own } }));
  const start = { id: 'try-1', print: 'p'.repeat(43), recovery: { n: 1, lock: 'abc' }, computers: ['s-1', 's-2'] };
  assert.deepEqual(await account.place(), { ...PLACE, ...own }); assert.equal((await account.key()).authToken, 'key-2'); assert.equal((await account.lockStart({ ...start, again: true })).url, own.url);
  await account.lockStart({ id: 'try-1' }); await account.lockUndo('try-1'); await account.lockDone({ id: 'try-1', word: 'w' });
  assert.equal(await account.keepRecovery({ n: 2, lock: 'def', word: 'w' }), undefined); await account.keepRecovery({ n: 2, lock: 'def', word: 'w', only: true }); assert.equal(await account.tellHandKey({ desk: 'desk-1', node: 'pc-1', key: 'k', proof: 'x', more: 1 }), undefined);
  assert.deepEqual(said(), [
    ['GET /v1/sync/place', null], ['POST /v1/sync/database', { lock: 1 }], ['POST /v1/sync/lock', { ...start, again: true }], ['POST /v1/sync/lock', { id: 'try-1' }], ['DELETE /v1/sync/lock', { id: 'try-1' }], ['POST /v1/sync/locked', { id: 'try-1', word: 'w' }],
    ['PUT /v1/sync/recovery', { n: 2, lock: 'def', word: 'w', only: false }], ['PUT /v1/sync/recovery', { n: 2, lock: 'def', word: 'w', only: true }], ['PUT /v1/signing/hand-key', { desk: 'desk-1', node: 'pc-1', key: 'k', proof: 'x' }],
  ]);
  assert.ok(asked.every(([, , token]) => token === 'Bearer token-1'));
});

test('the sign-ins come with what the server knows of them, and the times as numbers', async t => {
  const one = { id: 's-1', name: 'Home PC', place: 'Phnom Penh', kind: 'computer', what: 'Rex Desk', usedAt: '2026-12-26T01:00:00.000Z', since: '2026-12-03T08:00:00.000Z', this: true, how: 'code', desk: 'desk-1', node: 'pc-1', key: 'k', proof: 'x' };
  const { account, said } = linked(t, () => ({ data: { on: true, devices: [one, { ...one, id: 's-2', name: 'Phone', kind: 'phone', this: false, desk: '', node: '', key: '', proof: '' }] } }));
  const [home, phone] = await account.computers(); assert.deepEqual(said(), [['GET /v1/signing', null]]);
  assert.deepEqual(home, { id: 's-1', name: 'Home PC', desk: 'desk-1', node: 'pc-1', key: 'k', proof: 'x', kind: 'computer', what: 'Rex Desk', place: 'Phnom Penh', since: Date.parse(one.since), at: Date.parse(one.usedAt), this: true }); assert.deepEqual([phone.key, phone.this], ['', false]);
});

test('a no carries the account\'s own word, who is faster, what is missing, and the ways to show who it is', async t => {
  let answer; const { account } = linked(t, () => answer), no = async (call, given) => { answer = given; try { await call(); } catch (error) { return error; } return assert.fail('no refusal'); }, by = { id: 's-2', name: 'Laptop', kind: 'computer', place: '', since: '' };
  const prove = await no(() => account.lockStart({ id: 'a' }), refusal(403, 'confirm_needed', { by: ['passkey', 'code'] })); assert.deepEqual([prove.code, prove.ways, prove.by], ['confirm_needed', ['passkey', 'code'], undefined]);
  const faster = await no(() => account.lockStart({ id: 'a' }), refusal(409, 'already_locking', { by })); assert.deepEqual([faster.code, faster.by, faster.ways], ['already_locking', by, undefined]);
  const missing = await no(() => account.lockDone({ id: 'a', word: 'w' }), refusal(409, 'not_locked', { why: 'rows' })); assert.deepEqual([missing.code, missing.why], ['not_locked', 'rows']);
  assert.equal((await no(() => account.keepRecovery({ n: 1, lock: 'a', word: 'w' }), refusal(409, 'older'))).code, 'older'); assert.equal(account.signedIn, true);
  assert.equal((await no(() => account.place(), refusal(401, 'signed_out'))).status, 401); assert.equal(account.signedIn, false); assert.match(account.ended, /sign-in ended/);
  const out = linked(t, () => assert.fail('asked without a sign-in'), { signedIn: false }); assert.equal((await no(() => out.account.place())).code, 'signed_out'); assert.deepEqual(out.asked, []);
});

test('a key that is refused because many ask at once is asked for again soon, any other no after ten minutes', async t => {
  const now = Date.now(), { account } = linked(t, (_, n) => [refusal(429, 'slow_down', { retryAfter: 8 }), refusal(429, 'slow_down'), refusal(429, 'slow_down', { retryAfter: 86400 }), refusal(503, 'sync_busy')][n - 1]);
  const again = at => [4, 9, 11, 599, 601].filter(seconds => account.due({ url: PLACE.url }, { failing: true, now: at + seconds * 1000 }));
  assert.equal(await account.freshKey(now), null); assert.deepEqual(again(now), [9, 11, 599, 601]); await account.freshKey(now); assert.deepEqual(again(now), [11, 599, 601]);
  await account.freshKey(now); assert.deepEqual(again(now), [601]); await account.freshKey(now); assert.deepEqual(again(now), [601]);
});

test('a key that worked and is refused is asked for again after seconds, one that never worked after ten minutes', async t => {
  const now = Date.now(), { account } = linked(t, () => ({ data: { url: PLACE.url, authToken: 'key-2', expiresAt: new Date(now + 30 * 86400000).toISOString() } }));
  const again = failing => [4, 6, 599, 601].filter(seconds => account.due({ url: PLACE.url }, { failing, now: now + seconds * 1000 }));
  assert.equal(await account.freshKey(now), 'key-2'); assert.deepEqual(again(true), [601]);
  account.worked = true; assert.deepEqual(again(true), [6, 599, 601]); assert.deepEqual(again(false), [], 'nothing is asked while it works');
  account.saved.keyExpiresAt = new Date(now + 86400000).toISOString(); assert.deepEqual(again(false), [601], 'one that ends soon is changed without hurry');
  await account.freshKey(now); assert.deepEqual(again(true), [601], 'the new one has to work first');
});

test('a sign-in that ends leaves only whose it was and which copy, and the next one starts afresh with that', async t => {
  let answer = refusal(401, 'signed_out'); const { account, asked } = linked(t, () => answer), told = []; account.onSignedOut = token => told.push(token);
  assert.equal(await account.freshKey(), null); assert.deepEqual([account.signedIn, told, account.was], [false, ['token-1'], { user: { id: 'u-1' }, url: PLACE.url }]); assert.match(account.ended, /sign-in ended/);
  // Also after a restart, and somebody else is not taken for the same person.
  const later = new AccountLink(account.store, { base: API, fetcher: account.fetcher }); for (const one of [account, later]) assert.deepEqual([one.signedIn, one.takes({ id: 'u-1' }), one.takes({ id: 'u-2' })], [false, true, false]);
  later.save({ token: 'token-2', user: { id: 'u-1' } }, {}); assert.deepEqual([later.saved.url, later.was], [PLACE.url, null]);
  account.save({ token: 'token-2', user: { id: 'u-1' } }, {}); assert.deepEqual([account.saved.url, account.ended, account.due({ url: PLACE.url }, { failing: true })], [PLACE.url, undefined, true], 'nobody waits for what was before');
  answer = { data: { url: 'libsql://another.example.invalid', authToken: 'key-1' } }; const adopt = () => account.adoptDatabase({ url: PLACE.url }); account.saved.url = ''; asked.length = 0;
  assert.deepEqual([await adopt(), await adopt(), asked.length], [false, false, 1]); account.save({ token: 'token-3', user: { id: 'u-1' } }, {}); assert.deepEqual([await adopt(), asked.length], [false, 2]);
  // No copy any more: then nobody's sign-in brings the old one back.
  account.save({ token: 'token-4', user: { id: 'u-1' } }, { url: PLACE.url }); account.clear(); account.leaveCopy(); assert.equal(account.was, null); account.save({ token: 'token-5', user: { id: 'u-2' } }, {}); assert.equal(account.saved.url, undefined);
});

test('a key that came with a sign-in is used once, and never for another sign-in', async t => {
  const { account, asked } = linked(t, () => ({ data: { url: PLACE.url, authToken: 'key-asked' } })), came = () => { account.found = { url: PLACE.url, authToken: 'key-came', at: Date.now() }; };
  came(); assert.equal((await account.key()).authToken, 'key-came'); assert.deepEqual([await account.freshKey(), asked.length], ['key-came', 0]); assert.deepEqual([await account.freshKey(), asked.length], ['key-asked', 1], 'refused so soon, it is not taken once more');
  came(); account.save({ token: 'token-2', user: { id: 'u-1' } }, { url: PLACE.url }); assert.equal((await account.key()).authToken, 'key-asked');
});
