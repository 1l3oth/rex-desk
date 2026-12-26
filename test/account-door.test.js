import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { accountApp, browser, fakeTurso } from './fake-cloud.js';
import { fakeDoor, fakeLock, API, MAIL_CODE, APP_CODE, BACKUP, PASSWORD } from './fake-door.js';
import { temporary } from './helpers.js';

const passphrase = 'correct horse battery', LINA = 'lina@example.com';
async function desk(server, root = temporary('door'), options = {}) {
  const app = await accountApp(root, { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: server.fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock(), ...options });
  const page = browser(app), said = [];
  const door = async (name, data = {}) => { const answer = await page(`/api/auth/door/${name}`, { method: 'POST', data }); said.push(answer); return answer; };
  return { app, page, door, root, said };
}
const filesOf = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(item => item.isFile()).map(item => path.join(item.parentPath, item.name)).filter(file => statSync(file).size < 5e6);

test('a new person types the code from the mail in the app window and is in, with no browser', async () => {
  const server = fakeDoor(), { app, page, door } = await desk(server);
  try {
    assert.deepEqual((await door('ways')).body, { google: true, github: true, email: true, password: true, passkey: true });
    assert.equal((await door('mail', { email: ' Lina@Example.com ' })).body.sent, true);
    const wrong = await door('code', { email: LINA, otp: '111111' });
    assert.equal(wrong.status, 400); assert.equal(wrong.body.code, 'wrong');
    assert.equal((await door('code', { email: LINA, otp: '000001' })).body.code, 'old');
    assert.equal((await door('code', { email: LINA, otp: '000002' })).body.code, 'spent');
    const found = await door('code', { email: LINA, otp: '246 810' });
    assert.equal(found.body.state, 'in'); assert.equal(found.body.workspace, 'new'); assert.equal(found.body.email, LINA);
    assert.equal(server.session(LINA).kind, 'computer', 'the sign-in carries the name of this computer');
    assert.equal((await page('/api/auth')).body.account.workspace, 'new');
    assert.equal((await page('/api/auth/create', { method: 'POST', data: { passphrase } })).status, 200);
  } finally { await app.close(); }
});

test('with the second step on, the first proof alone opens nothing, and its key is nowhere to be read', async () => {
  const server = fakeDoor(), { app, page, door, root, said } = await desk(server); server.person(LINA, { step: true, computer: true });
  const log = []; const keep = console.error; console.error = (...args) => log.push(args.join(' '));
  try {
    const half = await door('code', { email: LINA, otp: MAIL_CODE });
    assert.equal(half.body.state, 'step'); assert.deepEqual(half.body.ways, { passkey: false, code: true, backup: true, computer: true });
    assert.equal(half.body.canTrust, true);
    assert.equal((await page('/api/auth')).body.account, null, 'not found as signed in'); assert.equal((await page('/api/auth')).body.half, true, 'a reload goes on with the step');
    for (const way of ['create', 'login', 'cloud']) assert.match((await page(`/api/auth/${way}`, { method: 'POST', data: { email: LINA, passphrase, account: '1' } })).body.error, /Sign in with Rex Desk first/, way);
    const key = server.session(LINA).token;
    assert.equal((await door('step', { way: 'code', code: '111111' })).body.left, 4);
    for (const file of filesOf(root)) assert.equal(readFileSync(file).includes(key), false, `${path.relative(root, file)} holds the half key`);
    const done = await door('step', { way: 'code', code: APP_CODE });
    assert.equal(done.body.state, 'in'); assert.equal(done.body.workspace, 'new');
    const text = JSON.stringify(said); assert.equal(text.includes(key), false, 'the page is never given the key'); assert.equal(log.join('\n').includes(key), false, 'nor the log');
  } finally { console.error = keep; await app.close(); }
});

test('a backup code, and a yes on another computer, finish the step too', async () => {
  const server = fakeDoor(), { app, door } = await desk(server); server.person(LINA, { step: true, computer: true });
  try {
    await door('code', { email: LINA, otp: MAIL_CODE });
    const asked = await door('ask'); assert.equal(asked.body.ask.number, '418 205'); assert.equal(asked.body.state, 'step');
    server.session(LINA).ask.answer = 'no'; assert.equal((await door('state')).body.ask.answer, 'no');
    await door('ask'); server.session(LINA).ask.answer = 'yes'; assert.equal((await door('state')).body.state, 'in');
    await door('leave'); await door('code', { email: LINA, otp: MAIL_CODE });
    const used = await door('step', { way: 'backup', code: BACKUP }); assert.equal(used.body.state, 'in'); assert.equal(used.body.backupLeft, 0);
    server.people.get(LINA).computer = false; await door('leave'); await door('code', { email: LINA, otp: MAIL_CODE });
    assert.equal((await door('ask')).body.code, 'not_now');
  } finally { await app.close(); }
});

test('"Trust this computer" keeps its key locked, sends it with the next sign-in, and is not offered where nothing can lock it', async () => {
  const server = fakeDoor(), first = await desk(server); server.person(LINA, { step: true });
  let trustKey = '';
  try {
    await first.door('code', { email: LINA, otp: MAIL_CODE });
    const done = await first.door('step', { way: 'code', code: APP_CODE, trust: true });
    assert.equal(done.body.state, 'in'); assert.equal(JSON.stringify(done.body).includes('trust'), false, 'the page is not given the trust key');
    await first.door('leave');
    assert.equal((await first.door('code', { email: LINA, otp: MAIL_CODE })).body.state, 'in', 'no second step for 30 days');
    trustKey = server.seen.findLast(call => call.route === 'POST /api/auth/sign-in/email-otp').headers['x-rd-trust'];
    assert.ok(trustKey);
    for (const file of filesOf(first.root)) assert.equal(readFileSync(file).includes(trustKey), false, `${path.basename(file)} holds the trust key as it is`);
    server.person('other@example.com', { step: true }); await first.door('leave');
    assert.equal((await first.door('code', { email: 'other@example.com', otp: MAIL_CODE })).body.state, 'step');
    assert.equal(server.seen.findLast(call => call.route === 'POST /api/auth/sign-in/email-otp').headers['x-rd-trust'], undefined, 'never sent for somebody else');
  } finally { await first.app.close(); }
  const bare = await desk(server, temporary('door-bare'), { dpapi: null });
  try {
    const half = await bare.door('code', { email: LINA, otp: MAIL_CODE });
    assert.equal(half.body.canTrust, process.platform === 'darwin');
    if (process.platform !== 'darwin') { await bare.door('step', { way: 'code', code: APP_CODE, trust: true }); assert.equal(server.seen.findLast(call => call.route === 'POST /signin/step/code').body.trust, false); }
  } finally { await bare.app.close(); }
});

test('the 3 days outlive a restart of the app, can be stopped, and let this computer in when they are over', async () => {
  const server = fakeDoor(), root = temporary('door-wait'); server.person(LINA, { step: true });
  let here = await desk(server, root);
  try {
    await here.door('code', { email: LINA, otp: MAIL_CODE });
    const asked = await here.door('lost'); assert.ok(Date.parse(asked.body.wait.until) - Date.now() > 2.9 * 86400000);
    const key = server.session(LINA).token;
    for (const file of filesOf(root)) assert.equal(readFileSync(file).includes(key), false, `${path.basename(file)} holds the key as it is`);
    await here.app.close(); here = await desk(server, root);
    assert.equal((await here.page('/api/auth')).body.half, true); assert.equal((await here.page('/api/auth')).body.account, null);
    assert.ok((await here.door('state')).body.wait, 'still waiting after the restart');
    await here.door('stop'); assert.equal((await here.door('state')).body.wait, null, 'stopped, and the code can be typed');
    await here.app.close(); here = await desk(server, root);
    assert.equal((await here.page('/api/auth')).body.half, false, 'nothing is kept once it was stopped');
    await here.door('code', { email: LINA, otp: MAIL_CODE }); await here.door('lost');
    await here.app.close(); here = await desk(server, root);
    server.now = () => Date.now() + 3.1 * 86400000;
    const done = await here.door('state'); assert.equal(done.body.state, 'in'); assert.equal(done.body.workspace, 'new');
    assert.equal((await here.page('/api/auth/create', { method: 'POST', data: { passphrase } })).status, 200);
  } finally { await here.app.close(); }
});

test('a sign-in the server called whole is kept until the desk is open: a restart, a line that drops and a strange answer do not lose it', async () => {
  const server = fakeDoor(), root = temporary('door-kept'), lina = server.person(LINA, { step: true }), real = server.fetcher; let cut = '', strange = false, here = await desk(server, root);
  server.fetcher = async (url, options) => {
    if (cut && String(url).endsWith(cut)) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    return strange && String(url).endsWith('/signin/state') ? { ok: true, status: 200, json: async () => JSON.parse('<html>') } : real(url, options);
  };
  const again = async () => { await here.app.close(); here = await desk(server, root); };
  try {
    await again(); await here.door('code', { email: LINA, otp: MAIL_CODE }); await here.door('lost');
    strange = true; const odd = await here.door('state'); assert.deepEqual([odd.status, odd.body.code], [503, 'unreached']); await again(); assert.equal((await here.door('state')).body.code, 'unreached');
    strange = false; assert.ok((await here.door('state')).body.wait, 'the 3 days are still there');
    server.now = () => Date.now() + 3.1 * 86400000; lina.sync = true;
    for (cut of ['/v1/me', '/v1/sync/database']) assert.deepEqual([(await here.door('state')).body.code, (await here.page('/api/auth')).body.account], ['unreached', null], cut);
    cut = ''; lina.sync = false; assert.equal((await here.door('state')).body.state, 'in'); const { token } = server.session(LINA);
    await again(); assert.equal((await here.page('/api/auth')).body.half, true); assert.equal((await here.door('state')).body.state, 'in', 'closed before the password was typed');
    for (const file of filesOf(root)) assert.equal(readFileSync(file).includes(token), false, `${path.basename(file)} holds the key as it is`);
    assert.equal((await here.page('/api/auth/create', { method: 'POST', data: { passphrase } })).status, 200);
    assert.equal(server.sessions.has(token), true, 'the open desk goes on with it'); assert.equal(here.app.accounts.waiting, null, 'and nothing of it is kept beside the desk');
    await here.page('/api/auth/logout', { method: 'POST', data: {} }); assert.equal((await here.page('/api/auth')).body.half, false);

    await here.door('code', { email: LINA, otp: MAIL_CODE }); lina.sync = true; cut = '/v1/sync/database';
    assert.equal((await here.door('step', { way: 'backup', code: BACKUP })).body.code, 'unreached'); assert.equal(lina.backup.size, 0);
    cut = ''; lina.sync = false; assert.equal((await here.door('state')).body.state, 'in', 'the backup code was not used up for nothing');
  } finally { await here.app.close(); }
});

test('two looks at once get the same yes, and "Not you?" while the account is looked up leaves nobody signed in', async () => {
  const server = fakeDoor(), real = server.fetcher; let gate = null; server.fetcher = async (url, options) => { if (gate && String(url).endsWith('/v1/me')) await gate; return real(url, options); };
  const { app, page, door } = await desk(server); server.person(LINA, { step: true, computer: true });
  const held = () => { let open; gate = new Promise(resolve => { open = resolve; }); return () => { gate = null; open(); }; }, asked = async count => { for (let i = 0; i < 500 && server.seen.filter(call => call.route === 'GET /signin/state').length < count; i++) await new Promise(resolve => setTimeout(resolve, 10)); };
  try {
    await door('code', { email: LINA, otp: MAIL_CODE }); await door('ask'); server.session(LINA).ask.answer = 'yes';
    let open = held(), before = server.seen.filter(call => call.route === 'GET /signin/state').length; const first = door('state'); await asked(before + 1); const second = door('state'); await asked(before + 2); await new Promise(resolve => setTimeout(resolve, 50)); open();
    assert.deepEqual([(await first).body.state, (await second).body.state], ['in', 'in']);
    await door('leave'); await door('code', { email: LINA, otp: MAIL_CODE }); open = held(); before = server.seen.filter(call => call.route === 'GET /signin/state').length;
    const late = door('step', { way: 'code', code: APP_CODE }); await asked(before + 1); await new Promise(resolve => setTimeout(resolve, 50)); await page('/api/auth/account-forget', { method: 'POST', data: {} }); open();
    assert.equal((await late).body.state, 'out'); assert.equal((await page('/api/auth')).body.account, null); assert.equal(server.sessions.size, 0, 'and the key was given back');
  } finally { await app.close(); }
});

test('leaving half way signs out on the server, and an answer that comes too late does not sign anyone in', async () => {
  const server = fakeDoor(), { app, page, door } = await desk(server); server.person(LINA, { step: true });
  try {
    await door('code', { email: LINA, otp: MAIL_CODE }); await door('leave');
    assert.equal(server.sessions.size, 0); assert.equal((await door('state')).body.state, 'out');
    let release; server.gate = new Promise(resolve => { release = resolve; });
    const slow = door('code', { email: 'late@example.com', otp: MAIL_CODE });
    while (!server.seen.some(call => call.body.email === 'late@example.com')) await new Promise(resolve => setTimeout(resolve, 20));
    await door('leave'); release();
    assert.notEqual((await slow).body.state, 'in'); assert.equal(server.sessions.size, 0, 'the late key is given back');
    assert.equal((await page('/api/auth')).body.account, null);
  } finally { await app.close(); }
});

test('every no of the server reaches the page as one short code with its numbers, and no internet has its own', async () => {
  const server = fakeDoor(), { app, door } = await desk(server), lina = server.person(LINA);
  try {
    const wrong = await door('password', { email: LINA, password: 'not this one' }); assert.deepEqual([wrong.body.code, wrong.body.left], ['wrong', 4]);
    lina.retryAfter = 840; const wait = await door('password', { email: LINA, password: PASSWORD }); assert.deepEqual([wait.status, wait.body.code, wait.body.retryAfter], [429, 'wait', 840]);
    lina.retryAfter = 0; lina.unconfirmed = true; assert.equal((await door('password', { email: LINA, password: PASSWORD })).body.code, 'unconfirmed');
    lina.unconfirmed = false; assert.equal((await door('password', { email: LINA, password: PASSWORD })).body.state, 'in');
    server.down = true; const lost = await door('mail', { email: LINA }); assert.deepEqual([lost.status, lost.body.code], [503, 'unreached']); assert.equal(lost.body.reason, 'ECONNRESET');
    assert.equal((await door('nothing')).status, 404);
  } finally { await app.close(); }
});
