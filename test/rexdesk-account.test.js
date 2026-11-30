import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { Store } from '../src/store.js';
import { TursoSync } from '../src/turso.js';
import { accountSignIn, AccountLink } from '../src/rexdesk-account.js';
import { existsSync } from 'node:fs';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const passphrase = 'correct horse battery';
const API = 'https://accounts.test';

// A stand-in for the Rex Desk account service: one person, one database, a new key on every ask.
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
      return reply(200, { token: made, expiresAt: new Date(Date.now() + 60 * 86400000).toISOString(), user: { id: 'u1', email: 'person@example.com', name: 'Test Person', image: null } });
    }
    if (route === 'GET /health') { if (service.down) throw new TypeError('fetch failed'); return reply(200, { ok: true }); }
    if (!service.sessions.has(token)) return reply(401, { error: { code: 'signed_out', message: 'Your sign-in ended. Sign in to Rex Desk again.' } });
    if (route === 'GET /v1/me') return reply(200, { user: { id: 'u1', email: 'person@example.com' }, plan: service.needsPlan ? 'free' : 'pro', sync: { on: service.keys > 0 }, ...(service.needsPlan === undefined ? {} : { space: { paid: !service.needsPlan } }) });
    if (route === 'POST /v1/sync/database' && service.needsPlan) return reply(402, { error: { code: 'needs_plan', message: 'Cloud backup needs a plan.' } });
    if (route === 'POST /v1/sync/database') { service.keys += 1; return reply(200, { url: service.url, authToken: `database-key-${service.keys}`, expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(), database: 'rd-test-person', created: service.keys === 1 }); }
    if (route === 'POST /v1/survey') { if (service.surveyDown) return reply(500, { error: { code: 'down', message: 'Down.' } }); (service.surveys ||= []).push(JSON.parse(options.body)); return reply(200, { saved: true }); }
    if (route === 'DELETE /v1/session') { service.sessions.delete(token); return reply(200, { ok: true }); }
    // The account's private file folder.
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
  // What the browser does: the person signs in on the service's page, and it sends them back to this computer with a code.
  service.browser = async opened => {
    const link = new URL(opened), code = `code-${service.codes.size + 1}-${Date.now()}`;
    service.codes.set(code, link.searchParams.get('challenge'));
    return fetch(`http://127.0.0.1:${link.searchParams.get('port')}/?${new URLSearchParams({ code, state: link.searchParams.get('state') })}`);
  };
  return service;
}
function fakeTurso() {
  const remote = new DatabaseSync(':memory:'), seen = [];
  const clientFactory = connection => ({
    async batch(statements) {
      seen.push(connection.authToken); remote.exec('BEGIN');
      try { for (const statement of statements) typeof statement === 'string' ? remote.exec(statement) : remote.prepare(statement.sql).run(...statement.args); remote.exec('COMMIT'); }
      catch (error) { remote.exec('ROLLBACK'); throw error; }
    },
    async execute({ sql, args }) { seen.push(connection.authToken); return { rows: remote.prepare(sql).all(...args) }; },
    close() {},
  });
  return { remote, clientFactory, seen };
}
async function accountApp(root, options = {}) {
  const previous = process.env.REX_DATA_DIR; process.env.REX_DATA_DIR = root;
  try { return await createApp({ port: 0, ...options }); } finally { if (previous === undefined) delete process.env.REX_DATA_DIR; else process.env.REX_DATA_DIR = previous; }
}
function browser(app) {
  let cookie = '';
  return async (route, { method = 'GET', data } = {}) => {
    const response = await fetch(app.address + route, { method, headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
    const set = response.headers.get('set-cookie'); if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    return { status: response.status, body: await response.json() };
  };
}

test('the Rex Desk sign-in comes back to this computer only, and its code is useless without the secret made here', async () => {
  const service = fakeAccounts();
  const signIn = await accountSignIn({ timeoutMs: 5000, base: API, fetcher: service.fetcher });
  const opened = new URL(signIn.url);
  assert.equal(opened.origin + opened.pathname, `${API}/desktop/start`);
  assert.match(opened.searchParams.get('challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.match(opened.searchParams.get('state'), /^[A-Za-z0-9_-]{16,128}$/);
  const port = opened.searchParams.get('port');
  // A page that guesses the port but not the state gets nowhere.
  assert.equal((await fetch(`http://127.0.0.1:${port}/?code=stolen&state=wrong`)).status, 400);
  assert.deepEqual(service.calls, []);
  const page = await service.browser(signIn.url);
  assert.match(await page.text(), /close this tab/);
  const session = await signIn.session;
  assert.equal(session.user.email, 'person@example.com'); assert.equal(session.token, 'session-1');
  // The address in the browser never carried the sign-in itself.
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

    // Signing the account out ends it at the service and stops renewals; the backup itself stays connected.
    const out = await person('/api/database/account-signout', { method: 'POST' });
    assert.equal(out.body.account, null); assert.equal(out.body.configured, true);
    assert.equal(service.sessions.size, 0);
  } finally { await app.close(); }
});

test('the welcome answers wait until the account service has them: answered before signing in, or while it fails, they go later', async () => {
  const service = fakeAccounts(), turso = fakeTurso();
  const app = await accountApp(temporary('survey'), { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API });
  const person = browser(app);
  try {
    await person('/api/auth/create', { method: 'POST', data: { email: 'person@example.com', passphrase } });
    // No Rex Desk account yet: kept here, nothing sent.
    assert.equal((await person('/api/survey', { method: 'POST', data: { age: '25 to 34', heard: ['tiktok', 'friend'], other: '' } })).status, 200);
    assert.equal(app.store.get('survey', 'main').sent, false);
    assert.ok(!service.calls.includes('POST /v1/survey'));
    // Signing in sends it, but the service fails: it is kept, with the reason.
    service.surveyDown = true;
    const started = await person('/api/database/account-start', { method: 'POST' });
    await Promise.all([person('/api/database/account-finish', { method: 'POST' }), service.browser(started.body.url)]);
    for (let wait = 0; wait < 100 && !app.store.get('survey', 'main').tries; wait++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(app.store.get('survey', 'main').sent, false); assert.equal(app.store.get('survey', 'main').tries, 1);
    assert.match(app.store.get('survey', 'main').error, /500/);
    // The next try (every 5 minutes) gets through, once.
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
    // A picture from a chat goes to the account's private folder, encrypted, and not into the cloud database.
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
    // The account finds the database; only the passphrase opens what is in it.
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
    // Plenty of time left: nothing is asked.
    store.cloud.account.save({ token: 'session-kept', expiresAt: later, user: { email: 'person@example.com' } }, { url: service.url, expiresAt: later });
    await store.cloud.open();
    assert.equal(service.keys, 0); assert.equal(store.cloud.connection.authToken, 'old-key');
    // Two days left: the next connection takes a fresh key and uses it.
    store.cloud.account.save({ token: 'session-kept', expiresAt: later, user: { email: 'person@example.com' } }, { url: service.url, expiresAt: soon });
    await store.cloud.open();
    assert.equal(service.keys, 1); assert.equal(store.cloud.connection.authToken, 'database-key-1');
    assert.equal(turso.seen.at(-1), 'database-key-1');
    assert.ok(new Date(store.cloud.status().account.keyExpiresAt).getTime() > Date.now() + 20 * 86400000);
    // A backup pointed at another database is the person's own business: its key is never replaced.
    await store.cloud.connect({ url: 'libsql://someone-elses.example.invalid', authToken: 'their-own-key' });
    store.cloud.account.saved.keyExpiresAt = soon; store.cloud.account.lastTry = 0;
    await store.cloud.open();
    assert.equal(service.keys, 1); assert.equal(store.cloud.connection.authToken, 'their-own-key');

    // The account was signed out everywhere: renewal stops, and the status says what to do.
    await store.cloud.connect({ url: service.url, authToken: 'database-key-1' });
    service.sessions.clear(); store.cloud.account.saved.keyExpiresAt = soon; store.cloud.account.lastTry = 0;
    await store.cloud.open();
    assert.equal(store.cloud.status().account, null);
    assert.match(store.cloud.status().accountNote, /sign-in ended/);
  } finally { await store.cloud.close(); store.close(); }
});

// The real app's front door: the Rex Desk account first, then the passphrase of its workspace.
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
    // No passphrase-only way in, and no account made on this computer without the Rex Desk sign-in.
    const blocked = await person('/api/auth/create', { method: 'POST', data: { email: 'someone@example.com', passphrase } });
    assert.equal(blocked.status, 400); assert.match(blocked.body.error, /Sign in with Rex Desk first/);
    const found = await frontDoor(person, service);
    assert.equal(found.email, 'person@example.com'); assert.equal(found.workspace, 'new'); assert.equal(found.found, false);
    assert.equal(service.keys, 0, 'signing in did not make a cloud database');
    assert.equal((await person('/api/auth')).body.account.workspace, 'new', 'a reload keeps the signed-in step');
    // The workspace takes the account's email, whatever the page sends.
    const opened = await person('/api/auth/create', { method: 'POST', data: { email: 'other@example.com', passphrase } });
    assert.equal(opened.status, 200); assert.equal(opened.body.current.email, 'person@example.com');
    // Settings turns backup on with the same sign-in: no second trip to the browser.
    const start = await person('/api/database/account-start', { method: 'POST' });
    assert.equal(start.body.url, '');
    const on = await person('/api/database/account-finish', { method: 'POST' });
    assert.equal(on.status, 200); assert.equal(on.body.configured, true); assert.equal(on.body.account.email, 'person@example.com');
  } finally { await app.close(); }
});

test('a person with a workspace here signs in with Rex Desk, then the passphrase opens it; offline it opens with the passphrase alone', async () => {
  const service = fakeAccounts(), turso = fakeTurso(), root = temporary('door-here');
  const options = { cloudClientFactory: turso.clientFactory, accountFetcher: service.fetcher, accountApi: API, requireAccount: true };
  let app = await accountApp(root, options), person = browser(app);
  try {
    await frontDoor(person, service);
    await person('/api/auth/create', { method: 'POST', data: { passphrase } });
    await person('/api/auth/logout', { method: 'POST' });
    assert.equal((await person('/api/auth/login', { method: 'POST', data: { email: 'person@example.com', passphrase } })).status, 400, 'the passphrase alone does not open it while the service answers');
    assert.equal((await person('/api/auth/login', { method: 'POST', data: { email: 'person@example.com', passphrase, offline: '1' } })).status, 400, 'nor by claiming to be offline');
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
  // A download the test holds open, so it can log out mid-flight and then let it finish.
  let release; const gate = new Promise(resolve => { release = resolve; });
  const fetcher = async () => { await gate; return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => pngBytes.buffer.slice(0) }; };
  const link = new AccountLink(store, { fetcher });
  link.saved = { token: 't', user: { id: 'u1', image: 'https://pics.test/u1.png' } };

  const download = link.refreshAvatar();
  // The person logs out while the picture is still coming down (the closeSession forget path, which clears the avatar).
  link.clearAvatar();
  release();
  await download;
  assert.equal(link.avatar, '', 'the in-memory picture stays empty after logout');
  assert.equal(existsSync(link.avatarFile), false, 'the finished download wrote nothing to the cache');

  // Sanity: with no logout, the same download does cache the picture.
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
    // No plan yet: signing in made no database and the desk stays local.
    await until(() => app.store.get('meta', 'account-join')?.state === 'no-plan');
    assert.equal(app.store.get('meta', 'account-join')?.state, 'no-plan'); assert.equal(service.keys, 0);
    // Opening the Backup card while there is still no plan changes nothing.
    assert.equal((await person('/api/billing')).body.space.paid, false);
    assert.equal(service.keys, 0);
    // The owner grants a plan in the admin dashboard. Opening the Backup card only shows it (L71); the hourly check joins.
    service.needsPlan = false;
    await person('/api/billing/portal', { method: 'POST' }).catch(() => {}); // any billing action drops the minute-long cache
    assert.equal((await person('/api/billing')).body.space.paid, true);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(app.store.cloud.enabled, false, 'opening Backup did not turn cloud backup on');
    assert.equal(service.keys, 0);
    await app.checkPlan();
    assert.ok(await until(() => app.store.cloud.enabled), 'the desk joined the cloud by itself');
    assert.equal(service.keys, 1); assert.ok(turso.seen.includes('database-key-1'));
    assert.equal(app.store.get('meta', 'account-join')?.state, 'joined');
    assert.ok(service.sessions.size === 1, 'no second sign-in was needed');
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
    // The second computer opens the same desk while the first keeps running.
    work = await accountApp(temporary('l44-work'), options); const visitor = browser(work);
    const begin = await visitor('/api/auth/account-start', { method: 'POST', data: {} });
    await Promise.all([visitor('/api/auth/account-finish', { method: 'POST', data: {} }), service.browser(begin.body.url)]);
    assert.equal((await visitor('/api/auth/cloud', { method: 'POST', data: { account: '1', email: 'person@example.com', passphrase } })).status, 200);
    await work.store.cloud.files.run();
    // Now an agent on Home shares a picture and a 10 MB recording (over the old 4 MB limit).
    const run = 'run-l44', made = path.join(home.store.media('artifacts'), run); make(made, { recursive: true });
    const video = Buffer.alloc(10 * 1024 * 1024, 7); write(path.join(made, '1-recording.webm'), video); write(path.join(made, '2-shot.png'), 'a picture');
    await home.store.cloud.files.run();
    assert.ok([...service.files.keys()].some(key => key.endsWith(`/data/artifacts/${run}/1-recording.webm`)), 'the 10 MB recording went to the cloud');
    // On Work nothing is on disk yet; opening it in the file window (the Media tab) fetches it.
    const there = name => path.join(work.store.media('artifacts'), run, name);
    assert.equal(exists(there('1-recording.webm')), false);
    const opened = await visitor(`/api/files/open?path=${encodeURIComponent(there('1-recording.webm'))}`);
    assert.equal(opened.status, 200, JSON.stringify(opened.body)); assert.equal(opened.body.kind, 'video'); assert.equal(opened.body.size, video.length);
    assert.equal(stat(there('1-recording.webm')).size, video.length);
    const shot = await visitor(`/api/files/open?path=${encodeURIComponent(there('2-shot.png'))}`);
    assert.equal(shot.status, 200); assert.equal(read(there('2-shot.png'), 'utf8'), 'a picture');
    // A file that is nowhere to be had: a plain message, not a raw path.
    const gone = await visitor(`/api/files/open?path=${encodeURIComponent(there('3-never-uploaded.webm'))}`);
    assert.notEqual(gone.status, 200); assert.match(gone.body.error, /^3-never-uploaded\.webm was made on your other computer and could not be fetched/);
  } finally { await home.close(); await work?.close(); }
});

// The installed app passes no address for the account service: it must use the built-in one. (Every other test passes one,
// which hid that the built-in address was never imported and no real answer was ever sent.)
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
