import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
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

test('review 1: only the real Rex Agent run counts as Rex Agent; a worker run with no agent or an outside connection is refused', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const task = await desk.localTasks.create({ title: 'Fix', project: 'shop', assignee: 'builder' });
  for (const scope of [who.anonymous, who.external]) {
    const result = await call(desk, scope, 'desk_lane', { action: 'next', task: task.taskNumber });
    assert.match(result.error, /Only a manager agent or Rex Agent/);
  }
  assert.ok((await call(desk, who.rex, 'desk_lane', { action: 'next', task: task.taskNumber })).data, 'Rex Agent sets the order');
  assert.match((await call(desk, who.anonymous, 'desk_lane', { action: 'read' })).error, /Name the agent/, 'nobody has no line of its own');
});

test('review 2: a manager is an agent marked on its card, never one that merely gave a team task, and no agent marks one', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const task = await desk.localTasks.create({ title: 'Fix', project: 'shop', assignee: 'builder' });
  store.put('team-task', 'old', { id: 'old', managerId: who.builder.id, workerId: who.boss.id, state: 'done' });
  assert.match((await call(desk, who.worker, 'desk_lane', { action: 'next', task: task.taskNumber })).error, /Only a manager/, 'giving a team task does not make a manager');
  assert.match((await call(desk, who.manager, 'desk_update_agent', { agent: 'Boss', manager: true })).error, /Only Rex Agent/, 'an agent cannot mark itself');
  assert.match((await call(desk, who.worker, 'desk_update_agent', { agent: 'Builder', manager: true })).error, /Only Rex Agent/);
  desk.specialists.update(who.builder.id, { manager: true });
  assert.equal(store.get('specialist', who.builder.id).manager, undefined, 'the plain card update never sets the mark');
  assert.match(JSON.stringify((await call(desk, who.rex, 'desk_update_agent', { agent: 'Boss', manager: true })).data.done), /marked as a manager/);
  assert.equal(store.get('specialist', who.boss.id).manager, true);
  assert.ok((await call(desk, who.manager, 'desk_lane', { action: 'next', task: task.taskNumber })).data, 'a marked manager sets the order');
});

test('review 3: priority, blockers, status and owner changes that reorder a line need a manager; own current task progress still works', async () => {
  const { desk, store } = setup();
  const who = callers(store, desk);
  const mine = await desk.localTasks.create({ title: 'Mine now', project: 'shop', assignee: 'builder', priority: 'high' });
  const later = await desk.localTasks.create({ title: 'Mine later', project: 'shop', assignee: 'builder' });
  const theirs = await desk.localTasks.create({ title: 'Boss line', project: 'shop', assignee: 'boss' });
  const loose = await desk.localTasks.create({ title: 'Loose', project: 'shop' });
  const refused = async args => assert.match((await call(desk, who.worker, 'desk_update_task', args)).error, /Only a manager agent or Rex Agent/, JSON.stringify(args));
  await refused({ taskId: later.taskNumber, priority: 'urgent' });
  await refused({ taskId: later.taskNumber, status: 'in_progress' });
  await refused({ taskId: theirs.taskNumber, status: 'done' });
  await refused({ taskId: theirs.taskNumber, assignTo: 'builder' });
  await refused({ taskId: loose.taskNumber, assignTo: 'builder' });
  const blocked = await desk.localTasks.create({ title: 'Waits', project: 'shop', assignee: 'builder', blockedBy: [later.id] });
  await refused({ taskId: blocked.taskNumber, blockedBy: [] });
  // Normal progress on the task it is on now works, and so do changes that reorder nothing.
  assert.equal((await call(desk, who.worker, 'desk_update_task', { taskId: mine.taskNumber, status: 'in_progress' })).data.status, 'in_progress');
  assert.equal((await call(desk, who.worker, 'desk_update_task', { taskId: mine.taskNumber, status: 'in_review' })).data.status, 'in_review');
  assert.equal((await call(desk, who.worker, 'desk_update_task', { taskId: later.taskNumber, comment: 'noted', title: 'Mine later (renamed)' })).data.title, 'Mine later (renamed)');
  // Rex Agent changes anything.
  assert.equal((await call(desk, who.rex, 'desk_update_task', { taskId: later.taskNumber, priority: 'urgent' })).data.priority, 'urgent');
  // Creating: not into another agent's line, not ahead in its own line.
  assert.match((await call(desk, who.worker, 'desk_create_task', { title: 'Sneak in', project: 'shop', assignTo: 'boss' })).error, /Only a manager/);
  assert.match((await call(desk, who.worker, 'desk_create_task', { title: 'Jump', project: 'shop', assignTo: 'builder', priority: 'urgent' })).error, /Only a manager/);
  assert.ok((await call(desk, who.worker, 'desk_create_task', { title: 'Piece of mine', project: 'shop', assignTo: 'builder' })).data.id);
  // Self-assigning: only what it may take; never a task from another agent's line.
  assert.match((await call(desk, who.worker, 'desk_assign_task', { agent: 'Builder', task: theirs.taskNumber })).error, /in Boss's line/);
  assert.match((await call(desk, who.worker, 'desk_assign_task', { agent: 'Boss', task: theirs.taskNumber })).error, /not in your line/);
  assert.match((await call(desk, who.anonymous, 'desk_assign_task', { agent: 'Boss', task: loose.taskNumber })).error, /not in your line/, 'nobody hands out tasks');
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
