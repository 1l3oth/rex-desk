import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { temporary } from './helpers.js';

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
const chatRun = (store, agentId) => { const id = `run-${agentId}-chat`; store.put('run', id, { id, role: 'specialist', specialistId: agentId, state: 'finished' }); return id; };
// Put a task on a given step and mark it as the agent's picked chat work, so that agent's chat run is current on it.
const onStepFor = (desk, store, task, stepId, agentId, builtBy = '') => {
  desk.localTasks.moveStep(task.id, stepId, { steps: desk.memory.playbook('shop').steps });
  store.put('task', task.id, { ...store.get('task', task.id), chatWork: { agentId, at: now(), pickedAt: now() }, ...(builtBy ? { review: { builtBy } } : {}) });
};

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

test('a reviewer verdict: approved moves Review on, changes sends it back to Build as round 2 with a note and commit', async () => {
  const { desk, store } = setup();
  const reviewer = desk.specialists.create({ name: 'Code Reviewer', projectSlug: 'shop' });
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps; // ... Build(2, tests), Review(3, review)
  const chat = chatRun(store, reviewer.id);

  // Approved: Review -> Your OK, the verdict and its commit are kept.
  const good = await desk.localTasks.create({ title: 'Login', project: 'shop' });
  onStepFor(desk, store, good, steps[3].id, reviewer.id, dev.id);
  const approved = desk.reviewVerdict(chat, { result: 'approved', commit: 'abc123' });
  assert.equal(approved.to, 'Your OK');
  assert.equal(desk.localTasks.taskStep(store.get('task', good.id), steps).name, 'Your OK');
  assert.equal(store.get('task', good.id).review.result, 'approved');
  assert.equal(store.get('task', good.id).review.commit, 'abc123');

  // Changes: Review -> Build. The task was on Build (round 1) before Review, so a reject brings it back as round 2.
  const bad = await desk.localTasks.create({ title: 'Signup', project: 'shop' });
  desk.localTasks.moveStep(bad.id, steps[2].id, { steps }); // Build, round 1
  onStepFor(desk, store, bad, steps[3].id, reviewer.id, dev.id);
  const changes = desk.reviewVerdict(chat, { result: 'changes', note: 'handle the empty field' });
  assert.equal(changes.to, 'Build');
  const resolved = desk.localTasks.taskStep(store.get('task', bad.id), steps);
  assert.equal(resolved.name, 'Build');
  assert.equal(resolved.round, 2);
  assert.equal(store.get('task', bad.id).review.note, 'handle the empty field');

  // A second reject after another Build -> Review brings it back as round 3, still the same Build row, never a new one.
  onStepFor(desk, store, bad, steps[3].id, reviewer.id, dev.id); // back on Review (its round 2)
  desk.reviewVerdict(chat, { result: 'changes', note: 'still empty on submit' });
  const again = desk.localTasks.taskStep(store.get('task', bad.id), steps);
  assert.equal(again.name, 'Build');
  assert.equal(again.round, 3);
  // Still one Build row and one Review row in history, just higher rounds (no duplicate steps invented).
  assert.equal(new Set(store.get('task', bad.id).stepHistory.map(move => move.to)).size, 2);
});

test('a verdict is refused for the wrong agent, a self-approval, no clear reviewer, a non-review step and no current task', async () => {
  const { desk, store } = setup();
  const reviewer = desk.specialists.create({ name: 'Code Reviewer', projectSlug: 'shop' });
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps;

  // Wrong agent: Dev is not the reviewer.
  const t1 = await desk.localTasks.create({ title: 'A', project: 'shop' });
  onStepFor(desk, store, t1, steps[3].id, dev.id, reviewer.id);
  assert.throws(() => desk.reviewVerdict(chatRun(store, dev.id), { result: 'approved' }), /Only Code Reviewer/);

  // Self-approval: the reviewer built this one.
  const t2 = await desk.localTasks.create({ title: 'B', project: 'shop' });
  onStepFor(desk, store, t2, steps[3].id, reviewer.id, reviewer.id);
  assert.throws(() => desk.reviewVerdict(chatRun(store, reviewer.id), { result: 'approved' }), /your own task/);

  // Non-review step: the task is on Build.
  const t3 = await desk.localTasks.create({ title: 'C', project: 'shop' });
  onStepFor(desk, store, t3, steps[2].id, reviewer.id, dev.id);
  assert.throws(() => desk.reviewVerdict(chatRun(store, reviewer.id), { result: 'approved' }), /not a review step/);

  // No current task: an agent whose run carries no single task.
  const idle = desk.specialists.create({ name: 'Idle', projectSlug: 'shop' });
  assert.throws(() => desk.reviewVerdict(chatRun(store, idle.id), { result: 'approved' }), /nothing to review/);
});

test('with no single clear reviewer, a verdict refuses plainly and moves nothing', async () => {
  const { desk, store } = setup();
  // Two agents both look like reviewers: no single clear one.
  const one = desk.specialists.create({ name: 'Code Reviewer', projectSlug: 'shop' });
  desk.specialists.create({ name: 'Design Reviewer', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps;
  const task = await desk.localTasks.create({ title: 'A', project: 'shop' });
  onStepFor(desk, store, task, steps[3].id, one.id, 'someone');
  assert.throws(() => desk.reviewVerdict(chatRun(store, one.id), { result: 'approved' }), /no single clear reviewer/i);
  assert.equal(desk.localTasks.taskStep(store.get('task', task.id), steps).name, 'Review', 'nothing moved');
});

test('a task marked done, by the person or by a run reaching its done phase, lands on the last step (L447)', async () => {
  const { desk, store } = setup();
  const steps = desk.memory.playbook('shop').steps;
  const byHand = await desk.localTasks.create({ title: 'Fix login', project: 'shop' });
  desk.localTasks.moveStep(byHand.id, steps[1].id, { steps });
  desk.localTasks.update(byHand.id, { status: 'done' });
  assert.equal(store.get('task', byHand.id).step, steps.at(-1).id);
  assert.match(store.get('task', byHand.id).stepHistory.at(-1).by, /^done: /);
  const byRun = await desk.localTasks.create({ title: 'Fix signup', project: 'shop' });
  desk.localTasks.moveStep(byRun.id, steps[3].id, { steps });
  desk.localTasks.phase(store.get('task', byRun.id), 'done');
  assert.equal(store.get('task', byRun.id).step, steps.at(-1).id);
  // Reopening leaves the step alone, and a status change other than done never moves it.
  desk.localTasks.update(byRun.id, { status: 'in_progress' });
  assert.equal(store.get('task', byRun.id).step, steps.at(-1).id);
  const working = await desk.localTasks.create({ title: 'Fix cart', project: 'shop' });
  desk.localTasks.moveStep(working.id, steps[2].id, { steps });
  desk.localTasks.update(working.id, { status: 'in_review' });
  assert.equal(store.get('task', working.id).step, steps[2].id);
});
