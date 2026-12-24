// "Keep out of the cloud": what the box says is what is true, and what it promises to take out is out.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { copyFileSync, existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { TursoSync } from '../src/turso.js';
import { fakeTurso, accountApp, browser } from './fake-cloud.js';
import { temporary } from './helpers.js';

const DESK = ['notice', 'team-task', 'team-report', 'movesend', 'delivery', 'wait'], SHARED = ['chatsplit', 'handover'], MEMORY = ['memnote', 'memversion'];
const ALL = [...DESK, ...SHARED, ...MEMORY];
const until = async (look, ms = 8000) => { const end = Date.now() + ms; while (!look()) { if (Date.now() > end) return false; await new Promise(resolve => setTimeout(resolve, 20)); } return true; };

// Two computers with one cloud database. Mai of the project "shop" works on b, Bo of "web" on a.
async function two(t) {
  let broken = () => false;
  const hub = fakeTurso((_, sql) => { if (broken(String(sql || ''))) throw new Error('fetch failed'); }), folders = [temporary('out-a'), temporary('out-b')], project = temporary('out-shop');
  const open = async at => {
    const store = new Store(folders[at]), cloud = store.cloud = new TursoSync(store, { clientFactory: hub.clientFactory, retryMs: 3600000 }), desk = new Desk(store, { root: temporary('out-root'), memoryDirectory: temporary('out-memory'), runnerFactory: () => ({ start: async () => {}, interrupt: async () => {} }) });
    desk.closed = true; desk.memory.list = () => [{ slug: 'shop', name: 'shop', path: project }];
    if (existsSync(path.join(folders[at], 'turso.connection'))) await cloud.open(); else await cloud.connect({ url: 'libsql://rex-test.example.invalid', authToken: 'made-up' });
    const side = { store, desk, cloud, rules: desk.projectRules, here: () => cloud.presence(desk.peers.self.name, {}), close: async () => { if (store.closed) return; await cloud.close(); store.close(); } };
    t.after(side.close); return side;
  };
  const start = async at => { const side = await open(at), result = await side.cloud.pullLatest(); assert.equal(result.pulled, true, result.reason); side.rules.sweep(); await side.rules.notesOut(); await side.cloud.flush(); return side; };
  let a = await open(0); await a.cloud.flush(); for (const file of ['workspace.id', 'vault.key', 'turso.connection']) copyFileSync(path.join(folders[0], file), path.join(folders[1], file));
  let b = await open(1);
  const card = (id, projectSlug, node) => a.store.put('specialist', id, { id, kind: 'specialist', name: id, slug: id, projectSlug, provider: 'claude', node });
  card('mai', 'shop', b.store.nodeId); card('bo', 'web', a.store.nodeId); await a.cloud.flush(); await b.close(); b = await start(1); await a.here(); await b.here();
  return { hub, a, b, start, folders, breakCloud: rule => { broken = rule || (() => false); } };
}
// Everything an agent's work leaves behind, for Mai (kept out) and for Bo (not).
function fill({ store }, agent, project, text) {
  const save = (kind, id, value) => store.put(kind, id, { id, text, ...value });
  save('run', `run-${agent}`, { specialistId: agent, role: 'specialist', state: 'finished' });
  save('notice', `n-${agent}`, { agentId: agent, key: `run:run-${agent}`, at: '2026-12-24T01:00:00.000Z' }); save('team-task', `t-${agent}`, { managerId: 'main', workerId: agent, state: 'done', createdAt: '2026-12-24T01:00:00.000Z' });
  save('team-report', `r-${agent}`, { managerId: 'main', taskId: `t-${agent}`, prompt: text }); save('movesend', `m-${agent}`, { agentId: agent, runId: `run-${agent}` }); save('delivery', `d-${agent}`, { agentId: agent });
  store.put('wait', `w-${agent}`, { key: `w-${agent}`, id: '123456', runId: `run-${agent}`, note: text, text, state: 'done' });
  save('chatsplit', agent, { agentId: agent, open: true, sides: [{ lastText: text }] }); save('handover', `h-${agent}`, { agentId: agent, bundle: text });
  for (const layer of ['project', 'manager']) { save('memnote', `${layer}:${project}:plan`, { layer, scope: project, name: 'plan', body: text, version: 1 }); save('memversion', `${layer}:${project}:plan|1`, { noteId: `${layer}:${project}:plan`, body: text }); }
}
const mine = (rows, project, agent) => rows.filter(row => row.id.includes(project) || row.id === agent || row.id.endsWith(`-${agent}`));
const has = ({ store }, agent = 'mai', project = 'shop') => Object.fromEntries(ALL.map(kind => [kind, mine(store.db.prepare('SELECT id, value FROM records WHERE kind=? ORDER BY id').all(kind), project, agent).map(row => `${row.id}: ${JSON.parse(row.value).text}`)]));
const inCloud = (hub, agent = 'mai', project = 'shop') => Object.fromEntries(ALL.map(kind => [kind, mine(hub.remote.prepare('SELECT id, value FROM rex_records WHERE kind=? UNION SELECT id, value FROM rex_shared WHERE kind=? AND deleted=0 ORDER BY id').all(kind, kind), project, agent).map(row => `${row.id}: ${JSON.parse(row.value).text}`)]));
const nothing = Object.fromEntries(ALL.map(kind => [kind, []]));

for (const [how, breaks] of [['fails', sql => /FROM rex_presence/.test(sql)], ['is not connected', null]]) test(`a cloud that ${how} is "not known yet", not "nobody": nothing is taken out, the box says so, and it asks again by itself`, async t => {
  const { hub, a, b, breakCloud } = await two(t); fill(b, 'mai', 'shop', 'Old'); await b.cloud.flush(); await a.desk.peers.pullTurso(); a.rules.unknownMs = 60;
  if (breaks) breakCloud(breaks); else a.cloud.ready = false;
  a.rules.set('shop', { noCloud: true }); assert.equal(await a.rules.notesOut(), null);
  const shop = () => a.rules.list().find(item => item.slug === 'shop'), told = []; a.store.on('change', event => { if (event.kind === 'project-rules') told.push(shop().unknown); });
  assert.equal(shop().unknown, true); assert.equal(shop().waits, undefined); assert.equal(a.rules.list().find(item => item.slug === 'web').unknown, undefined, 'another project says nothing');
  assert.notDeepEqual(inCloud(hub).memnote, []);
  breakCloud(null); a.cloud.ready = true;
  assert.ok(await until(() => !shop().unknown), 'asked again without anyone touching it'); assert.deepEqual(told, [undefined], 'the page is told once'); await a.cloud.flush(); assert.deepEqual(inCloud(hub).memnote, []);
});

test('a workspace that closes right after a change is not asked anything any more', async t => {
  const { a } = await two(t); a.rules.watch(); a.rules.set('shop', { noCloud: true }); await a.rules.notesOut(); await a.cloud.flush();
  const failed = [], note = error => failed.push(error.message); process.on('unhandledRejection', note); t.after(() => process.off('unhandledRejection', note));
  a.store.put('specialist', 'mai', { ...a.store.get('specialist', 'mai'), title: 'Changed' }); const { rules } = a; await a.close();
  await new Promise(resolve => setTimeout(resolve, 1700)); assert.deepEqual(failed, []); assert.equal(await rules.notesOut(), null);
});

test('a cloud that gives no answer at all does not hold the question open for ever', async t => {
  const { a, b } = await two(t); fill(b, 'mai', 'shop', 'Old'); await b.cloud.flush();
  t.mock.timers.enable({ apis: ['setTimeout'] }); a.cloud.olderComputers = () => new Promise(() => {}); a.rules.set('shop', { noCloud: true });
  const answer = a.rules.notesOut(); t.mock.timers.tick(20000); assert.equal(await answer, null); t.mock.timers.reset(); clearTimeout(a.rules.askTimer);
});

for (const first of [0, 1]) test(`notices, handed-over work, waiting messages, waits, split chats, handovers and the project's memory leave the cloud, stay on both computers and come back, computer ${first} starts first`, async t => {
  let { hub, a, b, start } = await two(t); fill(b, 'mai', 'shop', 'Old'); fill(a, 'bo', 'web', 'Other'); await b.cloud.flush(); await a.cloud.flush(); await a.close(); a = await start(0); await b.close(); b = await start(1);
  const all = has(b), other = has(a, 'bo', 'web'); for (const kind of ALL) assert.ok(all[kind].length, kind); assert.deepEqual(has(a), all);
  a.rules.set('shop', { noCloud: true }); assert.deepEqual(await a.rules.notesOut(), []); await a.cloud.flush(); assert.deepEqual(inCloud(hub), nothing); assert.deepEqual(inCloud(hub, 'bo', 'web'), other, 'another project stays as it was');
  const both = async look => { await a.close(); await b.close(); for (let turn = 0; turn < 2; turn++) for (const at of [first, 1 - first]) { const side = await start(at); look(side, `computer ${at}, start ${turn}`); await side.close(); } a = await start(0); b = await start(1); };
  await both((side, when) => assert.deepEqual(has(side), all, when));
  fill(b, 'mai', 'shop', 'New'); await b.cloud.flush(); assert.deepEqual(inCloud(hub), nothing, 'new ones do not go up'); const now = has(b);
  await b.close(); b = await start(1); assert.deepEqual(has(b), now);
  a.rules.set('shop', { noCloud: false }); await a.cloud.flush(); await both(() => {}); assert.deepEqual(has(b), now); assert.deepEqual(has(a), now); assert.deepEqual(inCloud(hub), now);
});

test('a computer with an earlier version keeps all of it in the cloud, also one that already kept its own notes', async t => {
  for (const agents of ['{}', ' {}']) {
    const { hub, a, b } = await two(t); fill(b, 'mai', 'shop', 'Old'); await b.cloud.flush(); await a.desk.peers.pullTurso(); const before = inCloud(hub);
    hub.remote.prepare("UPDATE rex_presence SET name='Laptop', agents=? WHERE node=?").run(agents, b.store.nodeId);
    a.rules.set('shop', { noCloud: true }); assert.deepEqual(await a.rules.notesOut(), ['Laptop']); await a.cloud.flush(); assert.deepEqual(inCloud(hub), before);
  }
});

test('the project keeps its memory out when its last agent is removed, and a new agent takes the setting', async t => {
  let { hub, b, start } = await two(t); fill(b, 'mai', 'shop', 'Old'); b.rules.set('shop', { noCloud: true }); await b.rules.notesOut(); await b.cloud.flush(); assert.deepEqual(inCloud(hub), nothing);
  b.store.delete('specialist', 'mai'); b.store.put('memnote', 'project:shop:plan', { ...b.store.get('memnote', 'project:shop:plan'), text: 'Later' }); await b.cloud.flush(); assert.deepEqual(inCloud(hub).memnote, []);
  await b.close(); b = await start(1); assert.match(has(b).memnote.join(), /project:shop:plan: Later/);
  const made = b.store.put('specialist', 'ni', { id: 'ni', kind: 'specialist', name: 'Ni', slug: 'ni', projectSlug: 'shop', node: b.store.nodeId }); assert.equal(b.rules.inherit(made).noCloud, true); b.rules.sweep(); await b.cloud.flush(); assert.deepEqual(inCloud(hub).memnote, []);
});

test('the memory page, rules and playbooks of the project are not backed up either', async t => {
  const { a } = await two(t), memory = temporary('out-pages'), files = a.cloud.files; files.memoryDirectory = memory;
  for (const file of ['projects/shop.md', 'projects/shop.web.md', 'projects/shopping.md', 'workflows/shop.md', 'workflows/shop.json', 'playbooks/shop.json', 'playbooks/shop--bug.clone.json', 'user.md']) { mkdirSync(path.dirname(path.join(memory, file)), { recursive: true }); writeFileSync(path.join(memory, file), 'Text'); }
  const found = () => files.walk().map(item => item.key).sort(); assert.equal(found().length, 8);
  a.rules.set('shop', { noCloud: true }); assert.deepEqual(found(), ['memory/projects/shop.web.md', 'memory/projects/shopping.md', 'memory/user.md']);
  a.rules.set('shop', { noCloud: false }); assert.equal(found().length, 8);
});

test('the line of an earlier install of this computer holds nothing up; a second computer with the same name does', async t => {
  const { hub, a, b, folders } = await two(t); fill(b, 'mai', 'shop', 'Old'); await b.cloud.flush(); const day = 86400000, began = Date.now() - day; utimesSync(path.join(folders[0], 'node.id'), began / 1000, began / 1000);
  const line = (at, host = os.hostname()) => hub.remote.prepare("INSERT OR REPLACE INTO rex_presence(node,name,at,agents,host,workspace) VALUES('old','Desk',?,'{}',?,?)").run(at, host, a.cloud.workspace), ask = () => a.cloud.olderComputers();
  for (const at of [0, began - day]) { line(at); assert.deepEqual(await ask(), []); }
  line(Date.now()); assert.deepEqual(await ask(), ['Desk'], 'it was on after this install began');
  line(0, 'OTHER-PC'); assert.deepEqual(await ask(), ['Desk'], 'another name'); line(0, null); assert.deepEqual(await ask(), ['Desk'], 'no name known'); line(0);
  const wrote = at => hub.remote.prepare("INSERT OR REPLACE INTO rex_shared(kind,id,value,deleted,v,node,workspace) VALUES('task','local:x','{}',0,?,'old',?)").run(`${at.toString(36).padStart(9, '0')}.0001.old`, a.cloud.workspace);
  wrote(began - day); assert.deepEqual(await ask(), []); wrote(began + 1000); assert.deepEqual(await ask(), ['Desk'], 'it saved something after this install began'); wrote(began - day);
  a.store.put('peers', 'main', { ...a.store.get('peers', 'main'), peers: [{ id: 'old', name: 'Desk', url: 'http://x' }] }); assert.deepEqual(await ask(), ['Desk'], 'it is linked to this one'); a.store.put('peers', 'main', { ...a.store.get('peers', 'main'), peers: [] });
  a.store.put('specialist', 'bo', { ...a.store.get('specialist', 'bo'), node: 'old' }); assert.deepEqual(await ask(), ['Desk'], 'an agent works there');
});

test('the switch answers in 3 seconds with "not known yet" when the cloud is slow, and with no cloud there is nothing to wait for', async t => {
  let slow = false; const turso = fakeTurso(), clientFactory = connection => { const client = turso.clientFactory(connection), { execute } = client; client.execute = input => slow && /^SELECT node,name,at,agents,host FROM rex_presence/.test(input.sql) ? new Promise(() => {}) : execute.call(client, input); return client; };
  const app = await accountApp(temporary('out-app'), { cloudClientFactory: clientFactory, ownDatabase: true }), client = browser(app); t.after(() => app.close());
  await client('/api/auth/create', { method: 'POST', data: { email: 'owner@example.com', passphrase: 'made-up passphrase 1' } });
  const { store } = app.desk; store.put('specialist', 'mai', { id: 'mai', kind: 'specialist', name: 'Mai', slug: 'mai', projectSlug: 'shop', node: store.nodeId });
  const turn = async noCloud => (await client('/api/project-rules/shop', { method: 'PUT', data: { noCloud } })).body, box = async () => (await client('/api/project-rules')).body[0];
  const { cloud, waits } = await turn(true); assert.deepEqual([cloud, waits], [false, []]); assert.equal((await box()).unknown, undefined); await turn(false);
  await client('/api/database/connect', { method: 'POST', data: { url: 'libsql://mine.example.invalid', authToken: 'mine' } }); assert.equal(store.cloud.ready, true);
  slow = true; const began = Date.now(), answer = await turn(true); assert.deepEqual([answer.cloud, answer.waits], [true, null]); assert.ok(Date.now() - began < 6000); assert.equal((await box()).unknown, true);
});
