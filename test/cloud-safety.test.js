import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { TursoSync } from '../src/turso.js';
import { Memory, USER_STARTER } from '../src/memory.js';

// Hotfix (audit 8): cloud backup and sync never delete or overwrite the person's data. A local in-memory stand-in for the
// cloud database only: no real account or cloud data is touched.
const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const URL_ = 'libsql://rex-test.example.invalid';
function fakeTurso() {
  const remote = new DatabaseSync(':memory:'), network = { online: true, failRestore: false };
  const clientFactory = () => ({
    async batch(statements) {
      if (!network.online) throw new Error('fetch failed'); remote.exec('BEGIN');
      try { for (const statement of statements) typeof statement === 'string' ? remote.exec(statement) : remote.prepare(statement.sql).run(...statement.args); remote.exec('COMMIT'); }
      catch (error) { remote.exec('ROLLBACK'); throw error; }
    },
    async execute({ sql, args }) {
      if (!network.online) throw new Error('fetch failed');
      if (network.failRestore && /FROM rex_records WHERE workspace=\? AND \(kind>\?/.test(sql)) throw new Error('fetch failed: timed out');
      return { rows: remote.prepare(sql).all(...args) };
    },
    close() {},
  });
  return { remote, network, clientFactory };
}
const open = async (directory, turso, extra = {}) => {
  const store = new Store(directory);
  store.cloud = new TursoSync(store, { clientFactory: turso.clientFactory, retryMs: 600000, ...extra });
  return store;
};
const twin = (from, label) => { const directory = temporary(label); for (const file of ['workspace.id', 'vault.key']) copyFileSync(path.join(from, file), path.join(directory, file)); return directory; };

test('a restore that fails on a new computer is tried again on the next start, and its defaults never overwrite the backup', async () => {
  const original = temporary('restore-a'), turso = fakeTurso();
  const first = await open(original, turso);
  await first.cloud.connect({ url: URL_, authToken: 'k' });
  first.saveConfig({ ...first.config(), repositories: [{ name: 'shop', path: 'D:\\shop', baseBranch: 'main', targetBranch: 'main' }] });
  first.put('task', 'task-1', { id: 'task-1', title: 'Keep me' });
  await first.cloud.flush(); await first.cloud.close(); first.close();
  const cloudConfig = () => turso.remote.prepare("SELECT value FROM rex_records WHERE kind='config' AND id='main'").get()?.value;
  const before = cloudConfig();

  const directory = twin(original, 'restore-b');
  turso.network.failRestore = true;
  const second = await open(directory, turso);
  await second.cloud.connect({ url: URL_, authToken: 'k' });
  assert.equal(second.list('task').length, 0, 'the download failed');
  await second.cloud.close(); second.close();
  assert.equal(cloudConfig(), before, 'nothing was uploaded over the backup');

  // Quit and open again, now online: the restore runs, and the backup is still the person's.
  turso.network.failRestore = false;
  const again = await open(directory, turso);
  assert.equal(again.fresh, false, 'it no longer looks like a new computer');
  await again.cloud.open();
  assert.equal(again.get('task', 'task-1')?.title, 'Keep me', 'the backup came down');
  assert.equal(again.config().repositories[0]?.name, 'shop');
  await again.cloud.flush();
  assert.equal(cloudConfig(), before, 'the backed-up settings were not replaced with the defaults');
  await again.cloud.close(); again.close();
});

test('a part of the backup turned off on one computer does not delete it on the other', async () => {
  const original = temporary('parts-a'), turso = fakeTurso();
  const first = await open(original, turso);
  await first.cloud.connect({ url: URL_, authToken: 'k' });
  first.put('task', 'task-1', { id: 'task-1', title: 'Mine' }); first.put('roommsg', 'm1', { id: 'm1', text: 'Hello' });
  await first.cloud.flush();
  const second = await open(twin(original, 'parts-b'), turso);
  await second.cloud.connect({ url: URL_, authToken: 'k' });
  assert.equal(second.get('task', 'task-1')?.title, 'Mine');
  first.cloud.setParts({ tasks: false, rooms: false }); await first.cloud.flush();
  const pulled = await second.cloud.pullLatest();
  assert.equal(pulled.pulled, true, JSON.stringify(pulled));
  assert.equal(second.get('task', 'task-1')?.title, 'Mine', 'the other computer keeps its tasks');
  assert.equal(second.get('roommsg', 'm1')?.text, 'Hello', 'and its group chat messages');
  assert.equal(first.get('task', 'task-1')?.title, 'Mine', 'turning it off kept them on the first computer too');
  await first.cloud.close(); first.close(); await second.cloud.close(); second.close();
});

test('chats off, a project kept out of the cloud and the history limit also remove the agents\' shared chats from the cloud', async () => {
  const turso = fakeTurso();
  const store = await open(temporary('chat-a'), turso);
  await store.cloud.connect({ url: URL_, authToken: 'k' });
  const workspace = store.cloud.workspace, count = () => turso.remote.prepare('SELECT COUNT(*) AS n FROM rex_chat WHERE workspace=?').get(workspace).n;
  const chat = (uid, runId, at = new Date().toISOString()) => turso.remote.prepare('INSERT INTO rex_chat(workspace,uid,run_id,kind,visible,value,created_at,v,node,deleted) VALUES(?,?,?,?,?,?,?,?,?,0)').run(workspace, uid, runId, 'agent-text', 1, '{}', at, '1', 'other');
  store.put('specialist', 'a1', { id: 'a1', name: 'Ann', runId: 'run-a1' }); store.put('run', 'run-a1', { id: 'run-a1', specialistId: 'a1' });
  chat('u1', 'run-a1'); chat('u2', 'run-other');
  store.cloud.forget('a1'); await store.cloud.flush();
  assert.deepEqual(turso.remote.prepare('SELECT uid FROM rex_chat').all().map(row => row.uid), ['u2'], 'the kept-out agent\'s chat left the cloud');
  store.cloud.setParts({ chats: false }); await store.cloud.flush();
  assert.equal(count(), 0, 'chats off empties the shared chats too');
  store.cloud.setParts({ chats: true }); await store.cloud.flush();
  const { Storage } = await import('../src/storage.js');
  chat('old', 'run-x', new Date(Date.now() - 40 * 86400000).toISOString()); chat('new', 'run-x');
  store.saveConfig({ ...store.config(), keepHistory: 30 });
  new Storage({ store }).dropOldHistory(); await store.cloud.flush();
  assert.deepEqual(turso.remote.prepare('SELECT uid FROM rex_chat').all().map(row => row.uid), ['new'], 'older than the history limit goes');
  await store.cloud.close(); store.close();
});

test('a restore replaces the blank about-me page a new computer starts with, and a blank page is never backed up', async () => {
  const original = temporary('memory-a'), memory = temporary('memory-dir'), turso = fakeTurso();
  const first = await open(original, turso);
  await first.cloud.connect({ url: URL_, authToken: 'k' });
  const workspace = first.cloud.workspace;
  turso.remote.prepare('INSERT INTO rex_files(workspace,path,size,data,updated_at) VALUES(?,?,?,?,?)').run(workspace, 'memory/user.md', 10, first.encryptBytes(Buffer.from('# About the person\n- Likes short answers')), new Date().toISOString());
  await first.cloud.close(); first.close();
  // A new computer: startup writes the blank pages before the backup comes down.
  new Memory(memory).ensure();
  assert.equal(readFileSync(path.join(memory, 'user.md'), 'utf8'), USER_STARTER);
  const second = await open(twin(original, 'memory-b'), turso);
  second.cloud.files.memoryDirectory = memory;
  await second.cloud.connect({ url: URL_, authToken: 'k' });
  for (let i = 0; i < 100 && !/short answers/.test(readFileSync(path.join(memory, 'user.md'), 'utf8')); i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.match(readFileSync(path.join(memory, 'user.md'), 'utf8'), /short answers/, 'the saved page came back over the blank one');
  assert.ok(!second.cloud.files.walk().some(item => item.key === 'memory/chat-style.md'), 'the starter chat style is not backed up either');
  writeFileSync(path.join(memory, 'user.md'), USER_STARTER);
  assert.ok(!second.cloud.files.walk().some(item => item.key === 'memory/user.md'), 'a blank page is never uploaded over the saved one');
  await second.cloud.close(); second.close();
});
