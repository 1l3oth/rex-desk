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

test('a code that did not go out by mail is told apart from any other trouble', async () => {
  const server = fakeDoor(), { app, door } = await desk(server, temporary('door-no-mail'));
  try {
    server.noMail = true; const no = await door('mail', { email: LINA }); assert.deepEqual([no.status, no.body.code], [503, 'no_mail']);
    server.noMail = false; assert.equal((await door('mail', { email: LINA })).status, 200);
  } finally { await app.close(); }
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

test('two looks at once get the same yes, and "Use another account" while the account is looked up leaves nobody signed in', async () => {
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

const nap = ms => new Promise(resolve => setTimeout(resolve, ms));
// The account server with one line cut, slowed or answering nonsense: act(url) gives an answer, waits, throws, or leaves the call alone.
const between = (server, act) => { const real = server.fetcher; server.fetcher = async (url, options) => await act(String(url), options) || real(url, options); };
const dropped = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); };

test('one browser sign-in asked about twice counts once, and a page that lost the answer gets it again', async () => {
  const server = fakeDoor(); server.person(LINA); between(server, async url => { if (url.endsWith('/v1/me')) await nap(150); });
  const { app, page } = await desk(server), finish = () => page('/api/auth/account-finish', { method: 'POST', data: {} });
  try {
    const { body: { url } } = await page('/api/auth/account-start', { method: 'POST', data: { provider: 'google' } }), cut = new AbortController();
    const first = fetch(`${app.address}/api/auth/account-finish`, { method: 'POST', signal: cut.signal, headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json' }, body: '{}' }).catch(error => error.name);
    await nap(100); cut.abort(); assert.equal(await first, 'AbortError');
    const second = finish(); await nap(50); await server.browser(url, LINA);
    assert.equal((await second).body.email, LINA); await nap(300); assert.equal(server.sessions.size, 1, 'the sign-in still stands');
    assert.equal((await page('/api/auth/door/state', { method: 'POST', data: {} })).body.state, 'in'); assert.equal((await finish()).body.email, LINA, 'asked once more, the same answer');
    assert.equal((await page('/api/auth/create', { method: 'POST', data: { passphrase } })).status, 200); await nap(100);
    assert.equal(server.sessions.has(app.store.cloud.account.saved.token), true, 'and the desk has it');
    assert.equal((await finish()).status, 400, 'a sign-in that was used is over');
  } finally { await app.close(); }
});

test('the line drops right after the browser sign-in: "Try again" goes on with it, and going back gives it back', async () => {
  const server = fakeDoor(); server.person(LINA); let cut = true, gate = null; between(server, async url => { if (url.endsWith('/v1/me')) { if (cut) dropped(); await gate; } });
  const { app, page, door } = await desk(server), post = (name, data = {}) => page(`/api/auth/${name}`, { method: 'POST', data });
  const through = async () => { const { body: { url } } = await post('account-start', { provider: 'google' }), done = post('account-finish'); await nap(50); await server.browser(url, LINA); return done; };
  try {
    const lost = await through(); assert.deepEqual([lost.status, lost.body.reason], [503, 'ECONNRESET']);
    cut = false; const again = await door('state'); assert.deepEqual([again.body.state, again.body.email, again.body.workspace], ['in', LINA, 'new']);
    await post('account-forget'); assert.equal(server.sessions.size, 0);

    let open; gate = new Promise(resolve => { open = resolve; }); const late = through(); while (!server.sessions.size) await nap(20); await nap(100);
    await post('account-forget', { keepHalf: true }); open();
    assert.equal((await late).body.waiting, true); assert.equal((await page('/api/auth')).body.account, null); assert.equal((await page('/api/auth')).body.half, false); assert.equal(server.sessions.size, 0, 'left in the last moment');

    gate = null; await through(); await post('create', { passphrase }); await post('logout'); gate = new Promise(resolve => { open = resolve; });
    const before = server.sessions.size, slow = through(); while (server.sessions.size === before) await nap(20); await nap(100); const { token } = server.session(LINA);
    assert.equal((await post('login', { email: LINA, passphrase })).status, 200); open(); await slow; await nap(100);
    assert.equal(app.store.cloud.account.saved.token, token); assert.equal(server.sessions.has(token), true, 'a desk that opened during the look keeps the sign-in');
  } finally { await app.close(); }
});

test('"Use another account" while an older sign-in is still being given back signs nobody in', async () => {
  const server = fakeDoor(); server.person(LINA); server.person('sok@example.com', { name: 'Sok' }); let slow = false; between(server, async url => { if (slow && url.endsWith('/sign-out')) await nap(400); });
  const { app, page, door } = await desk(server);
  try {
    await door('code', { email: LINA, otp: MAIL_CODE }); slow = true; const late = door('code', { email: 'sok@example.com', otp: MAIL_CODE });
    while (!server.session('sok@example.com')) await nap(10); await nap(50); await page('/api/auth/account-forget', { method: 'POST', data: {} });
    assert.notEqual((await late).body.state, 'in'); const { account, half } = (await page('/api/auth')).body; assert.deepEqual([account, half], [null, false]);
    await nap(500); assert.equal(server.sessions.size, 0);
  } finally { await app.close(); }
});

test('a desk opened by its password alone takes the finished sign-in that waited for the line, and nobody else\'s stays after signing out', async () => {
  const server = fakeDoor(), root = temporary('door-alone'); server.person(LINA, { step: true }); server.person('tom@example.com', { name: 'Tom' }); let cut = false; between(server, url => { if (cut && url.endsWith('/v1/me')) dropped(); });
  let here = await desk(server, root); const post = (name, data = {}) => here.page(`/api/auth/${name}`, { method: 'POST', data }), rest = async () => { await nap(100); return (await here.page('/api/auth')).body.half; };
  try {
    await here.door('code', { email: 'tom@example.com', otp: MAIL_CODE }); await post('create', { passphrase }); await post('logout');
    await here.door('code', { email: LINA, otp: MAIL_CODE }); await here.door('step', { way: 'code', code: APP_CODE }); await post('create', { passphrase }); await post('logout'); assert.equal(await rest(), false);

    cut = true; await here.door('code', { email: LINA, otp: MAIL_CODE }); assert.equal((await here.door('step', { way: 'code', code: APP_CODE })).body.code, 'unreached'); const { token } = server.session(LINA);
    assert.equal((await post('login', { email: LINA, passphrase })).status, 200); assert.equal(here.app.store.cloud.account.saved.token, token, 'the newest sign-in goes into her desk');
    await post('logout'); assert.equal(await rest(), false); assert.equal((await here.door('state')).body.state, 'out');

    await here.door('code', { email: LINA, otp: MAIL_CODE }); await here.door('step', { way: 'code', code: APP_CODE }); const hers = server.session(LINA).token;
    assert.equal((await post('login', { email: 'tom@example.com', passphrase })).status, 200); assert.equal(await rest(), false); assert.equal(server.sessions.has(hers), false, 'given back when another desk opens'); await post('logout');

    cut = false; await here.door('code', { email: LINA, otp: MAIL_CODE }); await here.door('lost');
    assert.equal((await post('login', { email: 'tom@example.com', passphrase })).status, 200); await post('logout'); assert.equal(await rest(), true); assert.ok((await here.door('state')).body.wait, 'the 3 days go on beside another desk');
  } finally { await here.app.close(); }
});

test('an account server that answers with an error says nothing about the desk, so none is offered as new', async () => {
  const server = fakeDoor(); server.person(LINA).sync = true; let answer = { ok: false, status: 500, json: async () => ({}) }; between(server, url => url.endsWith('/v1/me') && answer);
  const { app, page, door } = await desk(server);
  try {
    assert.deepEqual([(await door('code', { email: LINA, otp: MAIL_CODE })).body.code, (await page('/api/auth')).body.account], ['unreached', null]);
    answer = { ok: true, status: 200, json: async () => JSON.parse('<html>') }; assert.equal((await door('state')).body.code, 'unreached');
    server.people.get(LINA).sync = false; answer = null; assert.equal((await door('state')).body.workspace, 'new');
  } finally { await app.close(); }
});

for (const way of ['the browser', '"Try again"']) test(`a desk opened while ${way} still looks up somebody else keeps to its own person`, async () => {
  const server = fakeDoor(), TOM = 'tom@example.com', asked = []; server.person(TOM, { name: 'Tom' }); server.person(LINA); let open, cut = false; const hold = new Promise(resolve => { open = resolve; });
  const who = options => server.sessions.get((options?.headers?.authorization || '').slice(7))?.email; let slow = false;
  between(server, async (url, options) => {
    if (url.endsWith('/v1/sync/database')) { asked.push(who(options)); return { ok: false, status: 402, json: async () => ({ error: { code: 'needs_plan', message: 'No plan' } }) }; }
    if (!url.endsWith('/v1/me')) return; if (cut) dropped(); if (slow && who(options) === TOM) await hold; if (slow && who(options) === LINA) await nap(300);
  });
  const { app, page, door } = await desk(server), post = (name, data = {}) => page(`/api/auth/${name}`, { method: 'POST', data });
  try {
    await door('code', { email: TOM, otp: MAIL_CODE }); await post('create', { passphrase }); const { token } = server.session(TOM); await post('logout'); await nap(100); let look;
    if (way === 'the browser') { const { url } = (await post('account-start', { provider: 'google' })).body; look = post('account-finish'); slow = true; await nap(100); await server.browser(url, LINA); await nap(120); }
    else { cut = true; await door('code', { email: LINA, otp: MAIL_CODE }); cut = false; slow = true; look = door('state'); await nap(50); }
    const hers = server.session(LINA).token, login = post('login', { email: TOM, passphrase }); assert.equal((await look).body.email, LINA); open(); asked.length = 0;
    assert.equal((await login).body.current.email, TOM); await nap(200);
    assert.equal(app.store.cloud.account.saved.token, token, 'the desk keeps its own sign-in'); assert.equal(asked.includes(LINA), false, 'and never asks for somebody else\'s cloud');
    assert.equal(server.sessions.has(hers), false, 'the other one is given back'); assert.equal((await page('/api/auth')).body.half, false);
  } finally { open(); await app.close(); }
});

test('3 days that are over do not leave a finished sign-in behind when another desk opens', async () => {
  const server = fakeDoor(); server.person(LINA, { step: true }); server.person('tom@example.com', { name: 'Tom' }); let cut = false, later = 0; server.now = () => Date.now() + later; between(server, url => { if (cut && url.endsWith('/v1/me')) dropped(); });
  const { app, page, door } = await desk(server), post = (name, data = {}) => page(`/api/auth/${name}`, { method: 'POST', data });
  try {
    await door('code', { email: 'tom@example.com', otp: MAIL_CODE }); await post('create', { passphrase }); await post('logout'); await door('code', { email: LINA, otp: MAIL_CODE }); await door('lost');
    later = 4 * 86400000; cut = true; assert.equal((await door('state')).body.code, 'unreached'); cut = false;
    assert.equal((await post('login', { email: 'tom@example.com', passphrase })).status, 200); await post('logout'); await nap(100); assert.equal((await door('state')).body.state, 'out');
  } finally { await app.close(); }
});

test('a cloud copy that cannot be asked, or a server that is busy, offers no new desk', async () => {
  const server = fakeDoor(), cloud = fakeTurso(); server.person(LINA).sync = true; let away = true, busy = 0, full = false;
  between(server, url => url.endsWith('/v1/me') && busy ? { ok: false, status: busy, json: async () => ({}) } : url.endsWith('/v1/sync/database') && full ? { ok: false, status: 429, json: async () => ({ error: { code: 'slow_down', message: 'Slow down' } }) } : url.endsWith('/v1/sync/database') && { ok: true, status: 200, json: async () => ({ url: 'libsql://lina.example.invalid', authToken: 'k', expiresAt: '2030-01-01' }) });
  const { app, page, door } = await desk(server, undefined, { cloudClientFactory: options => { const client = cloud.clientFactory(options); return away ? { execute: async () => { throw new Error('fetch failed'); }, close() {} } : client; } });
  try {
    assert.equal((await door('code', { email: LINA, otp: MAIL_CODE })).body.code, 'unreached'); assert.equal((await page('/api/auth')).body.account, null);
    away = false; assert.equal((await door('state')).body.workspace, 'new', 'the copy answered: there is no desk in it'); busy = 429; assert.equal((await door('state')).body.code, 'unreached'); busy = 403; assert.equal((await door('state')).body.code, 'unreached', 'a page of some network');
    busy = 0; full = true; const { status, body } = await door('state'); assert.deepEqual([status, body.code], [503, 'unreached'], 'one key every few seconds: asked too soon is no wrong try');
  } finally { await app.close(); }
});

test('someone who never had a desk is told apart: no second step, and no other computer with this account', async () => {
  const server = fakeDoor(), { app, page, door } = await desk(server), person = server.person(LINA, { name: '' }), other = (name, kind = 'computer') => ({ id: name, name, kind }), met = async () => { await door('leave'); return (await door('code', { email: LINA, otp: MAIL_CODE })).body; };
  try {
    let found = await met(); assert.equal(found.first, true); assert.deepEqual(found.offered, { step: true, passkey: true }); assert.equal((await page('/api/auth')).body.account.first, true, 'a reload stays there');
    person.devices = [other('iPhone', 'phone'), other('Chrome, Windows'), other('Safari')]; assert.equal((await met()).first, true, 'a phone or a browser is no desk');
    person.devices = [other('Chromebook')]; found = await met(); assert.equal(found.first, undefined); assert.equal(found.offered, undefined); assert.equal(found.workspace, 'new');
    person.devices = []; person.sync = true; assert.equal((await met()).first, undefined, 'a cloud copy is a desk'); person.sync = false;
    person.step = true; await door('leave'); await door('code', { email: LINA, otp: MAIL_CODE }); assert.equal((await door('step', { way: 'code', code: APP_CODE })).body.first, undefined);
  } finally { await app.close(); }
});

test('the name of someone new is kept with the account, and only while they are signed in there', async () => {
  const server = fakeDoor(), { app, page, door } = await desk(server), sent = () => server.seen.filter(call => call.route === 'POST /api/auth/update-user').map(call => call.body);
  try {
    assert.equal((await door('called', { name: 'Dara' })).status >= 400, true, 'nobody is signed in');
    server.person(LINA, { step: true }); await door('code', { email: LINA, otp: MAIL_CODE }); assert.equal((await door('called', { name: 'Dara' })).status >= 400, true, 'half signed in is not enough'); assert.deepEqual(sent(), []); await door('leave');
    const person = server.person(LINA, { name: '' }); await door('code', { email: LINA, otp: MAIL_CODE });
    assert.equal((await door('called', { name: '   ' })).status, 400); assert.deepEqual(sent(), []);
    assert.equal((await door('called', { name: `  Dara \n Kim ${'x'.repeat(80)}` })).status, 200); assert.equal(sent()[0].name.length, 60); assert.match(sent()[0].name, /^Dara Kim x/); assert.equal(person.name, sent()[0].name);
    await door('called', { name: 'Dara', email: 'someone@else.com', image: 'https://x.test' }); assert.deepEqual(sent()[1], { name: 'Dara' }, 'only the name goes'); assert.equal((await page('/api/auth')).body.account.name, 'Dara');
    server.down = true; assert.equal((await door('called', { name: 'Lina' })).body.code, 'unreached'); server.down = false; assert.equal((await page('/api/auth')).body.account.name, 'Dara');
    assert.equal((await page('/api/auth/create', { method: 'POST', data: { passphrase } })).status, 200); assert.equal(app.accounts.byEmail(LINA).name, 'Dara');
  } finally { await app.close(); }
});

for (const way of ['a code by mail', 'a browser sign-in started before']) test(`a desk that comes from the cloud keeps the sign-in it was asked with, while somebody else signs in with ${way}`, async () => {
  const server = fakeDoor(), cloud = fakeTurso(), TOM = 'tom@example.com', sent = []; server.person(TOM, { name: 'Tom' }).sync = true; server.person(LINA).sync = true; let hold = null;
  const who = options => server.sessions.get((options?.headers?.authorization || '').slice(7))?.email, json = data => ({ ok: true, status: 200, json: async () => data });
  between(server, (url, options) => { if (url.includes('/v1/files')) { sent.push(who(options)); return json({ files: [] }); } return url.endsWith('/v1/sync/database') && json({ url: `libsql://${(who(options) || 'nobody@').split('@')[0]}.example.invalid`, authToken: `key-${who(options)}`, expiresAt: '2030-01-01' }); });
  const cloudClientFactory = options => { const client = cloud.clientFactory(options); return { ...client, batch: async list => { if (hold) await hold; return client.batch(list); } }; };
  const first = await desk(server, undefined, { cloudClientFactory }), post = (one, name, data = {}) => one.page(`/api/auth/${name}`, { method: 'POST', data });
  await first.door('code', { email: TOM, otp: MAIL_CODE }); await post(first, 'create', { passphrase }); for (let i = 0; i < 60 && first.app.store.cloud.state !== 'connected'; i++) await nap(100); assert.equal(first.app.store.cloud.state, 'connected'); await first.app.close();
  const second = await desk(server, undefined, { cloudClientFactory }); let open = () => {};
  try {
    const url = way === 'a code by mail' ? '' : (await post(second, 'account-start', { provider: 'google' })).body.url; if (url) void post(second, 'account-finish');
    assert.equal((await second.door('code', { email: TOM, otp: MAIL_CODE })).body.workspace, 'backup'); hold = new Promise(resolve => { open = resolve; }); const restore = post(second, 'cloud', { passphrase, account: '1' }); await nap(1200);
    if (url) { await server.browser(url, LINA); await nap(300); await post(second, 'account-finish'); } else await second.door('code', { email: LINA, otp: MAIL_CODE });
    open(); hold = null; assert.equal((await restore).body.current.email, TOM); const { account, connection } = second.app.store.cloud;
    assert.deepEqual([account.saved.user.email, account.saved.url, connection.url], [TOM, 'libsql://tom.example.invalid', 'libsql://tom.example.invalid']); await nap(300); sent.length = 0; await account.putFile('desk/a.txt', Buffer.from('a')).catch(() => {}); assert.equal(sent.includes(LINA), false, 'nothing of his goes to her');
  } finally { open(); await second.app.close(); }
});

for (const [way, kind] of [['comes from the cloud', 'cloud'], ['is made here', 'create']]) test(`a desk that ${way} and opens late leaves the desk another window opened meanwhile alone`, async () => {
  const server = fakeDoor(), cloud = fakeTurso(), TOM = 'tom@example.com', json = data => ({ ok: true, status: 200, json: async () => data }); let hold = null, open = () => {}; const held = () => { hold = new Promise(resolve => { open = resolve; }); }, go = () => { open(); hold = null; };
  server.person(TOM, { name: 'Tom' }).sync = kind === 'cloud'; server.person(LINA);
  between(server, url => url.endsWith('/v1/sync/database') ? json({ url: 'libsql://tom.example.invalid', authToken: 'key', expiresAt: '2030-01-01' }) : url.includes('/v1/files') && json({ files: [] }));
  const cloudClientFactory = options => { const client = cloud.clientFactory(options); return { ...client, batch: async list => { if (hold) await hold; return client.batch(list); } }; };
  if (kind === 'cloud') { const first = await desk(server, undefined, { cloudClientFactory }); await first.door('code', { email: TOM, otp: MAIL_CODE }); await first.page('/api/auth/create', { method: 'POST', data: { passphrase } }); for (let i = 0; i < 60 && first.app.store.cloud.state !== 'connected'; i++) await nap(100); assert.equal(first.app.store.cloud.state, 'connected'); await first.app.close(); }
  const { app, page, door } = await desk(server, undefined, { cloudClientFactory }), other = browser(app), remember = app.accounts.remember.bind(app.accounts); app.accounts.remember = async (...asked) => { if (hold) await hold; return remember(...asked); };
  try {
    await door('code', { email: TOM, otp: MAIL_CODE }); held(); const late = page(`/api/auth/${kind}`, { method: 'POST', data: { passphrase, staySignedIn: kind === 'create', ...(kind === 'cloud' ? { account: '1' } : {}) } }); await nap(1200);
    await other('/api/auth/door/code', { method: 'POST', data: { email: LINA, otp: MAIL_CODE } }); assert.equal((await other('/api/auth/create', { method: 'POST', data: { passphrase } })).body.current.email, LINA);
    go(); const { status, body } = await late; assert.deepEqual([status, body.code, body.current], [409, 'signed_out', undefined]); assert.equal((await page('/api/auth')).body.current || null, null, 'his window is not let into her desk');
    assert.equal((await other('/api/auth')).body.current.email, LINA); assert.equal(app.store.cloud.account.saved?.user.email, LINA, 'her desk keeps her sign-in');
  } finally { go(); await app.close(); }
});
