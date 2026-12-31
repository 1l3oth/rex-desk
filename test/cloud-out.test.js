// "Keep out of the cloud": what the box says is what is true, and what it promises to take out is out.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { TursoSync } from '../src/turso.js';
import { TelegramBridge } from '../src/telegram.js';
import { fakeTurso, accountApp, browser } from './fake-cloud.js';
import { temporary } from './helpers.js';

const DESK = ['notice', 'team-task', 'team-report', 'movesend', 'delivery', 'wait', 'babysit-log', 'tginbox', 'report-state'], SHARED = ['chatsplit', 'handover'], MEMORY = ['memnote', 'memversion'];
const ALL = [...DESK, ...SHARED, ...MEMORY];
const until = async (look, ms = 8000) => { const end = Date.now() + ms; while (!look()) { if (Date.now() > end) return false; await new Promise(resolve => setTimeout(resolve, 20)); } return true; };

// Two computers with one cloud database. Mai of the project "shop" works on b, Bo of "web" on a.
// drive: the account's folder of files, by path.
async function two(t, { drive = null } = {}) {
  let broken = () => false;
  const hub = fakeTurso((_, sql) => { if (broken(String(sql || ''))) throw new Error('fetch failed'); }), folders = [temporary('out-a'), temporary('out-b')], project = temporary('out-shop');
  const open = async at => {
    const store = new Store(folders[at]), cloud = store.cloud = new TursoSync(store, { clientFactory: hub.clientFactory, retryMs: 3600000 }), desk = new Desk(store, { root: temporary('out-root'), memoryDirectory: temporary('out-memory'), runnerFactory: () => ({ start: async () => {}, interrupt: async () => {} }) });
    desk.closed = true; desk.memory.list = () => [{ slug: 'shop', name: 'shop', path: project }];
    if (drive) {
      const answer = work => async (...args) => { if (drive.away) throw new Error('fetch failed'); return work(...args); }, url = 'libsql://rex-test.example.invalid';
      cloud.account.save({ token: 'made-up', expiresAt: new Date(Date.now() + 86400000).toISOString(), user: { id: 'u1' } }, { url }); cloud.checkSpace = async () => null;
      Object.assign(cloud.account, { due: () => false, listFiles: answer(() => [...drive.files.keys()].map(name => ({ path: name }))), putFile: answer((name, bytes) => void drive.files.set(name, bytes)), deleteFile: answer(name => void drive.files.delete(name)), getFile: answer(name => drive.files.get(name)) });
      cloud.files.memoryDirectory = path.join(folders[at], 'pages'); mkdirSync(path.join(folders[at], 'pages', 'projects'), { recursive: true });
    }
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
  save('babysit-log', `l-${agent}`, { agent, sitter: 'main', ref: 'x:1', event: 'question', action: 'left', at: '2026-12-24T01:00:00.000Z' }); save('tginbox', `i-${agent}`, { agentId: agent, at: '2026-12-24T01:00:00.000Z' }); save('report-state', `s-${agent}`, { agentId: agent, state: 'done', line: text });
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

test('work that ended on its own computer while the project was out does not come back from another computer\'s old copies', async t => {
  let { hub, a, b, start } = await two(t); fill(b, 'mai', 'shop', 'Old'); await b.cloud.flush(); await a.close(); a = await start(0); const left = { 'team-report': 'r-mai', movesend: 'm-mai', delivery: 'd-mai' }, old = Object.keys(left), none = [[], [], []];
  a.rules.set('shop', { noCloud: true }); await a.rules.notesOut(); await a.cloud.flush(); await b.close(); b = await start(1); for (const kind of old) assert.equal(has(b)[kind].length, 1, kind);
  for (const [kind, id] of Object.entries(left)) b.store.delete(kind, id); b.store.put('team-task', 't-mai', { ...b.store.get('team-task', 't-mai'), text: 'New' }); await b.cloud.flush(); await b.close(); await a.close(); a = await start(0); for (const kind of old) assert.equal(has(a)[kind].length, 1, `${kind}: the old copy`);
  const look = side => old.map(kind => side === 'cloud' ? inCloud(hub)[kind] : has(side)[kind]);
  a.rules.set('shop', { noCloud: false }); await a.cloud.flush(); assert.deepEqual(look('cloud'), none); await a.cloud.verify(); assert.deepEqual(look('cloud'), none, 'also when the person asks to check the cloud copy');
  a.cloud.seed(); await a.cloud.flush(); b = await start(1); assert.deepEqual(look(b), none); assert.deepEqual(has(b)['team-task'], ['t-mai: New']); assert.deepEqual(inCloud(hub)['team-task'], ['t-mai: New'], 'its own computer sends the rest back');
  for (let turn = 0; turn < 2; turn++) { await a.close(); a = await start(0); } assert.deepEqual(look(a), none); assert.deepEqual(has(a)['team-task'], ['t-mai: New']); assert.deepEqual(look('cloud'), none);
});

test('no notice, Babysit record or Telegram message of a kept-out project goes up with its agents\' words, and another project\'s do', async t => {
  let { hub, a, b, start } = await two(t); b.store.put('run', 'run-mai', { id: 'run-mai', specialistId: 'mai', role: 'specialist', state: 'finished' }); b.store.put('specialist', 'mai', { ...b.store.get('specialist', 'mai'), runId: 'run-mai' });
  b.store.put('run', 'run-main', { id: 'run-main', role: 'coordinator', main: true, state: 'finished' }); const said = word => hub.remote.prepare('SELECT kind, id FROM rex_records WHERE value LIKE ? UNION SELECT kind, id FROM rex_shared WHERE value LIKE ?').all(`%${word}%`, `%${word}%`).map(row => row.kind);
  const speak = ({ desk, store }, agent, word) => {
    const event = { id: `e-${word}`, agent, agentName: agent, project: '', event: 'question', ref: `x:${word}`, text: word, at: new Date().toISOString(), node: store.nodeId }, sitter = desk.babysit;
    store.put('babysit', 'main', { id: 'main', on: true, agents: ['mai', 'bo'], projects: [], runId: 'run-main', open: [...(store.get('babysit', 'main')?.open || []), event] });
    sitter.leave('main', event, word); store.put('artifact', `proof-${word[0]}`, { id: `proof-${word[0]}`, runId: store.get('specialist', agent).runId || 'none', taskId: `t-${word[0]}`, result: 'passed', title: 'Shot', createdAt: '2026-12-24T01:00:00.000Z' }); sitter.proof('main', { ...event, taskId: `t-${word[0]}` }, word); sitter.ask('main', event, { question: word, guess: 'Yes' });
    TelegramBridge.prototype.noteInbox.call({ store }, agent, { values: { chatName: 'Chat' } }, '', word);
    const note = (id, line) => ({ state: 'done', title: line, agentId: id, agent: id, managerId: '', taskId: '', teamId: `x-${line}`, runId: '', line }); desk.closed = false; desk.reports.queue = [note('ni', 'Plain'), note(agent, word)]; desk.reports.flush(); desk.closed = true;
  };
  b.store.put('specialist', 'ni', { id: 'ni', kind: 'specialist', name: 'Ni', slug: 'ni', projectSlug: 'web', node: b.store.nodeId }); b.desk.notifier.start(); speak(b, 'mai', 'Quince'); await b.cloud.flush(); const kinds = [...new Set(said('Quince'))].sort(); assert.deepEqual(kinds, ['babysit', 'babysit-log', 'interaction', 'notice', 'tginbox']);
  b.rules.set('shop', { noCloud: true }); await b.rules.notesOut(); await b.cloud.flush(); assert.deepEqual(said('Quince'), [], 'what was there is taken out');
  speak(b, 'mai', 'Papaya'); speak(b, 'bo', 'Mango'); await b.cloud.flush(); assert.deepEqual(said('Papaya'), []); assert.deepEqual([...new Set(said('Mango'))].sort(), kinds); assert.equal(b.store.list('notice').filter(item => JSON.stringify(item).includes('Papaya')).length, 4);
  const open = side => side.store.get('babysit', 'main').open.map(event => event.text).sort(), all = ['Mango', 'Papaya', 'Quince'];
  await b.close(); b = await start(1); assert.deepEqual(open(b), all, 'this computer keeps them'); await a.close(); a = await start(0); assert.deepEqual(open(a), ['Mango']); assert.equal(a.store.get('babysit', 'main').on, true, 'the setting is on every computer');
  await b.close(); a.rules.set('shop', { noCloud: false }); await a.cloud.flush(); b = await start(1); assert.deepEqual(open(b), all); assert.deepEqual([...new Set(said('Papaya'))].sort(), kinds, 'back in the cloud');
});

test('"is waiting on you" is out with its agent', async t => {
  const { hub, b } = await two(t); b.rules.set('shop', { noCloud: true }); await b.rules.notesOut(); const { idleCheck } = b.desk, old = '2026-12-24T01:00:00.000Z';
  idleCheck.on = agent => agent.id === 'mai'; idleCheck.due = () => ({ ok: true }); idleCheck.openWork = () => ({ items: [], move: [], asks: [{ ref: 'ask:1', text: 'Papaya', at: Date.parse(old) }], key: 'k', watching: false }); b.desk.specialists.loopOf = () => ({ hours: { on: true, start: '00:00', end: '00:00', days: [0, 1, 2, 3, 4, 5, 6] } }); b.desk.specialists.status = () => ({ state: 'idle' });
  await idleCheck.tick(); await b.cloud.flush(); assert.equal(b.store.list('notice').filter(item => /Papaya/.test(item.body)).length, 1); assert.equal(hub.remote.prepare("SELECT count(*) AS n FROM rex_records WHERE value LIKE '%Papaya%'").get().n, 0);
});

// Nothing runs in the folder of files, and nothing asked for is left.
const filesDone = async ({ cloud }) => { for (let turn = 0; turn < 3; turn++) { await cloud.files.running; await cloud.files.run(); } };

test('files that wait to be taken out are left alone once the project is back in the cloud, and a file that is gone there is sent again', async t => {
  const drive = { files: new Map(), away: false }; let { a, b, start, folders } = await two(t, { drive }); const names = () => [...drive.files.keys()].map(name => name.slice(name.indexOf('/') + 1)).sort();
  b.store.put('run', 'run-mai', { id: 'run-mai', specialistId: 'mai', role: 'specialist', state: 'finished' });
  const shot = path.join(b.store.media('artifacts'), 'run-mai', 'shot.png'), page = path.join(folders[1], 'pages', 'projects', 'shop.md'), all = ['data/artifacts/run-mai/shot.png', 'memory/projects/shop.md'];
  mkdirSync(path.dirname(shot), { recursive: true }); writeFileSync(shot, 'Old'); writeFileSync(page, 'Old'); await b.cloud.flush(); await filesDone(b); assert.deepEqual(names(), all); await a.close(); a = await start(0);
  drive.away = true; a.rules.set('shop', { noCloud: true }); await a.rules.notesOut(); await a.cloud.flush(); await filesDone(a); assert.ok(a.cloud.files.gone().length); await a.close(); drive.away = false;
  await b.close(); b = await start(1); await filesDone(b); assert.deepEqual(names(), [], 'the other computer takes them out');
  b.rules.set('shop', { noCloud: false }); writeFileSync(shot, 'Newer'); writeFileSync(page, 'Newer'); await b.cloud.flush(); await filesDone(b); assert.deepEqual(names(), all); const sent = [...drive.files.values()];
  a = await start(0); await filesDone(a); assert.deepEqual(names(), all, 'still there'); assert.deepEqual([...drive.files.values()], sent); assert.deepEqual(a.cloud.files.gone(), []);
  for (const name of drive.files.keys()) drive.files.delete(name); await b.close(); b = await start(1); await filesDone(b); assert.deepEqual(names(), all, 'sent again');
  a.rules.set('shop', { noCloud: true }); await a.rules.notesOut(); await a.cloud.flush(); await filesDone(a); assert.deepEqual(names(), [], 'and out again when it is out');
  await b.close(); b = await start(1); await filesDone(b); assert.deepEqual(names(), [], 'a computer that was off does not send them again');
});

for (const way of ['the delete button', 'a clone that is done', 'a clone that is stopped', 'a manager']) test(`a kept-out agent that is deleted by ${way} leaves nothing for the cloud, also after a restart and when its project is back in`, async t => {
  const drive = { files: new Map(), away: false }; let { hub, b, start, folders } = await two(t, { drive }); const clone = way.startsWith('a clone'), id = clone ? 'mai-c' : 'mai';
  const names = () => [...drive.files.keys()].map(name => name.slice(name.indexOf('/') + 1)).sort(), said = () => ['rex_records', 'rex_shared', 'rex_events', 'rex_chat'].filter(table => hub.remote.prepare(`SELECT count(*) AS n FROM ${table} WHERE value LIKE '%Quince%'`).get().n);
  b.store.put('specialist', 'kim', { id: 'kim', kind: 'specialist', name: 'Kim', slug: 'kim', projectSlug: 'shop', node: b.store.nodeId }); b.rules.set('shop', { noCloud: true }); await b.rules.notesOut();
  // Made while the project is out, and gone before anything went through the agents again.
  if (clone) b.store.put('specialist', id, { id, kind: 'specialist', name: 'Mai clone', slug: id, projectSlug: 'shop', node: b.store.nodeId, shadowOf: 'mai', runId: 'run-x', noCloud: true });
  b.store.put('run', 'run-x', { id: 'run-x', specialistId: id, role: 'specialist', state: 'finished', text: 'Quince' }); b.store.event('run-x', 'human-message', { text: 'Quince' }, true);
  const shot = path.join(b.store.media('artifacts'), 'run-x', 'shot.png'), home = path.join(folders[1], 'pages', 'agents', 'home', id, 'memory.md'); for (const file of [shot, home]) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, 'Quince'); }
  b.store.put('artifact', 'proof-x', { id: 'proof-x', runId: 'run-x', title: 'Quince', createdAt: '2026-12-24T01:00:00.000Z' });
  const clones = Object.values(b.desk).find(part => part?.sweepNow);
  if (way === 'a clone that is done') await clones.sweepNow(); else if (way === 'a clone that is stopped') await clones.kill(id, { by: 'you' }); else if (way === 'a manager') { b.store.put('run', 'run-main', { id: 'run-main', role: 'coordinator', main: true, state: 'finished' }); b.desk.removeAgent('run-main', id); } else b.desk.specialists.remove(id);
  assert.equal(b.store.get('specialist', id), undefined); assert.equal(Boolean(b.store.get('run', 'run-x')), !clone); assert.ok(existsSync(shot));
  const touch = async when => { b.store.put('artifact', 'proof-x', { ...b.store.get('artifact', 'proof-x'), when }); await b.cloud.verify(); await b.cloud.flush(); await filesDone(b); assert.deepEqual([names(), said()], [[], []], when); };
  await touch('deleted'); await b.close(); b = await start(1); await touch('restarted');
  b.rules.set('shop', { noCloud: false }); await touch('back in'); await b.close(); b = await start(1); await touch('back in and restarted');
});

test('an agent that another computer deleted while this one was off stays out here too', async t => {
  let { a, b, start } = await two(t); b.rules.set('shop', { noCloud: true }); await b.rules.notesOut(); await b.cloud.flush(); await a.close(); a = await start(0);
  a.store.put('run', 'run-a', { id: 'run-a', specialistId: 'mai', role: 'specialist', state: 'finished' });
  a.store.delete('cloudkept', 'mai'); await a.close(); b.desk.specialists.remove('mai'); await b.cloud.flush(); a = await start(0);
  assert.equal(a.store.get('specialist', 'mai'), undefined); assert.equal(a.cloud.files.kept('memory/agents/home/mai/'), true);
  // Its chats are cleared at the next start, and their pictures still stay out.
  await a.close(); a = await start(0); assert.equal(a.store.get('run', 'run-a'), undefined); assert.equal(a.cloud.files.kept('data/artifacts/run-a/'), true); assert.equal(a.cloud.files.kept('memory/agents/home/mai/'), true);
});

test('taking a project out leaves newer Babysit settings in the cloud as they are', async t => {
  const { hub, a, b } = await two(t), open = ['mai', 'bo'].map(agent => ({ id: `e-${agent}`, agent, text: agent }));
  const save = ({ store }, note) => store.put('babysit', 'main', { id: 'main', on: true, note, open }); save(a, 'Old'); await a.cloud.flush(); save(b, 'Newer'); await b.cloud.flush();
  a.rules.set('shop', { noCloud: true }); await a.rules.notesOut(); await a.cloud.flush();
  const kept = JSON.parse(hub.remote.prepare("SELECT value FROM rex_records WHERE kind='babysit'").get().value); assert.equal(kept.note, 'Newer'); assert.deepEqual(kept.open.map(event => event.agent), ['bo']);
});

test('an old line with this computer\'s own name is never taken for this computer: it is waited for, and the box says so', async t => {
  const { hub, a, b } = await two(t); fill(b, 'mai', 'shop', 'Old'); await b.cloud.flush(); await a.desk.peers.pullTurso(); const before = inCloud(hub);
  hub.remote.prepare("INSERT INTO rex_presence(node,name,at,agents,host,workspace) VALUES('old','Desk',0,'{}',?,?)").run(os.hostname(), a.cloud.workspace);
  a.rules.set('shop', { noCloud: true }); assert.deepEqual(await a.rules.notesOut(), ['Desk']); await a.cloud.flush(); assert.deepEqual(inCloud(hub), before); assert.deepEqual(a.rules.list().find(item => item.slug === 'shop').waits, ['Desk']);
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
  const found = async () => (await files.walk()).map(item => item.key).sort(); assert.equal((await found()).length, 8);
  a.rules.set('shop', { noCloud: true }); assert.deepEqual(await found(), ['memory/projects/shop.web.md', 'memory/projects/shopping.md', 'memory/user.md']);
  a.rules.set('shop', { noCloud: false }); assert.equal((await found()).length, 8);
});

test('the switch answers in 3 seconds with "not known yet" when the cloud is slow, and with no cloud there is nothing to wait for', async t => {
  let slow = false; const turso = fakeTurso(), clientFactory = connection => { const client = turso.clientFactory(connection), { execute } = client; client.execute = input => slow && /^SELECT name,agents FROM rex_presence/.test(input.sql) ? new Promise(() => {}) : execute.call(client, input); return client; };
  const app = await accountApp(temporary('out-app'), { cloudClientFactory: clientFactory, ownDatabase: true }), client = browser(app); t.after(() => app.close());
  await client('/api/auth/create', { method: 'POST', data: { email: 'owner@example.com', passphrase: 'made-up passphrase 1' } });
  const { store } = app.desk; store.put('specialist', 'mai', { id: 'mai', kind: 'specialist', name: 'Mai', slug: 'mai', projectSlug: 'shop', node: store.nodeId });
  const turn = async noCloud => (await client('/api/project-rules/shop', { method: 'PUT', data: { noCloud } })).body, box = async () => (await client('/api/project-rules')).body[0];
  const { cloud, waits } = await turn(true); assert.deepEqual([cloud, waits], [false, []]); assert.equal((await box()).unknown, undefined); await turn(false);
  await client('/api/database/connect', { method: 'POST', data: { url: 'libsql://mine.example.invalid', authToken: 'mine' } }); assert.equal(store.cloud.ready, true);
  slow = true; const began = Date.now(), answer = await turn(true); assert.deepEqual([answer.cloud, answer.waits], [true, null]); assert.ok(Date.now() - began < 6000); assert.equal((await box()).unknown, true);
});
