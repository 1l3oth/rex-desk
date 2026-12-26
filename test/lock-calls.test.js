// The lock of the cloud copy in Settings: what its page may ask, who may ask it, and what comes back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { LINA, lockDesk, PASSPHRASE } from './lock-desk.js';
import { fill, lockIt } from './fake-account.js';
import { until } from './locked-desk.js';
import { LOCK_CALLS } from '../src/lock-calls.js';
import { newRecoveryKey } from '../src/cloud-key.js';

const KEY = /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/, typed = key => key.replaceAll('-', ' ').toLowerCase();
const filesOf = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(item => item.isFile()).map(item => path.join(item.parentPath, item.name)).filter(file => statSync(file).size < 2e7);

test('from Set up to On: the password first, the key once, its last 4 signs, and then it can be checked and renewed', async t => {
  const { lock, state, cloud, person, store, app, others: [b], tick, account } = await lockDesk(t, { others: ['Laptop'] }), log = [], keep = console.error; console.error = (...args) => log.push(args.join(' ')); t.after(() => { console.error = keep; });
  assert.deepEqual((await state()).database.lock, { on: false, offered: true, since: '' }); assert.ok(person);
  for (const call of ['setup', 'newKey', 'again']) { const early = await lock(call); assert.deepEqual([early.status, early.body.code, early.body.key], [403, 'password_needed', undefined], call); }
  const wrong = await lock('password', { passphrase: 'not it at all' }); assert.deepEqual([wrong.status, wrong.body.code, wrong.body.left], [400, 'wrong', 4]); assert.equal((await lock('setup')).status, 403);
  assert.equal((await lock('password', { passphrase: PASSPHRASE })).status, 200);
  const { body: page } = await lock('setup'); assert.equal(page.ready, true, JSON.stringify(page)); assert.match(page.key, KEY);
  assert.deepEqual(page.computers.map(({ name, place, this: here }) => [name, place, here]), [['Home PC', 'Phnom Penh', true], ['Laptop', 'Phnom Penh', false]]); assert.equal(JSON.stringify(page).includes('proof'), false);
  assert.deepEqual((await lock('confirm', { typed: 'ZZZZ' })).body, { ok: false, why: 'typed' });
  const started = await lock('confirm', { typed: page.key.slice(-4).toLowerCase() }); assert.deepEqual(started.body, { ok: true }); await cloud.switcher.going; await until(() => cloud.lock === 1 && cloud.ready, 'it is locked'); await b.tick(); await b.tick(); await tick();
  const { database } = await state(); assert.equal(database.lock.on, true); assert.match(database.lock.since, /^\d{4}-/); assert.equal(database.locking, undefined);
  const { body: manage } = await lock('manage'); assert.deepEqual(manage.computers.map(one => [one.name, one.this]), [['Home PC', true], ['Laptop', false]]); assert.match(manage.made, /^\d{4}-/); assert.equal(manage.goneBy, '2027-01-06'); assert.equal(manage.busy, '');
  assert.deepEqual((await lock('check', { key: typed(page.key) })).body, { ok: true }); assert.deepEqual((await lock('check', { key: `${page.key.slice(0, -1)}${page.key.endsWith('A') ? 'B' : 'A'}` })).body, { ok: false, why: 'typed' }); assert.deepEqual((await lock('check', { key: newRecoveryKey() })).body, { ok: false, why: 'other' });
  const { body: next } = await lock('newKey'); assert.match(next.key, KEY); assert.notEqual(next.key, page.key); assert.equal((await lock('check', { key: page.key })).body.ok, true, 'until the new one is in use the old one works');
  assert.deepEqual((await lock('confirmNew', { typed: 'ZZZZ' })).body, { ok: false, why: 'typed' }); assert.deepEqual((await lock('confirmNew', { typed: next.key.slice(-4) })).body, { ok: true });
  assert.deepEqual([(await lock('check', { key: page.key })).body.why, (await lock('check', { key: next.key })).body.ok], ['other', true]);
  // Not in the desk's data, not in a log, not in what the cloud was sent.
  await store.cloud.flush(); const all = [page.key, next.key, page.key.replaceAll('-', ''), next.key.replaceAll('-', '')], root = path.dirname(path.dirname(store.directory));
  for (const file of filesOf(root)) { const text = readFileSync(file, 'latin1'); for (const key of all) assert.equal(text.includes(key), false, file); }
  const rest = JSON.stringify([log, await state(), account.sent.map(one => [one.sql, one.args.map(String)])]); for (const key of all) assert.equal(rest.includes(key), false); assert.ok(app);
});

test('no phone and no agent can look at it or press it, and a phone is told only how it stands', async t => {
  const { lock, phone, letPhoneIn, app, store, cloud } = await lockDesk(t); await letPhoneIn();
  await lock('password', { passphrase: PASSPHRASE }); const { body: page } = await lock('setup');
  for (const call of LOCK_CALLS) { const answer = await phone(`/api/lock/${call}`, { data: { passphrase: PASSPHRASE, typed: page.key.slice(-4) } }); assert.deepEqual([answer.status, answer.body.code], [403, 'here_only'], call); }
  store.put('run', 'agent-1', { id: 'agent-1', title: 'An agent', role: 'worker', state: 'idle' }); const token = app.desk.scopeToken('agent-1');
  for (const headers of [{}, { authorization: `Bearer ${token}` }]) for (const call of LOCK_CALLS) assert.equal((await fetch(`${app.address}/api/lock/${call}`, { method: 'POST', headers: { 'x-rex-desk': '1', 'content-type': 'application/json', ...headers }, body: '{}' })).status, 401, call);
  assert.equal(cloud.lock, 0); for (const call of ['run', 'constructor', 'signInOf', 'switcher']) assert.equal((await lock(call)).status, 404, call);
  const seen = (await phone('/api/state', { method: 'GET' })).body; assert.deepEqual(Object.keys(seen.database.lock).sort(), ['from', 'offered', 'on', 'since']); assert.equal(seen.computerAsks, undefined);
});

test('without the flag there is no word of it', async t => {
  const { state, lock } = await lockDesk(t, { flag: false }); assert.equal('lock' in (await state()).database, false);
  await lock('password', { passphrase: PASSPHRASE }); const { body } = await lock('setup'); assert.deepEqual([body.ready, body.why, body.key], [false, 'not_connected', undefined]);
});

test('an older computer stands in the way until it is removed, and its sign-in ends first', async t => {
  const { lock, account, server, others: [b] } = await lockDesk(t, { others: [{ name: 'Laptop', offers: false }] }), there = () => account.copy.prepare('SELECT count(*) AS n FROM rex_presence WHERE node=?').get(b.store.nodeId).n;
  await lock('password', { passphrase: PASSPHRASE }); const { body: page } = await lock('setup'); assert.deepEqual([page.ready, page.why, page.key], [false, 'old', undefined]); assert.deepEqual(page.old, [{ node: b.store.nodeId, name: 'Laptop' }]);
  account.signIn('Laptop'); const both = await lock('remove', { node: b.store.nodeId }); assert.deepEqual([both.status, both.body.code], [409, 'which'], 'two of them could be meant'); assert.equal(there(), 1); assert.equal(account.sessions.length, 3); account.sessions.pop();
  server.down = true; assert.equal((await lock('remove', { node: b.store.nodeId })).body.code, 'unreached'); assert.equal(there(), 1, 'still signed in, so its line stays'); server.down = false;
  assert.deepEqual((await lock('remove', { node: b.store.nodeId })).body, { ok: true }); assert.equal(there(), 0); assert.deepEqual(account.sessions.map(one => one.name), ['Home PC']); assert.match((await lock('setup')).body.key, KEY);
});

const lineOf = (account, one) => account.copy.prepare('SELECT count(*) AS n FROM rex_presence WHERE node=?').get(one.store.nodeId).n;
test('the keys of the copy end with a computer that is removed: the next key is there before its line goes, also for two shortly after each other', async t => {
  const { lock, account, cloud, keys, others: [b, c] } = await lockDesk(t, { others: [{ name: 'Laptop', offers: false }, { name: 'Tablet', offers: false }] }), before = cloud.connection.authToken;
  await lock('password', { passphrase: PASSPHRASE }); assert.deepEqual((await lock('setup')).body.old.map(one => one.name).sort(), ['Laptop', 'Tablet']);
  assert.deepEqual((await lock('remove', { node: b.store.nodeId })).body, { ok: true }); assert.deepEqual([lineOf(account, b), lineOf(account, c), keys.given], [0, 1, 1]); assert.equal(account.dbs.get(account.row.url).keys.has(before), false, 'the key from before has ended');
  assert.deepEqual((await lock('setup')).body.old.map(one => one.name), ['Tablet'], 'the page goes on at once');
  keys.early = 1; const at = Date.now(); assert.deepEqual((await lock('remove', { node: c.store.nodeId })).body, { ok: true }); assert.ok(Date.now() - at > 4500, 'it waited the seconds the account wanted'); assert.deepEqual([lineOf(account, c), keys.given], [0, 2]);
  assert.match((await lock('setup')).body.key, KEY); assert.deepEqual(account.sessions.map(one => one.name), ['Home PC']);
});

test('a line stays when no key comes after the sign-out, and goes later although its sign-in is gone', async t => {
  const other = '7a1f5b9e-0000-4000-8000-000000000002', { lock, account, cloud, keys, others: [b, c, d] } = await lockDesk(t, { others: [{ name: 'Laptop', offers: false }, { name: 'Tablet', offers: false }, { name: 'Studio PC', offers: false, workspace: other, key: Buffer.alloc(32, 9) }] }), press = () => lock('remove', { node: b.store.nodeId });
  account.signIn('Safari, iPhone').kind = 'phone'; account.signIn('Chrome, Windows').what = 'Chrome, Windows'; const names = () => account.sessions.map(one => one.name);
  keys.none = true; assert.equal((await press()).body.code, 'unreached'); assert.deepEqual([lineOf(account, b), names()], [1, ['Home PC', 'Tablet', 'Studio PC', 'Safari, iPhone', 'Chrome, Windows']]);
  keys.none = false; cloud.account.lastTry = 0; await cloud.retry(); assert.equal(cloud.ready, true, cloud.error);
  const silent = account.signIn('Rex Desk app'); assert.deepEqual([(await press()).body.code, lineOf(account, b)], ['which', 1], 'that one could be it'); account.signOut(silent.id);
  assert.deepEqual((await press()).body, { ok: true }); assert.deepEqual([lineOf(account, b), lineOf(account, c), names().length], [0, 1, 5]);
  account.signOut(d.session.id); await cloud.renewKey(); assert.deepEqual((await lock('takeOut', { workspace: other })).body, { ok: true }, 'a whole desk as well'); assert.deepEqual([lineOf(account, d), lineOf(account, c), names()], [0, 1, ['Home PC', 'Tablet', 'Safari, iPhone', 'Chrome, Windows']]);
});

test('a second desk is taken out whole, and only that one', async t => {
  const other = '7a1f5b9e-0000-4000-8000-000000000002', { lock, account, keys, others: [b], store } = await lockDesk(t, { others: [{ name: 'Laptop', workspace: other, key: Buffer.alloc(32, 9) }] }); fill(b.store); await b.cloud.flush();
  const count = (table, desk) => account.copy.prepare(`SELECT count(*) AS n FROM ${table} WHERE workspace=?`).get(desk).n, mine = store.cloud.workspace, before = count('rex_records', mine); assert.ok(count('rex_records', other) > 0);
  await lock('password', { passphrase: PASSPHRASE }); const { body: page } = await lock('setup'); assert.deepEqual([page.why, page.key], ['desk', undefined]); assert.deepEqual(page.desks.map(one => [one.workspace, one.computers]), [[other, ['Laptop']]]);
  assert.deepEqual((await lock('takeOut', { workspace: mine })).body.why, 'desk', 'never the desk of this computer');
  assert.deepEqual((await lock('takeOut', { workspace: other })).body, { ok: true }); assert.equal(keys.given, 1); for (const table of ['rex_records', 'rex_shared', 'rex_chat', 'rex_events', 'rex_presence', 'rex_workspaces']) assert.equal(count(table, other), 0, table);
  assert.equal(count('rex_records', mine), before); assert.deepEqual(account.sessions.map(one => one.name), ['Home PC']); assert.ok(b.store.list('task').length, 'on it everything stays'); assert.match((await lock('setup')).body.key, KEY);
});

test('two sign-ins under one name: one is signed out, and the way to stop a stranger goes by the account', async t => {
  const { lock, account, person, others: [b] } = await lockDesk(t, { others: ['Laptop'] }), { newHandPair, handProof } = await import('../src/cloud-key.js'), pair = newHandPair(), desk = b.cloud.workspace, second = account.signIn('Laptop'); second.since += 5000; second.had = true;
  second.hand = { desk, node: b.store.nodeId, key: pair.public, proof: handProof(b.store.key, desk, b.store.nodeId, pair.public) };
  await lock('password', { passphrase: PASSPHRASE }); const { body: page } = await lock('setup'); assert.deepEqual([page.why, page.key, page.then], ['sign_in', undefined, 'step']); assert.deepEqual(page.twice.map(one => [one.name, one.signIns.map(each => each.id)]), [['Laptop', [b.session.id, second.id]]]);
  person.accounts = [{ id: 'a-pw', provider: 'password' }]; assert.equal((await lock('setup')).body.then, 'password'); person.accounts = []; person.step = true; assert.equal((await lock('setup')).body.then, '');
  const own = page.computers.find(one => one.this).id; assert.equal((await lock('end', { id: own })).body.code, 'here'); assert.equal((await lock('end', { id: second.id })).status, 200); assert.match((await lock('setup')).body.key, KEY);
});

test('at the press the account asks once more who it is, and the same key goes on after the yes', async t => {
  const { lock, mine, cloud } = await lockDesk(t); await lock('password', { passphrase: PASSPHRASE }); const { body: page } = await lock('setup'), press = () => lock('confirm', { typed: page.key.slice(-4) });
  mine.fresh = false; const asked = await press(); assert.deepEqual([asked.status, asked.body.code, asked.body.by], [403, 'confirm_needed', ['code']]); assert.equal(cloud.switcher.job, null);
  mine.fresh = true; assert.deepEqual((await press()).body, { ok: true }); await cloud.switcher.going; await until(() => cloud.lock === 1, 'locked');
});

test('a computer without the key starts the copy again: a new recovery key is shown first', async t => {
  const { lock, cloud, tick, others: [b], state } = await lockDesk(t, { others: ['Laptop'] }); await (await lockIt(b)).done; assert.equal(b.cloud.lock, 1);
  // The key that was handed to this computer is lost.
  b.account = null; cloud.noteLock({ hand: '' }); await tick(); await tick(); assert.equal(cloud.switcher.state?.is, 'closed', cloud.error); assert.equal((await state()).database.lock.on, true);
  await lock('password', { passphrase: PASSPHRASE }); assert.deepEqual((await lock('again', {})).body, { ok: false, why: 'key' }); const { body: page } = await lock('again', { sure: true }); assert.match(page.key, KEY);
  assert.deepEqual((await lock('confirm', { typed: page.key.slice(-4) })).body, { ok: true }); await cloud.switcher.going; await until(() => cloud.ready && cloud.state === 'connected', cloud.error); assert.equal((await lock('check', { key: page.key })).body.ok, true);
});

test('five wrong keys in a row, and the sixth waits', async t => {
  const { lock, cloud } = await lockDesk(t); await lock('password', { passphrase: PASSPHRASE }); const { body: page } = await lock('setup'); await lock('confirm', { typed: page.key.slice(-4) }); await cloud.switcher.going; await until(() => cloud.lock === 1 && cloud.ready, 'locked');
  for (let n = 0; n < 5; n++) assert.equal((await lock('check', { key: 'nonsense' })).body.why, 'typed'); const wait = await lock('check', { key: page.key }); assert.deepEqual([wait.status, wait.body.code], [429, 'wait']); assert.ok(wait.body.retryAfter <= 60); assert.equal(LINA.includes('@'), true);
});

test('what the page is told of a new key that waits, of one the account asks about, and of an undo that came too late', async t => {
  const { lock, account, switcher } = await lockDesk(t); await lock('password', { passphrase: PASSPHRASE }); const { body: page } = await lock('setup'); let undone;
  account.points['done:changed'] = async () => { delete account.points['done:changed']; undone = lock('undo'); await new Promise(resolve => { setTimeout(resolve, 50); }); };
  await lock('confirm', { typed: page.key.slice(-4) }); await until(() => undone, 'undo was pressed'); assert.deepEqual((await undone).body, { ok: false, why: 'already_locked' }); await switcher.going; assert.equal(account.row.locked, true);
  const { body: { key } } = await lock('newKey'), press = () => lock('confirmNew', { typed: key.slice(-4) }), once = error => { account.points.recovery = async () => { delete account.points.recovery; throw error; }; };
  once(Object.assign(new Error('x'), { code: 'confirm_needed', status: 403, ways: ['code'] })); const asked = await press(); assert.deepEqual([asked.status, asked.body.code, asked.body.by], [403, 'confirm_needed', ['code']]);
  once(new Error('fetch failed')); assert.deepEqual((await press()).body, { ok: true, waits: true });
});
