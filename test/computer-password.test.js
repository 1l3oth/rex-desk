import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { accountApp, browser, fakeTurso } from './fake-cloud.js';
import { fakeDoor, fakeLock, API, MAIL_CODE } from './fake-door.js';
import { Accounts } from '../src/accounts.js';
import { temporary } from './helpers.js';

const OLD = 'correct horse battery', NEW = 'a brand new password', LINA = 'lina@example.com';
const bench = (server, turso) => async root => {
  const app = await accountApp(root, { cloudClientFactory: turso.clientFactory, accountFetcher: server.fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock() }), page = browser(app);
  const post = (route, data = {}) => page(`/api/auth/${route}`, { method: 'POST', data });
  const proof = async () => { await post('door/leave'); return (await post('door/code', { email: LINA, otp: MAIL_CODE })).body; };
  return { app, page, post, proof };
};
async function lina(server, turso, root = temporary('own')) {
  const here = await bench(server, turso)(root); await here.proof();
  assert.equal((await here.post('create', { passphrase: OLD })).status, 200);
  return { ...here, root };
}

test('coming back: the password of this computer opens the desk, and the screen knows the person', async () => {
  const server = fakeDoor(), turso = fakeTurso(); server.person(LINA);
  const { app, page, post } = await lina(server, turso);
  try {
    await post('logout');
    const [known] = (await page('/api/auth')).body.workspaces; assert.deepEqual([known.email, known.name, known.way], [LINA, 'Lina', 'email']);
    const back = await post('login', { email: LINA, passphrase: OLD }); assert.equal(back.status, 200); assert.equal(back.body.current.email, LINA);
    assert.equal((await post('login', { email: 'stranger@example.com', passphrase: OLD })).status, 400, 'a desk that is not here still needs the account');
  } finally { await app.close(); }
});

test('a sign-in that was ended elsewhere keeps this desk closed; with no internet the password still opens it', async () => {
  const server = fakeDoor(), turso = fakeTurso(); server.person(LINA);
  const { app, page, post, proof } = await lina(server, turso);
  try {
    await post('logout'); server.sessions.clear();
    const ended = await post('login', { email: LINA, passphrase: OLD }); assert.deepEqual([ended.status, ended.body.code], [401, 'signed_out']);
    assert.equal((await page('/api/auth')).body.current, null);
    const found = await proof(); assert.equal(found.workspace, 'here');
    assert.equal((await post('login', { passphrase: OLD })).status, 200, 'signed in again, it opens');
    await post('logout'); assert.equal((await post('login', { email: LINA, passphrase: OLD })).status, 200, 'and from then on the password is enough again');
    await post('logout'); server.down = true;
    assert.equal((await post('login', { email: LINA, passphrase: OLD })).status, 200);
  } finally { await app.close(); }
});

test('5 wrong passwords pause for 15 minutes, a restart does not clear it, and a right one does', async () => {
  const server = fakeDoor(), turso = fakeTurso(); server.person(LINA);
  let here = await lina(server, turso); const { root } = here;
  try {
    await here.post('logout');
    for (const left of [4, 3]) { const wrong = await here.post('login', { email: LINA, passphrase: 'not the password' }); assert.deepEqual([wrong.status, wrong.body.code, wrong.body.left], [400, 'wrong', left]); }
    await here.app.close(); here = await bench(server, turso)(root);
    for (const left of [2, 1]) assert.equal((await here.post('login', { email: LINA, passphrase: 'not the password' })).body.left, left);
    const last = await here.post('login', { email: LINA, passphrase: 'not the password' }); assert.deepEqual([last.status, last.body.code, last.body.retryAfter], [429, 'wait', 900]);
    const right = await here.post('login', { email: LINA, passphrase: OLD }); assert.equal(right.body.code, 'wait', 'also the right one waits');
    const accounts = here.app.accounts; accounts.byEmail(LINA).waitUntil = Date.now() - 1; accounts.save();
    assert.equal((await here.post('login', { email: LINA, passphrase: OLD })).status, 200); assert.equal(accounts.byEmail(LINA).tries, undefined);
  } finally { await here.app.close(); }
});

test('a new password opens the desk and the old one does not, here and from the cloud copy; another computer never puts the old one back', async () => {
  const server = fakeDoor(), turso = fakeTurso(), person = server.person(LINA); person.sync = true;
  const real = server.fetcher; server.fetcher = async (url, options) => { if (String(url).endsWith('/v1/sync/database')) return { ok: true, status: 200, json: async () => ({ url: 'libsql://lina.example.invalid', authToken: 'key', expiresAt: new Date(Date.now() + 9e8).toISOString() }) }; return real(url, options); };
  const first = await lina(server, turso), others = [];
  try {
    const inCloud = async app => { for (let i = 0; i < 200 && app.store?.cloud.status().state !== 'connected'; i++) await new Promise(resolve => setTimeout(resolve, 50)); assert.equal(app.store?.cloud.status().state, 'connected', JSON.stringify(app.store?.get('meta', 'account-join'))); };
    await inCloud(first.app);
    const second = await bench(server, turso)(temporary('own-second')); others.push(second);
    assert.equal((await second.proof()).workspace, 'backup'); assert.equal((await second.post('cloud', { account: '1', passphrase: OLD })).status, 200);
    assert.equal((await browser(first.app)('/api/auth/passphrase', { method: 'POST', data: { passphrase: NEW } })).status, 401, 'only from the open desk');
    assert.equal((await first.post('passphrase', { passphrase: 'short' })).status, 400);
    assert.equal((await first.post('passphrase', { passphrase: NEW })).body.changed, true);
    await second.page('/api/database/sync', { method: 'POST' }); await second.app.close(); others.length = 0;
    const again = await bench(server, turso)(path.dirname(second.app.accounts.file)); others.push(again); await again.proof(); await again.post('login', { passphrase: OLD });
    await inCloud(again.app);
    await first.post('logout');
    assert.equal((await first.post('login', { email: LINA, passphrase: OLD })).body.code, 'wrong'); assert.equal((await first.post('login', { email: LINA, passphrase: NEW })).status, 200);
    const third = await bench(server, turso)(temporary('own-third')); others.push(third); await third.proof();
    assert.equal((await third.post('cloud', { account: '1', passphrase: OLD })).body.code, 'wrong'); assert.equal((await third.post('cloud', { account: '1', passphrase: NEW })).status, 200);
  } finally { for (const { app } of [first, ...others]) await app.close(); }
});

test('"Start with an empty desk" needs the account, keeps the old desk here, and its old password still opens it', async () => {
  const server = fakeDoor(), turso = fakeTurso(); server.person(LINA);
  const { app, post, proof, page } = await lina(server, turso);
  try {
    const old = (await page('/api/auth')).body.current.id; await post('logout');
    assert.match((await post('create', { email: LINA, passphrase: NEW, aside: true })).body.error, /Sign in with Rex Desk first/);
    await proof(); assert.match((await post('create', { passphrase: NEW })).body.error, /already exists on this computer/);
    assert.equal((await post('create', { passphrase: 'short', aside: true })).status, 400);
    assert.equal(app.accounts.byEmail(LINA).id, old, 'a password that is too short changes nothing');
    const empty = await post('create', { passphrase: NEW, aside: true }); assert.equal(empty.status, 200); assert.notEqual(empty.body.current.id, old);
    await post('logout'); assert.equal((await post('login', { email: LINA, passphrase: OLD })).body.current.id, old, 'the old desk');
    await post('logout'); assert.equal((await post('login', { email: LINA, passphrase: NEW })).body.current.id, empty.body.current.id, 'the new one');
  } finally { await app.close(); }
});

test('an accounts file from before this version opens as it is, and nothing about signing in is written to it unasked', async () => {
  const root = temporary('own-old'), before = new Accounts(root, { dpapi: null }); before.create(LINA, OLD);
  const text = readFileSync(before.file, 'utf8'), after = new Accounts(root, { dpapi: null });
  assert.equal((await after.signIn(LINA, OLD)).entry.email, LINA); assert.equal(readFileSync(before.file, 'utf8'), text);
});
