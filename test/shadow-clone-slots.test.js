import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Store, defaults } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { temporary } from './helpers.js';

// L446: four Shadow Clone bugs. Slots were counted from every clone record (finished ones too), a clone could not hand its own
// task to a reviewer with the task link, and the original agent picked up tasks its clones were working on. Stub runner only.
const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
function setup() {
  const root = temporary('clone-slots'), projects = path.join(root, 'projects'), repo = path.join(projects, 'shop');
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
  store.put('run', 'builder-chat', { id: 'builder-chat', role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: at });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), repositoryId: 'repo-shop', runId: 'builder-chat' });
  desk.shadow.freeMemory = () => 8 * 1024 ** 3;
  return { store, desk, agent, boss };
}
// A clone of the agent on a task, as clone() leaves it; its chat run is in the given state.
function cloneOn(store, desk, agent, task, state) {
  const id = `clone-${task.taskNumber}`;
  store.put('specialist', id, { id, name: agent.name, slug: `builder-${id}`, shadowOf: agent.id, shadowTask: task.id, projectSlug: 'shop', createdAt: new Date().toISOString(), lessons: [] });
  store.put('run', `${id}-chat`, { id: `${id}-chat`, role: 'specialist', specialistId: id, state, createdAt: new Date().toISOString() });
  desk.shadow.give(task.id, id, 'you');
  return id;
}
const done = async desk => { await desk.shutdown?.(); desk.store.close(); };

test('a proposal for 3 tasks offers 3 clones when a finished clone is left over; a task the agent works on now is kept by it and said so (Orbit d002c8d9)', async () => {
  const { store, desk, agent } = setup();
  try {
    const old = await desk.localTasks.create({ title: 'Fix the old coupon', project: 'shop', assignee: agent.id });
    cloneOn(store, desk, agent, old, 'finished');
    store.put('task', old.id, { ...store.get('task', old.id), status: 'done' }); // its task is done; it waits only to be tidied away
    const tasks = [];
    for (let index = 1; index <= 3; index++) tasks.push(await desk.localTasks.create({ title: `Fix bug number ${index}`, project: 'shop', assignee: agent.id }));
    const offer = desk.shadow.propose('boss-chat', agent.id, tasks.map(task => task.id));
    assert.equal(offer.clones, 3, 'one clone per task');
    assert.match(store.get('interaction', offer.question).title, /Clone Builder 3 times/);
    // The agent is in a turn on one of the tasks: it keeps that one, the proposal says so, and the OK clones only the others.
    const own = await desk.localTasks.create({ title: 'Fix the cart total', project: 'shop', assignee: agent.id });
    store.put('task', own.id, { ...store.get('task', own.id), chatWork: { agentId: agent.id, at: new Date().toISOString(), pickedAt: new Date().toISOString() } });
    store.put('run', 'builder-chat', { ...store.get('run', 'builder-chat'), state: 'running' });
    desk.sessionTask = () => own.id;
    const mixed = desk.shadow.propose('boss-chat', agent.id, [own.id, tasks[0].id, tasks[1].id]);
    const card = store.get('interaction', mixed.question);
    assert.equal(mixed.clones, 2); assert.match(card.title, /Clone Builder 2 times/);
    assert.match(card.request.input, new RegExp(`#${own.taskNumber} Fix the cart total \\(Builder keeps this one itself`));
    assert.deepEqual(card.cloneOk.taskIds, [tasks[0].id, tasks[1].id], 'the kept task is not cloned on OK');
  } finally { await done(desk); }
});

test('a clone whose task is done or whose chat failed frees its slot; a clone in a turn or idle on an open task keeps it (Orbit 89abea85)', async () => {
  const { store, desk, agent } = setup();
  try {
    store.saveConfig({ ...store.config(), clonesPerAgent: 2, clonesOnComputer: 2 });
    const first = await desk.localTasks.create({ title: 'Fix bug one', project: 'shop', assignee: agent.id });
    const second = await desk.localTasks.create({ title: 'Fix bug two', project: 'shop', assignee: agent.id });
    cloneOn(store, desk, agent, first, 'finished'); cloneOn(store, desk, agent, second, 'failed');
    store.put('task', first.id, { ...store.get('task', first.id), status: 'done' });
    assert.equal(desk.shadow.room(agent.id), '', 'no slot is held by a clone whose task is done or whose chat failed');
    const working = await desk.localTasks.create({ title: 'Fix bug three', project: 'shop', assignee: agent.id });
    const busy = await desk.localTasks.create({ title: 'Fix bug four', project: 'shop', assignee: agent.id });
    cloneOn(store, desk, agent, working, 'running'); cloneOn(store, desk, agent, busy, 'starting');
    assert.match(desk.shadow.room(agent.id), /already has 2 clones/, 'clones in a turn still count');
  } finally { await done(desk); }
});

test('a clone between turns that still holds an open task (in review, waiting on CI) keeps its slot, so the limit holds when it wakes', async () => {
  const { store, desk, agent } = setup();
  try {
    store.saveConfig({ ...store.config(), clonesPerAgent: 2, clonesOnComputer: 5 });
    const tasks = [];
    for (let index = 1; index <= 3; index++) tasks.push(await desk.localTasks.create({ title: `Fix bug number ${index}`, project: 'shop', assignee: agent.id }));
    cloneOn(store, desk, agent, tasks[0], 'finished'); cloneOn(store, desk, agent, tasks[1], 'finished'); // both wait on a review
    store.put('task', tasks[0].id, { ...store.get('task', tasks[0].id), status: 'in_review' });
    assert.match(desk.shadow.room(agent.id), /already has 2 clones/, 'idle clones on open tasks still hold their slots');
    assert.throws(() => desk.shadow.propose('boss-chat', agent.id, [tasks[2].id]), /already has 2 clones/, 'no proposal goes over the limit');
  } finally { await done(desk); }
});

test('a clone hands its own task to a reviewer with desk_team_task and the task link is kept (Orbit fcbafba5)', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'), { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js'), { createMcp } = await import('../src/mcp.js');
  const { store, desk, agent } = setup();
  try {
    const reviewer = desk.specialists.create({ name: 'Reviewer', projectSlug: 'shop' });
    store.put('run', 'reviewer-chat', { id: 'reviewer-chat', role: 'specialist', specialistId: reviewer.id, state: 'finished', createdAt: new Date().toISOString() });
    store.put('specialist', reviewer.id, { ...store.get('specialist', reviewer.id), runId: 'reviewer-chat' });
    await desk.localTasks.create({ title: 'Fix bug one first', project: 'shop', assignee: agent.id }); // the agent's own first task
    const task = await desk.localTasks.create({ title: 'Fix the coupon', project: 'shop', assignee: agent.id });
    const clone = cloneOn(store, desk, agent, task, 'running');
    const server = createMcp(desk, { role: 'specialist', runId: `${clone}-chat` }), client = new Client({ name: 'test', version: '1' });
    const [here, there] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(there), client.connect(here)]);
    let result;
    try { result = await client.callTool({ name: 'desk_team_task', arguments: { agent: 'Reviewer', task: 'Review the coupon fix.', taskId: task.taskNumber } }); } finally { await client.close(); }
    assert.notEqual(result.isError, true, result.content?.[0]?.text);
    const handoff = store.list('team-task').find(item => item.workerId === reviewer.id);
    assert.ok(handoff, 'the reviewer got it'); assert.equal(handoff.deskTaskId, task.id, 'with the task link kept');
    assert.equal(store.get('task', task.id).assignee, agent.id, 'the task stays in the agent\'s line');
  } finally { await done(desk); }
});

test('the original agent skips tasks its clones hold and takes the next free one (Orbit 00f71ba6)', async () => {
  const { store, desk, agent } = setup();
  try {
    const cloned = await desk.localTasks.create({ title: 'Fix bug one', project: 'shop', assignee: agent.id });
    const free = await desk.localTasks.create({ title: 'Fix bug two', project: 'shop', assignee: agent.id });
    cloneOn(store, desk, agent, cloned, 'running');
    store.put('task', cloned.id, { ...store.get('task', cloned.id), takenBy: [...store.get('task', cloned.id).takenBy, agent.id] }); // it had started it before
    assert.equal(desk.localTasks.firstInLane(agent.id)?.id, free.id, 'the next free task is first');
    const gate = desk.localTasks.canTake(agent.id, cloned.id);
    assert.equal(gate.ok, false); assert.match(gate.reason, /A clone is working on/);
    assert.equal(desk.localTasks.canTake(agent.id, free.id).ok, true);
    assert.equal(desk.localTasks.canTake(`clone-${cloned.taskNumber}`, cloned.id).ok, true, 'the clone itself still works on it');
  } finally { await done(desk); }
});
