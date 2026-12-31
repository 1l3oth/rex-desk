import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Store } from '../src/store.js';
import { TursoSync } from '../src/turso.js';
import { accountSignIn, AccountLink } from '../src/rexdesk-account.js';
import { existsSync } from 'node:fs';
import { temporary } from './helpers.js';
import { until } from './locked-desk.js';
import { accountApp, browser, fakeTurso as fakeCloud } from './fake-cloud.js';

const passphrase = 'correct horse battery';
const API = 'https://accounts.test';

function fakeAccounts() {
  const service = { calls: [], codes: new Map(), sessions: new Set(), keys: 0, signedOut: false, url: 'libsql://rd-test-person.example.invalid' };
  service.files = new Map();
  const reply = (status, data) => ({ status, ok: status >= 200 && status < 300, json: async () => data });
  service.fetcher = async (url, options = {}) => {
    const route = `${options.method || 'GET'} ${String(url).replace(API, '')}`, token = (options.headers?.authorization || '').replace(/^Bearer /, '');
    service.calls.push(route);
    if (route === 'POST /desktop/exchange') {
      const { code, verifier } = JSON.parse(options.body), challenge = service.codes.get(code);
      service.codes.delete(code);
      if (!challenge || createHash('sha256').update(verifier).digest('base64url') !== challenge) return reply(400, { error: { code: 'bad_code', message: 'This sign-in code is wrong or too old. Start the sign-in again.' } });
      const made = `session-${service.sessions.size + 1}`; service.sessions.add(made);
      return reply(200, { token: made, expiresAt: new Date(Date.now() + 60 * 86400000).toISOString(), user: service.user || { id: 'u1', email: 'person@example.com', name: 'Test Person', image: null } });
    }
    if (route === 'GET /health') { if (service.down) throw new TypeError('fetch failed'); return reply(200, { ok: true }); }
    if (!service.sessions.has(token)) return reply(401, { error: { code: 'signed_out', message: 'Your sign-in ended. Sign in to Rex Desk again.' } });
    if (route === 'GET /v1/me') return reply(200, { user: { id: 'u1', email: 'person@example.com' }, plan: service.needsPlan ? 'free' : 'pro', sync: { on: service.keys > 0 }, ...(service.needsPlan === undefined ? {} : { space: { paid: !service.needsPlan } }) });
    if (route === 'POST /v1/sync/database' && service.needsPlan) return reply(402, { error: { code: 'needs_plan', message: 'Cloud backup needs a plan.' } });
    if (route === 'POST /v1/sync/database') { service.keys += 1; return reply(200, { url: service.url, authToken: `database-key-${service.keys}`, expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(), database: 'rd-test-person', created: service.keys === 1 }); }
    if (route === 'POST /v1/survey') { if (service.surveyDown) return reply(500, { error: { code: 'down', message: 'Down.' } }); (service.surveys ||= []).push(JSON.parse(options.body)); return reply(200, { saved: true }); }
    if (route === 'DELETE /v1/session') { service.sessions.delete(token); return reply(200, { ok: true }); }
    if (route === 'POST /v1/study/handoff') return reply(200, { code: 'one-time-code', expiresIn: 60 });
    if (route === 'POST /v1/ai/connection') { (service.told ||= []).push([token, JSON.parse(options.body).state]); return reply(200, { ok: true }); }
    const file = route.match(/^(GET|PUT|DELETE) \/v1\/files(?:\/(.+?))?(?:\?.*)?$/);
    if (file) {
      const [, method, name] = file, key = name ? name.split('/').map(decodeURIComponent).join('/') : '';
      if (method === 'GET' && !key) return reply(200, { files: [...service.files].map(([path, bytes]) => ({ path, size: bytes.length })), cursor: null });
      if (method === 'PUT') { service.files.set(key, Buffer.from(options.body)); return reply(200, { path: key }); }
      if (method === 'DELETE') { service.files.delete(key); return reply(200, { deleted: true }); }
      const bytes = service.files.get(key); if (!bytes) return reply(404, { error: { code: 'not_found', message: 'That file is not in your backup.' } });
      return { status: 200, ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
    }
    return reply(404, { error: { code: 'not_found', message: 'There is nothing at this address.' } });
  };
  service.browser = async opened => {
    const link = new URL(opened), code = `code-${service.codes.size + 1}-${Date.now()}`;
    service.codes.set(code, link.searchParams.get('challenge'));
    return fetch(`http://127.0.0.1:${link.searchParams.get('port')}/?${new URLSearchParams({ code, state: link.searchParams.get('state') })}`);
  };
  return service;
}
const fakeTurso = () => { const seen = []; return { ...fakeCloud(connection => seen.push(connection.authToken)), seen }; };

test('the Rex Desk sign-in comes back to this computer only, and its code is useless without the secret made here', async () => {
  const service = fakeAccounts();
  const signIn = await accountSignIn({ timeoutMs: 5000, base: API, fetcher: service.fetcher });
  const opened = new URL(signIn.url);
  assert.equal(opened.origin + opened.pathname, `${API}/desktop/start`);
  assert.match(opened.searchParams.get('challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.match(opened.searchParams.get('state'), /^[A-Za-z0-9_-]{16,128}$/);
  const port = opened.searchParams.get('port');
  assert.equal((await fetch(`http://127.0.0.1:${port}/?code=stolen&state=wrong`)).status, 400);
  assert.deepEqual(service.calls, []);
  const page = await service.browser(signIn.url);
  assert.match(await page.text(), /close this tab/);
  const session = await signIn.session;
  assert.equal(session.user.email, 'person@example.com'); assert.equal(session.token, 'session-1');
  assert.doesNotMatch(signIn.url, /session-1/);
});

test('one sign-in turns cloud backup on: the account service makes the database, and no key is ever shown', async () => {
  const service = fakeAccounts(), turso = fakeTurso();
  const app = await accountApp(temporary('account-on'), { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API });
  const person = browser(app);
  try {
    await person('/api/auth/create', { method: 'POST', data: { email: 'person@example.com', passphrase } });
    assert.equal((await person('/api/database/account-finish', { method: 'POST' })).status, 400, 'finish needs a started sign-in');
    const started = await person('/api/database/account-start', { method: 'POST' });
    assert.equal(started.status, 200);
    const [finished] = await Promise.all([person('/api/database/account-finish', { method: 'POST' }), service.browser(started.body.url)]);
    assert.equal(finished.status, 200);
    assert.equal(finished.body.configured, true); assert.equal(finished.body.url, service.url); assert.equal(finished.body.created, true);
    assert.equal(finished.body.account.email, 'person@example.com');
    assert.ok(turso.seen.includes('database-key-1'), 'the backup connects with the key the account service gave');
    const state = await person('/api/state');
    assert.equal(state.body.database.account.email, 'person@example.com');
    assert.doesNotMatch(JSON.stringify([started.body, finished.body, state.body]), /session-1|database-key-/, 'neither the sign-in nor a database key reaches the screen');

    const out = await person('/api/database/account-signout', { method: 'POST' });
    assert.equal(out.body.account, null); assert.equal(out.body.configured, true);
    assert.equal(service.sessions.size, 0);
  } finally { await app.close(); }
});

test('the backup of another account closes an open door for an outside AI, while the old sign-in still works', async () => {
  const service = fakeAccounts(), turso = fakeTurso(), cn = `cn_${'7'.repeat(24)}`;
  const app = await accountApp(temporary('account-other'), { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API });
  const person = browser(app), connect = async () => {
    const started = await person('/api/database/account-start', { method: 'POST' });
    return (await Promise.all([person('/api/database/account-finish', { method: 'POST' }), service.browser(started.body.url)]))[0].status;
  };
  try {
    await person('/api/auth/create', { method: 'POST', data: { email: 'person@example.com', passphrase } });
    assert.equal(await connect(), 200);
    const { outside } = app.desk;
    outside.store.put('outside-connection', cn, { id: cn, app: 'chatgpt', name: 'ChatGPT', state: 'door', why: '', agents: ['main'], rights: { ask: true, task: false, project: null }, confirmed: true, address: `https://mcp.rexdesk.dev/${cn}`, until: Date.now() + 60_000, createdAt: new Date().toISOString(), sealed: true });
    assert.equal(await connect(), 200);
    assert.equal(outside.get(cn).state, 'door', 'the same account keeps it');
    service.user = { id: 'u2', email: 'other@example.com', name: 'Other Person', image: null };
    assert.equal(await connect(), 200);
    assert.equal(outside.get(cn).state, 'off');
    assert.deepEqual(service.told, [['session-2', 'off']]);
  } finally { await app.close(); }
});

test('the welcome answers wait until the account service has them: answered before signing in, or while it fails, they go later', async () => {
  const service = fakeAccounts(), turso = fakeTurso();
  const app = await accountApp(temporary('survey'), { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API });
  const person = browser(app);
  try {
    await person('/api/auth/create', { method: 'POST', data: { email: 'person@example.com', passphrase } });
    assert.equal((await person('/api/survey', { method: 'POST', data: { age: '25 to 34', heard: ['tiktok', 'friend'], other: '' } })).status, 200);
    assert.equal(app.store.get('survey', 'main').sent, false);
    assert.ok(!service.calls.includes('POST /v1/survey'));
    service.surveyDown = true;
    const started = await person('/api/database/account-start', { method: 'POST' });
    await Promise.all([person('/api/database/account-finish', { method: 'POST' }), service.browser(started.body.url)]);
    for (let wait = 0; wait < 100 && !app.store.get('survey', 'main').tries; wait++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(app.store.get('survey', 'main').sent, false); assert.equal(app.store.get('survey', 'main').tries, 1);
    assert.match(app.store.get('survey', 'main').error, /500/);
    service.surveyDown = false;
    assert.equal(await app.sendSurvey(), true);
    assert.deepEqual(service.surveys, [{ age: '25 to 34', heard: ['tiktok', 'friend'], other: '', at: app.store.get('survey', 'main').at }]);
    assert.equal(app.store.get('survey', 'main').sent, true);
    assert.equal(await app.sendSurvey(), false); assert.equal(service.surveys.length, 1, 'sent once');
  } finally { await app.close(); }
});

test('a new computer finds the backup with the same Rex Desk sign-in, then opens it with the passphrase', async () => {
  const service = fakeAccounts(), turso = fakeTurso();
  const options = { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API };
  const first = await accountApp(temporary('account-first'), options), owner = browser(first);
  try {
    await owner('/api/auth/create', { method: 'POST', data: { email: 'person@example.com', passphrase } });
    const started = await owner('/api/database/account-start', { method: 'POST' });
    await Promise.all([owner('/api/database/account-finish', { method: 'POST' }), service.browser(started.body.url)]);
    await owner('/api/database/sync', { method: 'POST' });
    const { writeFileSync: write, mkdirSync: make } = await import('node:fs');
    const uploads = first.store.media('uploads'); make(uploads, { recursive: true }); write(path.join(uploads, 'pic.png'), 'the picture');
    await first.store.cloud.files.run();
    const sent = [...service.files.keys()].find(key => key.endsWith('/data/uploads/pic.png'));
    assert.ok(sent, 'the picture is in the account folder'); assert.ok(!service.files.get(sent).includes('the picture'), 'only encrypted bytes leave this computer');
    assert.equal(turso.remote.prepare('SELECT COUNT(*) n FROM rex_files').get().n, 0, 'the cloud database holds no files');
  } finally { await first.close(); }

  const second = await accountApp(temporary('account-second'), options), visitor = browser(second);
  try {
    assert.equal((await visitor('/api/auth/cloud', { method: 'POST', data: { account: '1', email: 'person@example.com', passphrase } })).status, 400, 'the account sign-in comes first');
    const started = await visitor('/api/auth/account-start', { method: 'POST', data: {} });
    const [found] = await Promise.all([visitor('/api/auth/account-finish', { method: 'POST', data: {} }), service.browser(started.body.url)]);
    assert.deepEqual(found.body, { found: true, email: 'person@example.com' });
    assert.notEqual((await visitor('/api/auth/cloud', { method: 'POST', data: { account: '1', email: 'person@example.com', passphrase: 'not the passphrase' } })).status, 200);
    const restarted = await visitor('/api/auth/account-start', { method: 'POST', data: {} });
    await Promise.all([visitor('/api/auth/account-finish', { method: 'POST', data: {} }), service.browser(restarted.body.url)]);
    const opened = await visitor('/api/auth/cloud', { method: 'POST', data: { account: '1', email: 'person@example.com', passphrase } });
    assert.equal(opened.status, 200); assert.equal(opened.body.current.email, 'person@example.com');
    const state = await visitor('/api/state');
    assert.equal(state.body.database.configured, true); assert.equal(state.body.database.url, service.url);
    assert.equal(state.body.database.account.email, 'person@example.com', 'the new computer keeps the sign-in, so it can renew its key');
    const { readFileSync: read, existsSync: exists } = await import('node:fs'), picture = path.join(second.store.media('uploads'), 'pic.png');
    for (let tries = 0; tries < 100 && !exists(picture); tries++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(read(picture, 'utf8'), 'the picture', 'the picture comes back from the account folder');
  } finally { await second.close(); }
});

test('the database key is renewed before it runs out, and a sign-in that ended says so instead of failing quietly', async () => {
  const service = fakeAccounts(), turso = fakeTurso();
  const store = new Store(temporary('account-renew'));
  store.cloud = new TursoSync(store, { clientFactory: turso.clientFactory, retryMs: 3600000, accountFetcher: service.fetcher, accountApi: API });
  try {
    service.sessions.add('session-kept');
    const soon = new Date(Date.now() + 2 * 86400000).toISOString(), later = new Date(Date.now() + 25 * 86400000).toISOString();
    await store.cloud.connect({ url: service.url, authToken: 'old-key' });
    store.cloud.account.save({ token: 'session-kept', expiresAt: later, user: { email: 'person@example.com' } }, { url: service.url, expiresAt: later });
    await store.cloud.open();
    assert.equal(service.keys, 0); assert.equal(store.cloud.connection.authToken, 'old-key');
    store.cloud.account.save({ token: 'session-kept', expiresAt: later, user: { email: 'person@example.com' } }, { url: service.url, expiresAt: soon });
    await store.cloud.open();
    assert.equal(service.keys, 1); assert.equal(store.cloud.connection.authToken, 'database-key-1');
    assert.equal(turso.seen.at(-1), 'database-key-1');
    assert.ok(new Date(store.cloud.status().account.keyExpiresAt).getTime() > Date.now() + 20 * 86400000);
    await store.cloud.connect({ url: 'libsql://someone-elses.example.invalid', authToken: 'their-own-key' });
    store.cloud.account.saved.keyExpiresAt = soon; store.cloud.account.lastTry = 0;
    await store.cloud.open(); await store.cloud.renewKey();
    assert.equal(service.keys, 1); assert.equal(store.cloud.connection.authToken, 'their-own-key');

    await store.cloud.connect({ url: service.url, authToken: 'database-key-1' });
    service.sessions.clear(); store.cloud.account.saved.keyExpiresAt = soon; store.cloud.account.lastTry = 0;
    await store.cloud.open();
    assert.equal(store.cloud.status().account, null);
    assert.match(store.cloud.status().accountNote, /sign-in ended/);
  } finally { await store.cloud.close(); store.close(); }
});

test('a key that is asked for anew is in use afterwards, also when somebody opens the copy meanwhile', async t => {
  const service = fakeAccounts(), turso = fakeTurso(), store = new Store(temporary('account-anew')), later = new Date(Date.now() + 25 * 86400000).toISOString(); let slow = null; t.after(async () => { await store.cloud.close(); store.close(); });
  store.cloud = new TursoSync(store, { clientFactory: connection => { const client = turso.clientFactory(connection), { batch } = client; return { ...client, async batch(...given) { await slow; return batch(...given); } }; }, retryMs: 3600000, accountFetcher: service.fetcher, accountApi: API }); const { cloud } = store;
  service.sessions.add('session-kept'); cloud.account.save({ token: 'session-kept', expiresAt: later, user: { email: 'person@example.com' } }, { url: service.url, expiresAt: later }); await cloud.connect({ url: service.url, authToken: 'old-key' });
  cloud.account.fetcher = async (url, options) => { if (url.endsWith('/v1/sync/database')) { slow = new Promise(resolve => { setTimeout(resolve, 300); }); void cloud.open(); } return service.fetcher(url, options); };
  await cloud.renewKey(); turso.seen.length = 0; store.put('task', 't-1', { id: 't-1', title: 'x' }); await cloud.flush(); assert.deepEqual([service.keys, [...new Set(turso.seen)]], [1, ['database-key-1']]);
});

test('somebody signs in while the copy is just being opened with the key from before: it goes on at once', async t => {
  const service = fakeAccounts(), turso = fakeCloud(({ authToken }) => { if (authToken === ended) throw new Error('SERVER_ERROR: Server returned HTTP status 401'); }), store = new Store(temporary('account-meanwhile')), user = { id: 'u-1', email: 'person@example.com' }; let ended = '', slow = null; t.after(async () => { await store.cloud.close(); store.close(); });
  store.cloud = new TursoSync(store, { clientFactory: connection => { const client = turso.clientFactory(connection), { batch } = client; return { ...client, async batch(...given) { await slow; return batch(...given); } }; }, retryMs: 3600000, accountFetcher: service.fetcher, accountApi: API }); const { cloud } = store;
  service.sessions.add('session-kept');
  cloud.account.save({ token: 'session-kept', user }, { url: service.url, expiresAt: new Date(Date.now() + 25 * 86400000).toISOString() }); await cloud.connect({ url: service.url, authToken: 'old-key' }); assert.equal(cloud.state, 'connected');
  cloud.account.clear(); ended = 'old-key'; cloud.ready = false; slow = new Promise(resolve => { setTimeout(resolve, 300); }); void cloud.open(); service.sessions.add('session-2'); cloud.account.save({ token: 'session-2', user }, {});
  await cloud.goOn({ url: service.url, authToken: 'key-of-the-sign-in', at: Date.now() }); assert.deepEqual([cloud.state, cloud.connection.authToken, service.keys], ['connected', 'key-of-the-sign-in', 0]);
});

test('two devices are signed out shortly after each other: the copy is open again seconds after each', async t => {
  const service = fakeAccounts(); let ended = -1;
  const turso = fakeCloud(({ authToken }) => { if (Number(authToken.split('-').at(-1)) <= ended) throw new Error('SERVER_ERROR: Server returned HTTP status 401'); });
  const store = new Store(temporary('account-ended')), later = new Date(Date.now() + 25 * 86400000).toISOString(); t.after(async () => { await store.cloud.close(); store.close(); });
  store.cloud = new TursoSync(store, { clientFactory: turso.clientFactory, retryMs: 3600000, accountFetcher: service.fetcher, accountApi: API }); const { cloud } = store;
  service.sessions.add('session-kept'); cloud.account.save({ token: 'session-kept', expiresAt: later, user: { email: 'person@example.com' } }, { url: service.url, expiresAt: later });
  await cloud.connect({ url: service.url, authToken: 'database-key-0' }); assert.equal(cloud.state, 'connected');
  for (const round of [1, 2, 3]) {
    ended = service.keys; cloud.account.lastTry -= 6000; store.put('task', `t-${round}`, { id: `t-${round}`, title: 'Written while the key ends' }); await cloud.flush();
    await until(() => service.keys === round && cloud.state === 'connected', `a new key by itself in round ${round}`); assert.equal(cloud.status().pending, 0);
  }
  // A new key that never works is not asked for again and again.
  ended = Infinity; cloud.account.lastTry -= 6000; store.put('task', 't-4', { id: 't-4', title: 'x' }); await cloud.flush(); await until(() => service.keys === 4 && cloud.state === 'offline', 'the fourth key is refused too');
  cloud.account.lastTry -= 60000; await cloud.retry(); assert.equal(service.keys, 4); cloud.account.lastTry -= 600000; await cloud.retry(); assert.equal(service.keys, 5);
});

async function frontDoor(visitor, service) {
  const started = await visitor('/api/auth/account-start', { method: 'POST', data: {} });
  const [found] = await Promise.all([visitor('/api/auth/account-finish', { method: 'POST', data: {} }), service.browser(started.body.url)]);
  return found.body;
}

test('the app opens only after a Rex Desk sign-in: a new person sets a passphrase, and no cloud database is made by signing in', async () => {
  const service = fakeAccounts(), turso = fakeTurso();
  const app = await accountApp(temporary('door-new'), { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API, requireAccount: true });
  const person = browser(app);
  try {
    assert.equal((await person('/api/auth')).body.requireAccount, true);
    const blocked = await person('/api/auth/create', { method: 'POST', data: { email: 'someone@example.com', passphrase } });
    assert.equal(blocked.status, 400); assert.match(blocked.body.error, /Sign in with Rex Desk first/);
    const found = await frontDoor(person, service);
    assert.equal(found.email, 'person@example.com'); assert.equal(found.workspace, 'new'); assert.equal(found.found, false);
    assert.equal(service.keys, 0, 'signing in did not make a cloud database');
    assert.equal((await person('/api/auth')).body.account.workspace, 'new', 'a reload keeps the signed-in step');
    const opened = await person('/api/auth/create', { method: 'POST', data: { email: 'other@example.com', passphrase } });
    assert.equal(opened.status, 200); assert.equal(opened.body.current.email, 'person@example.com');
    const start = await person('/api/database/account-start', { method: 'POST' });
    assert.equal(start.body.url, '');
    const on = await person('/api/database/account-finish', { method: 'POST' });
    assert.equal(on.status, 200); assert.equal(on.body.configured, true); assert.equal(on.body.account.email, 'person@example.com');
  } finally { await app.close(); }
});

test('a person with a workspace here comes back with the passphrase while the Rex Desk sign-in in it still stands; offline too', async () => {
  const service = fakeAccounts(), turso = fakeTurso(), root = temporary('door-here');
  const options = { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API, requireAccount: true };
  let app = await accountApp(root, options), person = browser(app);
  try {
    await frontDoor(person, service);
    await person('/api/auth/create', { method: 'POST', data: { passphrase } });
    await person('/api/auth/logout', { method: 'POST' });
    const standing = [...service.sessions]; service.sessions.clear();
    for (const offline of [undefined, '1']) assert.equal((await person('/api/auth/login', { method: 'POST', data: { email: 'person@example.com', passphrase, offline } })).status, 401, 'the passphrase alone does not open it once that sign-in was ended, nor by claiming to be offline');
    for (const token of standing) service.sessions.add(token);
    assert.equal((await person('/api/auth/login', { method: 'POST', data: { email: 'person@example.com', passphrase } })).status, 200, 'while it stands the passphrase is enough');
    await person('/api/auth/logout', { method: 'POST' });
    const found = await frontDoor(person, service);
    assert.equal(found.workspace, 'here');
    assert.notEqual((await person('/api/auth/login', { method: 'POST', data: { passphrase: 'not the passphrase' } })).status, 200);
    const opened = await person('/api/auth/login', { method: 'POST', data: { passphrase } });
    assert.equal(opened.status, 200); assert.equal(opened.body.current.email, 'person@example.com');
    await person('/api/auth/logout', { method: 'POST' });
    service.down = true;
    const offline = await person('/api/auth/login', { method: 'POST', data: { email: 'person@example.com', passphrase, offline: '1' } });
    assert.equal(offline.status, 200, 'with no account service, a workspace already here still opens');
  } finally { await app.close(); }
});

test('on a new computer the Rex Desk sign-in finds the backup, and its passphrase restores it', async () => {
  const service = fakeAccounts(), turso = fakeTurso();
  const options = { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API, requireAccount: true };
  const first = await accountApp(temporary('door-first'), options), owner = browser(first);
  try {
    await frontDoor(owner, service);
    await owner('/api/auth/create', { method: 'POST', data: { passphrase } });
    await owner('/api/database/account-start', { method: 'POST' });
    await owner('/api/database/account-finish', { method: 'POST' });
    await owner('/api/database/sync', { method: 'POST' });
  } finally { await first.close(); }
  const second = await accountApp(temporary('door-second'), options), visitor = browser(second);
  try {
    const found = await frontDoor(visitor, service);
    assert.equal(found.workspace, 'backup'); assert.equal(found.found, true);
    const opened = await visitor('/api/auth/cloud', { method: 'POST', data: { account: '1', passphrase } });
    assert.equal(opened.status, 200); assert.equal(opened.body.current.email, 'person@example.com');
    assert.equal((await visitor('/api/state')).body.database.account.email, 'person@example.com');
  } finally { await second.close(); }
});

test('a sign-in picture still downloading when the person logs out is thrown away, so it never rewrites the cache for a signed-out account', async () => {
  const dir = temporary('avatar-logout');
  const store = { directory: dir, encrypt: text => text, decrypt: text => text };
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  let release; const gate = new Promise(resolve => { release = resolve; });
  const fetcher = async () => { await gate; return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => pngBytes.buffer.slice(0) }; };
  const link = new AccountLink(store, { fetcher });
  link.saved = { token: 't', user: { id: 'u1', image: 'https://pics.test/u1.png' } };

  const download = link.refreshAvatar();
  link.clearAvatar();
  release();
  await download;
  assert.equal(link.avatar, '', 'the in-memory picture stays empty after logout');
  assert.equal(existsSync(link.avatarFile), false, 'the finished download wrote nothing to the cache');

  const ok = new AccountLink(store, { fetcher: async () => ({ ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => pngBytes.buffer.slice(0) }) });
  ok.saved = { token: 't', user: { id: 'u1', image: 'https://pics.test/u1.png' } };
  await ok.refreshAvatar();
  assert.match(ok.avatar, /^data:image\/png;base64,/, 'a download that finishes while signed in is cached');
  assert.equal(existsSync(ok.avatarFile), true);
});

test('the sign-in screen can go straight to Google or GitHub; anything else gets the account page', async () => {
  const { accountSignIn: start } = await import('../src/rexdesk-account.js');
  for (const [provider, expected] of [['google', 'google'], ['github', 'github'], ['', null], ['evil', null]]) {
    const signIn = await start({ timeoutMs: 2000, base: 'https://api.example', provider });
    assert.equal(new URL(signIn.url).searchParams.get('provider'), expected, provider || '(email)');
    signIn.cancel();
  }
});

test('a plan the owner grants in the admin is noticed by a signed-in desk, which joins the cloud without signing in again', async () => {
  const service = fakeAccounts(), turso = fakeTurso(); service.needsPlan = true;
  const app = await accountApp(temporary('granted'), { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API, requireAccount: true });
  const person = browser(app);
  const until = async predicate => { for (let attempt = 0; attempt < 200; attempt++) { if (await predicate()) return true; await new Promise(resolve => setTimeout(resolve, 25)); } return false; };
  try {
    await frontDoor(person, service);
    assert.equal((await person('/api/auth/create', { method: 'POST', data: { email: 'person@example.com', passphrase } })).status, 200);
    await until(() => app.store.get('meta', 'account-join')?.state === 'no-plan');
    assert.equal(app.store.get('meta', 'account-join')?.state, 'no-plan'); assert.equal(service.keys, 0);
    assert.equal((await person('/api/billing')).body.space.paid, false);
    assert.equal(service.keys, 0);
    service.needsPlan = false;
    await person('/api/billing/portal', { method: 'POST' }).catch(() => {});
    assert.equal((await person('/api/billing')).body.space.paid, true);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(app.store.cloud.enabled, false, 'opening Backup did not turn cloud backup on');
    assert.equal(service.keys, 0);
    await app.checkPlan();
    assert.ok(await until(() => app.store.cloud.enabled), 'the desk joined the cloud by itself');
    assert.equal(service.keys, 1); assert.ok(turso.seen.includes('database-key-1'));
    // Written once the first upload is through, a moment after the backup is on.
    await until(() => app.store.get('meta', 'account-join')?.state === 'joined');
    assert.equal(app.store.get('meta', 'account-join')?.state, 'joined');
    assert.ok(service.sessions.size === 1, 'no second sign-in was needed');
  } finally { await app.close(); }
});

test('cloud backup that was stopped stays stopped, also after a restart, a new sign-in and a payment, until the person turns it on', async () => {
  const service = fakeAccounts(), turso = fakeTurso(), root = temporary('stays-stopped'), connects = []; service.needsPlan = false;
  const accountFetcher = async (url, options = {}) => (String(url).endsWith('/v1/billing/checkout') ? { status: 200, ok: true, json: async () => ({ url: 'https://pay.test/' }) } : service.fetcher(url, options));
  const cloudClientFactory = connection => { connects.push(connection.authToken); return turso.clientFactory(connection); };
  const start = () => accountApp(root, { cloudClientFactory, accountFetcher, accountApi: API, requireAccount: true });
  let app = await start(), person = browser(app), quiet;
  const post = (address, data = {}) => person(address, { method: 'POST', data });
  const still = async why => { await new Promise(resolve => setTimeout(resolve, 400)); assert.equal(app.store.cloud.enabled, false, why); assert.equal(app.store.cloud.status().pending, 0, why); assert.equal(service.keys, quiet.keys, why); assert.equal(connects.length, quiet.connects, why); };
  try {
    await frontDoor(person, service); assert.equal((await post('/api/auth/create', { passphrase })).status, 200);
    await until(() => app.store.get('meta', 'account-join')?.state === 'joined', 'the new desk is in the cloud');
    assert.equal((await post('/api/database/disconnect')).status, 200); quiet = { keys: service.keys, connects: connects.length };
    assert.equal(await app.checkPlan(), false); await still('the hourly look at the plan');
    await post('/api/lock/password', { passphrase }); await post('/api/lock/setup'); await still('the page of the lock');

    await app.close(); app = await start(); person = browser(app);
    await frontDoor(person, service); quiet.keys = service.keys; quiet.connects = connects.length;
    assert.equal((await post('/api/auth/login', { passphrase })).status, 200); await still('a restart and a sign-in');
    assert.equal(await app.checkPlan(), false); await still('the hourly look after a restart');

    await post('/api/auth/logout'); await frontDoor(person, service); quiet.keys = service.keys;
    assert.equal((await post('/api/auth/cloud', { account: '1', passphrase })).status, 200); quiet.connects += 1; // the look for the desk in the copy
    await still('signing in with the desk of the copy'); assert.equal(app.store.cloud.account.saved.url || '', '');

    assert.equal((await post('/api/billing/checkout', { offer: 'month' })).status, 200);
    const paid = () => app.store.db.prepare("SELECT 1 FROM events WHERE kind='billing-paid'").get(); // looked for every 5 s
    for (let tries = 0; !paid() && tries < 200; tries++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(paid(), 'the payment was seen'); await still('a payment');

    const { url } = (await post('/api/database/account-start')).body; if (url) await service.browser(url);
    const on = await post('/api/database/account-finish'); assert.equal(on.status, 200); assert.equal(on.body.state, 'connected'); assert.equal(existsSync(app.store.cloud.stopFile), false);
    await app.close(); app = await start(); person = browser(app);
    await post('/api/auth/login', { email: 'person@example.com', passphrase }); assert.equal(app.store.cloud.enabled, true, 'turned on again, it stays on');
  } finally { await app.close(); }
});

test('a picture and a 10 MB recording an agent shared on one computer open on the other, both running at once; a missing one says so plainly (L44)', async () => {
  const service = fakeAccounts(), turso = fakeTurso();
  const options = { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API };
  const { writeFileSync: write, mkdirSync: make, existsSync: exists, statSync: stat, readFileSync: read } = await import('node:fs');
  const home = await accountApp(temporary('l44-home'), options), owner = browser(home);
  let work = null;
  try {
    await owner('/api/auth/create', { method: 'POST', data: { email: 'person@example.com', passphrase } });
    const started = await owner('/api/database/account-start', { method: 'POST' });
    await Promise.all([owner('/api/database/account-finish', { method: 'POST' }), service.browser(started.body.url)]);
    await owner('/api/database/sync', { method: 'POST' });
    work = await accountApp(temporary('l44-work'), options); const visitor = browser(work);
    const begin = await visitor('/api/auth/account-start', { method: 'POST', data: {} });
    await Promise.all([visitor('/api/auth/account-finish', { method: 'POST', data: {} }), service.browser(begin.body.url)]);
    assert.equal((await visitor('/api/auth/cloud', { method: 'POST', data: { account: '1', email: 'person@example.com', passphrase } })).status, 200);
    await work.store.cloud.files.run();
    const run = 'run-l44', made = path.join(home.store.media('artifacts'), run); make(made, { recursive: true });
    const video = Buffer.alloc(10 * 1024 * 1024, 7); write(path.join(made, '1-recording.webm'), video); write(path.join(made, '2-shot.png'), 'a picture');
    await home.store.cloud.files.run();
    assert.ok([...service.files.keys()].some(key => key.endsWith(`/data/artifacts/${run}/1-recording.webm`)), 'the 10 MB recording went to the cloud');
    const there = name => path.join(work.store.media('artifacts'), run, name);
    assert.equal(exists(there('1-recording.webm')), false);
    const opened = await visitor(`/api/files/open?path=${encodeURIComponent(there('1-recording.webm'))}`);
    assert.equal(opened.status, 200, JSON.stringify(opened.body)); assert.equal(opened.body.kind, 'video'); assert.equal(opened.body.size, video.length);
    assert.equal(stat(there('1-recording.webm')).size, video.length);
    const shot = await visitor(`/api/files/open?path=${encodeURIComponent(there('2-shot.png'))}`);
    assert.equal(shot.status, 200); assert.equal(read(there('2-shot.png'), 'utf8'), 'a picture');
    const gone = await visitor(`/api/files/open?path=${encodeURIComponent(there('3-never-uploaded.webm'))}`);
    assert.notEqual(gone.status, 200); assert.match(gone.body.error, /^3-never-uploaded\.webm was made on your other computer and could not be fetched/);
  } finally { await home.close(); await work?.close(); }
});

test('with no address passed in, the welcome answers go to the built-in account service', async () => {
  const sent = [];
  const app = await accountApp(temporary('survey-built-in'), { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: async (url, options) => { sent.push(`${options?.method || 'GET'} ${url}`); return new Response('{}', { status: 200 }); } });
  try {
    const person = browser(app);
    await person('/api/auth/create', { method: 'POST', data: { email: 'person@example.com', passphrase } });
    app.store.cloud.account.save({ token: 'key', user: { id: 'u1', email: 'person@example.com' } }, {});
    app.store.put('survey', 'main', { age: '25 to 34', heard: [], other: '', at: 'then', sent: false, tries: 40, error: 'ACCOUNT_API is not defined' });
    assert.equal(await app.sendSurvey(), true, app.store.get('survey', 'main').error);
    assert.ok(sent.includes('POST https://api.rexdesk.dev/v1/survey'), sent.join(', '));
  } finally { await app.close(); }
});

test('an account service that never answers does not hold up the app while a welcome answer waits', async () => {
  let release; const held = new Promise(resolve => { release = resolve; });
  const app = await accountApp(temporary('survey-offline'), { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: () => held });
  try {
    const person = browser(app);
    await person('/api/auth/create', { method: 'POST', data: { email: 'person@example.com', passphrase } });
    app.store.cloud.account.save({ token: 'key', user: { id: 'u1', email: 'person@example.com' } }, {});
    const began = Date.now();
    assert.equal((await person('/api/survey', { method: 'POST', data: { age: '25 to 34', heard: [], other: '' } })).status, 200);
    assert.equal((await person('/api/state')).status, 200);
    assert.ok(Date.now() - began < 5000, `answered in ${Date.now() - began} ms`);
  } finally { release(new Response('{}', { status: 503 })); await new Promise(resolve => setTimeout(resolve, 100)); await app.close(); }
});

test('Learn Rex Desk opens the courses with a one-time code, never the account token, and only that site may show inside the app', async () => {
  const service = fakeAccounts(), app = await accountApp(temporary('study'), { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: service.fetcher, accountApi: API, requireAccount: true });
  const person = browser(app);
  try {
    assert.equal((await person('/api/study', { method: 'POST', data: {} })).status, 401, 'nobody signed in gets no code');
    assert.equal(service.calls.includes('POST /v1/study/handoff'), false);
    await frontDoor(person, service);
    assert.equal((await person('/api/auth/create', { method: 'POST', data: { email: 'person@example.com', passphrase } })).status, 200);
    const opened = new URL((await person('/api/study', { method: 'POST', data: { lang: 'ko', theme: 'light' } })).body.url);
    assert.equal(opened.origin + opened.pathname, 'https://rexdesk.app/study');
    assert.deepEqual(Object.fromEntries(opened.searchParams), { embed: '1', lang: 'ko', theme: 'light', code: 'one-time-code' });
    for (const token of service.sessions) assert.equal(opened.href.includes(token), false, 'the sign-in itself is never in the address');
    const odd = new URL((await person('/api/study', { method: 'POST', data: { lang: 'xx&code=evil', theme: 'pink' } })).body.url);
    assert.deepEqual([odd.searchParams.get('lang'), odd.searchParams.get('theme'), odd.searchParams.getAll('code')], ['en', 'dark', ['one-time-code']]);
    const policy = (await fetch(`${app.address}/`)).headers.get('content-security-policy');
    assert.match(policy, /frame-src 'self' https:\/\/rexdesk\.app;/);
  } finally { await app.close(); }
  // A desk that is not signed in to a Rex Desk account says so with 409 (the guide shows its own Sign in), never 401, which would sign the browser out.
  const local = await accountApp(temporary('study-local'), { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: service.fetcher, accountApi: API });
  try {
    const someone = browser(local);
    await someone('/api/auth/create', { method: 'POST', data: { email: 'local@example.com', passphrase } });
    const answer = await someone('/api/study', { method: 'POST', data: {} });
    assert.deepEqual([answer.status, answer.body.signedOut], [409, true]);
  } finally { await local.close(); }
});
