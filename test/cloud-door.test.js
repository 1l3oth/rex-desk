// A computer that is new to a desk keeps its door shut until the desk has arrived from the cloud.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { temporary } from './helpers.js';
import { accountApp, browser } from './fake-cloud.js';
import { COPY, lockCopy } from './locked-cloud.js';
import { authToken, cloud, computer, store2, url } from './locked-desk.js';

const passphrase = 'a good long passphrase', email = 'owner@example.com', data = { url, authToken, email, passphrase }, SHUT = 'Bringing your desk.';
const LOCKING = 'Another computer is still locking your cloud copy. Keep it on and online. This page goes on by itself.', OFFLINE = 'This computer is offline. This page goes on by itself.', KEYLESS = 'This computer cannot open your cloud copy yet. This page waits.';
// A desk of one computer, up in the cloud.
async function atHome() {
  const at = cloud(), home = await accountApp(temporary('door-home'), { cloudClientFactory: at.clientFactory, ownDatabase: true }), client = browser(home);
  try {
    await client('/api/auth/create', { method: 'POST', data }); home.store.put('task', 'local:home', { id: 'local:home', title: 'Made at home', active: true });
    home.store.put('run', 'run-1', { id: 'run-1', state: 'finished', role: 'agent' }); home.store.event('run-1', 'human-message', { text: 'Build the page' }, true);
    assert.equal((await client('/api/database/connect', { method: 'POST', data })).body.state, 'connected'); return { at, source: store2(home.store) };
  } finally { await home.close(); }
}
const wait = (body, why) => assert.deepEqual([body.current, body.waiting], [null, { line: SHUT, why, is: { [LOCKING]: 'locking', [KEYLESS]: 'key', [OFFLINE]: 'offline' }[why] }]);
// Nothing of the desk can be reached, whichever way somebody comes.
async function shut(app, client, why) {
  wait((await client('/api/auth')).body, why); const before = app.store.list('task').length;
  for (const [route, options] of [['/api/state'], ['/api/local-tasks', { method: 'POST', data: { title: 'Made too early' } }], ['/api/events'], ['/artifacts/a/b.txt']]) { const answer = await client(route, options); assert.deepEqual([answer.status, answer.body.error, answer.body.signIn], [401, SHUT, true], route); }
  const agent = await fetch(`${app.address}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${app.store.token}`, 'Content-Type': 'application/json' }, body: '{}' }); assert.equal(agent.status, 401); assert.equal(app.store.list('task').length, before);
}
async function open(app, client) {
  const { body } = await client('/api/auth'); assert.deepEqual([body.current?.email, body.waiting], [email, undefined]); assert.equal((await client('/api/state')).status, 200);
  assert.deepEqual([app.store.get('task', 'local:home').title, app.store.events('run-1').map(event => event.text)], ['Made at home', ['Build the page']]);
}

test('while the copy is being locked the new computer waits at the door, also after a restart, and then the whole desk is there', async () => {
  const { at, source } = await atHome(); lockCopy(at.remote, source, { hint: 99 }); const root = temporary('door-work'), options = { cloudClientFactory: at.clientFactory, ownDatabase: true };
  let app = await accountApp(root, options), client = browser(app);
  try {
    const answer = await client('/api/auth/cloud', { method: 'POST', data }); assert.equal(answer.status, 200, answer.body.error); wait(answer.body, LOCKING); await shut(app, client, LOCKING);
    // Somebody who is not signed in sees no more than before.
    assert.deepEqual([(await browser(app)('/api/auth')).body.waiting, (await browser(app)('/api/auth')).body.occupied], [undefined, email]);
  } finally { await app.close(); }
  app = await accountApp(root, options); client = browser(app);
  try {
    assert.equal((await client('/api/auth/login', { method: 'POST', data })).body.waiting.line, SHUT); await app.store.cloud.retry(); await shut(app, client, LOCKING);
    // Locked now, and still without what opens it.
    at.remote.exec('UPDATE rex_workspaces SET lock=1'); await app.store.cloud.retry(); await shut(app, client, KEYLESS);
    app.store.cloud.keepCopyKey(COPY); await app.store.cloud.retry(); await open(app, client);
    const made = await client('/api/local-tasks', { method: 'POST', data: { title: 'Made at work' } }); assert.equal(made.status, 200, made.body.error); await app.store.cloud.flush(); assert.equal(app.store.cloud.status().pending, 0);
  } finally { await app.close(); }
  app = await accountApp(root, options); client = browser(app);
  try { at.state.down = true; assert.equal((await client('/api/auth/login', { method: 'POST', data })).body.current?.email, email, 'a desk that has arrived opens without internet'); await open(app, client); assert.ok(app.store.list('task').some(task => task.title === 'Made at work')); } finally { await app.close(); }
});

test('without internet the new computer waits too, for a copy that is not locked, and opens by itself', async () => {
  const { at } = await atHome(), root = temporary('door-off'); let clients = 0;
  // The desk is found, and then the internet is gone.
  const options = { cloudClientFactory: connection => { clients += 1; if (clients === 2) at.state.down = true; return at.clientFactory(connection); }, ownDatabase: true };
  let app = await accountApp(root, options), client = browser(app);
  try { wait((await client('/api/auth/cloud', { method: 'POST', data })).body, OFFLINE); await shut(app, client, OFFLINE); } finally { await app.close(); }
  app = await accountApp(root, options); client = browser(app);
  try {
    assert.equal((await client('/api/auth/login', { method: 'POST', data })).body.waiting.line, SHUT); await app.store.cloud.retry(); await shut(app, client, OFFLINE); at.state.down = false; await app.store.cloud.retry(); await open(app, client);
    assert.equal(existsSync(path.join(app.store.directory, 'turso.restore-pending')), false);
    // Whoever stops waiting can sign out.
    assert.equal((await client('/api/auth/logout', { method: 'POST', data: {} })).body.signedOut, true);
  } finally { await app.close(); }
});

test('a desk made on this computer never waits, with or without internet', async () => {
  const at = cloud(), root = temporary('door-own'), options = { cloudClientFactory: at.clientFactory, ownDatabase: true }; let app = await accountApp(root, options), client = browser(app);
  try {
    assert.equal((await client('/api/auth/create', { method: 'POST', data })).body.current.email, email); at.state.down = true; await client('/api/database/connect', { method: 'POST', data });
    assert.equal((await client('/api/auth')).body.current?.email, email); assert.equal((await client('/api/local-tasks', { method: 'POST', data: { title: 'Made offline' } })).status, 200);
  } finally { await app.close(); }
  app = await accountApp(root, options); client = browser(app);
  try { assert.equal((await client('/api/auth/login', { method: 'POST', data })).body.current?.email, email); at.state.down = false; await app.store.cloud.retry(); assert.ok(app.store.list('task').some(task => task.title === 'Made offline')); assert.equal(at.remote.prepare("SELECT count(*) AS n FROM rex_records WHERE kind='task' AND value LIKE '%Made offline%'").get().n, 1); } finally { await app.close(); }
});

test('first start without internet: after a restart the desk is still brought, and nothing goes up in its place', async t => {
  const at = cloud(), a = await computer(t, at); a.store.put('config', 'other', { word: 'the real one' }); a.store.put('task', 'local:1', { id: 'local:1', title: 'Task 1' }); await a.cloud.flush(); await a.close();
  at.state.down = true; let one = await computer(t, at); const file = path.join(one.directory, 'turso.restore-pending'); assert.ok(existsSync(file)); assert.equal(one.cloud.waiting, null); one.store.put('config', 'other', { word: 'made meanwhile' }); await one.close();
  at.state.down = false; one = await computer(t, at, { directory: one.directory }); assert.deepEqual([one.store.get('config', 'other').word, one.store.get('task', 'local:1')?.title, existsSync(file)], ['the real one', 'Task 1', false]);
  assert.match(at.remote.prepare("SELECT value FROM rex_records WHERE kind='config' AND id='other'").get().value, /the real one/);
  // A file from before does not shut the door, and neither does one of a desk that has arrived.
  await one.close(); writeFileSync(file, 'bring'); one = await computer(t, at, { directory: one.directory }); assert.equal(one.cloud.waiting, null); assert.ok(readFileSync(path.join(one.directory, 'turso.migrated'), 'utf8'));
});
