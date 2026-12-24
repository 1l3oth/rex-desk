import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { copyFileSync, existsSync } from 'node:fs';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { ProjectRules } from '../src/project-rules.js';
import { TursoSync } from '../src/turso.js';
import { fakeTurso } from './fake-cloud.js';
import { temporary } from './helpers.js';

function setup() {
  const store = new Store(temporary('rules')), project = temporary('rules-project');
  const desk = new Desk(store, { root: temporary('rules-root'), memoryDirectory: temporary('rules-memory'), runnerFactory: () => ({ start: async () => ({ status: 'completed' }), interrupt: async () => {}, close() {} }) });
  desk.closed = true;
  desk.memory.list = () => [{ slug: 'shop', name: 'shop', path: project }];
  const writes = [], cloud = store.cloud;
  cloud.connection = { url: 'libsql://test.invalid' };
  cloud.enqueue = (sql, args) => writes.push({ sql, args });
  cloud.schedule = () => {};
  const agent = (id, extra = {}) => store.put('specialist', id, { id, kind: 'specialist', name: `${id}_bot`, slug: id, projectSlug: 'shop', projectPath: project, provider: 'claude', ...extra });
  return { store, desk, writes, agent, project, close: async () => { await desk.shutdown(); store.close(); } };
}
const wrote = (writes, kind) => writes.filter(item => /^INSERT INTO rex_records/.test(item.sql) && item.args[1] === kind).length;

test('a project kept out of the cloud: its chats skip the cloud, the card stays shared, what was there is deleted, and it syncs back', async () => {
  const { store, desk, writes, agent, close } = setup();
  try {
    agent('a1'); agent('other', { projectSlug: 'web' });
    store.put('run', 'r1', { id: 'r1', specialistId: 'a1', role: 'specialist', state: 'finished' });
    store.event('r1', 'human-message', { text: 'hello' }, true);
    store.put('chatcopy', 'r1', { id: 'r1', agentId: 'a1', run: {}, events: [] });
    assert.ok(wrote(writes, 'run') && wrote(writes, 'chatcopy'), 'before the rule, the chat goes to the cloud');

    writes.length = 0;
    assert.deepEqual(desk.projectRules.set('shop', { noCloud: true }), { slug: 'shop', pinned: false, noCloud: true, agents: 1 });
    assert.equal(store.get('specialist', 'a1').noCloud, true); assert.equal(Boolean(store.get('specialist', 'other').noCloud), false);
    assert.ok(wrote(writes, 'specialist'), 'the agent card is still shared, so every computer knows the rule');
    const deleted = writes.filter(item => /^DELETE FROM/.test(item.sql)).map(item => `${item.sql.split(' WHERE')[0]}:${item.args.slice(-2).join('/')}`);
    assert.ok(deleted.includes('DELETE FROM rex_records:run/r1') && deleted.includes('DELETE FROM rex_shared:chatcopy/r1'), deleted.join('\n'));
    assert.ok(writes.some(item => /^DELETE FROM rex_events/.test(item.sql) && item.args[1] === 'r1'));
    assert.ok(!writes.some(item => /^INSERT INTO rex_shared/.test(item.sql) && item.args[0] === 'chatcopy'), 'no "deleted" mark is shared: the other computers keep their copy');

    writes.length = 0;
    store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'running' }); store.event('r1', 'agent-text', { text: 'secret' }, true);
    store.put('chatcopy', 'r1', { id: 'r1', agentId: 'a1', run: {}, events: [{ text: 'secret' }] });
    store.put('peercmd', 'c1', { id: 'c1', agentId: 'a1', action: 'say', input: { text: 'secret' } });
    store.put('interaction', 'i1', { id: 'i1', runId: 'r1', state: 'pending' });
    assert.deepEqual(writes.filter(item => /^INSERT/.test(item.sql)), [], 'nothing of the project is written to the cloud');
    assert.equal(store.db.prepare("SELECT COUNT(*) AS total FROM changes WHERE kind='chatcopy' AND id='r1'").get().total, 1, 'it still travels straight between the computers');
    store.put('run', 'r2', { id: 'r2', specialistId: 'other', state: 'finished' });
    assert.equal(wrote(writes, 'run'), 1, 'another project is not affected');

    const fresh = store.put('specialist', 'a2', { id: 'a2', kind: 'specialist', name: 'a2_bot', slug: 'a2', projectSlug: 'shop' });
    assert.equal(desk.projectRules.inherit(fresh).noCloud, true, 'a new agent takes the rule of its project');

    writes.length = 0;
    desk.projectRules.set('shop', { noCloud: false });
    assert.ok(wrote(writes, 'run') && wrote(writes, 'chatcopy') && wrote(writes, 'peercmd') && wrote(writes, 'interaction'), 'turned off: everything goes back up');
    assert.equal(writes.filter(item => /^INSERT INTO rex_events/.test(item.sql) && item.args[2] === 'r1').length, 2);
  } finally { await close(); }
});

test('schedules follow the cloud setting of their agent', async () => {
  const { store, desk, writes, agent, close } = setup(), rows = () => writes.filter(item => item.args.includes('schedmsg')).map(item => `${item.sql.split(' ')[0]} ${item.args.find(arg => /^s\d$/.test(arg))}`);
  try {
    agent('a1'); agent('other', { projectSlug: 'web' });
    const save = (id, agentId, text = 'Round') => store.put('schedmsg', id, { id, agentId, text, on: true });
    save('s1', 'a1'); save('s2', 'other'); assert.deepEqual(rows(), ['INSERT s1', 'INSERT s2']);
    writes.length = 0; desk.projectRules.set('shop', { noCloud: true }); assert.deepEqual(rows(), ['DELETE s1']);
    writes.length = 0; save('s1', 'a1', 'Changed'); save('s2', 'other', 'Changed'); assert.deepEqual(rows(), ['INSERT s2']); assert.equal(store.get('schedmsg', 's1').text, 'Changed');
    // The setting was made with a version before this one.
    writes.length = 0; store.put('cloudkept', 'a1', { id: 'a1', at: '2026-12-01T00:00:00.000Z', removed: 1 }); desk.projectRules.sweep(); desk.projectRules.sweep(); assert.deepEqual(rows(), ['DELETE s1'], 'once');
    writes.length = 0; desk.projectRules.set('shop', { noCloud: false }); assert.deepEqual(rows(), ['INSERT s1']);
  } finally { await close(); }
});

// Two computers with one cloud database. Mai works on b; the other one is a. old: b has the version before this one, which takes every schedule missing in the cloud as removed.
async function twoComputers(t, { old = false } = {}) {
  const hub = fakeTurso(), folders = [temporary('rules-a'), temporary('rules-b')], project = temporary('rules-two');
  const open = async (at, before = false) => {
    const store = new Store(folders[at]), cloud = store.cloud = new TursoSync(store, { clientFactory: hub.clientFactory, retryMs: 3600000 }), desk = new Desk(store, { root: temporary('rules-root'), memoryDirectory: temporary('rules-memory'), runnerFactory: () => ({ start: async () => {}, interrupt: async () => {} }) });
    desk.closed = true; desk.memory.list = () => [{ slug: 'shop', name: 'shop', path: project }];
    if (before) { const priv = store.isPrivate.bind(store); store.isPrivate = (kind, value) => !['schedmsg', 'schedgone'].includes(kind) && priv(kind, value); const forget = cloud.forget.bind(cloud); cloud.forget = id => forget(id, { schedules: false }); }
    if (existsSync(path.join(folders[at], 'turso.connection'))) await cloud.open(); else await cloud.connect({ url: 'libsql://rex-test.example.invalid', authToken: 'made-up' });
    const side = { store, desk, cloud, ids: () => store.list('schedmsg').map(item => `${item.id} ${item.text}`).sort(), close: async () => { if (store.closed) return; await cloud.close(); store.close(); } };
    t.after(side.close); return side;
  };
  const start = async (at, before = false) => { const side = await open(at, before), result = await side.cloud.pullLatest(); assert.equal(result.pulled, true, result.reason); side.desk.projectRules.sweep(); if (before) for (const { schedules, ...note } of side.store.list('cloudkept').filter(note => note.id === 'mai')) { assert.ok(schedules); side.store.put('cloudkept', note.id, note); } await side.cloud.flush(); return side; };
  let a = await open(0); await a.cloud.flush(); for (const file of ['workspace.id', 'vault.key', 'turso.connection']) copyFileSync(path.join(folders[0], file), path.join(folders[1], file));
  let b = await open(1, old);
  a.store.put('specialist', 'mai', { id: 'mai', kind: 'specialist', name: 'Mai', slug: 'mai', projectSlug: 'shop', projectPath: project, provider: 'claude', node: b.store.nodeId });
  for (const id of ['s1', 's2']) a.store.put('schedmsg', id, { id, agentId: 'mai', text: 'Round', on: true }); await a.cloud.flush(); await b.close(); b = await start(1, old);
  assert.deepEqual(b.ids(), ['s1 Round', 's2 Round']); assert.equal(b.desk.peers.isRemote(b.store.get('specialist', 'mai')), false); assert.equal(a.desk.peers.isRemote(a.store.get('specialist', 'mai')), true);
  const there = () => hub.remote.prepare("SELECT id FROM rex_records WHERE kind='schedmsg' ORDER BY id").all().map(row => row.id).join(' ');
  return { hub, a, b, start, there };
}

for (const old of [true, false]) test(`set to stay off the cloud on the other computer: the schedules stay on the computer the agent works on${old ? ', which is not updated yet' : ''}`, async t => {
  let { a, b, start, there } = await twoComputers(t, { old }); await b.close();
  a.desk.projectRules.set('shop', { noCloud: true }); a.desk.projectRules.sweep(); await a.cloud.flush(); assert.equal(there(), 's1 s2', 'only its own computer takes them out');
  await a.close(); a = await start(0);
  for (let turn = 0; turn < 2; turn++) { b = await start(1, old); assert.deepEqual(b.ids(), ['s1 Round', 's2 Round'], `start ${turn}`); await b.close(); }
  b = await start(1); assert.equal(there(), '', 'updated: now they are out of the cloud'); await a.close(); a = await start(0); assert.deepEqual(a.ids(), ['s1 Round', 's2 Round']);
  await b.close(); b = await start(1); assert.deepEqual(b.ids(), ['s1 Round', 's2 Round']);
});

for (const first of ['its own computer', 'the other one']) test(`back in the cloud while its own computer was off: nothing is lost there, ${first} starts first`, async t => {
  let { hub, a, b, start, there } = await twoComputers(t);
  a.desk.projectRules.set('shop', { noCloud: true }); await a.cloud.flush(); await b.close(); b = await start(1); assert.equal(there(), '');
  b.store.put('schedmsg', 's3', { id: 's3', agentId: 'mai', text: 'Only there', on: true }); b.store.put('schedmsg', 's1', { ...b.store.get('schedmsg', 's1'), text: 'Changed there', updatedAt: new Date().toISOString() });
  b.store.put('schedgone', 's2', { id: 's2', agentId: 'mai' }); b.store.delete('schedmsg', 's2'); await b.cloud.flush(); await b.close();
  a.desk.projectRules.set('shop', { noCloud: false }); await a.cloud.flush(); assert.equal(there(), '', 'the old copies of the other computer do not go up');
  const now = ['s1 Changed there', 's3 Only there'];
  if (first === 'the other one') { await a.close(); a = await start(0); }
  for (let turn = 0; turn < 2; turn++) { b = await start(1); assert.deepEqual(b.ids(), now, `start ${turn}`); assert.equal(there(), 's1 s3'); assert.equal(b.store.get('cloudkept', 'mai'), undefined); await b.close(); await a.close(); a = await start(0); assert.deepEqual(a.ids(), now); }
  // From here on one that is missing in the cloud was removed.
  hub.remote.exec("DELETE FROM rex_records WHERE kind='schedmsg' AND id='s3'"); b = await start(1); assert.deepEqual(b.ids(), ['s1 Changed there']);
});

test('one made or changed on the other computer just before it was kept off the cloud: its own computer takes it in, then it leaves the cloud', async t => {
  for (const seen of [false, true]) {
    let { hub, a, b, start, there } = await twoComputers(t); if (seen) { b.desk.projectRules.set('shop', { noCloud: true }); await b.cloud.flush(); } await b.close();
    a.store.put('schedmsg', 's3', { id: 's3', agentId: 'mai', text: 'New there', on: true }); await a.cloud.flush(); if (!seen) a.desk.projectRules.set('shop', { noCloud: true }); await a.cloud.flush(); assert.match(there(), /s3/);
    for (let turn = 0; turn < 2; turn++) { b = await start(1); assert.deepEqual(b.ids(), ['s1 Round', 's2 Round', 's3 New there'], `start ${turn}`); assert.equal(there(), '', `start ${turn}`); await b.close(); }
    await a.close(); a = await start(0); assert.ok(a.ids().includes('s3 New there')); assert.equal(there(), ''); assert.ok(hub);
  }
});

test('back in the cloud: the mark goes and the upload is queued together, or neither', async () => {
  const { store, desk, writes, agent, close } = setup();
  try {
    agent('a1'); store.put('schedmsg', 's1', { id: 's1', agentId: 'a1', text: 'Round', on: true }); desk.projectRules.set('shop', { noCloud: true }); assert.ok(store.get('cloudkept', 'a1')); store.put('specialist', 'a1', { ...store.get('specialist', 'a1'), noCloud: false });
    const send = store.cloud.enqueue; writes.length = 0; store.cloud.enqueue = (sql, args) => { if (args.includes('schedmsg')) throw new Error('disk full'); }; assert.throws(() => desk.projectRules.sweep(), /disk full/); assert.ok(store.get('cloudkept', 'a1'), 'still marked');
    store.cloud.enqueue = send; desk.projectRules.sweep(); assert.ok(!store.get('cloudkept', 'a1')); assert.equal(wrote(writes, 'schedmsg'), 1);
  } finally { await close(); }
});

test('an agent kept off the cloud moves here: the schedules this computer still had are off, with one line, and nothing starts by itself', async () => {
  for (const noCloud of [true, false]) {
    const { store, desk, agent, close } = setup(), sent = [];
    try {
      agent('mv', { node: 'work-pc', runId: 'r9', noCloud }); store.put('run', 'r9', { id: 'r9', specialistId: 'mv', role: 'specialist', state: 'finished' });
      for (const [id, on] of [['s1', true], ['s2', true], ['s3', false]]) store.put('schedmsg', id, { id, agentId: 'mv', text: `Round ${id}`, repeat: 'daily', time: '09:00', nextAt: '2026-12-01T09:00:00.000Z', on, sent: 0 });
      desk.peers.statusOf = () => ({ state: 'idle', label: 'Idle' }); desk.specialistTurn = async id => { sent.push(id); return { id: '' }; };
      await desk.projectRules.move('mv'); assert.equal(store.get('specialist', 'mv').node, store.nodeId);
      const lines = store.events('r9', { visible: true }).filter(event => event.kind === 'schedule-late').map(event => event.message);
      assert.deepEqual(desk.schedules.list('mv').map(item => item.on), noCloud ? [false, false, false] : [true, true, false]); assert.equal(lines.length, noCloud ? 1 : 0);
      if (noCloud) { assert.match(lines[0], /kept off the cloud.*off now: "Round s1", "Round s2"\. Check them/); await desk.schedules.tick(new Date()); assert.deepEqual(sent, []); }
    } finally { await close(); }
  }
});

// One chat of Mai with everything that belongs to it, and its notes. text tells one version from another.
const chatKinds = ['run', 'chatcopy', 'chatfile', 'interaction', 'artifact', 'agentnote', 'agentnotehist', 'pin', 'memnote', 'memversion'];
function chat({ store }, id, text) {
  const save = (kind, name, value) => store.put(kind, name, { id: name, text, ...value });
  save('run', id, { specialistId: 'mai', role: 'specialist', state: 'finished' }); store.event(id, 'human-message', { text }, true); save('chatcopy', id, { agentId: 'mai', run: { id }, events: [] }); save('chatfile', `file-${id}`, { agentId: 'mai' });
  for (const kind of ['interaction', 'artifact']) save(kind, `${kind}-${id}`, { runId: id });
  save('agentnote', 'mai:memory', { agentId: 'mai', kind: 'memory' }); save('agentnotehist', `mai:memory:${id}`, { agentId: 'mai' }); save('pin', `pin-${id}`, { chat: 'agent:mai', agentId: 'mai' });
  save('memnote', `agent:mai:${id}`, { layer: 'agent', name: id, body: text, version: 1 }); save('memversion', `agent:mai:${id}|1`, { noteId: `agent:mai:${id}`, body: text });
}
const has = ({ store }) => Object.fromEntries(chatKinds.map(kind => [kind, store.list(kind).map(item => `${item.id}: ${item.text}`).sort()]));
const inCloud = hub => Object.fromEntries(chatKinds.map(kind => [kind, hub.remote.prepare('SELECT value FROM rex_records WHERE kind=? ORDER BY id').all(kind).map(row => JSON.parse(row.value)).map(item => `${item.id}: ${item.text}`).sort()]));

for (const before of [false, true]) test(`back in the cloud while its own computer was off: its chats, files and notes stay there and go up${before ? ', also when the cloud and the other computer have older ones' : ''}`, async t => {
  let { hub, a, b, start } = await twoComputers(t);
  if (before) { chat(b, 'r1', 'Old'); await b.cloud.flush(); await a.close(); a = await start(0); assert.deepEqual(has(a), has(b)); }
  a.desk.projectRules.set('shop', { noCloud: true }); await a.cloud.flush(); await b.close(); b = await start(1);
  chat(b, 'r1', 'New'); chat(b, 'r2', 'Second'); const all = has(b); await b.close(); b = await start(1); assert.deepEqual(has(b), all, 'a start while it is off the cloud'); assert.ok(!inCloud(hub).run.length); await b.close();
  a.desk.projectRules.set('shop', { noCloud: false }); await a.cloud.flush();
  for (let turn = 0; turn < 2; turn++) { b = await start(1); assert.deepEqual(has(b), all, `start ${turn}`); assert.deepEqual(inCloud(hub), all); await b.close(); }
  await a.close(); a = await start(0); assert.deepEqual(has(a), all, 'the other computer gets them');
  // From here on one that is missing in the cloud was removed.
  hub.remote.exec("DELETE FROM rex_records WHERE id='pin-r1'"); b = await start(1); assert.deepEqual(has(b), { ...all, pin: ['pin-r2: Second'] });
});

test('a chat that is only on the other computer stays there too, and its older copies never replace the newer ones in the cloud', async t => {
  let { hub, a, b, start } = await twoComputers(t); chat(b, 'r1', 'Old'); await b.cloud.flush(); await a.close(); a = await start(0);
  a.desk.projectRules.set('shop', { noCloud: true }); await a.cloud.flush(); await b.close(); b = await start(1); chat(b, 'r1', 'New'); a.store.put('run', 'r0', { id: 'r0', specialistId: 'mai', role: 'specialist', state: 'finished', text: 'Only on a' });
  b.desk.projectRules.set('shop', { noCloud: false }); await b.cloud.flush(); a.desk.projectRules.set('shop', { noCloud: false }); await a.cloud.flush();
  assert.deepEqual(inCloud(hub).run, ['r0: Only on a', 'r1: New'], 'while both are on'); await b.close(); b = await start(1); assert.deepEqual(has(b).run, ['r0: Only on a', 'r1: New']);
  a.desk.projectRules.set('shop', { noCloud: true }); await a.cloud.flush(); a.store.put('run', 'r00', { id: 'r00', specialistId: 'mai', role: 'specialist', state: 'finished', text: 'Also only on a' }); await a.close(); await b.close(); b = await start(1);
  b.desk.projectRules.set('shop', { noCloud: false }); await b.cloud.flush(); a = await start(0); assert.deepEqual(has(a).run, ['r00: Also only on a', 'r0: Only on a', 'r1: New'].sort()); assert.equal(inCloud(hub).run.length, 3);
});

test('what was removed on purpose while it was off the cloud stays removed, and so does the chat of a removed agent', async t => {
  let { hub, a, b, start } = await twoComputers(t); chat(b, 'r1', 'Old'); chat(b, 'r2', 'Other'); await b.cloud.flush(); await a.close(); a = await start(0);
  a.desk.projectRules.set('shop', { noCloud: true }); await a.cloud.flush(); await b.close(); b = await start(1);
  for (const [kind, id] of [['pin', 'pin-r1'], ['chatfile', 'file-r1'], ['agentnotehist', 'mai:memory:r1']]) b.store.delete(kind, id); await b.cloud.flush(); await b.close();
  for (const [kind, id] of [['pin', 'pin-r2'], ['memnote', 'agent:mai:r2']]) a.store.delete(kind, id);
  a.desk.projectRules.set('shop', { noCloud: false }); await a.cloud.flush();
  const right = side => { const now = has(side); assert.deepEqual([now.pin, now.chatfile, now.agentnotehist, now.memnote], [[], ['file-r2: Other'], ['mai:memory:r2: Other'], ['agent:mai:r1: Old']]); };
  for (let turn = 0; turn < 2; turn++) { b = await start(1); right(b); await b.close(); } const cloud = inCloud(hub); assert.deepEqual([cloud.pin, cloud.chatfile], [[], ['file-r2: Other']]); await a.close(); a = await start(0); right(a);
  a.desk.projectRules.set('shop', { noCloud: true }); await a.cloud.flush(); b = await start(1); chat(b, 'r3', 'Third'); await b.close(); a.store.delete('specialist', 'mai'); await a.cloud.flush();
  b = await start(1); assert.ok(!b.store.get('specialist', 'mai')); assert.deepEqual(inCloud(hub).run, []); await b.close(); b = await start(1); assert.deepEqual(has(b).run, []); assert.deepEqual(inCloud(hub).run, []);
});

const NOTES = ['agentnote', 'pin', 'memnote'], edit = ({ store }, text) => { for (const [kind, id] of [['agentnote', 'mai:memory'], ['pin', 'pin-r1'], ['memnote', 'agent:mai:r1']]) store.put(kind, id, { ...store.get(kind, id), text }); }, noted = side => { const now = has(side); return NOTES.map(kind => now[kind].map(line => line.split(': ').at(-1)).join()); };
const both = async ({ a, b, start }, first, look) => { await a.close(); await b.close(); for (let turn = 0; turn < 2; turn++) for (const at of first === 'a' ? [0, 1] : [1, 0]) { const side = await start(at); look(side, `computer ${at}, start ${turn}`); await side.close(); } };
for (const first of ['a', 'b']) for (const moved of [false, true]) test(`notes edited on the other computer while it was off the cloud are the ones that stay${moved ? ', also when the agent moved meanwhile' : ''}, ${first} starts first`, async t => {
  let { hub, a, b, start } = await twoComputers(t); chat(b, 'r1', 'Old'); await b.cloud.flush(); await a.close(); a = await start(0);
  a.desk.projectRules.set('shop', { noCloud: true }); await a.cloud.flush(); await b.close(); b = await start(1); const editor = moved ? b : a; edit(editor, 'New');
  if (moved) { a.store.put('specialist', 'mai', { ...a.store.get('specialist', 'mai'), node: a.store.nodeId }); await a.cloud.flush(); await b.close(); b = await start(1); }
  a.desk.projectRules.set('shop', { noCloud: false }); await a.cloud.flush();
  await both({ a, b, start }, first, () => {}); a = await start(0); b = await start(1); for (const side of [a, b]) assert.deepEqual(noted(side), ['New', 'New', 'New']);
  const cloud = inCloud(hub); for (const kind of NOTES) assert.match(cloud[kind].join(), /: New$/);
});

test('off the cloud and on again while the computer of the agent was off, or heard of both at once: its newer chat stays and goes up', async t => {
  for (const live of [false, true]) {
    let { hub, a, b, start } = await twoComputers(t); chat(b, 'r1', 'Old'); await b.cloud.flush(); await a.close(); a = await start(0); chat(b, 'r1', 'New'); await b.cloud.flush(); const all = has(b); if (!live) await b.close();
    a.desk.projectRules.set('shop', { noCloud: true }); await a.cloud.flush(); a.desk.projectRules.set('shop', { noCloud: false }); await a.cloud.flush(); assert.deepEqual(inCloud(hub).run, ['r1: Old']);
    if (live) { await b.desk.peers.pullTurso(); b.desk.projectRules.sweep(); await b.cloud.flush(); assert.deepEqual(inCloud(hub).run, ['r1: New']); }
    await both({ a, b, start }, 'b', (side, when) => assert.deepEqual(has(side), all, when)); assert.deepEqual(inCloud(hub), all);
  }
});

test('evidence deleted on one computer while it was off the cloud does not come back from the other', async t => {
  for (const [by, first] of [['a', 'a'], ['a', 'b'], ['b', 'a'], ['b', 'b']]) {
    let { hub, a, b, start } = await twoComputers(t); chat(b, 'r1', 'Old'); chat(b, 'r2', 'Other'); await b.cloud.flush(); await a.close(); a = await start(0); await b.close();
    a.desk.projectRules.set('shop', { noCloud: true }); await a.cloud.flush(); if (by === 'b') { b = await start(1); b.store.delete('artifact', 'artifact-r1'); await b.cloud.flush(); await b.close(); } else { a.store.delete('artifact', 'artifact-r1'); await a.cloud.flush(); }
    a.desk.projectRules.set('shop', { noCloud: false }); await a.cloud.flush();
    await both({ a, b, start }, first, (side, when) => { if (!when.startsWith('computer 0, start 0')) assert.deepEqual(has(side).artifact, ['artifact-r2: Other'], `${by} ${first} ${when}`); }); assert.deepEqual(inCloud(hub).artifact, ['artifact-r2: Other']);
  }
});

const NOTE_KINDS = ['agentnote', 'agentnotehist', 'pin', 'memnote', 'memversion'], noteRows = hub => Number(hub.remote.prepare(`SELECT (SELECT COUNT(*) FROM rex_records WHERE kind IN (${NOTE_KINDS.map(kind => `'${kind}'`)})) + (SELECT COUNT(*) FROM rex_shared WHERE deleted=0 AND kind IN (${NOTE_KINDS.map(kind => `'${kind}'`)})) AS n`).get().n);
const here = side => side.cloud.presence(side.desk.peers.self.name, {});
for (const first of ['a', 'b']) for (const earlier of [false, true]) test(`notes and memory leave the cloud too${earlier ? ', also for a project that was set before' : ''}, stay on both computers, and come back, ${first} starts first`, async t => {
  let { hub, a, b, start } = await twoComputers(t); chat(b, 'r1', 'Old'); b.store.put('pin', 'other', { id: 'other', chat: 'room:r', text: 'Not of this project' }); await b.cloud.flush(); await a.close(); a = await start(0); const all = has(b); await here(a); await here(b);
  if (earlier) for (const side of [a, b]) side.desk.projectRules.notesOut = async () => [];
  a.desk.projectRules.set('shop', { noCloud: true }); assert.deepEqual(await a.desk.projectRules.notesOut(), []); await a.cloud.flush(); assert.equal(noteRows(hub), earlier ? 12 : 2, 'the pin of a room stays');
  await both({ a, b, start }, first, (side, when) => { assert.deepEqual(has(side), all, when); }); assert.equal(noteRows(hub), 2);
  a = await start(0); assert.equal(noteRows(hub), 2); a.desk.projectRules.set('shop', { noCloud: false }); await a.cloud.flush(); await both({ a, b, start }, first, (side, when) => assert.deepEqual(has(side), all, when)); assert.deepEqual(inCloud(hub), all);
});

test('notes wait in the cloud while a computer has a version that would take them as removed, and leave it once that one is updated', async t => {
  let { hub, a, b, start } = await twoComputers(t); chat(b, 'r1', 'Old'); await b.cloud.flush(); await a.close(); a = await start(0); const all = has(b);
  // The line an older version writes, and the one it leaves when it closes.
  await here(b); hub.remote.prepare("UPDATE rex_presence SET name='Laptop', at=0, agents='{}' WHERE node=?").run(b.store.nodeId); await b.close();
  a.desk.projectRules.set('shop', { noCloud: true }); assert.deepEqual(await a.desk.projectRules.notesOut(), ['Laptop']); assert.deepEqual(a.desk.projectRules.list()[0].waits, ['Laptop']); await a.cloud.flush(); assert.equal(noteRows(hub), 10); assert.deepEqual(inCloud(hub).run, [], 'its chats are out already');
  await a.close(); a = await start(0); await here(a); assert.equal(noteRows(hub), 10); b = await start(1); await here(b); await b.cloud.flush(); assert.equal(noteRows(hub), 0, 'updated'); assert.deepEqual(has(b), all);
  await both({ a, b, start }, 'a', (side, when) => assert.deepEqual(has(side), all, when));
});

test('a note that is newer in the cloud than here is not taken out by this computer', async t => {
  const { hub, a, b } = await twoComputers(t); chat(b, 'r1', 'Old'); await b.cloud.flush(); await a.desk.peers.pullTurso(); await here(a); await here(b); edit(b, 'New'); await b.cloud.flush();
  a.desk.projectRules.set('shop', { noCloud: true }); await a.desk.projectRules.notesOut(); await a.cloud.flush(); for (const kind of NOTES) assert.match(inCloud(hub)[kind].join(), /: New$/);
  await a.cloud.pullLatest(); await a.cloud.flush(); assert.equal(noteRows(hub), 0); assert.deepEqual(noted(a), ['New', 'New', 'New']);
});

test('without the setting nothing more is asked of the cloud, and nothing is taken out', async t => {
  let { b, start } = await twoComputers(t); chat(b, 'r1', 'Old'); await b.cloud.flush(); await b.close(); b = await start(1); const seen = [], { client } = b.cloud, execute = client.execute, batch = client.batch;
  client.execute = input => { seen.push(input.sql); return execute.call(client, input); }; client.batch = (items, mode) => { seen.push(...items.map(item => item.sql || item)); return batch.call(client, items, mode); };
  await b.cloud.pullLatest(); b.desk.projectRules.sweep(); assert.deepEqual(await b.desk.projectRules.notesOut(), []); await b.cloud.flush(); assert.ok(seen.length); assert.deepEqual(seen.filter(sql => !/^SELECT kind,id,value FROM rex_records/.test(sql)), []);
});

test('a project that runs only on its computer: its agent never starts elsewhere and cannot be moved', async () => {
  const { store, desk, agent, close } = setup();
  try {
    agent('far', { node: 'work-pc', pinned: true, runId: 'r1' });
    store.put('run', 'r1', { id: 'r1', specialistId: 'far', role: 'specialist', state: 'finished', provider: 'claude' });
    await assert.rejects(desk.specialistTurn('far', { prompt: 'hi' }), /runs only on/);
    await assert.rejects(desk.resume('r1', { prompt: 'hi' }), /runs only on/);
    await assert.rejects(desk.projectRules.move('far'), /set to run only on/);
    assert.equal(store.get('specialist', 'far').node, 'work-pc');
    assert.deepEqual(desk.projectRules.list().map(item => [item.slug, item.pinned, item.here]), [['shop', true, true]]);
  } finally { await close(); }
});

test('an agent whose project folder is not on this computer does not start here', async () => {
  const { store, desk, agent, project, close } = setup();
  try {
    agent('lost', { projectSlug: 'gone', projectPath: path.join(os.tmpdir(), 'rex-desk-no-such-folder-xyz') });
    await assert.rejects(desk.specialistTurn('lost', { prompt: 'hi' }), /is not on this computer/);
    agent('found', { projectPath: path.join(os.tmpdir(), 'rex-desk-shop-on-the-other-computer') });
    assert.equal(desk.specialists.folder(store.get('specialist', 'found')), project);
  } finally { await close(); }
});

test('moving an agent here brings its chat, points it at the folder here, and starts a fresh session from a handoff', async () => {
  const { store, desk, agent, project, close } = setup();
  try {
    agent('mv', { node: 'work-pc', projectPath: path.join(os.tmpdir(), 'rex-desk-folder-on-the-other-computer'), runId: 'r9' });
    store.remote = true;
    store.put('chatcopy', 'r9', { id: 'r9', agentId: 'mv', node: 'work-pc', _v: '1', run: { id: 'r9', specialistId: 'mv', role: 'specialist', state: 'running', provider: 'claude', sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3', cwd: 'elsewhere', projectPath: 'elsewhere' },
      events: [{ sequence: 4, kind: 'human-message', visible: true, text: 'fix the cart', createdAt: '2026-11-13T01:00:00.000Z' }, { sequence: 5, kind: 'agent-text', visible: true, text: 'Cart fixed.', createdAt: '2026-11-13T01:01:00.000Z' }] });
    store.remote = false;
    desk.peers.statusOf = () => ({ state: 'idle', label: 'Idle' });
    const result = await desk.projectRules.move('mv');
    assert.equal(result.moved, true); assert.equal(result.messages, 2); assert.equal(result.folder, project);
    const moved = store.get('specialist', 'mv'), run = store.get('run', 'r9');
    assert.equal(moved.node, store.nodeId); assert.equal(moved.projectPath, project); assert.equal(moved.movedFrom, 'work-pc');
    assert.equal(run.projectPath, project); assert.equal(run.sessionId, undefined, 'the session of the other computer is not reopened'); assert.ok(run.handoffFile);
    const texts = store.events('r9', { visible: true }).map(event => [event.kind, event.text, event.createdAt]);
    assert.deepEqual(texts.slice(0, 2), [['human-message', 'fix the cart', '2026-11-13T01:00:00.000Z'], ['agent-text', 'Cart fixed.', '2026-11-13T01:01:00.000Z']]);
    await assert.rejects(desk.projectRules.move('mv'), /already works on this computer/);
    desk.memory.list = () => [];
    agent('gone', { node: 'work-pc' });
    await assert.rejects(desk.projectRules.move('gone'), /is not on this computer/);
  } finally { await close(); }
});

test('a move saves the work first and shows each step; when saving fails the agent stays where it was (L57)', async () => {
  const { store, desk, agent, close } = setup();
  try {
    desk.peers.statusOf = () => ({ state: 'idle', label: 'Idle' }); desk.peers.online = () => true;
    agent('mv3', { node: 'work-pc', runId: 'r11' });
    store.put('run', 'r11', { id: 'r11', role: 'specialist', specialistId: 'mv3', state: 'finished', createdAt: new Date().toISOString() });
    const asked = [];
    desk.handover.request = async (moving, input) => { asked.push([moving.id, input.to]); return { branch: 'rex/mv3/cart', head: 'abc123', committed: 'abc123', bundle: 'YnVuZGxl' }; };
    desk.handover.pickUp = async input => ({ worktree: input.directory, branch: input.branch, head: input.head });
    const result = await desk.projectRules.move('mv3');
    assert.equal(asked.length, 1, 'the other computer was asked to save the work first');
    assert.equal(result.branch, 'rex/mv3/cart'); assert.equal(store.get('specialist', 'mv3').node, store.nodeId);
    assert.equal(store.get('run', 'r11').worktree, result.worktree); assert.equal(store.get('run', 'r11').branch, 'rex/mv3/cart');
    const steps = store.events('r11', { visible: true, limit: 50 }).filter(event => event.kind === 'move-step').map(event => event.step);
    assert.deepEqual(steps, ['saved', 'committed', 'moved', 'picked-up']);
    const record = store.get('specialist', 'mv3').move;
    assert.equal(record.state, 'done'); assert.equal(record.to, store.nodeId); assert.equal(record.from, 'work-pc');
    for (const key of ['saved', 'committed', 'moved', 'pickedUp']) assert.ok(record.steps[key], `${key} has its time`);
    const done = store.get('specialist', 'mv3').move;
    assert.equal(done.state, 'done'); assert.deepEqual(done.steps, { saved: true, committed: true, moved: true, pickedUp: true }); assert.equal(done.error, '');
    assert.ok(Date.parse(done.at) > 0, 'at is the time of the last change');
    agent('mv4', { node: 'work-pc', runId: 'r12' });
    store.put('run', 'r12', { id: 'r12', role: 'specialist', specialistId: 'mv4', state: 'finished', createdAt: new Date().toISOString() });
    desk.handover.request = async () => { throw new Error("Desky's worktree is on master, where work is never committed, so its unsaved changes stayed."); };
    await assert.rejects(desk.projectRules.move('mv4'), /never committed/);
    assert.equal(store.get('specialist', 'mv4').node, 'work-pc', 'it stayed where it was');
    const failed = store.events('r12', { visible: true, limit: 50 }).filter(event => event.kind === 'move-step');
    assert.equal(store.get('specialist', 'mv4').move.state, 'failed'); assert.match(store.get('specialist', 'mv4').move.error, /never committed/);
    assert.equal(failed.length, 1); assert.equal(failed[0].step, 'failed'); assert.match(failed[0].text, /stayed on .*never committed/);
    const broken = store.get('specialist', 'mv4').move;
    assert.equal(broken.state, 'failed'); assert.match(broken.error, /never committed/); assert.deepEqual(broken.steps, { saved: false, committed: false, moved: false, pickedUp: false });
  } finally { await close(); }
});

test('Send to an agent that moves here saves the message and answers at once, then starts it once when the move is done (L114)', async () => {
  const { store, desk, agent, close } = setup();
  try {
    desk.peers.statusOf = () => ({ state: 'idle', label: 'Idle' }); desk.peers.online = () => true;
    agent('mv5', { node: 'work-pc', runId: 'r13' });
    store.put('run', 'r13', { id: 'r13', role: 'specialist', specialistId: 'mv5', provider: 'claude', state: 'finished', createdAt: new Date().toISOString() });
    let release; const gate = new Promise(resolve => { release = resolve; }), asked = [];
    desk.handover.request = async moving => { asked.push(moving.id); await gate; return { nothing: true }; };
    const sent = () => store.events('r13', { visible: true, limit: 50 }).filter(event => event.kind === 'human-message').map(event => event.text);
    const first = desk.projectRules.sendHere('r13', store.get('specialist', 'mv5'), 'resume', { prompt: 'fix the cart' });
    assert.deepEqual(first, { queued: true, moving: true });
    assert.deepEqual(sent(), ['fix the cart'], 'the message is saved before the move');
    assert.equal(store.get('specialist', 'mv5').move.state, 'running', 'the chat shows the agent moving here');
    assert.equal(desk.projectRules.movingHere('mv5'), true);
    desk.projectRules.sendHere('r13', store.get('specialist', 'mv5'), 'say', { text: 'and the checkout' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(asked.length, 1, 'the agent moves once');
    assert.equal(store.get('run', 'r13').state, 'finished', 'nothing starts before the move is done');
    release(); await desk.projectRules.moving.get('mv5');
    const run = store.get('run', 'r13');
    assert.equal(store.get('specialist', 'mv5').node, store.nodeId);
    assert.equal(run.state, 'queued', 'the agent starts once it is here'); assert.equal(run.followUp, 'fix the cart');
    assert.deepEqual(run.queued, ['and the checkout'], 'the second message waits for the next turn, not a second start');
    assert.deepEqual(sent(), ['fix the cart', 'and the checkout'], 'each message shows once');
    assert.equal(desk.projectRules.movingHere('mv5'), false);
    agent('mv6', { node: 'work-pc', runId: 'r14' });
    store.put('run', 'r14', { id: 'r14', role: 'specialist', specialistId: 'mv6', provider: 'claude', state: 'finished', createdAt: new Date().toISOString() });
    desk.handover.request = async () => { throw new Error('The relay did not answer.'); };
    desk.projectRules.sendHere('r14', store.get('specialist', 'mv6'), 'resume', { prompt: 'still there?' });
    await desk.projectRules.moving.get('mv6');
    assert.equal(store.get('specialist', 'mv6').node, 'work-pc');
    assert.ok(store.list('peercmd').some(command => command.runId === 'r14' && command.target === 'work-pc' && command.action === 'chat-say'), 'passed on to the other computer');
    assert.deepEqual(store.events('r14', { visible: true, limit: 50 }).filter(event => event.kind === 'human-message').map(event => event.text), ['still there?']);
  } finally { await close(); }
});

test('a chat whose conversation is on another computer shows the message first, starts after the fresh start, and a message sent meanwhile waits for the next turn (L114)', async () => {
  const { store, desk, close } = setup();
  try {
    store.put('run', 'r15', { id: 'r15', role: 'specialist', provider: 'claude', state: 'finished', sessionId: '0f3a8d71-d78d-409a-9a84-91fb162c1be4', createdAt: new Date().toISOString() });
    const runnerFactory = desk.runnerFactory; desk.runnerFactory = null;
    let release; const gate = new Promise(resolve => { release = resolve; });
    const facts = desk.handoffFacts.bind(desk); desk.handoffFacts = async (...args) => { await gate; return facts(...args); };
    const shown = () => store.events('r15', { visible: true, limit: 50 }).filter(event => event.kind === 'human-message').map(event => event.text);
    await desk.resume('r15', { prompt: 'fix the cart' });
    assert.deepEqual(shown(), ['fix the cart'], 'the message shows before the fresh start is done');
    assert.equal(store.get('run', 'r15').state, 'finished', 'the agent has not started yet');
    await desk.say('r15', 'and the checkout');
    assert.deepEqual(store.get('run', 'r15').queued, ['and the checkout']);
    release();
    for (let tries = 0; tries < 100 && store.get('run', 'r15').state !== 'queued'; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    const run = store.get('run', 'r15');
    assert.equal(run.state, 'queued', 'the agent starts once the fresh start is done'); assert.equal(run.sessionId, undefined); assert.ok(run.handoffFile);
    assert.equal(run.followUp, 'fix the cart'); assert.deepEqual(run.queued, ['and the checkout'], 'the second message waits for the next turn');
    assert.deepEqual(shown(), ['fix the cart', 'and the checkout'], 'each message shows once');
    assert.equal(desk.starting.has('r15'), false);
    desk.runnerFactory = runnerFactory;
  } finally { await close(); }
});

test('a message kept while an agent moves here is passed on once after Rex Desk closes and opens again mid-move (L114 review)', async () => {
  const { store, desk, agent, close } = setup();
  try {
    desk.peers.statusOf = () => ({ state: 'idle', label: 'Idle' }); desk.peers.online = () => true;
    agent('mv7', { node: 'work-pc', runId: 'r16' });
    store.put('run', 'r16', { id: 'r16', role: 'specialist', specialistId: 'mv7', provider: 'claude', state: 'finished', createdAt: new Date().toISOString() });
    desk.handover.request = () => new Promise(() => {});
    desk.projectRules.sendHere('r16', store.get('specialist', 'mv7'), 'resume', { prompt: 'fix the cart' });
    desk.projectRules.sendHere('r16', store.get('specialist', 'mv7'), 'say', { text: 'and the checkout' });
    assert.equal(store.list('movesend').length, 2, 'both messages are kept on this computer');
    let asked = 0; desk.handover.request = async () => { asked++; return { nothing: true }; };
    const reopened = new ProjectRules(desk); desk.projectRules = reopened;
    reopened.recoverSends(); reopened.recoverSends();
    await reopened.moving.get('mv7');
    const run = store.get('run', 'r16');
    assert.equal(asked, 1, 'one move'); assert.equal(store.get('specialist', 'mv7').node, store.nodeId);
    assert.equal(run.state, 'queued'); assert.equal(run.followUp, 'fix the cart'); assert.deepEqual(run.queued, ['and the checkout']);
    assert.equal(store.list('movesend').length, 0, 'nothing left to pass on again');
    assert.deepEqual(store.events('r16', { visible: true, limit: 50 }).filter(event => event.kind === 'human-message').map(event => event.text), ['fix the cart', 'and the checkout'], 'each shows once');
  } finally { await close(); }
});

test('a failed fresh start keeps the first message in front of the ones that waited, and the next send takes them all (L114 review)', async () => {
  const { store, desk, close } = setup();
  try {
    store.put('run', 'r17', { id: 'r17', role: 'specialist', provider: 'claude', state: 'finished', sessionId: '1f3a8d71-d78d-409a-9a84-91fb162c1be5', createdAt: new Date().toISOString() });
    const runnerFactory = desk.runnerFactory; desk.runnerFactory = null;
    let release; const gate = new Promise(resolve => { release = resolve; });
    const fresh = desk.freshStart.bind(desk); desk.freshStart = async () => { await gate; throw new Error('The handoff could not be written.'); };
    await desk.resume('r17', { prompt: 'fix the cart' });
    await desk.say('r17', 'and the checkout');
    release();
    for (let tries = 0; tries < 100 && !store.get('run', 'r17').freshRetry; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    let run = store.get('run', 'r17');
    assert.deepEqual(run.queued, ['fix the cart', 'and the checkout'], 'the first message is kept, in front');
    assert.equal(run.freshRetry, true); assert.notEqual(run.state, 'queued', 'nothing waits on a runner that never comes');
    assert.match(store.events('r17', { visible: true, limit: 50 }).filter(event => event.kind === 'error').at(-1).message, /kept: send again or press Resume/);
    desk.freshStart = fresh;
    await desk.resume('r17', { prompt: 'and the total' });
    for (let tries = 0; tries < 100 && store.get('run', 'r17').state !== 'queued'; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    run = store.get('run', 'r17');
    assert.equal(run.state, 'queued'); assert.equal(run.followUp, 'fix the cart\nand the checkout\nand the total'); assert.deepEqual(run.queued, []); assert.equal(run.freshRetry, undefined);
    assert.deepEqual(store.events('r17', { visible: true, limit: 50 }).filter(event => event.kind === 'human-message').map(event => event.text), ['fix the cart', 'and the checkout', 'and the total'], 'each shows once');
    desk.runnerFactory = runnerFactory;
  } finally { await close(); }
});

test('Rex Desk that closes during a fresh start keeps the whole batch saved, and the retry after it starts the agent with it once (L114 review 2)', async () => {
  const { store, desk, close } = setup();
  try {
    store.put('run', 'r18', { id: 'r18', role: 'specialist', provider: 'claude', state: 'finished', sessionId: '2f3a8d71-d78d-409a-9a84-91fb162c1be6', queued: ['fix the cart', 'and the checkout'], freshRetry: true, createdAt: new Date().toISOString() });
    const runnerFactory = desk.runnerFactory; desk.runnerFactory = null;
    const fresh = desk.freshStart.bind(desk); desk.freshStart = () => new Promise(() => {});
    await desk.resume('r18', { prompt: 'and the total' });
    let run = store.get('run', 'r18');
    assert.deepEqual(run.freshBatch, ['fix the cart\nand the checkout\nand the total'], 'the batch is saved on the run while the fresh start runs');
    assert.deepEqual(run.queued, []); assert.equal(run.freshRetry, undefined);
    desk.starting = new Set();
    desk.keepFreshBatches(); desk.keepFreshBatches();
    run = store.get('run', 'r18');
    assert.deepEqual(run.queued, ['fix the cart\nand the checkout\nand the total'], 'kept once'); assert.equal(run.freshRetry, true); assert.equal(run.freshBatch, undefined);
    assert.match(store.events('r18', { visible: true, limit: 50 }).filter(event => event.kind === 'error').at(-1).message, /closed while this agent was starting fresh/);
    desk.freshStart = fresh;
    await desk.resume('r18', { prompt: '' });
    for (let tries = 0; tries < 100 && store.get('run', 'r18').state !== 'queued'; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    run = store.get('run', 'r18');
    assert.equal(run.state, 'queued'); assert.equal(run.followUp, 'fix the cart\nand the checkout\nand the total', 'the whole batch, once');
    assert.deepEqual(run.queued, []); assert.equal(run.freshBatch, undefined, 'cleared with the write that queued the agent');
    desk.runnerFactory = runnerFactory;
  } finally { await close(); }
});

test('a kept message stays saved until the agent takes it in: a failed or cut-off delivery is passed on after a restart exactly once (L114 review 2)', async () => {
  const { store, desk, agent, close } = setup();
  try {
    desk.peers.statusOf = () => ({ state: 'idle', label: 'Idle' }); desk.peers.online = () => true;
    agent('mv8', { node: store.nodeId, runId: 'r19' });
    store.put('run', 'r19', { id: 'r19', role: 'specialist', specialistId: 'mv8', provider: 'claude', state: 'finished', createdAt: new Date().toISOString() });
    const resume = desk.resume.bind(desk); let calls = 0;
    desk.resume = async () => { throw new Error('The agent could not start.'); };
    desk.projectRules.sendHere('r19', store.get('specialist', 'mv8'), 'resume', { prompt: 'fix the cart' });
    await desk.projectRules.moving?.get('mv8');
    assert.equal(store.list('movesend').length, 1, 'kept after the failed delivery'); assert.equal(store.list('movesend')[0].tries, 1);
    assert.match(store.events('r19', { visible: true, limit: 50 }).filter(event => event.kind === 'error').at(-1).message, /kept and is passed on when Rex Desk opens again/);
    desk.resume = async (...args) => { calls++; return resume(...args); };
    let reopened = new ProjectRules(desk); desk.projectRules = reopened;
    reopened.recoverSends(); await reopened.moving.get('mv8');
    let run = store.get('run', 'r19');
    assert.equal(calls, 1); assert.equal(run.state, 'queued'); assert.equal(run.followUp, 'fix the cart'); assert.equal(store.list('movesend').length, 0);
    store.put('run', 'r19', { ...store.get('run', 'r19'), state: 'finished', followUp: '' });
    const id = 'kept-2';
    store.put('movesend', id, { id, runId: 'r19', agentId: 'mv8', action: 'resume', input: { prompt: 'and the checkout' }, text: 'and the checkout', shown: null, at: new Date().toISOString(), order: 1 });
    await reopened.deliver('r19', 'mv8', 'resume', { prompt: 'and the checkout' }, 'and the checkout', null, id);
    assert.ok(store.get('run', 'r19').sentIds.includes(id), 'the run notes the message id in the write that takes it in');
    reopened = new ProjectRules(desk); desk.projectRules = reopened;
    reopened.recoverSends(); await reopened.moving.get('mv8');
    run = store.get('run', 'r19');
    assert.equal(calls, 2, 'delivered once, not again after the restart'); assert.equal(run.followUp, 'and the checkout'); assert.deepEqual(run.queued || [], []);
    assert.equal(store.list('movesend').length, 0, 'the record is dropped');
    desk.resume = resume;
    store.put('run', 'r20', { id: 'r20', role: 'specialist', provider: 'claude', state: 'finished', createdAt: new Date().toISOString() });
    const copy = { id: 'r20', node: 'work-pc', agentId: 'mv8' };
    await desk.peers.chatAction(copy, 'say', { text: 'and the total' }, { sendId: 'kept-3' });
    await desk.peers.chatAction(copy, 'say', { text: 'and the total' }, { sendId: 'kept-3' });
    assert.equal(store.list('peercmd').filter(item => item.runId === 'r20').length, 1);
  } finally { await close(); }
});

test('a message from the other computer is queued once when this computer restarts between queueing it and marking it done (L114 review 3)', async () => {
  const { store, desk, close } = setup();
  try {
    store.put('run', 'r21', { id: 'r21', role: 'specialist', provider: 'claude', state: 'finished', createdAt: new Date().toISOString() });
    const command = { id: 'cmd-21', target: desk.peers.self.id, node: 'work-pc', action: 'chat-say', runId: 'r21', input: { text: 'fix the cart', files: [] }, at: new Date().toISOString(), done: false };
    store.put('peercmd', command.id, command);
    const put = store.put.bind(store);
    store.put = (kind, id, value) => { if (kind === 'peercmd' && value?.done) throw new Error('closed'); return put(kind, id, value); };
    await desk.peers.runCommand(store.get('peercmd', command.id)).catch(() => {});
    store.put = put;
    let run = store.get('run', 'r21');
    assert.equal(run.state, 'queued'); assert.equal(run.followUp, 'fix the cart'); assert.ok(run.sentIds.includes('cmd-21'));
    assert.equal(store.get('peercmd', command.id).done, false, 'not marked done before the restart');
    desk.peers.running = new Set();
    await desk.peers.runCommand(store.get('peercmd', command.id));
    run = store.get('run', 'r21');
    assert.equal(run.followUp, 'fix the cart'); assert.deepEqual(run.queued || [], [], 'queued once');
    assert.equal(store.get('peercmd', command.id).done, true); assert.equal(store.get('peercmd', command.id).error, '');
  } finally { await close(); }
});
