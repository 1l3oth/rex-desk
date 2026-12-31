import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { AccountLink } from '../src/rexdesk-account.js';
import { FileBackup } from '../src/file-backup.js';
import { temporary } from './helpers.js';

const API = 'https://accounts.example.invalid', URL_DB = 'libsql://rd-home.example.invalid';
const reply = (status, data) => ({ status, ok: status >= 200 && status < 300, json: async () => data });

function service({ files = new Map(), databaseUrl = URL_DB, getError = null } = {}) {
  const calls = [];
  const fetcher = async (url, options = {}) => {
    const route = `${options.method || 'GET'} ${String(url).replace(API, '')}`; calls.push(route);
    if (route === 'POST /v1/sync/database') return reply(200, { url: databaseUrl, authToken: 'key', expiresAt: new Date(Date.now() + 86400000).toISOString() });
    const file = route.match(/^(GET|PUT) \/v1\/files\/(.+)$/);
    if (!file) return reply(404, { error: { code: 'not_found', message: 'Nothing here.' } });
    const key = file[2].split('/').map(decodeURIComponent).join('/');
    if (file[1] === 'PUT') { if (getError?.code === 'too_big') return reply(413, { error: getError }); files.set(key, Buffer.from(options.body)); return reply(200, {}); }
    if (getError) return reply(getError.status || 413, { error: getError });
    const bytes = files.get(key); if (!bytes) return reply(404, { error: { code: 'not_found', message: 'Not in your backup.' } });
    return { status: 200, ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
  };
  return { calls, files, fetcher };
}

function home({ fake, saveUrl = '', rows = [], off = false }) {
  const store = new Store(temporary('files-home'));
  if (off) store.put('backup', 'parts', { id: 'parts', files: false });
  const account = new AccountLink(store, { fetcher: fake.fetcher, base: API });
  account.save({ token: 'session', expiresAt: new Date(Date.now() + 86400000).toISOString(), user: { id: 'u1' } }, { url: saveUrl });
  const client = { execute: async () => ({ rows }) };
  const sync = { store, client, workspace: 'w1', account, ready: true, connection: { url: URL_DB }, cloudCards: async () => (await sync.client.execute()).rows };
  sync.files = new FileBackup(sync);
  return { store, account, files: sync.files, sync };
}
const KEY = 'data/artifacts/run-1/screen-all.png';

test('a big file in the account folder comes down even when the sign-in was saved without its database, and the database is adopted', async () => {
  const fake = service();
  const { store, account, files } = home({ fake });
  const picture = Buffer.alloc(14 * 1024 * 1024, 7);
  fake.files.set(`w1/${KEY}`, Buffer.from(store.encryptBytes(picture), 'base64'));
  assert.equal(files.hosted(), false, 'the saved sign-in has no database url, as on home');
  assert.equal(await files.fetchOne(KEY), true);
  const local = path.join(store.media('artifacts'), 'run-1', 'screen-all.png');
  assert.ok(existsSync(local) && readFileSync(local).equals(picture), 'the whole 14 MB file arrived');
  assert.equal(account.saved.url, URL_DB, 'the account database was adopted');
  assert.equal(files.hosted(), true);
  assert.equal(files.why(KEY), null);
});

test('a database of the person\'s own is never adopted as the account one', async () => {
  const fake = service({ databaseUrl: 'libsql://rd-someone-else.example.invalid' });
  const { account } = home({ fake });
  assert.equal(await account.adoptDatabase({ url: URL_DB }), false);
  assert.equal(account.saved.url, '');
  assert.equal(await account.adoptDatabase({ url: URL_DB }), false, 'not asked again within ten minutes');
  assert.equal(fake.calls.filter(call => call === 'POST /v1/sync/database').length, 1);
});

test('a sign-in that changes while the database is looked up never gets the old account\'s database, and no file goes up', async () => {
  const fake = service();
  let release; const gate = new Promise(resolve => { release = resolve; });
  const fetcher = async (url, options = {}) => {
    if (String(url).endsWith('/v1/sync/database')) await gate;
    return fake.fetcher(url, options);
  };
  const { store, account, files } = home({ fake: { ...fake, fetcher } });
  mkdirSync(path.join(store.media('artifacts'), 'run-1'), { recursive: true });
  writeFileSync(path.join(store.media('artifacts'), 'run-1', 'screen-all.png'), 'picture');
  const running = files.backup();
  await new Promise(resolve => setImmediate(resolve));
  account.save({ token: 'session-2', expiresAt: new Date(Date.now() + 86400000).toISOString(), user: { id: 'u2' } }, { url: '' });
  release();
  const result = await running;
  assert.equal(result.uploaded, 0);
  assert.equal(account.saved.token, 'session-2');
  assert.equal(account.saved.url, '', 'the old account\'s database was not attached to the new sign-in');
  assert.equal(files.hosted(), false);
  assert.equal(fake.calls.filter(call => call.startsWith('PUT ')).length, 0, 'no file was uploaded');
  const reread = new AccountLink(store, { fetcher, base: API });
  assert.equal(reread.saved.token, 'session-2'); assert.equal(reread.saved.url, '', 'nor written to disk');
});

test('a fresh key looked up for an account that was switched meanwhile is dropped, and its sign-in end never signs out the new one', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const fetcher = async () => { await gate; return reply(401, { error: { code: 'unauthorized', message: 'Signed out.' } }); };
  const store = new Store(temporary('files-key'));
  const account = new AccountLink(store, { fetcher, base: API });
  account.save({ token: 'session', user: { id: 'u1' } }, { url: URL_DB });
  const asking = account.freshKey();
  account.save({ token: 'session-2', user: { id: 'u2' } }, { url: URL_DB });
  release();
  assert.equal(await asking, null);
  assert.equal(account.saved?.token, 'session-2', 'the new sign-in stays');
});

test('a file request whose sign-in ended after the account was switched never signs out the new account', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const fetcher = async () => { await gate; return reply(401, { error: { code: 'unauthorized', message: 'Signed out.' } }); };
  const store = new Store(temporary('files-401'));
  const account = new AccountLink(store, { fetcher, base: API });
  account.save({ token: 'session', user: { id: 'u1' } }, { url: URL_DB });
  const asking = account.putFile('w1/a.txt', Buffer.from('a'));
  account.save({ token: 'session-2', user: { id: 'u2' } }, { url: URL_DB });
  release();
  await assert.rejects(asking);
  assert.equal(account.saved?.token, 'session-2', 'the new sign-in stays');
  assert.equal(account.ended, undefined);
});

test('a backup batch stops when the account changes during an upload, and the rest never goes to the new account', async () => {
  const fake = service();
  let release, first = true; const gate = new Promise(resolve => { release = resolve; });
  const fetcher = async (url, options = {}) => { if (options.method === 'PUT' && first) { first = false; await gate; } return fake.fetcher(url, options); };
  const { store, account, files } = home({ fake: { ...fake, fetcher }, saveUrl: URL_DB });
  const folder = path.join(store.media('artifacts'), 'run-1'); mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'one.png'), 'one'); writeFileSync(path.join(folder, 'two.png'), 'two');
  const running = files.backup();
  await new Promise(resolve => setTimeout(resolve, 50));
  account.save({ token: 'session-2', expiresAt: new Date(Date.now() + 86400000).toISOString(), user: { id: 'u2' } }, { url: URL_DB });
  release();
  const result = await running;
  assert.equal(result.uploaded, 0);
  assert.match(result.skipped, /account changed/);
  assert.equal(fake.calls.filter(call => call.startsWith('PUT ')).length, 1, 'only the upload already under way was sent');
  const again = await files.backup();
  assert.equal(again.uploaded, 2, 'the new account gets every file');
});

for (const [label, error] of [['quota', { code: 'quota', message: 'Your cloud space is full.' }], ['too_big', { code: 'too_big', message: 'Too big.' }]]) {
  test(`a late ${label} error for the old account never changes the backup of the new one`, async () => {
    const fake = service();
    let release, first = true; const gate = new Promise(resolve => { release = resolve; });
    const fetcher = async (url, options = {}) => {
      if (options.method === 'PUT' && first) { first = false; await gate; fake.calls.push('PUT late'); return reply(413, { error }); }
      return fake.fetcher(url, options);
    };
    const { store, account, files } = home({ fake: { ...fake, fetcher }, saveUrl: URL_DB });
    const folder = path.join(store.media('artifacts'), 'run-1'); mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'one.png'), 'one'); writeFileSync(path.join(folder, 'two.png'), 'two');
    const running = files.backup();
    await new Promise(resolve => setTimeout(resolve, 50));
    account.save({ token: 'session-2', expiresAt: new Date(Date.now() + 86400000).toISOString(), user: { id: 'u2' } }, { url: URL_DB });
    release();
    const result = await running;
    assert.match(result.skipped, /account changed/);
    assert.notEqual(files.full, true, 'uploads are not paused for the new account');
    const index = JSON.parse(readFileSync(files.indexFile, 'utf8'));
    assert.deepEqual(index.skipped || {}, {}, 'no file is marked as skipped for the new account');
    const again = await files.backup();
    assert.equal(again.uploaded, 2, 'the new account gets every file');
  });
}

test('a file that does not come says why: not in the backup, too big, failed, not connected, or left out', async () => {
  let fake = service(), setup = home({ fake });
  assert.equal(await setup.files.fetchOne(KEY), false);
  assert.equal(setup.files.why(KEY).reason, 'not-in-backup');

  fake = service({ getError: { code: 'too_big', message: 'That file is over the size the account service takes.' } }); setup = home({ fake });
  assert.equal(await setup.files.fetchOne(KEY), false);
  assert.deepEqual(setup.files.why(KEY), { reason: 'too-big', detail: 'That file is over the size the account service takes.' });

  fake = service({ getError: { code: 'down', message: 'The service is down.', status: 500 } }); setup = home({ fake });
  assert.equal(await setup.files.fetchOne(KEY), false);
  assert.deepEqual(setup.files.why(KEY), { reason: 'failed', detail: 'The service is down.' });

  fake = service(); setup = home({ fake }); setup.sync.ready = false;
  assert.equal(await setup.files.fetchOne(KEY), false);
  assert.equal(setup.files.why(KEY).reason, 'not-connected');

  fake = service(); setup = home({ fake, off: true });
  assert.equal(await setup.files.fetchOne(KEY), false);
  assert.equal(setup.files.why(KEY).reason, 'off');

  fake = service(); setup = home({ fake, rows: [{ data: '' }] });
  setup.sync.client = { execute: async () => ({ rows: [{ data: setup.store.encryptBytes(Buffer.from('hello')) }] }) };
  assert.equal(await setup.files.fetchOne(KEY), true);
  assert.equal(setup.files.why(KEY), null, 'a file that came clears its reason');
});

test('a file the account service will not take is skipped, never counted as backed up, and not sent again until it changes', async () => {
  const fake = service({ getError: { code: 'too_big', message: 'Too big.' } });
  const { store, files } = home({ fake, saveUrl: URL_DB });
  const folder = path.join(store.media('artifacts'), 'run-1'); mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'screen-all.png'), Buffer.alloc(1024, 1));
  await files.backup();
  const index = JSON.parse(readFileSync(files.indexFile, 'utf8'));
  assert.equal(index.files[KEY], undefined, 'not recorded as in the cloud');
  assert.ok(index.skipped[KEY], 'recorded as skipped');
  const puts = () => fake.calls.filter(call => call.startsWith('PUT')).length, before = puts();
  await files.backup();
  assert.equal(puts(), before, 'not tried again while it is unchanged');
});

test('with Plus a file made on desk A opens on desk B from the cloud, then from its cache; without Plus nothing is fetched or uploaded', async () => {
  const fake = service();
  const a = home({ fake, saveUrl: URL_DB }), b = home({ fake, saveUrl: URL_DB });
  b.store.encryptBytes = a.store.encryptBytes.bind(a.store); b.store.decryptBytes = a.store.decryptBytes.bind(a.store);
  const made = path.join(a.store.media('artifacts'), 'run-1', 'screen-all.png'); mkdirSync(path.dirname(made), { recursive: true }); writeFileSync(made, 'picture from A');
  a.sync.space = b.sync.space = { paid: true };
  assert.equal((await a.files.backup()).uploaded, 1, 'desk A backs the file up');
  assert.equal(await b.files.fetchOne(KEY), true, 'desk B gets it from the cloud');
  const cached = path.join(b.store.media('artifacts'), 'run-1', 'screen-all.png');
  assert.equal(readFileSync(cached, 'utf8'), 'picture from A');
  const gets = () => fake.calls.filter(call => call.startsWith('GET /v1/files')).length, before = gets();
  assert.equal(await b.files.fetchOne(KEY), true, 'the second open comes from the cache');
  assert.equal(gets(), before, 'and asks the cloud nothing');

  a.sync.space = b.sync.space = { paid: false };
  const other = 'data/artifacts/run-1/other.png', calls = fake.calls.length;
  writeFileSync(path.join(path.dirname(made), 'later.png'), 'made after Plus ended');
  assert.equal(await b.files.fetchOne(other), false);
  assert.equal(b.files.why(other).reason, 'not-paid', 'it says the file is on another computer');
  assert.equal((await a.files.backup()).uploaded, 0, 'nothing goes up');
  await a.files.run(); await b.files.run();
  assert.equal(fake.calls.length, calls, 'no call to the cloud at all without Plus');
  assert.equal(await b.files.fetchOne(KEY), true, 'a file already on this computer still opens');
});

test('the service refusing a file for no plan (402) stops fetching until a check says paid', async () => {
  const fake = service({ getError: { status: 402, code: 'not_paid', message: 'Rex Desk Plus is needed.' } });
  const { files, sync } = home({ fake, saveUrl: URL_DB });
  assert.equal(await files.fetchOne(KEY), false);
  assert.equal(files.why(KEY).reason, 'not-paid');
  const calls = fake.calls.length;
  assert.equal(await files.fetchOne(KEY), false);
  assert.equal(fake.calls.length, calls, 'the second open does not ask again');
  sync.space = { paid: true }; files.unpaid = false;
  assert.equal(files.plus(), true);
});

test('a missing file named by a chat on another computer shows a plain note, never that computer\'s path', async () => {
  const { Files } = await import('../src/files.js');
  const store = new Store(temporary('files-note'));
  store.put('run', 'far', { id: 'far', computer: 'other-pc', title: 'Far', state: 'completed', createdAt: new Date().toISOString() });
  const files = new Files({ store });
  const far = path.join(temporary('files-gone'), 'report.png');
  assert.throws(() => files.open(far, 'far'), error => /on another computer/.test(error.message) && !error.message.includes(path.dirname(far)));
});

test('files taken out while the account does not answer are taken out later, also after a restart, and are not sent again', async () => {
  const fake = service(), { store, files, sync } = home({ fake, saveUrl: URL_DB }), folder = path.join(store.media('artifacts'), 'r1'); mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, 'one.png'), 'one');
  sync.notify = () => {}; const { account } = sync; let away = true; const cloud = () => [...fake.files.keys()];
  account.listFiles = async () => { if (away) throw new Error('fetch failed'); return cloud().map(name => ({ path: name })); }; account.deleteFile = async name => { fake.files.delete(name); };
  files.saveIndex({ files: {}, inFolder: true }); await files.run(); assert.deepEqual(cloud(), ['w1/data/artifacts/r1/one.png']);
  const rows = []; sync.client.execute = async () => ({ rows }); sync.flush = async () => {};
  files.kept = key => key === 'data/artifacts/r1/'; files.forget(['data/artifacts/r1/'], 'mai'); await files.run(); assert.match(files.error, /fetch failed/); assert.equal(cloud().length, 1);
  away = false; const again = sync.files = new FileBackup(sync); again.kept = files.kept; await again.run(); assert.deepEqual(cloud(), []); assert.deepEqual(again.gone(), []);
  again.kept = () => false; await again.run(); assert.equal(cloud().length, 1, 'back in the cloud: sent again');
  away = true; again.forget(['data/artifacts/r1/'], 'mai'); again.forget(['data/artifacts/r2/'], 'bo'); await again.run(); again.comesBack('mai'); assert.deepEqual(again.gone(), [{ prefix: 'data/artifacts/r2/', owner: 'bo' }]); away = false; await again.run(); assert.equal(cloud().length, 1, 'back before it was taken out: it stays');
  store.close();
});

const inOrder = names => names.toSorted((one, other) => one.localeCompare(other));
// Many small files in front of a pretend server that refuses what `refuse` says.
// off: nothing answers any more, whatever is asked.
function many(t, count, refuse, off = () => false) {
  const fake = service(), tried = []; let clock = Date.now(); t.mock.method(Date, 'now', () => clock);
  const fetcher = async (url, options = {}) => { if (options.method !== 'PUT') { if (off()) throw new TypeError('fetch failed'); return fake.fetcher(url, options); } const name = decodeURIComponent(String(url).split('/').at(-1)); tried.push(name); if (off()) throw new TypeError('fetch failed'); const status = refuse(name, tried.length); return status ? reply(status, { error: { code: 'busy', message: 'The server is busy.' } }) : fake.fetcher(url, options); };
  const made = home({ fake: { ...fake, fetcher }, saveUrl: URL_DB }), folder = path.join(made.store.media('artifacts'), 'run-1'); mkdirSync(folder, { recursive: true });
  const names = Array.from({ length: count }, (_, n) => `${String(n).padStart(2, '0')}.png`); for (const name of names) writeFileSync(path.join(folder, name), name);
  made.sync.notify = () => {}; made.files.saveIndex({ files: {}, inFolder: true }); t.after(() => made.store.close());
  const run = async (minutes = 0) => { clock += minutes * 60000; const from = tried.length; await made.files.run(); return tried.slice(from); };
  // Only what stands on the disk is left.
  const restart = () => { made.files = made.sync.files = new FileBackup(made.sync); };
  return { ...made, clock: more => { clock += more; }, names, fake, tried, run, restart, folder, error: () => made.files.error, index: () => JSON.parse(readFileSync(made.files.indexFile, 'utf8')) };
}

test('one refused file does not hold up the others, and is tried again after a pause that grows', async t => {
  let bad = 503; const app = many(t, 30, name => name === '03.png' && bad);
  assert.deepEqual(inOrder(await app.run()), app.names, 'every file is tried once'); assert.equal(app.fake.files.size, 29); assert.equal(app.error(), 'The server is busy.');
  assert.deepEqual(await app.run(2), [], 'not at once'); assert.equal(app.error(), 'The server is busy.', 'and it is still said'); app.restart(); assert.deepEqual(await app.run(1), [], 'also not after a restart');
  writeFileSync(path.join(app.folder, '03.png'), 'changed meanwhile'); assert.deepEqual(await app.run(1), [], 'also not when it changes');
  assert.deepEqual(await app.run(1), ['03.png'], 'after 5 minutes'); assert.deepEqual(await app.run(6), []); assert.deepEqual(await app.run(4), ['03.png'], 'then after 10');
  bad = 0; assert.deepEqual(await app.run(20), ['03.png']); assert.equal(app.fake.files.size, 30); assert.equal(app.error(), ''); assert.deepEqual(app.index().later, {}); assert.deepEqual(await app.run(600), []);
});

test('when the server refuses many in a row the round pauses, and goes on where it was once the server answers', async t => {
  let down = false; const app = many(t, 40, (name, count) => (down ||= count === 11) && 503);
  assert.equal((await app.run()).length, 15, '10 went up, 5 were refused, the other 25 were not tried'); assert.equal(app.fake.files.size, 10);
  assert.deepEqual(await app.run(4), []); app.restart(); assert.deepEqual(await app.run(0), [], 'the pause outlives a restart'); assert.equal(app.error(), 'The server is busy.');
  assert.equal((await app.run(2)).length, 5, 'again no more than 5'); assert.deepEqual(await app.run(6), [], 'and the pause is longer');
  const tries = app.tried.length; for (let n = 0; n < 24 * 30; n++) await app.run(2); assert.ok(app.tried.length - tries <= 26 * 5, `${app.tried.length - tries} tries in a day of 720 rounds`);
  app.fake.calls.length = 0; const from = app.tried.length; app.restart(); down = null; const answered = app.fake.files.size; assert.equal(answered, 10);
  t.mock.method(app.account, 'putFile', async key => { app.tried.push(key.split('/').at(-1)); app.fake.files.set(key, Buffer.from('up')); }); for (let n = 0; n < 7; n++) await app.run(60);
  const last = app.tried.slice(from); assert.equal(app.fake.files.size, 40); assert.equal(last.length, 30); assert.equal(new Set(last).size, 30, 'each of the others once'); assert.equal(app.error(), '');
});

test('told to go slower (429), it stops at once', async t => {
  let slow = true; const app = many(t, 10, (name, count) => slow && count > 2 && 429); assert.equal((await app.run()).length, 3); assert.deepEqual(await app.run(4), []); slow = false; assert.equal((await app.run(2)).length, 8); assert.equal(app.fake.files.size, 10);
});

test('stopped at any file, the ones that went up are not sent again after the restart', async t => {
  let stopped = false; const app = many(t, 12, (name, count) => { if (count === 8) { stopped = true; throw new Error('the computer went off'); } return 0; }, () => stopped), save = app.files.saveIndex.bind(app.files);
  app.files.saveIndex = index => { if (!stopped) save(index); }; await app.run(); assert.equal(app.fake.files.size, 7);
  const up = [...app.fake.files.keys()].map(key => key.split('/').at(-1));
  stopped = false; app.restart(); assert.deepEqual(inOrder(await app.run()), app.names.filter(name => !up.includes(name))); assert.equal(app.fake.files.size, 12);
});

const silent = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); };
test('one file that gets no answer does not hold up the others, and comes last when it is tried again', async t => {
  let bad = true; const app = many(t, 12, name => (name === '03.png' && bad ? silent() : 0));
  assert.deepEqual(inOrder(await app.run()), app.names); assert.equal(app.fake.files.size, 11); assert.match(app.error(), /could not reach/); assert.equal(app.index().pause, undefined);
  assert.deepEqual(await app.run(4), []); app.restart(); writeFileSync(path.join(app.folder, '07.png'), 'changed meanwhile'); assert.deepEqual(await app.run(2), ['07.png', '03.png']);
  bad = false; assert.deepEqual(await app.run(11), ['03.png']); assert.equal(app.fake.files.size, 12); assert.equal(app.error(), '');
});

test('when nothing answers any more, the backup pauses after the first file', async t => {
  let off = false; const app = many(t, 40, (name, count) => { if (count === 11) { off = true; silent(); } return 0; }, () => off);
  assert.equal((await app.run()).length, 11); assert.equal(app.fake.files.size, 10); assert.deepEqual(app.index().later || {}, {}, 'the file itself is not to blame');
  assert.deepEqual(await app.run(4), []); app.restart(); assert.deepEqual(await app.run(), [], 'also after a restart'); assert.match(app.error(), /could not reach/);
  assert.equal((await app.run(2)).length, 1); assert.deepEqual(await app.run(9), [], 'and the pause is longer');
  off = false; assert.equal((await app.run(2)).length, 30); assert.equal(app.fake.files.size, 40); assert.equal(app.error(), '');
});

test('when only the uploads get no answer, the backup pauses after five', async t => {
  let bad = true; const app = many(t, 20, () => (bad ? silent() : 0)); assert.equal((await app.run()).length, 5); assert.deepEqual(await app.run(4), []);
  bad = false; for (let n = 0; n < 3; n++) await app.run(6); assert.equal(app.fake.files.size, 20);
});

// Files of an old backup, which stand in the database, in front of the same pretend server.
function older(t, count, refuse, off) {
  const app = many(t, 0, refuse, off), { store, fake, sync, account } = app, made = Date.now() - 86400000, rows = new Map(), uploaded = new Map(), bytes = text => store.encryptBytes(Buffer.from(text));
  const names = Array.from({ length: count }, (_, n) => `data/uploads/${n}.png`); for (const name of names) rows.set(name, { data: bytes(`old ${name}`), updated_at: new Date(made).toISOString() });
  sync.client.execute = async ({ sql, args }) => {
    const [, key] = args; if (/^SELECT path/.test(sql)) return { rows: [...rows].map(([name, row]) => ({ path: name, updated_at: row.updated_at })) };
    if (/^SELECT data/.test(sql)) return { rows: rows.has(key) ? [{ data: rows.get(key).data }] : [] };
    assert.match(sql, /^DELETE FROM rex_files/); assert.ok(fake.files.has(`w1/${key}`), 'its new copy is there before the old one goes'); rows.delete(key); return { rows: [] };
  };
  account.listFiles = async () => [...fake.files.keys()].map(name => ({ path: name, uploaded: new Date(uploaded.get(name) ?? Date.now()).toISOString() })); app.files.saveIndex({ files: {} });
  const text = key => (fake.files.has(`w1/${key}`) ? store.decryptBytes(fake.files.get(`w1/${key}`).toString('base64')).toString() : null);
  return { ...app, names, rows, uploaded, bytes, text, made };
}

for (const [what, answer] of [['is refused', () => 503], ['gets no answer', silent]]) test(`one file of an old backup that ${what} does not hold up the others, nor the new files`, async t => {
  let bad = true; const app = older(t, 6, name => (name === '2.png' && bad ? answer() : 0)); writeFileSync(path.join(app.folder, 'new.png'), 'new');
  assert.equal((await app.run()).length, 7); assert.deepEqual([...app.rows.keys()], [app.names[2]], 'only that one is still in the old place'); assert.equal(app.text(app.names[5]), `old ${app.names[5]}`); assert.equal(app.text('data/artifacts/run-1/new.png'), 'new');
  assert.ok(app.error()); assert.equal(app.index().inFolder, undefined); assert.deepEqual(await app.run(4), []); app.restart(); assert.deepEqual(await app.run(2), ['2.png']); assert.deepEqual(await app.run(9), [], 'the wait is longer'); assert.equal(app.rows.size, 1);
  bad = false; assert.deepEqual(await app.run(2), ['2.png']); assert.equal(app.rows.size, 0); assert.equal(app.text(app.names[2]), `old ${app.names[2]}`); assert.equal(app.error(), ''); assert.equal(app.index().inFolder, true); assert.equal(app.index().old, undefined);
});

test('a file of an old backup that is too big stays where it is, and the others go', async t => {
  const app = older(t, 3, () => 0), put = app.account.putFile.bind(app.account); app.account.putFile = async (name, bytes) => { if (name.endsWith('/0.png')) throw Object.assign(new Error('Too big.'), { status: 413, code: 'too_big' }); return put(name, bytes); };
  await app.run(); assert.deepEqual([...app.rows.keys()], [app.names[0]]); assert.equal(app.fake.files.size, 2); assert.equal(app.error(), 'Too big.');
});

test('when nothing answers, the move of an old backup pauses too, and keeps every file', async t => {
  let off = true; const app = older(t, 30, () => 0, () => off); assert.equal((await app.run()).length, 1); assert.equal(app.rows.size, 30); assert.deepEqual(await app.run(4), []);
  off = false; assert.equal((await app.run(2)).length, 30); assert.equal(app.rows.size, 0); assert.equal(app.fake.files.size, 30);
});

test('an old file never takes the place of a newer one, and a newer one in the old place still goes up', async t => {
  const app = older(t, 2, () => 0); for (const name of app.names) app.fake.files.set(`w1/${name}`, Buffer.from(app.bytes('in the folder'), 'base64'));
  app.uploaded.set(`w1/${app.names[0]}`, app.made + 60000); app.uploaded.set(`w1/${app.names[1]}`, app.made - 60000);
  assert.deepEqual(await app.run(), ['1.png']); assert.equal(app.text(app.names[0]), 'in the folder'); assert.equal(app.text(app.names[1]), `old ${app.names[1]}`); assert.equal(app.rows.size, 0);
});

test('files of an old backup never go to an account that signed in meanwhile', async t => {
  const app = older(t, 4, (name, count) => { if (count === 2) app.account.save({ token: 'session-2', expiresAt: new Date(Date.now() + 86400000).toISOString(), user: { id: 'u2' } }, { url: 'libsql://rd-other.example.invalid' }); return 0; });
  assert.equal((await app.run()).length, 2); assert.equal(app.rows.size, 2); assert.match(app.error(), /account changed/);
});

const DAY = 86400000;
// Tiny files in several folders, all from some days ago.
function manyOld(t, count) {
  const app = many(t, 0, () => 0), { store } = app;
  for (let n = 0; n < count; n += 1) {
    const folder = path.join(store.media('artifacts'), `run-${n % 5}`); mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, `old-${n}.png`), `${n}`);
  }
  // The test itself says when the next round comes.
  app.files.soon = () => {}; let index = app.files.index(); Object.assign(app.files, { index: () => index, saveIndex: now => { index = now; } }); app.clock(3 * DAY); return app;
}
const later = file => { const at = new Date(Date.now()); utimesSync(file, at, at); };

test('of 2,500 files the newest goes up first and all go in the end, a few old ones at a time, and what a browser keeps stays here', { timeout: 300_000 }, async t => {
  const app = manyOld(t, 2500), artifacts = app.store.media('artifacts'), profile = path.join(artifacts, 'run-1', 'prof');
  for (const folder of ['Default/Sync Data/LevelDB', 'Default']) mkdirSync(path.join(profile, folder), { recursive: true });
  for (const file of ['Local State', 'notes.json', 'Default/one.log', 'Default/Sync Data/LevelDB/000003.log']) writeFileSync(path.join(profile, file), 'x');
  // Only a part of one is left.
  const part = path.join(artifacts, 'run-2', 'prof'); mkdirSync(part, { recursive: true }); for (const file of ['Preferences', 'Top Sites', 'two.log']) writeFileSync(path.join(part, file), 'x');
  const fresh = path.join(artifacts, 'run-4', 'zz-new.png'); writeFileSync(fresh, 'new'); later(fresh);
  const first = await app.run(); assert.equal(first[0], 'zz-new.png');
  assert.equal(first.length, 21, 'the new one and 20 old ones'); assert.equal(app.files.more, true);
  const second = path.join(artifacts, 'run-0', 'zz-next.png'); writeFileSync(second, 'next'); later(second);
  assert.equal((await app.run(1))[0], 'zz-next.png', 'the next new one is before what is old too');
  for (let round = 0; round < 200 && app.files.more; round += 1) await app.run(1);
  assert.equal(app.error(), ''); assert.equal(app.fake.files.size, 2502); assert.equal(app.tried.length, 2502, 'none twice');
  assert.ok(![...app.fake.files.keys()].some(key => key.includes('/prof/')));
  assert.deepEqual(await app.run(1), []);
});

test('what is new does not wait for a long round', async t => {
  const app = many(t, 60, (name, count) => { if (count === 5) { const file = path.join(app.folder, 'zz-new.png'); writeFileSync(file, 'new'); later(file); void app.files.run(); } return 0; });
  app.clock(1000); await app.run(); await app.files.running; assert.equal(app.tried[20], 'zz-new.png', 'after 20 files the round began anew'); assert.equal(app.fake.files.size, 61);
});

test('a full cloud is said once, old files do not take the last room, and a new small one is still tried', async t => {
  const said = [], app = manyOld(t, 30); let room = false; app.sync.filesFull = () => said.push('full');
  app.sync.space = { files: { used: 96, limit: 100 } }; assert.deepEqual(await app.run(), [], 'the last room is for what is new');
  app.sync.space = null; const refusal = Object.assign(new Error('Your cloud space is full.'), { code: 'quota', status: 413 });
  t.mock.method(app.account, 'putFile', async key => { app.tried.push(key.split('/').at(-1)); if (!room) throw refusal; });
  assert.equal((await app.run()).length, 1); assert.equal(app.files.full, true); assert.deepEqual(await app.run(1), [], 'nothing is tried again'); assert.deepEqual(said, ['full']);
  room = true; app.clock(1000); const file = path.join(app.store.media('artifacts'), 'run-0', 'small.png'); writeFileSync(file, 's'); later(file);
  assert.deepEqual(await app.run(1), ['small.png']);
});

test('old files stop before the last room, also when many go up between two looks at the space', async t => {
  const app = manyOld(t, 0), folder = path.join(app.store.media('artifacts'), 'run-0'), big = 1000; mkdirSync(folder, { recursive: true });
  for (let n = 0; n < 30; n += 1) writeFileSync(path.join(folder, `big-${n}.png`), Buffer.alloc(big, 1));
  app.sync.space = { paid: true, files: { used: 80 * big, limit: 100 * big } };
  await app.run(); for (let round = 0; round < 10 && app.files.more; round += 1) await app.run(1);
  assert.ok(app.tried.length >= 13 && app.tried.length <= 15, `${app.tried.length} of 30 went up`); assert.equal(app.files.more, false, 'and no round follows for nothing');
  const fresh = path.join(folder, 'zz-new.png'); writeFileSync(fresh, 'new'); later(fresh); assert.deepEqual(await app.run(1), ['zz-new.png'], 'what is new still goes');
});

test('a round that ended with an error waits for the usual next one', async t => {
  const app = manyOld(t, 30); t.mock.method(app.account, 'putFile', async () => { throw Object.assign(new Error('Not allowed.'), { status: 403 }); });
  await app.run(); assert.equal(app.error(), 'Not allowed.'); assert.equal(app.files.more, false);
});
