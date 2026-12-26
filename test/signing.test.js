// "Is it you?" and the account's own settings for signing in: what the app's page may ask, and who may ask it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accountApp, browser, fakeTurso } from './fake-cloud.js';
import { API, APP_CODE, BACKUP, fakeDoor, fakeLock, MAIL_CODE, OWN_CODE, SECRET } from './fake-door.js';
import { saidNo, Signing, SIGNING_CALLS } from '../src/signing.js';
import { temporary } from './helpers.js';

const LINA = 'lina@example.com', passphrase = 'correct horse battery';
const filesOf = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(item => item.isFile()).map(item => path.join(item.parentPath, item.name)).filter(file => statSync(file).size < 5e6);
// Lina's desk, open for a while: her sign-in is no longer fresh.
async function desk(t, { step = false, passkeys = [] } = {}) {
  const root = temporary('signing'), server = fakeDoor(), person = server.person(LINA), app = await accountApp(root, { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: server.fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock() });
  t.after(() => app.close());
  const page = browser(app), said = [], post = (route, data = {}) => page(route, { method: 'POST', data });
  await post('/api/auth/door/code', { email: LINA, otp: MAIL_CODE }); assert.equal((await post('/api/auth/create', { passphrase })).status, 200);
  Object.assign(person, { step, code: step, passkeys }); const session = server.session(LINA); session.fresh = false;
  const ask = async (name, data) => { const answer = await post(`/api/signing/${name}`, data); said.push(answer.body); return answer; };
  const phone = (route, { data = {}, method = 'POST' } = {}) => new Promise((resolve, reject) => {
    const request = http.request(app.address + route, { method, headers: { Host: 'node-1.relay.rexdesk.dev', 'x-rex-desk': '1', 'x-rex-relay': app.desk.phoneRelay.secret, 'x-rex-relay-device': 'phone-1', 'x-rex-relay-account': 'user-1', 'content-type': 'application/json' } }, answer => {
      let text = ''; answer.on('data', chunk => { text += chunk; }).on('end', () => resolve({ status: answer.statusCode, body: JSON.parse(text) }));
    }); request.on('error', reject); request.end(method === 'GET' ? undefined : JSON.stringify(data));
  });
  const letPhoneIn = async () => {
    const relay = app.desk.phoneRelay; relay.save({ enabled: true }); relay.account = 'user-1';
    await phone('/api/phone-door', { data: { action: 'again' } }); const [{ id, code }] = relay.pending(); relay.approve(id, code);
  };
  server.seen.length = 0; // signing in asks a few things of its own
  return { root, server, person, session, app, page, post, ask, said, phone, letPhoneIn };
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
  const { app, ask, server, phone, letPhoneIn } = await desk(t, { step: true }), before = server.seen.length;
  const names = [...SIGNING_CALLS].filter(name => name !== 'look'); assert.ok(names.length > 20);
  await letPhoneIn(); assert.equal((await phone('/api/state', { method: 'GET' })).status, 200, 'the phone itself is in');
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

test('turning the second step on: a picture to scan, a right code, ten codes once, and only then it is on', async t => {
  const { ask, person, session, root } = await desk(t); session.fresh = true;
  const { picture, secret } = (await ask('codeStart')).body; assert.equal(secret, SECRET); assert.match(picture, /^data:image\/svg\+xml;base64,/); assert.equal(atob(picture.split(',')[1]).includes(SECRET), false, 'the key is in the squares, not in words');
  person.backup.clear(); assert.equal((await ask('on', { saved: true })).body.code, 'not_now', 'nothing to turn on yet');
  assert.equal((await ask('codeCheck', { code: '000000' })).body.code, 'wrong'); assert.deepEqual((await ask('codeCheck', { code: '135 790' })).body, { ready: true });
  const { codes } = (await ask('backup')).body; assert.equal(codes.length, 10);
  assert.equal(person.step, false, 'still off'); assert.equal((await ask('on')).body.code, 'bad_request', 'not without having saved them');
  person.mailDown = true; const mail = await ask('on', { saved: true }); assert.deepEqual([mail.status, mail.body.code, person.step], [503, 'mail_failed', false]); person.mailDown = false;
  assert.equal((await ask('on', { saved: true })).body.on, true); assert.equal(person.step, true);
  const seen = (await ask('look')).body; assert.deepEqual([seen.on, seen.code, seen.backupLeft], [true, true, 10]);
  for (const file of filesOf(root)) for (const word of [SECRET, ...codes]) assert.equal(readFileSync(file).includes(word), false, `${file} keeps a code`);
});

test('every call of the page reaches the account server as it wants it, and an id can never point anywhere else', async t => {
  const { ask, server } = await desk(t, { step: true }), sent = async (name, data) => { const from = server.seen.length; await ask(name, data); return server.seen.slice(from).filter(item => item.route.includes('/v1/signing')).map(({ route, body }) => [route, body]); };
  for (const [name, data, route, body = {}] of [
    ['passkeyAdd', {}, 'POST /v1/signing/passkeys/start'], ['passkeyName', { id: 'k1', name: 'My phone' }, 'PATCH /v1/signing/passkeys/k1', { name: 'My phone' }], ['passkeyRemove', { id: 'k1' }, 'DELETE /v1/signing/passkeys/k1'],
    ['codeRemove', {}, 'DELETE /v1/signing/code'], ['off', {}, 'POST /v1/signing/off'], ['othersOut', {}, 'DELETE /v1/signing/devices'], ['signOut', { id: 'd1' }, 'DELETE /v1/signing/devices/d1'], ['untrust', { id: 't1' }, 'DELETE /v1/signing/trusted/t1'],
    ['accountRemove', { id: 'a1' }, 'DELETE /v1/signing/accounts/a1'], ['accountAdd', { provider: 'google' }, 'POST /v1/signing/accounts', { provider: 'google' }], ['password', { password: 'ten letters or more' }, 'POST /v1/signing/password', { password: 'ten letters or more' }],
    ['undoMail', {}, 'POST /v1/signing/undo/mail'], ['undo', { mail: '123 456' }, 'POST /v1/signing/undo', { mail: '123456' }], ['lostPhone', {}, 'POST /v1/signing/waits/start'], ['stopWait', {}, 'POST /v1/signing/waits/stop'],
    ['answer', { id: 'q1', yes: true, number: '418 205' }, 'POST /v1/signing/asks/q1', { yes: true, number: '418 205' }], ['answer', { id: 'q1', yes: 'yes' }, 'POST /v1/signing/asks/q1', { yes: false, number: '' }], ['notMe', {}, 'POST /v1/signing/not-me'],
  ]) assert.deepEqual(await sent(name, data), [[route, body]], name);
  for (const id of ['', undefined, '../code', 'a/b', '..', 'x?y=1']) { assert.deepEqual(await sent('signOut', { id }), [], `id ${id}`); assert.equal((await ask('signOut', { id })).body.code, 'bad_request'); }
});

test('a phone may read how signing in stands, without who is asking to come in', async t => {
  const { phone, letPhoneIn, person } = await desk(t, { step: true }); person.asks = [{ id: 'q1', number: '418 205', name: 'Chrome, Windows', place: '', at: '', until: new Date(Date.now() + 60000).toISOString() }];
  await letPhoneIn();
  const seen = await phone('/api/signing/look'); assert.equal(seen.status, 200); assert.equal(seen.body.on, true); assert.deepEqual(seen.body.asks, []); assert.equal(JSON.stringify(seen.body).includes('418'), false);
});

test('the counts that come with the account are enough to look, and nobody without the second step is looked at', async t => {
  const { app, page, person, server, ask } = await desk(t, { step: true }), waiting = async () => (await page('/api/state')).body.signing, looked = () => server.seen.filter(item => item.route === 'GET /v1/signing').length;
  await ask('news'); assert.equal(looked(), 0, 'not offered and not known to be on');
  person.asks = [{ id: 'q1', number: '418 205', name: 'Chrome, Windows', place: '', at: '', until: new Date(Date.now() + 60000).toISOString() }]; person.counts = { on: true, asks: 1, waits: 0, atStep: 0 };
  const read = async () => { app.store.cloud.spaceAt = 0; await app.store.cloud.checkSpace(); for (let i = 0; i < 100 && !looked(); i++) await new Promise(resolve => setTimeout(resolve, 20)); await new Promise(resolve => setTimeout(resolve, 50)); };
  await read(); assert.equal(looked(), 1); assert.equal((await waiting()).asks.length, 1);
  person.counts = { on: true, asks: 0, waits: 0, atStep: 0 }; await read(); assert.equal(looked(), 1); assert.deepEqual((await waiting()).asks, []);
  await ask('news'); assert.equal(looked(), 2, 'known to be on');
});

test('the relay only says look now: who asks comes from the account server, in a moment instead of half an hour', async t => {
  const { app, page, person, server } = await desk(t, { step: true }), relay = app.desk.phoneRelay, waiting = async () => (await page('/api/state')).body.signing, looked = () => server.seen.filter(item => item.route === 'GET /v1/signing').length;
  person.asks = [{ id: 'q1', number: '418 205', name: 'Chrome, Windows', place: '', at: '', until: new Date(Date.now() + 60000).toISOString() }];
  relay.told({ name: 'Home' }); relay.told({ signing: 'true', asks: [{ id: 'made-up' }] }); assert.equal(looked(), 0);
  relay.told({ signing: true, asks: [{ id: 'made-up' }] }); for (let i = 0; i < 100 && !(await waiting()); i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(looked(), 1); assert.deepEqual((await waiting()).asks.map(ask => ask.id), ['q1']);
});

test('someone who asks to come in waits in this window only, and is gone when the time is over', async t => {
  const { app, page, ask, person, phone, letPhoneIn, server } = await desk(t, { step: true }), waiting = async () => (await page('/api/state')).body.signing;
  assert.equal(await waiting(), null);
  person.asks = [{ id: 'q1', number: '418 205', name: 'Chrome, Windows', place: 'Phnom Penh, KH', at: new Date().toISOString(), until: new Date(Date.now() + 60000).toISOString() }]; person.waits = [{ id: 'w1', name: 'Safari, iPhone', place: '', since: '', until: new Date(Date.now() + 86400000).toISOString(), this: false }];
  app.desk.store.cloud.onAccount({ signing: { on: true } }); assert.equal((await ask('news')).status, 200); const seen = await waiting(); assert.deepEqual([seen.asks[0].number, seen.waits[0].id], ['418 205', 'w1']);
  const before = server.seen.length; await ask('news'); assert.equal(server.seen.length, before, 'a window that comes to the front again and again asks once');
  await letPhoneIn(); const state = await phone('/api/state', { method: 'GET' }); assert.equal(state.status, 200); assert.equal(state.body.signing, undefined); assert.equal(JSON.stringify(state.body).includes('418 205'), false);
  assert.equal(JSON.stringify(app.desk.snapshot()).includes('418 205'), false, 'agents read this one'); assert.equal(JSON.stringify(app.store.list('approval')).includes('418 205'), false);
  await ask('answer', { id: 'q1', yes: false }); person.asks = []; assert.deepEqual((await waiting()).asks, [], 'answered: gone at once');
  person.asks = [{ id: 'q2', number: '111 222', name: 'x', place: '', at: '', until: new Date(Date.now() + 700).toISOString() }]; await ask('look'); assert.equal((await waiting()).asks.length, 1); await new Promise(resolve => setTimeout(resolve, 800)); assert.equal((await waiting()).asks.length, 0);
});

test('a question that ran out tells the page by itself, one after the other', async () => {
  const in_ = ms => new Date(Date.now() + ms).toISOString(), left = []; let desk = null;
  desk = new Signing({ accountOf: () => ({ token: 'key' }), onWaiting: () => { left.push(desk.waiting()?.asks.length); } });
  desk.keep('key', { asks: [{ id: 'a', until: in_(150) }, { id: 'b', until: in_(500) }] }); await new Promise(resolve => setTimeout(resolve, 1200));
  assert.deepEqual(left, [2, 1, 0]);
});

test('"That is me" quiets the 3 days in this window, and they go on', async t => {
  const { page, ask, person, server } = await desk(t, { step: true }), waits = async () => (await page('/api/state')).body.signing.waits;
  person.waits = [{ id: 'w1', name: 'Safari, iPhone', place: '', since: '', until: new Date(Date.now() + 86400000).toISOString(), this: false }];
  assert.equal((await ask('look')).body.waits[0].mine, false); assert.equal((await waits()).length, 1); const before = server.seen.length;
  assert.deepEqual((await ask('mine', { id: 'w1' })).body, { ok: true }); assert.equal((await waits()).length, 0); assert.equal(server.seen.length, before, 'nothing goes to the account server');
  assert.equal((await ask('look')).body.waits[0].mine, true); assert.equal((await waits()).length, 0);
});
