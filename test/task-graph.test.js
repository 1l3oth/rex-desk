import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));

function setup() {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  const store = new Store(temporary('local')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  desk.memory.scan({ roots: [projects] });
  return { desk, store };
}

test('a lane lists one agent\'s open tasks in order: explicit rank first, then priority, then oldest', async () => {
  const { desk } = setup();
  const worker = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const a = await desk.localTasks.create({ title: 'A low', project: 'shop', assignee: 'builder', priority: 'low' });
  const b = await desk.localTasks.create({ title: 'B urgent', project: 'shop', assignee: 'builder', priority: 'urgent' });
  const c = await desk.localTasks.create({ title: 'C normal', project: 'shop', assignee: 'builder', priority: 'normal' });
  // No ranks yet: urgent first, then normal, then low; oldest breaks a tie.
  assert.deepEqual(desk.localTasks.laneList(worker.id).map(task => task.title), ['B urgent', 'C normal', 'A low']);
  // A done task leaves the line.
  desk.localTasks.update(b.id, { status: 'done' });
  assert.deepEqual(desk.localTasks.laneList(worker.id).map(task => task.title), ['C normal', 'A low']);
  assert.ok(a && c);
});

test('a worker may take only the first takeable task in its line; anything else is refused with a reason', async () => {
  const { desk, store } = setup();
  const worker = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const first = await desk.localTasks.create({ title: 'First', project: 'shop', assignee: 'builder', priority: 'high' });
  const second = await desk.localTasks.create({ title: 'Second', project: 'shop', assignee: 'builder', priority: 'normal' });
  assert.equal(desk.localTasks.firstInLane(worker.id).id, first.id);
  assert.equal(desk.localTasks.canTake(worker.id, first.id).ok, true);
  const refused = desk.localTasks.canTake(worker.id, second.id);
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /first task in your line is #L1/);
  // An empty line never takes a task from another agent's line; it may take an unowned task or a real handoff.
  const other = desk.specialists.create({ name: 'Mover', projectSlug: 'shop' });
  const grab = desk.localTasks.canTake(other.id, first.id);
  assert.equal(grab.ok, false); assert.match(grab.reason, /in Builder's line, not yours/);
  const loose = await desk.localTasks.create({ title: 'Nobody owns me', project: 'shop' });
  assert.equal(desk.localTasks.canTake(other.id, loose.id).ok, true, 'an unowned task is free for an empty line');
  store.put('team-task', 'handoff-1', { id: 'handoff-1', managerId: 'main', workerId: other.id, deskTaskId: second.id, state: 'queued' });
  assert.equal(desk.localTasks.canTake(other.id, second.id).ok, true, 'a real handoff may be taken');
});

test('a blocked task cannot start and is skipped as the line\'s first task', async () => {
  const { desk } = setup();
  const worker = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const blocker = await desk.localTasks.create({ title: 'Do first', project: 'shop', assignee: 'builder', priority: 'normal' });
  const blocked = await desk.localTasks.create({ title: 'Waits', project: 'shop', assignee: 'builder', priority: 'urgent', blockedBy: [blocker.id] });
  // Urgent would sort first, but it waits on the blocker, so the free worker takes the blocker.
  assert.equal(desk.localTasks.firstInLane(worker.id).id, blocker.id);
  const refused = desk.localTasks.canTake(worker.id, blocked.id);
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /waits on #L1/);
  // Once the blocker is done, the task can start.
  desk.localTasks.update(blocker.id, { status: 'done' });
  assert.equal(desk.localTasks.canTake(worker.id, blocked.id).ok, true);
});

test('place and next reorder the line and record every move on the task', async () => {
  const { desk } = setup();
  const worker = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const a = await desk.localTasks.create({ title: 'A', project: 'shop', assignee: 'builder', priority: 'normal' });
  const b = await desk.localTasks.create({ title: 'B', project: 'shop', assignee: 'builder', priority: 'normal' });
  const c = await desk.localTasks.create({ title: 'C', project: 'shop', assignee: 'builder', priority: 'normal' });
  // Put C at the front.
  desk.localTasks.placeInLane(c.id, null, 1, { by: 'Manager', note: 'hotfix' });
  assert.deepEqual(desk.localTasks.laneList(worker.id).map(task => task.title), ['C', 'A', 'B']);
  const moved = desk.store.get('task', c.id);
  assert.equal(moved.laneRank, 0);
  assert.equal(moved.laneHistory.at(-1).by, 'Manager');
  assert.equal(moved.laneHistory.at(-1).note, 'hotfix');
  assert.equal(moved.laneHistory.at(-1).position, 1);
  // "next" puts a task to the front, after the one in progress.
  desk.localTasks.update(c.id, { status: 'in_progress' }, { force: true });
  desk.localTasks.putNext(b.id, { by: 'Manager' });
  assert.deepEqual(desk.localTasks.laneList(worker.id).map(task => task.title), ['C', 'B', 'A']);
  assert.equal(desk.store.get('task', b.id).laneHistory.at(-1).action, 'to next');
});

test('moving a task to another agent switches its line and notes the move', async () => {
  const { desk } = setup();
  const one = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const two = desk.specialists.create({ name: 'Reviewer', projectSlug: 'shop' });
  const task = await desk.localTasks.create({ title: 'Hand over', project: 'shop', assignee: 'builder', priority: 'normal' });
  desk.localTasks.moveToAgent(task.id, two.id, { by: 'Manager', note: 'reviewer owns this' });
  assert.equal(desk.localTasks.laneList(one.id).length, 0);
  assert.deepEqual(desk.localTasks.laneList(two.id).map(item => item.title), ['Hand over']);
  const moved = desk.store.get('task', task.id);
  assert.equal(moved.assignee, two.id, 'one owner field: the move changes the assignee');
  assert.equal(moved.lane, undefined);
  assert.match(moved.laneHistory.at(-1).action, /moved from .* line/);
});

test('a task cannot be placed before a task it waits on in the same line', async () => {
  const { desk } = setup();
  desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const blocker = await desk.localTasks.create({ title: 'Blocker', project: 'shop', assignee: 'builder', priority: 'normal' });
  const blocked = await desk.localTasks.create({ title: 'Blocked', project: 'shop', assignee: 'builder', priority: 'normal', blockedBy: [blocker.id] });
  assert.throws(() => desk.localTasks.placeInLane(blocked.id, null, 1, { by: 'Manager' }), /cannot go before it in the line/);
  // The order is unchanged after the refusal.
  assert.deepEqual(desk.localTasks.laneList(desk.store.list('specialist').find(a => a.name === 'Builder').id).map(t => t.title), ['Blocker', 'Blocked']);
});

// Calls one Rex Desk tool as the caller this scope stands for, the way an agent's MCP client would.
async function call(desk, scope, name, args) {
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await createMcp(desk, scope).connect(serverSide);
  const client = new Client({ name: 'task-graph-test', version: '1' }); await client.connect(clientSide);
  try { const result = await client.callTool({ name, arguments: args }); const body = JSON.parse(result.content[0].text); return result.isError ? { error: body.error } : { data: body }; }
  finally { await client.close(); }
}
function callers(store, desk) {
  const builder = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' }), boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' });
  const run = (id, record) => { store.put('run', id, { id, state: 'running', createdAt: new Date().toISOString(), ...record }); return { role: record.role, runId: id }; };
  return { builder, boss,
    rex: run('rex-run', { role: 'coordinator', main: true }),
    worker: run('builder-run', { role: 'specialist', specialistId: builder.id }),
    manager: run('boss-run', { role: 'specialist', specialistId: boss.id }),
    anonymous: run('anon-run', { role: 'worker' }),
    external: { role: 'external' } };
}

test('review 1: only the real Rex Agent run counts as Rex Agent; an outside app is told to ask Rex Agent, not a manager', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const task = await desk.localTasks.create({ title: 'Fix', project: 'shop', assignee: 'builder' });
  for (const scope of [who.anonymous, who.external]) {
    const result = await call(desk, scope, 'desk_lane', { action: 'next', task: task.taskNumber });
    assert.match(result.error, /changed inside Rex Desk\. Ask Rex Agent/);
    assert.doesNotMatch(result.error, /your manager/);
  }
  assert.match((await call(desk, who.external, 'desk_update_task', { taskId: task.taskNumber, status: 'done' })).error, /Ask Rex Agent there/);
  assert.match((await call(desk, who.external, 'desk_create_task', { title: 'From outside', project: 'shop', assignTo: 'builder' })).error, /Ask Rex Agent there/);
  assert.ok((await call(desk, who.rex, 'desk_lane', { action: 'next', task: task.taskNumber })).data, 'Rex Agent sets the order');
  assert.match((await call(desk, who.anonymous, 'desk_lane', { action: 'read' })).error, /Name the agent/, 'nobody has no line of its own');
});

test('review 2: a manager is an agent marked on its card, never one that merely gave a team task, and no agent marks one', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const task = await desk.localTasks.create({ title: 'Fix', project: 'shop', assignee: 'builder' });
  store.put('team-task', 'old', { id: 'old', managerId: who.builder.id, workerId: who.boss.id, state: 'done' });
  assert.match((await call(desk, who.worker, 'desk_lane', { action: 'next', task: task.taskNumber })).error, /Only Rex Agent or a manager/, 'giving a team task does not make a manager');
  assert.match((await call(desk, who.manager, 'desk_update_agent', { agent: 'Boss', manager: true })).error, /Only Rex Agent/, 'an agent cannot mark itself');
  assert.match((await call(desk, who.worker, 'desk_update_agent', { agent: 'Builder', manager: true })).error, /Only Rex Agent/);
  desk.specialists.update(who.builder.id, { manager: true });
  assert.equal(store.get('specialist', who.builder.id).manager, undefined, 'the plain card update never sets the mark');
  assert.match(JSON.stringify((await call(desk, who.rex, 'desk_update_agent', { agent: 'Boss', manager: true })).data.done), /marked as a manager/);
  assert.equal(store.get('specialist', who.boss.id).manager, true);
  assert.ok((await call(desk, who.manager, 'desk_lane', { action: 'next', task: task.taskNumber })).data, 'a marked manager sets the order');
});

test('review 3: a worker cannot raise priority, remove a blocker or move another agent\'s task; Rex Agent can', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const later = await desk.localTasks.create({ title: 'Mine later', project: 'shop', assignee: 'builder' });
  const theirs = await desk.localTasks.create({ title: 'Boss line', project: 'shop', assignee: 'boss' });
  const refused = async args => assert.match((await call(desk, who.worker, 'desk_update_task', args)).error, /Only Rex Agent or a manager agent/, JSON.stringify(args));
  await refused({ taskId: later.taskNumber, priority: 'urgent' });
  await refused({ taskId: theirs.taskNumber, status: 'done' });
  await refused({ taskId: theirs.taskNumber, assignTo: 'builder' });
  const blocked = await desk.localTasks.create({ title: 'Waits', project: 'shop', assignee: 'builder', blockedBy: [later.id] });
  await refused({ taskId: blocked.taskNumber, blockedBy: [] });
  assert.equal((await call(desk, who.worker, 'desk_update_task', { taskId: later.taskNumber, comment: 'noted', title: 'Mine later (renamed)' })).data.title, 'Mine later (renamed)', 'changes that reorder nothing still work');
  assert.equal((await call(desk, who.rex, 'desk_update_task', { taskId: later.taskNumber, priority: 'urgent' })).data.priority, 'urgent');
  assert.match((await call(desk, who.worker, 'desk_assign_task', { agent: 'Builder', task: theirs.taskNumber })).error, /in Boss's line, not yours/);
});

test('bypass 1: an unstarted first task cannot be parked, blocked, sent to review or closed to reach the next one', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const first = await desk.localTasks.create({ title: 'A first', project: 'shop', assignee: 'builder', priority: 'high' });
  await desk.localTasks.create({ title: 'B second', project: 'shop', assignee: 'builder' });
  for (const status of ['backlog', 'blocked', 'in_review', 'done']) {
    const result = await call(desk, who.worker, 'desk_update_task', { taskId: first.taskNumber, status });
    assert.match(result.error, /is not started/, status);
  }
  assert.equal(desk.localTasks.firstInLane(who.builder.id).id, first.id);
  // Once started, the worker moves its own task anywhere.
  assert.equal((await call(desk, who.worker, 'desk_update_task', { taskId: first.taskNumber, status: 'in_progress' })).data.status, 'in_progress');
  assert.equal((await call(desk, who.worker, 'desk_update_task', { taskId: first.taskNumber, status: 'blocked' })).data.status, 'blocked');
});

test('bypass 2: without a manager a blocker is added only to a started task', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const first = await desk.localTasks.create({ title: 'A first', project: 'shop', assignee: 'builder', priority: 'high' });
  const dummy = await desk.localTasks.create({ title: 'Dummy', project: 'shop' });
  assert.match((await call(desk, who.worker, 'desk_update_task', { taskId: first.taskNumber, blockedBy: [dummy.id] })).error, /only to a task you started/);
  await call(desk, who.worker, 'desk_update_task', { taskId: first.taskNumber, status: 'in_progress' });
  assert.deepEqual((await call(desk, who.worker, 'desk_update_task', { taskId: first.taskNumber, blockedBy: [dummy.id] })).data.blockedBy, [dummy.id]);
});

test('bypass 3: a team task or room pass of another agent\'s task is refused, and a handoff counts only from the owner, a manager or Rex Agent', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const peer = desk.specialists.create({ name: 'Peer', projectSlug: 'shop' });
  const bossTask = await desk.localTasks.create({ title: 'Boss line', project: 'shop', assignee: 'boss' });
  assert.match((await call(desk, who.worker, 'desk_team_task', { agent: 'Peer', task: 'Do this one for me please', taskId: bossTask.taskNumber })).error, /in Boss's line, not yours/);
  assert.match((await call(desk, who.worker, 'desk_task_team', { task: bossTask.taskNumber, passTo: 'Peer', roomId: 'r1' })).error, /in Boss's line, not yours/);
  assert.match((await call(desk, who.worker, 'desk_task_team', { task: bossTask.taskNumber, add: ['Builder'], roomId: 'r1' })).error, /in Boss's line, not yours/);
  // A team task record from a non-owner does not unlock the task.
  store.put('team-task', 'sneaky', { id: 'sneaky', managerId: who.builder.id, workerId: peer.id, deskTaskId: bossTask.id, state: 'queued' });
  assert.match(desk.localTasks.canTake(peer.id, bossTask.id).reason, /in Boss's line/);
  store.put('team-task', 'real', { id: 'real', managerId: who.boss.id, workerId: peer.id, deskTaskId: bossTask.id, state: 'queued' });
  assert.equal(desk.localTasks.canTake(peer.id, bossTask.id).ok, true, 'the owner gave it');
});

test('bypass 4: when a task gets a new owner, the old owner\'s work marks go', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const task = await desk.localTasks.create({ title: 'Mine', project: 'shop', assignee: 'builder' });
  store.put('task', task.id, { ...store.get('task', task.id), chatWork: { agentId: who.builder.id, at: 'x', givenBy: 'person' }, takenBy: [who.builder.id] });
  desk.localTasks.moveToAgent(task.id, who.boss.id, { by: 'Rex Agent' });
  const moved = store.get('task', task.id);
  assert.equal(moved.chatWork, undefined); assert.deepEqual(moved.takenBy, []);
  assert.match(desk.localTasks.canTake(who.builder.id, task.id).reason, /in Boss's line/);
  assert.match((await call(desk, who.worker, 'desk_update_task', { taskId: task.taskNumber, status: 'done' })).error, /another agent's line/);
});

test('bypass 5: new work a worker makes for itself goes to the end of its line', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  await desk.localTasks.create({ title: 'Low one', project: 'shop', assignee: 'builder', priority: 'low' });
  await desk.localTasks.create({ title: 'Low two', project: 'shop', assignee: 'builder', priority: 'low' });
  await call(desk, who.worker, 'desk_create_task', { title: 'My pick', project: 'shop', assignTo: 'builder', priority: 'urgent' });
  assert.deepEqual(desk.localTasks.laneList(who.builder.id).map(task => task.title), ['Low one', 'Low two', 'My pick']);
});

test('keep: the reviewer loop works (send for review, reviewer takes it, owner takes it back after changes)', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const peer = desk.specialists.create({ name: 'Peer', projectSlug: 'shop' });
  const peerRun = { role: 'specialist', runId: 'peer-run' }; store.put('run', 'peer-run', { id: 'peer-run', role: 'specialist', specialistId: peer.id, state: 'running' });
  const task = await desk.localTasks.create({ title: 'Feature', project: 'shop', assignee: 'builder' });
  await desk.localTasks.create({ title: 'Next one', project: 'shop', assignee: 'builder', priority: 'low' });
  await call(desk, who.worker, 'desk_update_task', { taskId: task.taskNumber, status: 'in_progress' });
  assert.equal((await call(desk, who.worker, 'desk_update_task', { taskId: task.taskNumber, status: 'in_review' })).data.status, 'in_review');
  // The owner hands it to the reviewer (as desk_team_task with taskId records it).
  store.put('team-task', 'review', { id: 'review', managerId: who.builder.id, workerId: peer.id, deskTaskId: task.id, state: 'working' });
  assert.equal(desk.localTasks.canTake(peer.id, task.id).ok, true, 'the reviewer handed the task can take it');
  // Changes requested: the owner moves it back to In progress and may take it again.
  assert.equal((await call(desk, who.worker, 'desk_update_task', { taskId: task.taskNumber, status: 'in_progress' })).data.status, 'in_progress');
  assert.equal(desk.localTasks.canTake(who.builder.id, task.id).ok, true);
  // The reviewer, once it took it, can move it on.
  store.put('task', task.id, { ...store.get('task', task.id), takenBy: [who.builder.id, peer.id] });
  assert.equal((await call(desk, peerRun, 'desk_update_task', { taskId: task.taskNumber, status: 'in_review' })).data.status, 'in_review');
});

test('keep: a room handoff from the owner lets the new lead take the task and change its status', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const peer = desk.specialists.create({ name: 'Peer', projectSlug: 'shop' });
  store.put('run', 'peer-room', { id: 'peer-room', role: 'specialist', roomAgent: peer.id, state: 'running' });
  const task = await desk.localTasks.create({ title: 'Shared', project: 'shop', assignee: 'builder' });
  // As shareTask records a pass from the owner.
  store.put('task', task.id, { ...store.get('task', task.id), roomWork: { agentId: peer.id, roomId: 'r1', at: 'x', givenBy: who.builder.id, pickedAt: 'x' } });
  assert.equal(desk.localTasks.canTake(peer.id, task.id).ok, true);
  store.put('task', task.id, { ...store.get('task', task.id), takenBy: [peer.id] });
  assert.equal((await call(desk, { role: 'specialist', runId: 'peer-room' }, 'desk_update_task', { taskId: task.taskNumber, status: 'in_review' })).data.status, 'in_review');
  // A pass from someone who is not the owner does not count.
  store.put('task', task.id, { ...store.get('task', task.id), status: 'todo', takenBy: [], roomWork: { agentId: peer.id, roomId: 'r1', at: 'x', givenBy: 'someone-else', pickedAt: 'x' } });
  assert.match(desk.localTasks.canTake(peer.id, task.id).reason, /in Builder's line/);
});

test('keep: an unmarked manager adds work to the end of a line, its assign is queued when not first, and it is the giver of what it put in a line', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  await desk.localTasks.create({ title: 'Already first', project: 'shop', assignee: 'builder' });
  const own = await desk.localTasks.create({ title: 'Builder second', project: 'shop', assignee: 'builder' });
  const queued = (await call(desk, who.manager, 'desk_assign_task', { agent: 'Builder', task: own.taskNumber })).data;
  assert.equal(queued.state, 'queued'); assert.match(queued.note, /queued: number 2 of 2 in Builder's line/);
  const loose = await desk.localTasks.create({ title: 'Unowned', project: 'shop' });
  assert.equal((await call(desk, who.manager, 'desk_assign_task', { agent: 'Builder', task: loose.taskNumber })).data.state, 'queued');
  assert.deepEqual(desk.localTasks.laneList(who.builder.id).map(task => task.title), ['Already first', 'Builder second', 'Unowned'], 'added at the end, nothing put ahead');
  const made = (await call(desk, who.manager, 'desk_create_task', { title: 'New for Builder', project: 'shop', assignTo: 'builder' })).data;
  assert.match(made.queued, /number 4 of 4/);
  // Its own task given on goes to the end of the other line (not its first ready one, which it must start first).
  await desk.localTasks.create({ title: 'Boss first', project: 'shop', assignee: 'boss', priority: 'high' });
  const bossOwn = await desk.localTasks.create({ title: 'Boss own', project: 'shop', assignee: 'boss' });
  assert.equal((await call(desk, who.manager, 'desk_update_task', { taskId: bossOwn.taskNumber, assignTo: 'builder' })).data.assignee, who.builder.id);
  assert.equal(desk.localTasks.laneList(who.builder.id).at(-1).title, 'Boss own');
  // It put "Unowned" in the line, so it is its giver; it closes that only once the work started (see task-order.test.js).
  assert.equal(store.get('task', loose.id).giver, who.boss.id);
  assert.match((await call(desk, who.manager, 'desk_update_task', { taskId: loose.taskNumber, status: 'done' })).error, /never started/);
  assert.match((await call(desk, who.manager, 'desk_update_task', { taskId: bossOwn.taskNumber, priority: 'urgent' })).error, /Only Rex Agent or a manager/, 'it never raises priority');
});

test('keep: a task run with no agent changes only its own run\'s task status', async () => {
  const { desk, store } = setup();
  callers(store, desk);
  const own = await desk.localTasks.create({ title: 'Run task', project: 'shop', assignee: 'builder' });
  const other = await desk.localTasks.create({ title: 'Other', project: 'shop', assignee: 'builder' });
  store.put('run', 'dispatch', { id: 'dispatch', role: 'worker', taskId: own.id, state: 'running' });
  const scope = { role: 'worker', runId: 'dispatch' };
  assert.equal((await call(desk, scope, 'desk_update_task', { taskId: own.taskNumber, status: 'in_review' })).data.status, 'in_review');
  assert.match((await call(desk, scope, 'desk_update_task', { taskId: other.taskNumber, status: 'done' })).error, /Ask Rex Agent/);
  assert.match((await call(desk, scope, 'desk_update_task', { taskId: own.taskNumber, priority: 'urgent' })).error, /Ask Rex Agent/);
});

test('the first-in-line refusal says Rex Agent or a manager can reorder, and the loop check takes the first ready task', async () => {
  const { desk } = setup();
  const worker = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  await desk.localTasks.create({ title: 'First', project: 'shop', assignee: 'builder', priority: 'high' });
  const second = await desk.localTasks.create({ title: 'Second', project: 'shop', assignee: 'builder' });
  assert.match(desk.localTasks.canTake(worker.id, second.id).reason, /ask Rex Agent or a manager to move #L2 up the line/);
  assert.match(readFileSync(new URL('../src/coordinator.js', import.meta.url), 'utf8'), /take the first ready task in your line/);
});

test('review 4: Backlog, Blocked and In review tasks are not takeable and do not block the line', async () => {
  const { desk } = setup();
  const worker = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const parked = await desk.localTasks.create({ title: 'Parked', project: 'shop', assignee: 'builder', priority: 'urgent', status: 'backlog' });
  const stuck = await desk.localTasks.create({ title: 'Stuck', project: 'shop', assignee: 'builder', priority: 'urgent', status: 'blocked' });
  const review = await desk.localTasks.create({ title: 'Reviewing', project: 'shop', assignee: 'builder', priority: 'high', status: 'in_review' });
  const ready = await desk.localTasks.create({ title: 'Ready', project: 'shop', assignee: 'builder', priority: 'low' });
  assert.equal(desk.localTasks.firstInLane(worker.id).id, ready.id);
  assert.equal(desk.localTasks.canTake(worker.id, ready.id).ok, true, 'ready work is never wrongly refused');
  assert.match(desk.localTasks.canTake(worker.id, parked.id).reason, /Backlog/);
  assert.match(desk.localTasks.canTake(worker.id, stuck.id).reason, /Blocked/);
  assert.match(desk.localTasks.canTake(worker.id, review.id).reason, /In review/);
  assert.ok(!desk.localTasks.laneList(worker.id).some(task => task.id === parked.id), 'a Backlog task has no place in the line');
  // Placing a Backlog task in a line schedules it.
  desk.localTasks.placeInLane(parked.id, worker.id, 1, { by: 'Boss' });
  assert.equal(desk.store.get('task', parked.id).status, 'todo');
});

test('review 5: a new assignee wins over an old line place', async () => {
  const { desk } = setup();
  const one = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' }), two = desk.specialists.create({ name: 'Other', projectSlug: 'shop' });
  const a = await desk.localTasks.create({ title: 'A', project: 'shop', assignee: 'builder' });
  await desk.localTasks.create({ title: 'B', project: 'shop', assignee: 'builder' });
  desk.localTasks.placeInLane(a.id, one.id, 2, { by: 'Boss' });
  assert.equal(desk.store.get('task', a.id).laneRank, 1);
  desk.localTasks.update(a.id, { assignee: 'other' });
  const moved = desk.store.get('task', a.id);
  assert.equal(desk.localTasks.laneOf(moved), two.id);
  assert.equal(moved.laneRank, undefined, 'the old rank is cleared');
  assert.deepEqual(desk.localTasks.laneList(two.id).map(task => task.title), ['A']);
  assert.ok(!desk.localTasks.laneList(one.id).some(task => task.id === a.id));
});

test('review 6: an urgent blocked task never freezes unrelated moves, Next never lands before running work, done tasks stay put', async () => {
  const { desk } = setup();
  const worker = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const blocker = await desk.localTasks.create({ title: 'Blocker', project: 'shop', assignee: 'builder' });
  await desk.localTasks.create({ title: 'Urgent waits', project: 'shop', assignee: 'builder', priority: 'urgent', blockedBy: [blocker.id] });
  const other = await desk.localTasks.create({ title: 'Other', project: 'shop', assignee: 'builder', priority: 'low' });
  const titles = () => desk.localTasks.laneList(worker.id).map(task => task.title);
  assert.deepEqual(titles(), ['Blocker', 'Urgent waits', 'Other'], 'by default a task sits just after what it waits on');
  desk.localTasks.placeInLane(other.id, null, 1, { by: 'Boss' });
  assert.deepEqual(titles(), ['Other', 'Blocker', 'Urgent waits'], 'an unrelated move is not refused');
  assert.throws(() => desk.localTasks.placeInLane(blocker.id, null, 3, { by: 'Boss' }), /cannot go after it/);
  // The running task is not at the front: Next still lands after it.
  desk.localTasks.update(blocker.id, { status: 'in_progress' });
  const hot = await desk.localTasks.create({ title: 'Hotfix', project: 'shop', assignee: 'builder' });
  desk.localTasks.putNext(hot.id, { by: 'Boss' });
  assert.deepEqual(titles(), ['Other', 'Blocker', 'Hotfix', 'Urgent waits']);
  // A finished task is not moved.
  desk.localTasks.update(other.id, { status: 'done' });
  assert.throws(() => desk.localTasks.placeInLane(other.id, null, 1, { by: 'Boss' }), /finished task is not moved/);
  assert.throws(() => desk.localTasks.moveToAgent(other.id, worker.id, { by: 'Boss' }), /finished task is not moved/);
});

test('review 7: a move writes only the tasks whose place changed', async () => {
  const { desk, store } = setup();
  const worker = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const made = [];
  for (const title of ['A', 'B', 'C', 'D']) made.push(await desk.localTasks.create({ title, project: 'shop', assignee: 'builder' }));
  desk.localTasks.placeInLane(made[0].id, worker.id, 1, { by: 'Boss' }); // gives every task a rank once
  const before = Object.fromEntries(made.map(task => [task.id, store.get('task', task.id).updatedAt]));
  await new Promise(resolve => setTimeout(resolve, 5));
  desk.localTasks.placeInLane(made[2].id, worker.id, 2, { by: 'Boss' }); // A, C, B, D: only C (moved) and B change
  const changed = made.filter(task => store.get('task', task.id).updatedAt !== before[task.id]).map(task => task.title);
  assert.deepEqual(changed.sort(), ['B', 'C']);
});
