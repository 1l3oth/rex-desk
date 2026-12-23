import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { Store, defaults } from '../src/store.js';
import { Desk } from '../src/coordinator.js';

const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rex-desk-clone-ok-')), projects = path.join(root, 'projects'), repo = path.join(projects, 'shop');
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop', dependencies: { react: '1' } }));
  gitIn(repo, 'init', '-q', '-b', 'main'); gitIn(repo, 'add', '.'); gitIn(repo, 'commit', '-q', '-m', 'start');
  const store = new Store(path.join(root, 'desk'));
  store.saveConfig({ ...defaults, repositories: [{ id: 'repo-shop', name: 'shop', path: repo, baseBranch: 'main', targetBranch: 'main', workFolder: path.join(root, 'shop-work') }] });
  const desk = new Desk(store, { root: path.join(root, 'app'), memoryDirectory: path.join(root, 'memory'), runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  desk.memory.scan({ roots: [projects] });
  delete process.env.REX_SHADOW_CLONE;
  const agent = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }); desk.specialists.setManager(boss.id, true);
  const at = new Date().toISOString();
  store.put('run', 'boss-chat', { id: 'boss-chat', role: 'specialist', specialistId: boss.id, state: 'finished', createdAt: at });
  store.put('run', 'builder-chat', { id: 'builder-chat', role: 'specialist', specialistId: agent.id, state: 'running', createdAt: at });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), repositoryId: 'repo-shop', runId: 'builder-chat' });
  desk.shadow.freeMemory = () => 8 * 1024 ** 3;
  const noticed = []; desk.notifier.notify = item => { noticed.push(item); };
  return { store, desk, agent, boss, noticed };
}
const hold = (store, task, agentId, minutesAgo) => { const at = new Date(Date.now() - minutesAgo * 60000).toISOString(); store.put('task', task.id, { ...store.get('task', task.id), chatWork: { agentId, at, pickedAt: at }, status: 'todo' }); };
const settle = async desk => { for (let i = 0; i < 100; i++) { await new Promise(resolve => setTimeout(resolve, 20)); if (![...desk.live.keys()].some(id => id !== 'builder-chat')) break; } };
const done = async desk => { await desk.shutdown?.(); desk.store.close(); };

test('an OK clones the agent for a task in its own line while it works on another task, and the clone takes the task', async () => {
  const { store, desk, agent, noticed } = setup();
  try {
    const cleanup = await desk.localTasks.create({ title: 'Codebase cleanup', project: 'shop' });
    const other = await desk.localTasks.create({ title: 'Remove the old helper', project: 'shop' });
    hold(store, cleanup, agent.id, 30); hold(store, other, agent.id, 1);
    const proposed = desk.shadow.propose('boss-chat', agent.id, [cleanup.id], { why: 'Builder is busy on another task.' });
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0, 'a proposal starts nothing');
    desk.answer(proposed.question, { action: 'accept' });
    for (let i = 0; i < 200 && !desk.shadow.clonesOf(agent.id).length; i++) await new Promise(resolve => setTimeout(resolve, 20));
    await settle(desk);
    const clones = desk.shadow.clonesOf(agent.id);
    assert.equal(clones.length, 1, `the OK started the clone (told: ${JSON.stringify(noticed)})`);
    const task = store.get('task', cleanup.id);
    assert.equal(task.chatWork.agentId, clones[0].id, 'the clone holds the task now');
    assert.equal(task.status, 'in_progress', 'and it is being worked on');
    assert.equal(store.get('task', other.id).chatWork.agentId, agent.id, 'the agent keeps the task it is working on');
    assert.ok(store.events('boss-chat', { limit: 50 }).some(event => /Shadow Clone: Started 1 clone: #/.test(event.message || '')), 'the manager is told');
    assert.equal(noticed.length, 0);
  } finally { await done(desk); }
});

test('an OK for the task the agent is working on right now starts no clone, and the person is told why; a No starts nothing', async () => {
  const { store, desk, agent, noticed } = setup();
  try {
    const task = await desk.localTasks.create({ title: 'Fix the cart total', project: 'shop' });
    hold(store, task, agent.id, 1);
    assert.throws(() => desk.shadow.propose('boss-chat', agent.id, [task.id]), /Builder is working on #\S+ right now and carries on with it, so no clone is needed/);
    const chat = store.get('run', 'builder-chat');
    store.put('run', 'builder-chat', { ...chat, state: 'finished' });
    const no = desk.shadow.propose('boss-chat', agent.id, [task.id]);
    desk.answer(no.question, { action: 'decline' }); await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0, 'No: nothing starts');
    assert.equal(noticed.length, 0, 'and nothing to explain');
    const ok = desk.shadow.propose('boss-chat', agent.id, [task.id]);
    store.put('run', 'builder-chat', { ...store.get('run', 'builder-chat'), state: 'running' });
    desk.answer(ok.question, { action: 'accept' });
    for (let i = 0; i < 100 && !noticed.length; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0, 'the agent keeps the task it is in the middle of');
    assert.equal(noticed.length, 1, 'the person sees why nothing started');
    assert.match(noticed[0].title, /No clone of Builder started/); assert.match(noticed[0].body, /working on #\S+ right now/);
    assert.equal(store.get('task', task.id).chatWork.agentId, agent.id);
  } finally { await done(desk); }
});

test('the clone card leaves out tasks that wait on an open task, and says so to the one who proposed it', async () => {
  const { store, desk, agent } = setup();
  try {
    const first = await desk.localTasks.create({ title: 'Build the cart', project: 'shop' });
    const second = await desk.localTasks.create({ title: 'Test the cart', project: 'shop', blockedBy: [first.id] });
    const free = await desk.localTasks.create({ title: 'Fix the footer', project: 'shop' });
    const proposed = desk.shadow.propose('boss-chat', agent.id, [first.id, second.id, free.id]);
    const card = store.get('interaction', proposed.question);
    assert.deepEqual(card.cloneOk.taskIds, [first.id, free.id]);
    assert.doesNotMatch(card.request.input, /Test the cart/); assert.match(card.request.input, /Fix the footer/);
    assert.equal(proposed.clones, 2);
    assert.match(proposed.leftOut, new RegExp(`#${second.taskNumber} waits for #${first.taskNumber}`));
    assert.throws(() => desk.shadow.propose('boss-chat', agent.id, [second.id]), new RegExp(`No clone is needed: #${second.taskNumber} waits for #${first.taskNumber}`));
    store.put('task', first.id, { ...store.get('task', first.id), status: 'done' });
    assert.deepEqual(store.get('interaction', desk.shadow.propose('boss-chat', agent.id, [second.id]).question).cloneOk.taskIds, [second.id], 'it can have a clone when the first is done');
  } finally { await done(desk); }
});
