import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Store, now } from '../src/store.js';
import { createApp } from '../src/server.js';
import { LinkedMemory, noteId, tokensOf } from '../src/linked-memory.js';
import { FileBackup } from '../src/file-backup.js';
import { temporary } from './helpers.js';

const shop = { agent: 'a-shop', project: 'shop', manager: false };

test('an agent reaches its own notes, its project and the person, never another agent or project', () => {
  const memory = new LinkedMemory(new Store(temporary('linked-reach')));
  memory.save({ layer: 'user', name: 'How to explain', body: 'Plain words.' });
  memory.save({ layer: 'project', scope: 'shop', name: 'How to run', body: 'npm test.' });
  memory.save({ layer: 'project', scope: 'blog', name: 'Blog deploy', body: 'Other project.' });
  memory.save({ layer: 'agent', scope: 'a-shop', name: 'Where I stopped', body: 'Cart page half done.', kind: 'stopped' });
  memory.save({ layer: 'agent', scope: 'a-blog', name: 'Blog notes', body: 'Not yours.' });
  assert.deepEqual(memory.reachable(shop).map(note => note.name).sort(), ['How to explain', 'How to run', 'Where I stopped']);
  assert.equal(memory.find(shop, 'Blog notes'), null);
  assert.throws(() => memory.find(shop, noteId('agent', 'a-blog', 'Blog notes')), /not in your memory/);
  assert.equal(memory.find(shop, '[[how to run]]').id, noteId('project', 'shop', 'How to run'));
  assert.equal(memory.reachable({ agent: 'main' }).length, 5, 'Rex Agent reads every layer');
  assert.deepEqual(memory.search(shop, 'deploy notes'), []);
  assert.equal(memory.search(shop, 'cart')[0].name, 'Where I stopped');
});

test('writes stay in their layer: the person\'s notes are suggestions, their rules are theirs', () => {
  const memory = new LinkedMemory(new Store(temporary('linked-write')));
  assert.equal(memory.write(shop, { name: 'Mine', body: 'x' }).id, noteId('agent', 'a-shop', 'Mine'));
  assert.equal(memory.write({ ...shop, agent: 'main' }, { name: 'Main note', body: 'x' }).scope, 'main');
  assert.throws(() => memory.write(shop, { layer: 'project', scope: 'blog', name: 'X', body: 'x' }), /own project/);
  assert.throws(() => memory.write(shop, { layer: 'manager', name: 'X', body: 'x' }), /Only a manager/);
  assert.equal(memory.write({ ...shop, manager: true }, { layer: 'manager', name: 'Team rhythm', body: 'x' }).scope, 'shop');
  assert.equal(memory.write(shop, { layer: 'user', name: 'Likes tea', body: 'Tea, not coffee.' }).status, 'asked');
  assert.throws(() => memory.write(shop, { layer: 'user', name: 'Likes tea', body: 'Coffee.' }), /theirs/);
  assert.throws(() => memory.write(shop, { layer: 'project', name: 'No pushes', body: 'x', kind: 'safety' }), /Only the person/);
  memory.save({ layer: 'project', scope: 'shop', name: 'No co-author lines', body: 'Never add them.', kind: 'rule', source: 'person' });
  assert.throws(() => memory.write(shop, { layer: 'project', name: 'No co-author lines', body: 'Fine to add them.', kind: 'rule' }), /came from the person/);
});

test('the index stays inside its token share: hub children fold first, then the oldest, and rules are counted, never dropped silently', () => {
  const memory = new LinkedMemory(new Store(temporary('linked-index')));
  memory.save({ layer: 'project', scope: 'shop', name: 'No pushes on Friday', body: 'Never push on Friday.', kind: 'rule' });
  const children = Array.from({ length: 60 }, (_, n) => `Step ${n}`);
  for (const name of children) memory.save({ layer: 'agent', scope: 'a-shop', name, body: `${name}: a long enough summary line about this part of the release checklist and its traps.` });
  memory.save({ layer: 'agent', scope: 'a-shop', name: 'Release checklist', body: children.map(name => `- [[${name}]]`).join('\n'), summary: 'Every release step, linked.', kind: 'hub' });
  const small = memory.index(shop, { budget: 300 });
  assert.ok(small.tokens <= 300, `${small.tokens} tokens`);
  assert.match(small.text, /\[\[Release checklist\]\] \(hub\): Every release step, linked\./);
  assert.doesNotMatch(small.text, /\[\[Step 1\]\]/);
  assert.match(small.text, /60 more notes: desk_memory_search finds them\./);
  assert.match(small.text, /1 rule and lessons: the ones that fit your work come to you before you act/);
  const roomy = memory.index(shop, { budget: 5000 });
  assert.equal(roomy.folded, 0); assert.match(roomy.text, /\[\[Step 59\]\]/);
  const tight = memory.index(shop, { budget: 60 });
  assert.ok(tight.tokens <= 60 || tight.notes === 0, `${tight.tokens} tokens`);
  assert.equal(tokensOf('abcd'), 1);
});

test('the markdown copy: one read-only file per note, a START.md with counts and main notes, and it follows changes and deletes', async () => {
  const memory = new LinkedMemory(new Store(temporary('linked-copy'))), dir = temporary('linked-copy-out');
  memory.save({ layer: 'user', name: 'How to explain', body: 'Plain words.' });
  const note = memory.save({ layer: 'agent', scope: 'a-shop', name: 'Cart: plan', body: 'See [[How to explain]].' });
  assert.deepEqual(await memory.exportMarkdown(dir, { label: (layer, scope) => (scope === 'a-shop' ? 'Shop agent' : scope) }), { notes: 2, changed: 2 });
  const start = readFileSync(path.join(dir, 'START.md'), 'utf8');
  assert.match(start, /^# Memory\n\nStart here\./);
  assert.match(start, /## agent-Shop agent\n1 note in \[notes\/agent-Shop agent\]\(notes\/agent-Shop%20agent\/\)/);
  assert.doesNotMatch(start, /Cart: plan/, 'a plain note has no line of its own');
  const file = path.join(dir, 'notes', 'agent-Shop agent', 'Cart- plan.md');
  assert.match(readFileSync(file, 'utf8'), /# Cart: plan\n\nSee \[\[How to explain\]\]\./);
  assert.throws(() => writeFileSync(file, 'edited'), /EPERM|EACCES/, 'the copy is read only');
  assert.deepEqual(await memory.exportMarkdown(dir, { label: (layer, scope) => (scope === 'a-shop' ? 'Shop agent' : scope) }), { notes: 2, changed: 0 }, 'nothing changed, nothing rewritten');
  memory.save({ layer: 'agent', scope: 'a-shop', name: 'Cart: plan', body: 'Updated.' });
  await memory.exportMarkdown(dir, { label: (layer, scope) => (scope === 'a-shop' ? 'Shop agent' : scope) });
  assert.match(readFileSync(file, 'utf8'), /Updated\./);
  memory.remove(note.id, { by: 'a-shop' });
  await memory.exportMarkdown(dir, { label: (layer, scope) => (scope === 'a-shop' ? 'Shop agent' : scope) });
  assert.equal(existsSync(file), false);
  assert.equal(existsSync(path.join(dir, 'notes', 'agent-Shop agent')), false);
});

test('a changed note is written again even when its file is newer, a restart rewrites nothing, and only leftovers are removed', async () => {
  const store = new Store(temporary('linked-copy-again')), memory = new LinkedMemory(store), dir = temporary('linked-copy-again-out'), file = name => path.join(dir, 'notes', 'person', name);
  const note = memory.save({ layer: 'user', name: 'Tea', body: 'Green.' }); memory.save({ layer: 'user', name: 'Bread', body: 'Rye.' });
  await memory.exportMarkdown(dir);
  writeFileSync(path.join(dir, 'notes', 'person', 'Left over.md'), 'old');
  const again = new LinkedMemory(store);
  assert.deepEqual(await again.exportMarkdown(dir), { notes: 2, changed: 1 }, 'only the leftover file goes');
  assert.equal(existsSync(file('Left over.md')), false);
  // Another computer's change can carry an older time than the file here.
  const third = new LinkedMemory(store); store.put('memnote', note.id, { ...note, body: 'Black.', version: 'other', updatedAt: '2026-01-01T00:00:00.000Z' });
  assert.equal((await third.exportMarkdown(dir)).changed, 1); assert.match(readFileSync(file('Tea.md'), 'utf8'), /Black\./);
  assert.equal((await third.exportMarkdown(dir, { stopped: () => true })).changed, 0);
});

test('with thousands of notes a chat start, a save and the note files stay quick, and START.md stays small', async () => {
  const store = new Store(temporary('linked-many')), memory = new LinkedMemory(store), dir = temporary('linked-many-out'), many = 6000;
  store.transaction(() => { for (let n = 0; n < many; n++) { const hub = n % 11 === 0, name = `Page ${n}`, id = noteId('user', '', name), body = hub ? Array.from({ length: 10 }, (_, k) => `- [[Page ${n + k + 1}]]`).join('\n') : `Text ${n}. See [[Page ${(n * 7) % many}]] and [[Missing ${n}]].`;
    store.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)').run('memnote', id, JSON.stringify({ id, layer: 'user', scope: '', name, summary: `Summary of page ${n}, long enough to fill the start page if every note had a line.`, body, kind: hub ? 'hub' : 'note', status: 'active', source: 'vault', version: `v${n}`, updatedAt: new Date(1766000000000 + n).toISOString() })); } });
  memory.save({ layer: 'agent', scope: 'a-shop', name: 'Mine', body: 'See [[Page 5]] and [[Nowhere]].' });
  const took = work => { const from = performance.now(); work(); return performance.now() - from; };
  // The old index needed over 40 seconds here. The limit is wide, for a busy test computer.
  assert.ok(took(() => assert.match(memory.index(shop).text, /\[\[Mine\]\]/)) < 2000, 'index');
  memory.save({ layer: 'agent', scope: 'a-shop', name: 'Mine too', body: 'x' });
  assert.ok(took(() => memory.index(shop)) < 2000, 'index after a save');
  assert.deepEqual(memory.wantedBy(noteId('agent', 'a-shop', 'Mine')), ['Nowhere']);
  // The files stand in for a slow disk: nothing is written, only counted.
  const wrote = []; memory.putFile = async (file, text) => { wrote.push([file, text]); return true; };
  assert.equal((await memory.exportMarkdown(dir)).notes, many + 2);
  const start = wrote.at(-1); assert.match(start[0], /START\.md$/); assert.ok(Buffer.byteLength(start[1]) < 50000, `${start[1].length} bytes`); assert.match(start[1], /6000 notes in \[notes\/person\]/);
  wrote.length = 0; memory.save({ layer: 'agent', scope: 'a-shop', name: 'Mine', body: 'Changed.' }); await memory.exportMarkdown(dir);
  assert.deepEqual(wrote.map(([file]) => path.basename(file)), ['Mine.md', 'START.md'], 'one saved note writes one note file');
});

test('agents use the four memory tools over MCP, each inside its own layers, and the desk writes START.md', async () => {
  const memoryDir = temporary('linked-mcp-memory'), before = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = memoryDir;
  const app = await createApp({ dataDirectory: temporary('linked-mcp'), port: 0 });
  const clients = [];
  const as = async runId => { const client = new Client({ name: 'memory-test', version: '1' }); await client.connect(new StreamableHTTPClientTransport(new URL(`${app.address}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${app.desk.scopeToken(runId)}` } } })); clients.push(client); return client; };
  const call = async (client, name, args = {}) => { const result = await client.callTool({ name, arguments: args }); const text = result.content[0].text; let body; try { body = JSON.parse(text); } catch { body = { error: text }; } return result.isError ? { error: String(body.error || text) } : body; };
  try {
    app.store.put('specialist', 'a-shop', { id: 'a-shop', name: 'Shop agent', projectSlug: 'shop', createdAt: now() });
    app.store.put('specialist', 'a-blog', { id: 'a-blog', name: 'Blog agent', projectSlug: 'blog', createdAt: now() });
    app.store.put('run', 'r-shop', { id: 'r-shop', role: 'specialist', specialistId: 'a-shop', state: 'running', createdAt: now() });
    app.store.put('run', 'r-blog', { id: 'r-blog', role: 'specialist', specialistId: 'a-blog', state: 'running', createdAt: now() });
    app.store.put('run', 'r-worker', { id: 'r-worker', role: 'worker', taskId: 't1', state: 'running', createdAt: now() });
    const shopAgent = await as('r-shop'), blogAgent = await as('r-blog'), worker = await as('r-worker');
    const names = (await shopAgent.listTools()).tools.map(item => item.name);
    for (const name of ['desk_memory_index', 'desk_memory_open', 'desk_memory_search', 'desk_memory_write']) assert.ok(names.includes(name), name);
    assert.ok(!(await worker.listTools()).tools.some(item => ['desk_memory_index', 'desk_memory_open', 'desk_memory_search', 'desk_memory_write'].includes(item.name)), 'a task worker does not load them up front');

    assert.equal((await call(shopAgent, 'desk_memory_write', { layer: 'project', name: 'How to run', body: 'npm test, then npm start.', kind: 'howto' })).saved, true);
    const own = await call(shopAgent, 'desk_memory_write', { name: 'Cart plan', body: 'Follow [[How to run]]. Ask about [[Payment page]].' });
    assert.deepEqual(own.notYetWritten, ['Payment page']);
    assert.match((await call(shopAgent, 'desk_memory_write', { name: 'Keys', body: 'api_key = abcdef123456' })).error, /key, token or password/);
    const index = await call(shopAgent, 'desk_memory_index');
    assert.match(index.text, /## Your own\n- \[\[Cart plan\]\]: Follow/);
    assert.match(index.text, /## Project: shop\n- \[\[How to run\]\] \(howto\)/);
    const opened = await call(shopAgent, 'desk_memory_open', { note: 'how to run' });
    assert.equal(opened.body, 'npm test, then npm start.');
    assert.deepEqual(opened.backlinks.map(item => item.name), ['Cart plan']);
    assert.equal((await call(shopAgent, 'desk_memory_search', { query: 'cart' }))[0].name, 'Cart plan');

    assert.equal((await call(blogAgent, 'desk_memory_index')).notes, 0, 'another project sees none of it');
    assert.equal((await call(blogAgent, 'desk_memory_open', { note: 'Cart plan' })).found, false);
    assert.match((await call(blogAgent, 'desk_memory_open', { note: own.id })).error, /not in your memory/);
    assert.match(JSON.stringify(await call(worker, 'desk_run', { use: 'desk_memory_index' })), /Only an agent has a memory/);

    await app.desk.copyMemory();
    const start = readFileSync(path.join(memoryDir, 'memory', 'START.md'), 'utf8');
    assert.match(start, /## agent-Shop agent\n1 note in /);
    assert.ok(existsSync(path.join(memoryDir, 'memory', 'notes', 'agent-Shop agent', 'Cart plan.md')));
    assert.ok(!(statSync(path.join(memoryDir, 'memory', 'notes', 'project-shop', 'How to run.md')).mode & 0o200), 'read only');
  } finally {
    for (const client of clients) await client.close().catch(() => {});
    await app.close();
    if (before === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = before;
  }
});

test('the file backup leaves the markdown copy out: notes sync by themselves and a private agent\'s notes never upload', () => {
  const backup = new FileBackup({ store: { directory: temporary('linked-backup'), privateAgent: () => false, privateRun: () => false } });
  assert.equal(backup.kept('memory/memory/'), true);
  assert.equal(backup.kept('memory/projects/'), false);
});
