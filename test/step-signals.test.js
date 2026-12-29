import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk, stepNotYours } from '../src/coordinator.js';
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
const workerRun = (store, taskId, agentId = '') => { const id = `worker-${taskId}`; store.put('run', id, { id, role: 'worker', taskId, ...(agentId ? { specialistId: agentId } : {}), state: 'running' }); return id; };
const chatRun = (store, agentId) => { const id = `run-${agentId}-chat`; store.put('run', id, { id, role: 'specialist', specialistId: agentId, state: 'finished' }); return id; };
const onStepFor = (desk, store, task, stepId, agentId, builtBy = '') => {
  desk.localTasks.moveStep(task.id, stepId, { steps: desk.memory.playbook('shop').steps });
  store.put('task', task.id, { ...store.get('task', task.id), chatWork: { agentId, at: now(), pickedAt: now() }, ...(builtBy ? { review: { builtBy } } : {}) });
};

const explained = (store, task) => store.put('interaction', `page-${task.id}`, { id: `page-${task.id}`, runId: 'x', taskId: task.id, kind: 'review', state: 'pending', title: 'Is this OK?', request: { pictures: [{ url: '/artifacts/x/page.html', title: 'What changed', page: true }] } });

test('default tracks carry a sensible signal per step, and an old saved step with none falls back to owner', async () => {
  const { desk } = setup();
  const code = desk.memory.playbook('shop').steps;
  assert.deepEqual(code.map(step => step.signal), ['owner', 'owner', 'tests', 'review', 'answered', 'publish']);
  desk.memory.setPlaybook('shop', [{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
  const saved = desk.memory.playbook('shop').steps;
  assert.deepEqual(saved.map(step => step.signal), ['owner', 'owner', 'owner']);
});

test('a matching signal moves the current task one step on; a non-matching signal, no task and no step do nothing', async () => {
  const { desk, store } = setup();
  const steps = desk.memory.playbook('shop').steps;
  const task = await desk.localTasks.create({ title: 'Fix login', project: 'shop' });
  const run = workerRun(store, task.id);

  assert.equal(desk.applyStepSignal(run, 'tests').moved, false);
  assert.ok(!store.get('task', task.id).step);

  desk.localTasks.moveStep(task.id, steps[2].id, { steps });
  const wrong = desk.applyStepSignal(run, 'answered');
  assert.equal(wrong.moved, false, 'an OK does not match the Build step');
  const moved = desk.applyStepSignal(run, 'tests', { who: 'tests' });
  assert.equal(moved.moved, true);
  assert.equal(moved.to, 'Review');
  const after = store.get('task', task.id);
  assert.equal(desk.localTasks.taskStep(after, steps).name, 'Review');
  assert.equal(after.stepHistory.at(-1).by, 'tests: tests');

  assert.equal(desk.applyStepSignal('no-such-run', 'tests').moved, false);
});

test('the person OK on a Your OK step moves it; a Change, a decline and a plain question do not', async () => {
  const { desk, store } = setup();
  const steps = desk.memory.playbook('shop').steps;
  const task = await desk.localTasks.create({ title: 'Fix login', project: 'shop' });
  const run = workerRun(store, task.id);
  desk.localTasks.moveStep(task.id, steps[4].id, { steps });

  const ask = (kind, answer) => { const i = { id: `i-${Math.random()}`, runId: run, kind, request: {}, state: 'pending', createdAt: now() }; store.put('interaction', i.id, i); desk.waiters.set(i.id, { resolve() {}, reject() {} }); desk.answer(i.id, answer); };

  ask('question', { action: 'accept', content: {} });
  assert.equal(store.get('task', task.id).step, steps[4].id, 'a plain question is not a Your OK');

  for (const [kind, content] of [['terminal', { ended: true }], ['terminal', {}], ['file', { keys: ['API_KEY'], bytes: 12 }]]) ask(kind, { action: 'accept', content });
  assert.equal(store.get('task', task.id).step, steps[4].id, 'a program the person started, or a file they filled in, is no OK for the task');

  ask('review', { action: 'accept', content: { change: 'tweak the copy' } });
  assert.equal(store.get('task', task.id).step, steps[4].id, 'a Change keeps the step');

  ask('review', { action: 'decline', content: {} });
  assert.equal(store.get('task', task.id).step, steps[4].id, 'a decline keeps the step');

  ask('review', { action: 'accept', content: {} });
  assert.equal(desk.localTasks.taskStep(store.get('task', task.id), steps).name, 'Ship');
});

test('a handoff moves a step only when it reaches the next step owner', async () => {
  const { desk, store } = setup();
  const reviewer = desk.specialists.create({ name: 'Rev', projectSlug: 'shop' });
  const other = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  desk.memory.setPlaybook('shop', [
    { name: 'Make', owner: 'Dev', signal: 'handoff' },
    { name: 'Check', owner: 'Rev', signal: 'owner' },
    { name: 'Done', owner: 'agent', signal: 'owner' },
  ]);
  const steps = desk.memory.playbook('shop').steps;
  const task = await desk.localTasks.create({ title: 'Ship it', project: 'shop' });
  desk.localTasks.moveStep(task.id, steps[0].id, { steps });

  assert.equal(desk.applyStepSignal('', 'handoff', { toOwnerId: other.id, taskId: task.id }).moved, false);
  assert.equal(store.get('task', task.id).step, steps[0].id);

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
  store.put('task', old.id, { ...store.get('task', old.id), chatWork: { agentId: dev.id, at: now() } });
  store.put('task', fresh.id, { ...store.get('task', fresh.id), chatWork: { agentId: dev.id, at: now(), pickedAt: '2026-01-01T00:00:00.000Z' } });
  assert.equal(desk.sessionTask(chat), fresh.id, 'the taken task is current, not read as none');

  desk.localTasks.moveStep(old.id, steps[2].id, { steps });
  desk.localTasks.moveStep(fresh.id, steps[2].id, { steps });
  assert.equal(desk.applyStepSignal(chat, 'tests', { who: 'tests' }).taskId, fresh.id);
  assert.equal(desk.localTasks.taskStep(store.get('task', fresh.id), steps).name, 'Review');
  assert.equal(desk.localTasks.taskStep(store.get('task', old.id), steps).name, 'Build', 'the old task did not move');

  store.put('task', old.id, { ...store.get('task', old.id), chatWork: { agentId: dev.id, at: now(), pickedAt: '2026-02-01T00:00:00.000Z' } });
  assert.equal(desk.sessionTask(chat), old.id, 'the newer pick is current');
});

test('desk_step moves the step for its owner, sends it back with round 2, and refuses a non-owner', async () => {
  const { desk, store } = setup();
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps;
  const task = await desk.localTasks.create({ title: 'Fix login', project: 'shop' });
  const run = workerRun(store, task.id, dev.id);
  desk.localTasks.moveStep(task.id, steps[0].id, { steps });

  const forward = desk.stepByOwner(run, {});
  assert.equal(forward.to, 'Find cause');
  const back = desk.stepByOwner(run, { back: true });
  assert.equal(back.to, 'Plan');
  desk.localTasks.moveStep(task.id, steps[3].id, { steps });
  assert.throws(() => desk.stepByOwner(run, {}), /belongs to reviewer, not to you/);
});

test('a reviewer verdict: approved moves Review on, changes sends it back to Build as round 2 with a note and commit', async () => {
  const { desk, store } = setup();
  const reviewer = desk.specialists.create({ name: 'Code Reviewer', projectSlug: 'shop' });
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps;
  const chat = chatRun(store, reviewer.id);

  const good = await desk.localTasks.create({ title: 'Login', project: 'shop' });
  onStepFor(desk, store, good, steps[3].id, reviewer.id, dev.id);
  explained(store, good);
  const approved = desk.reviewVerdict(chat, { result: 'approved', commit: 'abc123' });
  assert.equal(approved.to, 'Your OK');
  assert.equal(desk.localTasks.taskStep(store.get('task', good.id), steps).name, 'Your OK');
  assert.equal(store.get('task', good.id).review.result, 'approved');
  assert.equal(store.get('task', good.id).review.commit, 'abc123');

  const bad = await desk.localTasks.create({ title: 'Signup', project: 'shop' });
  desk.localTasks.moveStep(bad.id, steps[2].id, { steps });
  onStepFor(desk, store, bad, steps[3].id, reviewer.id, dev.id);
  const changes = desk.reviewVerdict(chat, { result: 'changes', note: 'handle the empty field' });
  assert.equal(changes.to, 'Build');
  const resolved = desk.localTasks.taskStep(store.get('task', bad.id), steps);
  assert.equal(resolved.name, 'Build');
  assert.equal(resolved.round, 2);
  assert.equal(store.get('task', bad.id).review.note, 'handle the empty field');

  onStepFor(desk, store, bad, steps[3].id, reviewer.id, dev.id);
  desk.reviewVerdict(chat, { result: 'changes', note: 'still empty on submit' });
  const again = desk.localTasks.taskStep(store.get('task', bad.id), steps);
  assert.equal(again.name, 'Build');
  assert.equal(again.round, 3);
  assert.equal(new Set(store.get('task', bad.id).stepHistory.map(move => move.to)).size, 2);
});

test('a teammate review teaches like the person: a note on changes or on an approval becomes a lesson for the agent that built it; a bare approval adds none (Orbit 8065cb1e)', async () => {
  const { desk, store } = setup();
  const reviewer = desk.specialists.create({ name: 'Code Reviewer', projectSlug: 'shop' });
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps, chat = chatRun(store, reviewer.id);
  const lessons = () => (store.get('specialist', dev.id).lessons || []).map(item => item.text);

  const plain = await desk.localTasks.create({ title: 'Login', project: 'shop' });
  onStepFor(desk, store, plain, steps[3].id, reviewer.id, dev.id); explained(store, plain);
  desk.reviewVerdict(chat, { result: 'approved', note: 'LGTM' });
  assert.deepEqual(lessons(), [], 'a bare approval adds no lesson');

  const noted = await desk.localTasks.create({ title: 'Cart', project: 'shop' });
  onStepFor(desk, store, noted, steps[3].id, reviewer.id, dev.id); explained(store, noted);
  const approved = desk.reviewVerdict(chat, { result: 'approved', note: 'Fine, but name tests after the behaviour, not the function' });
  assert.match(approved.lesson, /lesson for Dev/);
  assert.match(lessons().at(-1), /^Approved with a note by Code Reviewer on #L?\d+: Fine, but name tests after the behaviour/);

  const sent = await desk.localTasks.create({ title: 'Signup', project: 'shop' });
  desk.localTasks.moveStep(sent.id, steps[2].id, { steps });
  onStepFor(desk, store, sent, steps[3].id, reviewer.id, dev.id);
  desk.reviewVerdict(chat, { result: 'changes', note: 'The empty email field still submits; validate before saving' });
  assert.match(lessons().at(-1), /^Sent back by Code Reviewer on #L?\d+: The empty email field still submits/);
  assert.equal(store.get('specialist', dev.id).lessons.at(-1).by, 'trial: review: Code Reviewer', 'the lesson says it came from a teammate review');
  assert.ok(store.get('specialist', dev.id).lessons.at(-1).trial, 'and it is on trial: kept only if later scores hold');
  assert.deepEqual(store.get('specialist', reviewer.id).lessons || [], [], 'the reviewer itself learns nothing from its own note');
});

test('a verdict is refused for the wrong agent, a self-approval, no clear reviewer, a non-review step and no current task', async () => {
  const { desk, store } = setup();
  const reviewer = desk.specialists.create({ name: 'Code Reviewer', projectSlug: 'shop' });
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps;

  const t1 = await desk.localTasks.create({ title: 'A', project: 'shop' });
  onStepFor(desk, store, t1, steps[3].id, dev.id, reviewer.id);
  assert.throws(() => desk.reviewVerdict(chatRun(store, dev.id), { result: 'approved' }), /Only Code Reviewer/);

  const t2 = await desk.localTasks.create({ title: 'B', project: 'shop' });
  onStepFor(desk, store, t2, steps[3].id, reviewer.id, reviewer.id);
  assert.throws(() => desk.reviewVerdict(chatRun(store, reviewer.id), { result: 'approved' }), /your own task/);
  store.put('task', t2.id, { ...store.get('task', t2.id), status: 'done' });

  const t3 = await desk.localTasks.create({ title: 'C', project: 'shop' });
  onStepFor(desk, store, t3, steps[2].id, reviewer.id, dev.id);
  assert.throws(() => desk.reviewVerdict(chatRun(store, reviewer.id), { result: 'approved' }), /not a review step/);

  const idle = desk.specialists.create({ name: 'Idle', projectSlug: 'shop' });
  assert.throws(() => desk.reviewVerdict(chatRun(store, idle.id), { result: 'approved' }), /nothing to review/);
});

test('any reviewer of the project may give the verdict, never one who built the task; with no reviewer it refuses plainly (L488)', async () => {
  const { desk, store } = setup();
  const one = desk.specialists.create({ name: 'Code Reviewer', projectSlug: 'shop' });
  const two = desk.specialists.create({ name: 'Design Reviewer', projectSlug: 'shop' });
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps;
  const first = await desk.localTasks.create({ title: 'A', project: 'shop' });
  onStepFor(desk, store, first, steps[3].id, two.id, dev.id);
  explained(store, first);
  assert.equal(desk.reviewVerdict(chatRun(store, two.id), { result: 'approved' }).to, 'Your OK', 'the second reviewer decides too');
  const second = await desk.localTasks.create({ title: 'B', project: 'shop' });
  onStepFor(desk, store, second, steps[3].id, dev.id, one.id);
  assert.throws(() => desk.reviewVerdict(chatRun(store, dev.id), { result: 'approved' }), /Only Code Reviewer or Design Reviewer/);
  onStepFor(desk, store, second, steps[3].id, one.id, one.id);
  assert.throws(() => desk.reviewVerdict(chatRun(store, one.id), { result: 'approved' }), /your own task/);

  const { desk: bare, store: bareStore } = setup();
  const lone = bare.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const task = await bare.localTasks.create({ title: 'C', project: 'shop' });
  onStepFor(bare, bareStore, task, steps[3].id, lone.id, 'someone');
  assert.throws(() => bare.reviewVerdict(chatRun(bareStore, lone.id), { result: 'approved' }), /No reviewer is set/);
  assert.equal(bare.localTasks.taskStep(bareStore.get('task', task.id), steps).name, 'Review', 'nothing moved');
});

test('a push jumps the task to the step it proves and closes it on the last step; the step sets In review, and changes set In progress again (L488)', async () => {
  const { desk, store } = setup();
  const steps = desk.memory.playbook('shop').steps;
  const reviewer = desk.specialists.create({ name: 'Code Reviewer', projectSlug: 'shop' });
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });

  const pushed = await desk.localTasks.create({ title: 'Fix login', project: 'shop' });
  desk.localTasks.update(pushed.id, { status: 'in_progress' });
  desk.localTasks.moveStep(pushed.id, steps[2].id, { steps });
  const jump = desk.applyStepSignal(workerRun(store, pushed.id), 'publish', { who: 'push' });
  assert.equal(jump.to, 'Ship', 'a push on Build lands on Ship, where the work really is');
  assert.equal(store.get('task', pushed.id).status, 'done', 'Ship is the last step, so the push closes the task');

  const drafted = await desk.localTasks.create({ title: 'Fix cart', project: 'shop' });
  desk.localTasks.update(drafted.id, { status: 'in_progress' });
  desk.localTasks.moveStep(drafted.id, steps[2].id, { steps });
  assert.equal(desk.applyStepSignal(workerRun(store, drafted.id), 'publish', { who: 'pull request', closes: false }).to, 'Ship');
  assert.equal(store.get('task', drafted.id).status, 'in_review', 'a pull request is not merged and has no OK yet, so it never closes the task');

  const tested = await desk.localTasks.create({ title: 'Fix signup', project: 'shop' });
  desk.localTasks.update(tested.id, { status: 'in_progress' });
  desk.localTasks.moveStep(tested.id, steps[1].id, { steps });
  assert.equal(desk.applyStepSignal(workerRun(store, tested.id), 'tests').moved, false, 'passing tests do not jump: they move only the Build step');
  desk.localTasks.moveStep(tested.id, steps[2].id, { steps });
  assert.equal(desk.applyStepSignal(workerRun(store, tested.id), 'tests').to, 'Review');
  assert.equal(store.get('task', tested.id).status, 'in_review', 'on Review the task is In review');
  onStepFor(desk, store, tested, steps[3].id, reviewer.id, dev.id);
  assert.equal(desk.reviewVerdict(chatRun(store, reviewer.id), { result: 'changes', note: 'empty field' }).to, 'Build');
  assert.equal(store.get('task', tested.id).status, 'in_progress', 'sent back to Build, it is In progress again');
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
  desk.localTasks.update(byRun.id, { status: 'in_progress' });
  assert.equal(store.get('task', byRun.id).step, steps.at(-1).id);
  const working = await desk.localTasks.create({ title: 'Fix cart', project: 'shop' });
  desk.localTasks.moveStep(working.id, steps[2].id, { steps });
  desk.localTasks.update(working.id, { status: 'in_review' });
  assert.equal(store.get('task', working.id).step, steps[2].id);
});

test('a step the person owns says so and, on the last step, how to close the task (Orbit b4b8c4ad)', () => {
  const merge = stepNotYours({ name: 'Merge', owner: 'you' }, true);
  assert.doesNotMatch(merge, /owned by you, not you/);
  assert.match(merge, /the person's/);
  assert.match(merge, /desk_update_task \(status done\)/);
  assert.doesNotMatch(stepNotYours({ name: 'Your OK', owner: 'you' }, false), /desk_update_task/);
});

test('a shadow clone owns the steps its agent owns, by name, slug or id (Orbit b4b8c4ad)', () => {
  const { desk, store } = setup();
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  store.put('specialist', 'clone1', { id: 'clone1', name: 'Dev', slug: `${dev.slug}-clone-abc`, shadowOf: dev.id });
  for (const owner of [dev.slug, dev.id, 'Dev', 'agent']) assert.equal(desk.stepOwnerIs({ owner }, 'clone1'), true, owner);
  assert.equal(desk.stepOwnerIs({ owner: 'reviewer' }, 'clone1'), false);
  assert.equal(desk.stepOwnerIs({ owner: 'you' }, 'clone1'), false);
});

test('a code task cannot reach Your OK without a code explainer page in Needs you, and desk_task lists the open Needs you items (Orbit 61af581e)', async () => {
  const { desk, store } = setup();
  const reviewer = desk.specialists.create({ name: 'Code Reviewer', projectSlug: 'shop' });
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps;
  const task = await desk.localTasks.create({ title: 'Lock mode', project: 'shop' });
  onStepFor(desk, store, task, steps[3].id, reviewer.id, dev.id);
  assert.throws(() => desk.reviewVerdict(chatRun(store, reviewer.id), { result: 'approved' }), /nobody has shown the person this change[\s\S]*desk_show_page/);
  assert.equal(desk.localTasks.taskStep(store.get('task', task.id), steps).name, 'Review', 'it stays on Review');
  assert.equal(desk.applyStepSignal(chatRun(store, reviewer.id), 'review', { taskId: task.id }).moved, false, 'no signal moves it either');
  store.put('interaction', 'plain', { id: 'plain', runId: 'x', taskId: task.id, kind: 'review', state: 'pending', title: 'Is this OK?', request: { pictures: [{ url: '/a.png', title: 'Shot' }] } });
  assert.throws(() => desk.reviewVerdict(chatRun(store, reviewer.id), { result: 'approved' }), /explainer page/, 'a screenshot is not an explainer page');
  explained(store, task);
  assert.equal(desk.reviewVerdict(chatRun(store, reviewer.id), { result: 'approved' }).to, 'Your OK');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'), { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js'), { createMcp } = await import('../src/mcp.js');
  const server = createMcp(desk, { role: 'specialist', runId: chatRun(store, dev.id) }), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(there), client.connect(here)]);
  try {
    const read = await client.callTool({ name: 'desk_task', arguments: { taskId: task.id } });
    assert.notEqual(read.isError, true, JSON.stringify(read));
    const detail = JSON.parse(read.content[0].text);
    assert.deepEqual(detail.needsYou.map(item => item.id).sort(), [`page-${task.id}`, 'plain']);
  } finally { await client.close(); }
});

test('a manager records a qa-reviewer approval on a task it does not hold; a worker, a manager of another project and a verdict with no note are refused (Orbit 8d62d62d)', async () => {
  const { desk, store } = setup();
  const bot = desk.specialists.create({ name: 'Electron_bot', projectSlug: 'shop' });
  const boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }); store.put('specialist', boss.id, { ...store.get('specialist', boss.id), manager: true });
  const other = desk.specialists.create({ name: 'Other', projectSlug: 'shop' }); store.put('specialist', other.id, { ...store.get('specialist', other.id), projectSlug: 'blog', manager: true });
  const steps = desk.memory.playbook('shop').steps;
  const task = await desk.localTasks.create({ title: 'Lock mode', project: 'shop' });
  onStepFor(desk, store, task, steps[3].id, bot.id, bot.id); explained(store, task);
  assert.throws(() => desk.reviewVerdict(chatRun(store, bot.id), { result: 'approved' }), /No reviewer is set|your own task/, 'the bot that built it cannot approve');
  assert.throws(() => desk.reviewVerdict(chatRun(store, bot.id), { result: 'approved', taskId: task.taskNumber, note: 'qa-reviewer: APPROVE' }), /Only a manager/);
  assert.throws(() => desk.reviewVerdict(chatRun(store, other.id), { result: 'approved', taskId: task.taskNumber, note: 'qa-reviewer: APPROVE' }), /Only a manager/);
  assert.throws(() => desk.reviewVerdict(chatRun(store, boss.id), { result: 'approved', taskId: task.taskNumber }), /who reviewed/);
  const done = desk.reviewVerdict(chatRun(store, boss.id), { result: 'approved', taskId: task.taskNumber, note: 'qa-reviewer: APPROVE WITH NOTES', commit: 'abc123' });
  assert.equal(done.to, 'Your OK');
  const review = store.get('task', task.id).review;
  assert.equal(review.by, 'Boss'); assert.match(review.note, /qa-reviewer/); assert.equal(review.commit, 'abc123');
});

test('an agent that tells the person something waits in Needs you, with nothing of its own open there, is refused (Orbit 61af581e)', async () => {
  const { desk, store } = setup();
  const bot = desk.specialists.create({ name: 'Electron_bot', projectSlug: 'shop' });
  const run = chatRun(store, bot.id);
  assert.throws(() => desk.checkNeedsYouClaim(run, 'Fixed and reviewed. I sent you a card in Needs you.'), /Nothing from you is open in Needs you/);
  assert.doesNotThrow(() => desk.checkNeedsYouClaim(run, 'Fixed and reviewed. Tests pass.'));
  store.put('interaction', 'q1', { id: 'q1', runId: run, kind: 'review', state: 'pending', title: 'Is this OK?' });
  assert.doesNotThrow(() => desk.checkNeedsYouClaim(run, 'Fixed and reviewed. The explainer is waiting in Needs you.'));
});

test('under the standing yes, the tracker task a card works on follows its step: In progress while working, In review from Review, once each (Orbit 009e6a23)', async () => {
  const { desk, store } = setup();
  const pushed = [];
  desk.sources.updateStatus = async (task, phase) => { pushed.push([task.id, phase]); return { status: phase }; };
  store.put('task', 'mm:5577', { id: 'mm:5577', sourceId: 'mm', source: 'morningmate', externalId: '5577', title: 'Desktop lock mode', status: 'REQUEST' });
  const other = await desk.localTasks.create({ title: 'x', project: 'shop' });
  assert.throws(() => desk.localTasks.update(other.id, { tracker: '9999' }), /No tracker task/);
  const steps = desk.memory.playbook('shop').steps;
  const card = await desk.localTasks.create({ title: 'Lock mode', project: 'shop', tracker: '5577' });
  assert.equal(card.tracker, 'mm:5577');
  desk.localTasks.moveStep(card.id, steps[0].id, { steps });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(pushed, [], 'nothing moves without the standing yes');
  store.put('prefs', 'trackerFollow', { id: 'trackerFollow', projects: { shop: true } });
  desk.localTasks.moveStep(card.id, steps[1].id, { steps });
  desk.localTasks.moveStep(card.id, steps[2].id, { steps });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(pushed, [['mm:5577', 'working']], 'In progress once, as soon as the agent works');
  desk.localTasks.moveStep(card.id, steps[3].id, { steps });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(pushed.at(-1), ['mm:5577', 'review']);
  assert.match(store.get('task', card.id).comments.map(item => item.text).join('\n'), /Tracker #5577 set to review/);
});

test('with no standing yes, a tracker still at Request while the card is worked is pointed out once, in the app only (Orbit 009e6a23)', async () => {
  const { desk, store } = setup();
  const pushed = []; desk.sources.updateStatus = async (task, phase) => { pushed.push(phase); return {}; };
  store.put('task', 'mm:5578', { id: 'mm:5578', sourceId: 'mm', source: 'morningmate', externalId: '5578', title: 'Lock mode', status: '0', statusName: 'Request', statusCategory: '0' });
  const steps = desk.memory.playbook('shop').steps;
  const card = await desk.localTasks.create({ title: 'Lock mode', project: 'shop', tracker: '5578' });
  desk.localTasks.moveStep(card.id, steps[0].id, { steps });
  desk.localTasks.moveStep(card.id, steps[1].id, { steps });
  const notes = store.get('task', card.id).comments.filter(item => /still says Request/.test(item.text));
  assert.equal(notes.length, 1, 'once per card');
  const notice = store.list('notice').filter(item => item.kind === 'tracker');
  assert.equal(notice.length, 1); assert.match(notice[0].title, /Tracker #5578 still says Request/);
  assert.deepEqual(pushed, [], 'nothing is changed in the tracker without the standing yes');
  store.put('task', 'mm:5579', { id: 'mm:5579', sourceId: 'mm', externalId: '5579', title: 'Other', statusName: 'In Development', statusCategory: '1' });
  const moving = await desk.localTasks.create({ title: 'Other', project: 'shop', tracker: '5579' });
  desk.localTasks.moveStep(moving.id, steps[0].id, { steps });
  assert.equal(store.get('task', moving.id).comments.length, 0, 'a tracker already moving is left alone');
});

test('turning the standing yes on moves the tracker of a card already at work at once; a worker cannot turn it on (Orbit 009e6a23)', async () => {
  const { desk, store } = setup();
  const moved = []; desk.sources.updateStatus = async (task, phase) => { moved.push(phase); return {}; };
  store.put('task', 'mm:6000', { id: 'mm:6000', sourceId: 'mm', externalId: '6000', title: 'T', statusName: 'In Development', statusCategory: '1' });
  const steps = desk.memory.playbook('shop').steps, card = await desk.localTasks.create({ title: 'T', project: 'shop', tracker: '6000' });
  desk.localTasks.moveStep(card.id, steps[1].id, { steps });
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' }), boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }); store.put('specialist', boss.id, { ...store.get('specialist', boss.id), manager: true });
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'), { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js'), { createMcp } = await import('../src/mcp.js');
  const call = async (runId, input) => { const server = createMcp(desk, { role: 'specialist', runId }), client = new Client({ name: 'test', version: '1' }); const [here, there] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(there), client.connect(here)]); try { return await client.callTool({ name: 'desk_run', arguments: { use: 'desk_tracker_follow', input } }); } finally { await client.close(); } };
  assert.equal((await call(chatRun(store, dev.id), { project: 'shop', on: true })).isError, true);
  const on = await call(chatRun(store, boss.id), { project: 'shop', on: true });
  assert.notEqual(on.isError, true, JSON.stringify(on));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(moved, ['working']);
});
