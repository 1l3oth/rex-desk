import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';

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
  const { desk } = setup();
  const worker = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  const first = await desk.localTasks.create({ title: 'First', project: 'shop', assignee: 'builder', priority: 'high' });
  const second = await desk.localTasks.create({ title: 'Second', project: 'shop', assignee: 'builder', priority: 'normal' });
  assert.equal(desk.localTasks.firstInLane(worker.id).id, first.id);
  assert.equal(desk.localTasks.canTake(worker.id, first.id).ok, true);
  const refused = desk.localTasks.canTake(worker.id, second.id);
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /first task in your line is #L1/);
  // An empty line never refuses, so a fresh hand-off to another agent still works.
  const other = desk.specialists.create({ name: 'Mover', projectSlug: 'shop' });
  assert.equal(desk.localTasks.canTake(other.id, first.id).ok, true);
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
  assert.equal(moved.lane, two.id);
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
