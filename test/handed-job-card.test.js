// A bot given a job by a manager (desk_team_task with a taskId) moves its own job's card: desk_step and status changes work on
// the handed task without the bot taking it first. And a tracker task is found by its short link code ("2OLx") or the start of
// a long tracker id, so a handoff linked that way gets its card. Real sessions and real tools, as in task-order.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { findAnyTask } from '../src/local-tasks.js';
import { temporary } from './helpers.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function world() {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  const store = new Store(temporary('local')), gates = new Map();
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'), runnerFactory: options => ({
    async start() { options.event('session', { sessionId: crypto.randomUUID() }); await new Promise(resolve => gates.set(options.run.id, resolve)); options.event('agent-text', { text: 'Done.' }); },
    async interrupt() { gates.get(options.run.id)?.(); } }) });
  desk.memory.scan({ roots: [projects] });
  const agents = {};
  for (const name of ['Builder', 'Boss', 'Peer']) agents[name] = desk.specialists.create({ name, projectSlug: 'shop' });
  store.put('specialist', agents.Boss.id, { ...store.get('specialist', agents.Boss.id), manager: true });
  store.put('run', 'boss-run', { id: 'boss-run', state: 'finished', role: 'specialist', specialistId: agents.Boss.id, createdAt: new Date().toISOString() });
  const boss = { role: 'specialist', runId: 'boss-run' };
  const session = name => { const runId = store.get('specialist', agents[name].id).runId; assert.ok(runId, `${name} has a session`); return { role: 'specialist', runId }; };
  const call = async (scope, name, args) => {
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    await createMcp(desk, scope).connect(serverSide);
    const client = new Client({ name: 'handed-job-test', version: '1' }); await client.connect(clientSide);
    try { const result = await client.callTool({ name, arguments: args }); const body = JSON.parse(result.content[0].text); return result.isError ? { error: body.error } : { data: body }; }
    finally { await client.close(); }
  };
  const done = async () => { for (const resolve of gates.values()) resolve(); gates.clear(); await pause(200); desk.close?.(); };
  return { desk, store, agents, boss, session, call, done };
}

test('a bot handed a job by a manager moves its own card with desk_step and sends it to In review, without taking it first', async () => {
  const w = await world();
  try {
    const steps = w.desk.memory.playbook('shop').steps;
    const card = await w.desk.localTasks.create({ title: 'Fix checkout', project: 'shop', assignee: 'boss' });
    w.desk.localTasks.moveStep(card.id, steps[0].id, { steps }); // Plan
    const given = await w.call(w.boss, 'desk_team_task', { agent: 'Builder', task: 'Fix the checkout bug', taskId: card.taskNumber });
    assert.equal(given.data.state, 'working');
    const bot = w.session('Builder');
    // The manager also sends the same card to a reviewer while the bot still works: the card's one current agent is now the
    // reviewer, so the bot's own chat pick is gone. Its job still runs, and the card must still be its to move.
    assert.equal((await w.call(w.boss, 'desk_team_task', { agent: 'Peer', task: 'Review the checkout fix', taskId: card.taskNumber })).data.state, 'working');
    assert.equal(w.store.get('task', card.id).chatWork.agentId, w.agents.Peer.id);

    const moved = await w.call(bot, 'desk_step', {});
    assert.ok(!moved.error, `desk_step was refused: ${moved.error}`);
    assert.equal(moved.data.to, 'Find cause');
    assert.equal(w.desk.localTasks.taskStep(w.store.get('task', card.id), steps).name, 'Find cause');

    const review = await w.call(bot, 'desk_update_task', { taskId: card.taskNumber, status: 'in_review' });
    assert.ok(!review.error, `status change was refused: ${review.error}`);
    assert.equal(review.data.status, 'in_review');
    // In review, the job's card still moves by its worker (the job is still running).
    assert.equal((await w.call(bot, 'desk_step', {})).data.to, 'Build');
  } finally { await w.done(); }
});

test('a Shadow Clone moves its own task card and status after another agent became current on that card', async () => {
  const w = await world();
  try {
    const steps = w.desk.memory.playbook('shop').steps;
    const card = await w.desk.localTasks.create({ title: 'Upload bug', project: 'shop', assignee: 'boss', status: 'in_progress' });
    w.desk.localTasks.moveStep(card.id, steps[2].id, { steps }); // Build
    w.store.put('specialist', 'clone-1', { id: 'clone-1', name: 'Builder', slug: 'builder-clone-1', shadowOf: w.agents.Builder.id, shadowTask: card.id, projectSlug: 'shop' });
    w.store.put('run', 'clone-run', { id: 'clone-run', role: 'specialist', specialistId: 'clone-1', state: 'running', createdAt: new Date().toISOString() });
    w.store.put('task', card.id, { ...w.store.get('task', card.id), chatWork: { agentId: w.agents.Peer.id, at: new Date().toISOString(), pickedAt: new Date().toISOString() } });
    const clone = { role: 'specialist', runId: 'clone-run' };
    const moved = await w.call(clone, 'desk_step', {});
    assert.ok(!moved.error, `desk_step was refused: ${moved.error}`);
    assert.equal(moved.data.to, 'Review');
    const review = await w.call(clone, 'desk_update_task', { taskId: card.taskNumber, status: 'in_review' });
    assert.ok(!review.error, `status change was refused: ${review.error}`);
  } finally { await w.done(); }
});

test('a job that is only queued (not its turn yet) gives the bot no start, so its status change is still refused', async () => {
  const w = await world();
  try {
    const card = await w.desk.localTasks.create({ title: 'Later work', project: 'shop', assignee: 'boss' });
    w.store.put('team-task', 'queued-1', { id: 'queued-1', managerId: w.agents.Boss.id, workerId: w.agents.Builder.id, deskTaskId: card.id, state: 'queued', waitTurn: true, createdAt: new Date().toISOString() });
    assert.equal(w.desk.localTasks.startedBy(w.agents.Builder.id, w.store.get('task', card.id)), false);
  } finally { await w.done(); }
});

test('desk_team_task links a tracker task given by its short link code, so the job gets its card', async () => {
  const w = await world();
  try {
    w.store.put('task', 'flow:1:9001', { id: 'flow:1:9001', externalId: '9001', taskNumber: '123', source: 'flow', sourceId: 'flow', title: 'Upload fails', url: 'https://flow.team/l/2OLx', active: true, status: 'open' });
    const given = await w.call(w.boss, 'desk_team_task', { agent: 'Builder', task: 'Look at the upload bug', taskId: '2OLx' });
    assert.ok(!given.error, `refused: ${given.error}`);
    const job = w.store.list('team-task').find(item => item.workerId === w.agents.Builder.id);
    assert.equal(job.deskTaskId, 'flow:1:9001', 'the job is linked to the tracker task');
  } finally { await w.done(); }
});

test('findAnyTask resolves numbers, ids, links, link codes and long id starts, and refuses a code that fits two tasks', () => {
  const store = new Store(temporary('local'));
  store.put('task', 'flow:1:9001', { id: 'flow:1:9001', externalId: '9001', taskNumber: '123', url: 'https://flow.team/l/2OLx' });
  store.put('task', 'flow:1:9002', { id: 'flow:1:9002', externalId: '9002', taskNumber: '124', url: 'https://flow.team/l/7Qa9?from=mail' });
  store.put('task', 'flow:1:9003', { id: 'flow:1:9003', externalId: '9003', taskNumber: '125', url: 'https://other.team/l/7Qa9' });
  store.put('task', 'orbit:o:70daf32d-1111-2222-3333-444455556666', { id: 'orbit:o:70daf32d-1111-2222-3333-444455556666', externalId: '70daf32d-1111-2222-3333-444455556666', taskNumber: '70daf3' });
  assert.equal(findAnyTask(store, '#123').id, 'flow:1:9001');
  assert.equal(findAnyTask(store, '9001').id, 'flow:1:9001');
  assert.equal(findAnyTask(store, '2OLx').id, 'flow:1:9001');
  assert.equal(findAnyTask(store, 'https://flow.team/l/2OLx/').id, 'flow:1:9001');
  assert.equal(findAnyTask(store, '2olx'), null, 'link codes are case-sensitive');
  assert.equal(findAnyTask(store, '7Qa9'), null, 'a code that fits two tasks finds none');
  assert.equal(findAnyTask(store, '70daf32d').id, 'orbit:o:70daf32d-1111-2222-3333-444455556666');
  assert.equal(findAnyTask(store, '70daf'), null, 'a short id start is not guessed');
  assert.equal(findAnyTask(store, 'nothing'), null);
});
