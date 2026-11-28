import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const now = () => new Date().toISOString();

function setup() {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop', dependencies: { react: '1' } }));
  const store = new Store(temporary('local')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  desk.memory.scan({ roots: [projects] });
  return { desk, store };
}
// A worker run is the simplest current-task carrier: sessionTask reads run.taskId straight.
const workerRun = (store, taskId, agentId = '') => { const id = `worker-${taskId}`; store.put('run', id, { id, role: 'worker', taskId, ...(agentId ? { specialistId: agentId } : {}), state: 'running' }); return id; };

test('default tracks carry a sensible signal per step, and an old saved step with none falls back to owner', async () => {
  const { desk } = setup();
  const code = desk.memory.playbook('shop').steps;
  assert.deepEqual(code.map(step => step.signal), ['owner', 'owner', 'tests', 'review', 'answered', 'publish']);
  // A saved playbook written before signals existed (no signal field) reads every step as "owner".
  desk.memory.setPlaybook('shop', [{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
  const saved = desk.memory.playbook('shop').steps;
  assert.deepEqual(saved.map(step => step.signal), ['owner', 'owner', 'owner']);
});

test('a matching signal moves the current task one step on; a non-matching signal, no task and no step do nothing', async () => {
  const { desk, store } = setup();
  const steps = desk.memory.playbook('shop').steps; // Plan, Find cause, Build(tests), Review, Your OK, Ship
  const task = await desk.localTasks.create({ title: 'Fix login', project: 'shop' });
  const run = workerRun(store, task.id);

  // No step yet: a signal changes nothing (it never invents a middle step).
  assert.equal(desk.applyStepSignal(run, 'tests').moved, false);
  assert.ok(!store.get('task', task.id).step);

  // On Build, the tests signal moves it to Review.
  desk.localTasks.moveStep(task.id, steps[2].id, { steps });
  const wrong = desk.applyStepSignal(run, 'publish');
  assert.equal(wrong.moved, false, 'publish does not match the Build step');
  const moved = desk.applyStepSignal(run, 'tests', { who: 'tests' });
  assert.equal(moved.moved, true);
  assert.equal(moved.to, 'Review');
  const after = store.get('task', task.id);
  assert.equal(desk.localTasks.taskStep(after, steps).name, 'Review');
  assert.equal(after.stepHistory.at(-1).by, 'tests: tests');

  // No current task: a signal from a run with no single task does nothing.
  assert.equal(desk.applyStepSignal('no-such-run', 'tests').moved, false);
});

test('the person OK on a Your OK step moves it; a Change, a decline and a plain question do not', async () => {
  const { desk, store } = setup();
  const steps = desk.memory.playbook('shop').steps;
  const task = await desk.localTasks.create({ title: 'Fix login', project: 'shop' });
  const run = workerRun(store, task.id);
  desk.localTasks.moveStep(task.id, steps[4].id, { steps }); // Your OK (answered)

  const ask = (kind, answer) => { const i = { id: `i-${Math.random()}`, runId: run, kind, request: {}, state: 'pending', createdAt: now() }; store.put('interaction', i.id, i); desk.waiters.set(i.id, { resolve() {}, reject() {} }); desk.answer(i.id, answer); };

  // A plain question OK does not move a step.
  ask('question', { action: 'accept', content: {} });
  assert.equal(store.get('task', task.id).step, steps[4].id, 'a plain question is not a Your OK');

  // A review with a Change does not move it.
  ask('review', { action: 'accept', content: { change: 'tweak the copy' } });
  assert.equal(store.get('task', task.id).step, steps[4].id, 'a Change keeps the step');

  // A decline does not move it.
  ask('review', { action: 'decline', content: {} });
  assert.equal(store.get('task', task.id).step, steps[4].id, 'a decline keeps the step');

  // A clean OK on the review card moves it to Ship.
  ask('review', { action: 'accept', content: {} });
  assert.equal(desk.localTasks.taskStep(store.get('task', task.id), steps).name, 'Ship');
});

test('a handoff moves a step only when it reaches the next step owner', async () => {
  const { desk, store } = setup();
  const reviewer = desk.specialists.create({ name: 'Rev', projectSlug: 'shop' });
  const other = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  // A custom track: Make (owner Dev, handoff) then Check (owner Rev).
  desk.memory.setPlaybook('shop', [
    { name: 'Make', owner: 'Dev', signal: 'handoff' },
    { name: 'Check', owner: 'Rev', signal: 'owner' },
    { name: 'Done', owner: 'agent', signal: 'owner' },
  ]);
  const steps = desk.memory.playbook('shop').steps;
  const task = await desk.localTasks.create({ title: 'Ship it', project: 'shop' });
  desk.localTasks.moveStep(task.id, steps[0].id, { steps });

  // Handed to the wrong agent: no move.
  assert.equal(desk.applyStepSignal('', 'handoff', { toOwnerId: other.id, taskId: task.id }).moved, false);
  assert.equal(store.get('task', task.id).step, steps[0].id);

  // Handed to Rev, who owns the next step: it moves to Check.
  const moved = desk.applyStepSignal('', 'handoff', { who: 'Rev', toOwnerId: reviewer.id, taskId: task.id });
  assert.equal(moved.moved, true);
  assert.equal(moved.to, 'Check');
});

test('an explicit pick wins over an older open task: signals move only the taken one, and a newer pick replaces it', async () => {
  const { desk, store } = setup();
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const chat = `run-${dev.id}-chat`; store.put('run', chat, { id: chat, role: 'specialist', specialistId: dev.id, state: 'finished' });
  const steps = desk.memory.playbook('shop').steps;
  const old = await desk.localTasks.create({ title: 'Old', project: 'shop' });
  const fresh = await desk.localTasks.create({ title: 'Fresh', project: 'shop' });
  // Both are the agent's open chat work (real agents keep old tasks), but only Fresh was explicitly taken (pickedAt).
  store.put('task', old.id, { ...store.get('task', old.id), chatWork: { agentId: dev.id, at: now() } });
  store.put('task', fresh.id, { ...store.get('task', fresh.id), chatWork: { agentId: dev.id, at: now(), pickedAt: '2026-01-01T00:00:00.000Z' } });
  assert.equal(desk.sessionTask(chat), fresh.id, 'the taken task is current, not read as none');

  // Both on Build: a tests signal moves only the taken one.
  desk.localTasks.moveStep(old.id, steps[2].id, { steps });
  desk.localTasks.moveStep(fresh.id, steps[2].id, { steps });
  assert.equal(desk.applyStepSignal(chat, 'tests', { who: 'tests' }).taskId, fresh.id);
  assert.equal(desk.localTasks.taskStep(store.get('task', fresh.id), steps).name, 'Review');
  assert.equal(desk.localTasks.taskStep(store.get('task', old.id), steps).name, 'Build', 'the old task did not move');

  // A newer explicit start on Old replaces the pick: now signals follow Old.
  store.put('task', old.id, { ...store.get('task', old.id), chatWork: { agentId: dev.id, at: now(), pickedAt: '2026-02-01T00:00:00.000Z' } });
  assert.equal(desk.sessionTask(chat), old.id, 'the newer pick is current');
});

test('desk_step moves the step for its owner, sends it back with round 2, and refuses a non-owner', async () => {
  const { desk, store } = setup();
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps; // Plan is owner "agent"
  const task = await desk.localTasks.create({ title: 'Fix login', project: 'shop' });
  const run = workerRun(store, task.id, dev.id);
  desk.localTasks.moveStep(task.id, steps[0].id, { steps }); // Plan (owner agent)

  // The agent owns a generic "agent" step: desk_step moves it forward.
  const forward = desk.stepByOwner(run, {});
  assert.equal(forward.to, 'Find cause');
  // Send it back: same earlier step, now round 2.
  const back = desk.stepByOwner(run, { back: true });
  assert.equal(back.to, 'Plan');
  // Move forward twice to reach Review...
  desk.localTasks.moveStep(task.id, steps[3].id, { steps }); // Review (owner "reviewer")
  // A plain worker does not own the reviewer step: refused.
  assert.throws(() => desk.stepByOwner(run, {}), /owned by reviewer/);
});
