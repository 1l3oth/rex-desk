// "Is it you?" and the account's own settings for signing in: what the app's page may ask, and who may ask it.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { accountApp, browser, fakeTurso } from './fake-cloud.js';
import { API, APP_CODE, BACKUP, fakeDoor, fakeLock, MAIL_CODE, OWN_CODE } from './fake-door.js';
import { saidNo } from '../src/signing.js';
import { temporary } from './helpers.js';

const LINA = 'lina@example.com', passphrase = 'correct horse battery';
// Lina's desk, open for a while: her sign-in is no longer fresh.
async function desk(t, { step = false, passkeys = [] } = {}) {
  const server = fakeDoor(), person = server.person(LINA), app = await accountApp(temporary('signing'), { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: server.fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock() });
  t.after(() => app.close());
  const page = browser(app), said = [], post = (route, data = {}) => page(route, { method: 'POST', data });
  await post('/api/auth/door/code', { email: LINA, otp: MAIL_CODE }); assert.equal((await post('/api/auth/create', { passphrase })).status, 200);
  Object.assign(person, { step, passkeys }); const session = server.session(LINA); session.fresh = false;
  const ask = async (name, data) => { const answer = await post(`/api/signing/${name}`, data); said.push(answer.body); return answer; };
  const phone = (route, headers = {}) => new Promise((resolve, reject) => {
    const request = http.request(app.address + route, { method: 'POST', headers: { Host: 'node-1.relay.rexdesk.dev', 'x-rex-desk': '1', 'x-rex-relay': app.desk.phoneRelay.secret, 'x-rex-relay-device': 'phone-1', 'x-rex-relay-account': 'user-1', 'content-type': 'application/json', ...headers } }, answer => {
      let text = ''; answer.on('data', chunk => { text += chunk; }).on('end', () => resolve({ status: answer.statusCode, body: JSON.parse(text) }));
    }); request.on('error', reject); request.end('{}');
  });
  return { server, person, session, app, page, post, ask, said, phone };
}

test('someone who just showed who they are is not asked again, everybody else is told the ways they have', async t => {
  const { session, ask, person } = await desk(t, { step: true, passkeys: [{ id: 'k1' }] });
  const asked = await ask('who'); assert.equal(asked.status, 403); assert.equal(asked.body.code, 'confirm_needed'); assert.deepEqual(asked.body.by, ['passkey', 'code', 'backup']);
  person.backup.clear(); person.passkeys = []; assert.deepEqual((await ask('who')).body.by, ['code']);
  session.fresh = true; assert.deepEqual(await ask('who'), { status: 200, body: { ok: true } });
});

test('without the second step a code by mail says who it is', async t => {
  const { ask, session, person } = await desk(t);
  assert.deepEqual((await ask('who')).body.by, ['email']);
  assert.deepEqual((await ask('confirmMail')).body, { email: LINA }); assert.equal(session.mailed, 1);
  const wrong = await ask('confirm', { mail: '111111' }); assert.equal(wrong.status, 400); assert.equal(wrong.body.code, 'wrong'); assert.equal(wrong.body.left, 4);
  assert.equal((await ask('confirm', { mail: OWN_CODE })).status, 200); assert.equal((await ask('who')).status, 200);
  person.retryAfter = 240; const wait = await ask('confirmMail'); assert.equal(wait.status, 429); assert.equal(wait.body.code, 'wait'); assert.equal(wait.body.retryAfter, 240);
});

test('with the second step the code of the app or a backup code says who it is', async t => {
  const { ask, session } = await desk(t, { step: true });
  assert.equal((await ask('confirm', { code: '000000' })).body.left, 4);
  assert.equal((await ask('confirm', { code: APP_CODE })).status, 200);
  session.fresh = false; assert.equal((await ask('confirm', { backup: BACKUP })).status, 200); assert.equal((await ask('confirm', { backup: BACKUP })).body.code, 'wrong');
});

test('a passkey is shown in the browser, and only what comes back to the app with its own mark counts', async t => {
  const { ask, server, session } = await desk(t, { step: true, passkeys: [{ id: 'k1' }] });
  assert.equal((await ask('confirmWait')).body.code, 'not_now', 'nothing was started');
  const first = new URL((await ask('confirmBrowser')).body.url), port = first.searchParams.get('port');
  assert.equal(`${first.origin}${first.pathname}`, `${API}/desktop/confirm`); assert.match(first.searchParams.get('challenge'), /^[\w-]{43}$/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/?code=x&state=not-mine`)).status, 400);
  assert.equal(first.href.includes(session.token), false);
  const wait = ask('confirmWait'); await server.browser(first.href, LINA); assert.equal((await wait).status, 200); assert.equal(session.fresh, true);
  session.fresh = false;
  const other = (await ask('confirmBrowser')).body.url; await server.browser(other, 'tom@example.com'); assert.equal((await ask('confirmWait')).body.code, 'wrong', 'the passkey of somebody else');
  const left = new URL((await ask('confirmBrowser')).body.url); assert.equal((await ask('confirmStop')).status, 200);
  await assert.rejects(fetch(`http://127.0.0.1:${left.searchParams.get('port')}/`), 'a closed question listens no more'); assert.equal(session.fresh, false);
});

test('a browser that never comes back is said in words, and the account server\'s own trouble is not', () => {
  assert.deepEqual(saidNo(new Error('The Rex Desk sign-in took too long. Try again.')).body.code, '');
  assert.equal(saidNo(Object.assign(new Error('x'), { status: 500 })).body.code, 'failed'); assert.equal(saidNo(Object.assign(new Error('x'), { status: 401, code: 'signed_out' })).status, 409);
});

test('signing out everywhere asks who it is while the second step is on', async t => {
  const { post, ask, server, session } = await desk(t, { step: true });
  const asked = await post('/api/account/sign-out-everywhere'); assert.equal(asked.status, 403); assert.deepEqual([asked.body.code, asked.body.by], ['confirm_needed', ['code', 'backup']]); assert.ok(server.session(LINA), 'nothing happened');
  assert.equal(session.fresh, false); await ask('confirm', { code: APP_CODE });
  assert.deepEqual((await post('/api/account/sign-out-everywhere')).body, { done: true }); assert.equal(server.session(LINA), undefined);
});

test('only the person at this computer may answer: no phone, no agent, no other page', async t => {
  const { app, ask, server, phone } = await desk(t, { step: true }), before = server.seen.length;
  const names = ['who', 'confirm', 'confirmMail', 'confirmBrowser', 'confirmWait', 'confirmStop'];
  app.desk.phoneRelay.save({ enabled: true }); app.desk.phoneRelay.account = 'user-1'; assert.equal((await phone('/api/state')).status, 200, 'the phone itself is in');
  for (const name of names) { const answer = await phone(`/api/signing/${name}`); assert.deepEqual([answer.status, answer.body.code], [403, 'here_only'], name); }
  app.store.put('run', 'agent-1', { id: 'agent-1', title: 'An agent', role: 'worker', state: 'idle' }); const token = app.desk.scopeToken('agent-1'); assert.ok(app.desk.scope(token), 'an agent of this desk');
  for (const headers of [{}, { authorization: `Bearer ${token}` }]) assert.equal((await fetch(`${app.address}/api/signing/confirm`, { method: 'POST', headers: { 'x-rex-desk': '1', 'content-type': 'application/json', ...headers }, body: JSON.stringify({ code: APP_CODE }) })).status, 401);
  assert.equal(server.seen.length, before, 'the account server was never asked');
  assert.equal((await phone('/api/account/sign-out-everywhere')).body.code, 'here_only', 'a phone is sent to the computer, where the question can be answered');
  for (const name of ['call', 'account', 'constructor', 'toString']) assert.equal((await ask(name)).status, 404, name);
});

test('what the page is told, and the log, never hold the key of the sign-in', async t => {
  const log = [], keep = console.error; console.error = (...args) => log.push(args.join(' ')); t.after(() => { console.error = keep; });
  const { ask, said, server, session } = await desk(t, { step: true, passkeys: [{ id: 'k1' }] });
  await ask('who'); await ask('confirmBrowser'); await ask('confirmStop'); await ask('confirm', { code: '000000' }); await ask('confirm', { code: APP_CODE });
  server.down = true; const out = await ask('who'); assert.equal(out.status, 503); assert.equal(out.body.code, 'unreached');
  server.down = false; server.sessions.clear(); const ended = await ask('who'); assert.equal(ended.body.code, 'signed_out'); assert.notEqual(ended.status, 401, 'the desk stays open');
  for (const text of [JSON.stringify(said), log.join('\n')]) { assert.equal(text.includes(session.token), false); assert.equal(text.includes(APP_CODE), false); }
});
