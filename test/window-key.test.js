import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { temporary } from './helpers.js';
import { accountApp } from './fake-cloud.js';
import { followDataMove, planDataMove } from '../src/folders.js';

const passphrase = 'correct horse battery', dpapi = { seal: async data => Buffer.from(data), unseal: async data => Buffer.from(data) };
const old = 'k'.repeat(43), read = folder => { try { return readFileSync(path.join(folder, 'window.key'), 'utf8').trim(); } catch { return ''; } };
// The installed app on this computer: its own folder is under the person's profile, made up here for each test.
async function installed(work, { exe = 'rex-desk.exe' } = {}) {
  const profile = temporary('profile'), names = ['APPDATA', 'HOME', 'XDG_DATA_HOME', 'REX_DESK_EXE'], before = names.map(name => process.env[name]);
  Object.assign(process.env, { APPDATA: profile, HOME: profile, XDG_DATA_HOME: profile }); if (exe) process.env.REX_DESK_EXE = path.join(profile, exe); else delete process.env.REX_DESK_EXE;
  const own = process.platform === 'darwin' ? path.join(profile, 'Library', 'Application Support', 'Rex Desk') : path.join(profile, 'Rex Desk');
  try { return await work(own); } finally { names.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; }); }
}
const start = root => accountApp(root, { requireAccount: false, dpapi });
const ask = (app, route, { method = 'GET', data, cookie = '' } = {}) => fetch(app.address + route, { method, redirect: 'manual', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
const cookie = (response, name) => response.headers.getSetCookie().map(item => item.split(';')[0]).find(item => item.startsWith(`${name}=`)) || '';
const signUp = app => ask(app, '/api/auth/create', { method: 'POST', data: { email: 'owner@example.com', passphrase, staySignedIn: true } });
const letIn = async (app, windowCookie) => Boolean(cookie(await ask(app, '/api/auth', { cookie: windowCookie }), 'rex_session'));

test('the installed app keeps its window key in its own folder, wherever the desk is, and an open window stays signed in after a restart', () => installed(async own => {
  const root = temporary('desk-elsewhere'); mkdirSync(root, { recursive: true }); writeFileSync(path.join(root, 'window.key'), old);
  let app = await start(root), kept = '';
  try {
    const key = read(own);
    assert.ok(key.length >= 32, 'the key is in the own folder'); assert.notEqual(key, old);
    assert.equal(existsSync(path.join(root, 'window.key')), false, 'none is left beside the desk');
    if (process.platform !== 'win32') assert.equal(statSync(path.join(own, 'window.key')).mode & 0o777, 0o600);
    await signUp(app);
    assert.equal(cookie(await ask(app, `/?window=${old}`), 'rex_window'), ''); assert.equal(await letIn(app, `rex_window=${old}`), false);
    kept = cookie(await ask(app, `/?window=${key}`), 'rex_window');
    assert.equal(kept, `rex_window=${key}`); assert.equal(await letIn(app, kept), true);
  } finally { await app.close(); }
  app = await start(root);
  try { assert.equal(await letIn(app, kept), true, 'the window that was open needs no password'); } finally { await app.close(); }
}));

test('a window that sends the keys of both places is let in, in either order, and the rest of its address stays', () => installed(async own => {
  const app = await start(temporary('two-keys'));
  try {
    const key = read(own);
    for (const pair of [[old, key], [key, old]]) {
      const answer = await ask(app, `/?window=${pair[0]}&window=${pair[1]}&embed=1`);
      assert.equal(answer.status, 303); assert.equal(answer.headers.get('location'), '/?embed=1'); assert.equal(cookie(answer, 'rex_window'), `rex_window=${key}`);
    }
    assert.equal(cookie(await ask(app, `/?window=${old}&window=guess`), 'rex_window'), '');
  } finally { await app.close(); }
}));

test('a desk that moves out of the own folder gets a new window key, once', () => installed(async own => {
  mkdirSync(own, { recursive: true }); writeFileSync(path.join(own, 'window.key'), old);
  let app = await start(own); try { await signUp(app); } finally { await app.close(); }
  const to = path.join(temporary('moved'), 'desk'); planDataMove(own, to);
  assert.equal(await followDataMove(own, { home: temporary('home') }), to); assert.equal(read(to), old, 'the move copies the whole folder');
  app = await start(to); let key = '';
  try {
    key = read(own); assert.notEqual(key, old); assert.equal(read(to), '');
    assert.equal(cookie(await ask(app, `/?window=${old}`), 'rex_window'), ''); assert.equal(await letIn(app, `rex_window=${old}`), false);
    // What the app's own window sends: the key beside the desk, then the one of the own folder.
    const now = cookie(await ask(app, `/?window=${key}`), 'rex_window'); assert.equal(now, `rex_window=${key}`); assert.equal(await letIn(app, now), true);
  } finally { await app.close(); }
  app = await start(to); try { assert.equal(read(own), key, 'the next start keeps it'); assert.equal(await letIn(app, `rex_window=${key}`), true); } finally { await app.close(); }
}));

test('when the own folder takes no key, the one beside the desk stays, and an open window stays signed in', () => installed(async own => {
  // A file where the folder should be: nothing can be written there, on any system.
  writeFileSync(own, 'in the way');
  const root = temporary('no-own-folder'); mkdirSync(root, { recursive: true });
  let app = await start(root), key = '';
  try { key = read(root); assert.ok(key.length >= 32); await signUp(app); assert.equal(await letIn(app, `rex_window=${key}`), true); } finally { await app.close(); }
  app = await start(root); try { assert.equal(read(root), key); assert.equal(await letIn(app, `rex_window=${key}`), true); } finally { await app.close(); }
}));

test('a desk in the own folder keeps the key it has, also when it is reached by another name', () => installed(async own => {
  mkdirSync(own, { recursive: true }); writeFileSync(path.join(own, 'window.key'), old);
  const alias = path.join(temporary('alias'), 'desk'); mkdirSync(path.dirname(alias), { recursive: true }); symlinkSync(own, alias, 'junction');
  for (const root of [own, alias]) { const app = await start(root); try { assert.equal(read(own), old); await signUp(app); assert.equal(await letIn(app, `rex_window=${old}`), true); } finally { await app.close(); } }
}));

test('a server that is not the installed app keeps the key with its desk', () => installed(async own => {
  const root = temporary('checkout'), app = await start(root);
  try { assert.ok(read(root).length >= 32); assert.equal(existsSync(own), false); } finally { await app.close(); }
}, { exe: '' }));
