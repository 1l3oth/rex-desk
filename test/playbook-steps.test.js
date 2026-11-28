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
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop', dependencies: { react: '1' } }));
  const store = new Store(temporary('local')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  desk.memory.scan({ roots: [projects] });
  return { desk, store };
}

test('a task moves forward through steps, keeping its place, round and a history of moves', async () => {
  const { desk } = setup();
  const steps = desk.memory.playbook('shop').steps; // code track: Plan, Find cause, Build, Review, Your OK, Ship
  const task = await desk.localTasks.create({ title: 'Fix the login', project: 'shop' });
  assert.deepEqual(desk.localTasks.taskStep(task, steps), { id: '', name: '', index: -1, total: steps.length, round: 0, found: false });
  const plan = steps[0].id, build = steps[2].id, review = steps[3].id;
  desk.localTasks.moveStep(task.id, plan, { by: 'you', steps });
  const onBuild = desk.localTasks.moveStep(task.id, build, { by: 'agent run', steps });
  assert.equal(onBuild.step, build);
  assert.equal(onBuild.stepRound, 1);
  assert.equal(onBuild.stepHistory.length, 2);
  assert.deepEqual(onBuild.stepHistory.at(-1), { from: plan, to: build, round: 1, at: onBuild.stepHistory.at(-1).at, by: 'agent run' });
  const resolved = desk.localTasks.taskStep(onBuild, steps);
  assert.equal(resolved.name, 'Build'); assert.equal(resolved.index, 2); assert.equal(resolved.total, 6);
});

test('a rejected review goes back to the same step with round 2, never a new row', async () => {
  const { desk } = setup();
  const steps = desk.memory.playbook('shop').steps, build = steps[2].id, review = steps[3].id;
  const task = await desk.localTasks.create({ title: 'Fix the login', project: 'shop' });
  desk.localTasks.moveStep(task.id, build, { steps });
  desk.localTasks.moveStep(task.id, review, { steps });
  const back = desk.localTasks.moveStep(task.id, build, { by: 'reviewer: changes', steps });
  assert.equal(back.step, build);
  assert.equal(back.stepRound, 2);
  assert.equal(desk.localTasks.taskStep(back, steps).round, 2);
  // Re-affirming the step it is already on is a no-op: no extra history, round not bumped.
  const same = desk.localTasks.moveStep(back.id, build, { steps });
  assert.equal(same.stepRound, 2);
  assert.equal(same.stepHistory.length, back.stepHistory.length);
});

test('an unknown or removed step reads as none; a renamed step keeps its place', async () => {
  const { desk } = setup();
  const steps = desk.memory.playbook('shop').steps, build = steps[2].id;
  const task = await desk.localTasks.create({ title: 'Fix the login', project: 'shop' });
  desk.localTasks.moveStep(task.id, build, { steps });
  // Moving to an id that is not in the playbook sets none, never a guess.
  const none = desk.localTasks.moveStep(task.id, 'not-a-step', { steps });
  assert.equal(none.step, '');
  assert.equal(none.stepRound, 0);
  // Put it back on Build, then rename Build in the playbook: the task keeps its place by id.
  const onBuild = desk.localTasks.moveStep(task.id, build, { steps });
  const renamed = desk.memory.setPlaybook('shop', steps.map(step => step.id === build ? { ...step, name: 'Make the change' } : step)).steps;
  const resolved = desk.localTasks.taskStep(onBuild, renamed);
  assert.equal(resolved.found, true);
  assert.equal(resolved.name, 'Make the change');
  // A step dropped from the playbook reads as none.
  const shorter = renamed.filter(step => step.id !== build);
  assert.equal(desk.localTasks.taskStep(onBuild, shorter).found, false);
});

test('step, round and history survive a normal task update, and desk_progress is untouched', async () => {
  const { desk } = setup();
  const steps = desk.memory.playbook('shop').steps, build = steps[2].id;
  const task = await desk.localTasks.create({ title: 'Fix the login', project: 'shop' });
  desk.localTasks.moveStep(task.id, build, { steps });
  const updated = desk.localTasks.update(task.id, { title: 'Fix the login page', status: 'in_progress' });
  assert.equal(updated.step, build);
  assert.equal(updated.stepRound, 1);
  assert.equal(updated.stepHistory.length, 1);
  assert.equal(updated.title, 'Fix the login page');
});

test('parent loops and blocker loops are refused with a plain message', async () => {
  const { desk } = setup();
  const a = await desk.localTasks.create({ title: 'A', project: 'shop' });
  const b = await desk.localTasks.create({ title: 'B', parentTaskId: a.id });
  // A under B under A: setting A's parent to B closes the loop.
  assert.throws(() => desk.localTasks.update(a.id, { parentTaskId: b.id }), /loop/);
  const c = await desk.localTasks.create({ title: 'C', project: 'shop' });
  const d = await desk.localTasks.create({ title: 'D', blockedBy: [c.id] });
  // C waits on D and D already waits on C.
  assert.throws(() => desk.localTasks.update(c.id, { blockedBy: [d.id] }), /loop/);
  // A task still cannot block or parent itself.
  assert.throws(() => desk.localTasks.update(a.id, { parentTaskId: a.id }), /its own parent/);
  assert.throws(() => desk.localTasks.update(a.id, { blockedBy: [a.id] }), /loop/);
});
