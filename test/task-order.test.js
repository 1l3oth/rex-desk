// Task order with real sessions: every agent turn here is a real Rex Desk run (the runner is a stub that stays open until the
// test ends it), and every handoff goes through the real tools (desk_assign_task, desk_team_task, desk_create_task,
// desk_update_task, desk_take_task). No task record is set by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function world() {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  const store = new Store(temporary('local')), gates = new Map();
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'), runnerFactory: options => ({
    async start() { options.event('session', { sessionId: crypto.randomUUID() }); await new Promise(resolve => gates.set(options.run.id, resolve)); options.event('agent-text', { text: 'Done, moved it on.' }); },
    async interrupt() { gates.get(options.run.id)?.(); } }) });
  desk.memory.scan({ roots: [projects] });
  const agents = {};
  for (const name of ['Builder', 'Boss', 'Peer', 'QA']) agents[name] = desk.specialists.create({ name, projectSlug: 'shop' });
  // Boss is an agent that hands work out but is not marked as a manager.
  store.put('run', 'boss-run', { id: 'boss-run', state: 'finished', role: 'specialist', specialistId: agents.Boss.id, createdAt: new Date().toISOString() });
  const boss = { role: 'specialist', runId: 'boss-run' };
  const session = name => { const runId = store.get('specialist', agents[name].id).runId; assert.ok(runId, `${name} has a session`); return { role: 'specialist', runId }; };
  // Starts an agent's own session (as when the person writes to it), so it can call tools.
  const open = async name => { if (!store.get('specialist', agents[name].id).runId) { await desk.specialistTurn(agents[name].id, { prompt: 'hello', quiet: true }); await pause(100); } return session(name); };
  // Ends an agent's live turn, as when it sends its last reply.
  const end = async name => { await pause(150); const id = store.get('specialist', agents[name].id).runId; gates.get(id)?.(); gates.delete(id); await pause(400); };
  const call = async (scope, name, args) => {
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    await createMcp(desk, scope).connect(serverSide);
    const client = new Client({ name: 'task-order-test', version: '1' }); await client.connect(clientSide);
    try { const result = await client.callTool({ name, arguments: args }); const body = JSON.parse(result.content[0].text); return result.isError ? { error: body.error } : { data: body }; }
    finally { await client.close(); }
  };
  const make = (title, extra = {}) => desk.localTasks.create({ title, project: 'shop', ...extra });
  const task = id => store.get('task', id);
  const teamOf = name => store.list('team-task').filter(item => item.workerId === agents[name].id);
  const done = async () => { for (const resolve of gates.values()) resolve(); gates.clear(); await pause(200); desk.close?.(); };
  return { desk, store, agents, boss, session, open, end, call, make, task, teamOf, done };
}

test('blocker 1: the giver (who put the task in a line) sends it to a reviewer and back, and closes it once started, with no manager mark', async () => {
  const w = await world();
  try {
    const feature = await w.make('Feature');
    assert.equal((await w.call(w.boss, 'desk_assign_task', { agent: 'Builder', task: feature.taskNumber })).data.state, 'working');
    assert.equal(w.task(feature.id).giver, w.agents.Boss.id, 'the giver is kept on the task');
    assert.equal((await w.call(w.session('Builder'), 'desk_update_task', { taskId: feature.taskNumber, status: 'in_review' })).data.status, 'in_review', 'a handed-over start counts as started');
    await w.end('Builder');
    assert.equal((await w.call(w.boss, 'desk_team_task', { agent: 'Peer', task: 'Review it', taskId: feature.taskNumber })).data.state, 'working', 'giver sends it to the reviewer');
    await w.end('Peer');
    assert.equal((await w.call(w.boss, 'desk_team_task', { agent: 'Builder', task: 'Fix the notes', taskId: feature.taskNumber })).data.state, 'working', 'and back to the builder');
    assert.equal((await w.call(w.session('Builder'), 'desk_update_task', { taskId: feature.taskNumber, status: 'in_progress' })).data.status, 'in_progress');
    await w.end('Builder');
    assert.equal((await w.call(w.boss, 'desk_update_task', { taskId: feature.taskNumber, status: 'done' })).data.status, 'done', 'the giver closes started work');
  } finally { await w.done(); }
});

test('blocker 1 and 2: a queued handoff waits, starts by itself at the front, reports to the giver, and the giver can reroute but not close it before it starts', async () => {
  const w = await world();
  try {
    const old = await w.make('Old work', { assignee: 'builder' });
    const made = (await w.call(w.boss, 'desk_create_task', { title: 'New work', project: 'shop', assignTo: 'builder' })).data;
    assert.match(made.queued, /queued: number 2 of 2 in Builder's line\. It starts by itself/);
    const waiting = w.teamOf('Builder');
    assert.equal(waiting.length, 1); assert.equal(waiting[0].state, 'queued'); assert.equal(waiting[0].waitTurn, true);
    assert.ok(!w.store.get('specialist', w.agents.Builder.id).runId, 'nothing started yet');
    assert.match((await w.call(w.boss, 'desk_update_task', { taskId: made.taskNumber, status: 'done' })).error, /never started/, 'a giver cannot close work that never started');
    assert.equal(w.desk.localTasks.canTake(w.agents.Builder.id, made.id).ok, false, 'the waiting handoff does not let it skip the line');
    // Survives a restart: the waiting handoff is a stored record that the watch picks up.
    assert.ok(w.store.get('team-task', waiting[0].id));
    w.desk.localTasks.update(old.id, { status: 'done' });
    await w.desk.team.check(); await pause(300);
    const started = w.store.get('team-task', waiting[0].id);
    assert.equal(started.state, 'working', 'it started when it reached the front');
    assert.deepEqual(w.task(made.id).takenBy, [w.agents.Builder.id]);
    await w.end('Builder');
    assert.equal(w.store.get('team-task', waiting[0].id).state, 'done', 'the result went back to the giver');
    assert.equal(w.store.get('team-task', waiting[0].id).managerId, w.agents.Boss.id);
    assert.equal((await w.call(w.boss, 'desk_team_task', { agent: 'QA', task: 'Test it', taskId: made.taskNumber })).data.state, 'working', 'the giver sends it to QA');
  } finally { await w.done(); }
});

test('blocker 1: the giver can send a still-queued task to QA', async () => {
  const w = await world();
  try {
    await w.make('Old work', { assignee: 'builder' });
    const made = (await w.call(w.boss, 'desk_create_task', { title: 'New work', project: 'shop', assignTo: 'builder' })).data;
    assert.equal((await w.call(w.boss, 'desk_team_task', { agent: 'QA', task: 'Check the plan first', taskId: made.taskNumber })).data.state, 'working');
  } finally { await w.done(); }
});

test('blocker 3: assigning a task to yourself gives no new rights, and a non-giver sending a task to its owner gives none either', async () => {
  const w = await world();
  try {
    const first = await w.make('A first', { assignee: 'builder', priority: 'high' }), second = await w.make('B second', { assignee: 'builder' });
    const builder = await w.open('Builder');
    assert.ok((await w.call(builder, 'desk_assign_task', { agent: 'Builder', task: first.taskNumber })).data);
    assert.match((await w.call(builder, 'desk_update_task', { taskId: first.taskNumber, status: 'done' })).error, /not started/, 'self-assign is not a start');
    assert.equal(w.task(first.id).giver, undefined, 'no giver from a self-assign');
    assert.equal(w.desk.localTasks.canTake(w.agents.Builder.id, second.id).ok, false);
    const peer = await w.open('Peer');
    assert.equal((await w.call(peer, 'desk_assign_task', { agent: 'Builder', task: second.taskNumber })).data.state, 'queued');
    assert.equal(w.task(second.id).giver, undefined, 'sending a task to its owner does not make the sender its giver');
    assert.match((await w.call(peer, 'desk_update_task', { taskId: second.taskNumber, status: 'done' })).error, /another agent's line/);
  } finally { await w.done(); }
});

test('blocker 4: a peer\'s team task on a later task waits its turn, is not a start, and does not let the peer close it', async () => {
  const w = await world();
  try {
    const first = await w.make('A first', { assignee: 'builder', priority: 'high' }), second = await w.make('B second', { assignee: 'builder' });
    const peer = await w.open('Peer');
    const given = (await w.call(peer, 'desk_team_task', { agent: 'Builder', task: 'Do B now', taskId: second.taskNumber })).data;
    assert.equal(given.state, 'queued'); assert.match(given.note, /number 2 of 2/);
    assert.ok(!w.store.get('specialist', w.agents.Builder.id).runId, 'Builder was not started on B');
    assert.equal(w.desk.localTasks.canTake(w.agents.Builder.id, second.id).ok, false);
    assert.equal(w.desk.localTasks.startedBy(w.agents.Builder.id, w.task(second.id)), false);
    assert.match((await w.call(peer, 'desk_update_task', { taskId: second.taskNumber, status: 'done' })).error, /another agent's line/);
    // A peer's team task on the first task starts it (it is Builder's turn), but the peer still cannot close it.
    assert.equal((await w.call(peer, 'desk_team_task', { agent: 'Builder', task: 'Do A', taskId: first.taskNumber })).data.state, 'working');
    assert.match((await w.call(peer, 'desk_update_task', { taskId: first.taskNumber, status: 'done' })).error, /another agent's line/);
    await w.end('Builder');
  } finally { await w.done(); }
});

test('blocker 5: an owner cannot unassign, give away or pass on its first ready task before starting it', async () => {
  const w = await world();
  try {
    const first = await w.make('A first', { assignee: 'builder', priority: 'high' }), second = await w.make('B second', { assignee: 'builder' });
    const builder = await w.open('Builder');
    for (const args of [{ taskId: first.taskNumber, assignTo: '' }, { taskId: first.taskNumber, assignTo: 'peer' }]) assert.match((await w.call(builder, 'desk_update_task', args)).error, /first task in your line and you have not started it/);
    assert.match((await w.call(builder, 'desk_assign_task', { agent: 'Peer', task: first.taskNumber })).error, /first task in your line/);
    assert.match((await w.call(builder, 'desk_team_task', { agent: 'Peer', task: 'Take this', taskId: first.taskNumber })).error, /first task in your line/);
    assert.equal(w.task(first.id).assignee, w.agents.Builder.id, 'nothing was saved');
    assert.equal(w.desk.localTasks.canTake(w.agents.Builder.id, second.id).ok, false);
    // A later task, or a started one, may still be given on.
    assert.equal((await w.call(builder, 'desk_update_task', { taskId: second.taskNumber, assignTo: 'peer' })).data.assignee, w.agents.Peer.id);
    assert.ok((await w.call(builder, 'desk_take_task', { taskId: first.taskNumber })).data);
    assert.equal((await w.call(builder, 'desk_team_task', { agent: 'Peer', task: 'Review A', taskId: first.taskNumber })).data.state, 'working', 'a started task goes to review');
  } finally { await w.done(); }
});

test('blocker 6: giving someone the task their own task waits on places it just before, and a refused update saves nothing', async () => {
  const w = await world();
  try {
    const dependency = await w.make('Dependency');
    await w.make('Builder earlier', { assignee: 'builder' });
    const waiting = await w.make('Waits on it', { assignee: 'builder', blockedBy: [dependency.id] });
    await w.make('Builder later', { assignee: 'builder' });
    assert.ok((await w.call(w.boss, 'desk_assign_task', { agent: 'Builder', task: dependency.taskNumber })).data);
    const line = w.desk.localTasks.laneList(w.agents.Builder.id).map(item => item.title);
    assert.ok(line.indexOf('Dependency') < line.indexOf('Waits on it'), line.join(' > '));
    const second = await w.make('Second dependency');
    await w.make('Peer waits', { assignee: 'peer', blockedBy: [second.id] });
    const updated = await w.call(w.boss, 'desk_update_task', { taskId: second.taskNumber, assignTo: 'peer' });
    assert.equal(updated.error, undefined); assert.equal(updated.data.assignee, w.agents.Peer.id);
    // A refusal leaves the task as it was.
    const builder = await w.open('Builder');
    const before = w.task(waiting.id);
    assert.match((await w.call(builder, 'desk_update_task', { taskId: waiting.taskNumber, assignTo: 'qa', priority: 'urgent' })).error, /priority/);
    assert.equal(w.task(waiting.id).assignee, before.assignee); assert.equal(w.task(waiting.id).priority, before.priority);
  } finally { await w.done(); }
});

test('small: In review on an untaken task says to set In progress first, and an unmarked agent\'s urgent Backlog task goes to the end when scheduled', async () => {
  const w = await world();
  try {
    const first = await w.make('A first', { assignee: 'builder', priority: 'high' });
    await w.make('B low', { assignee: 'builder', priority: 'low' });
    const builder = await w.open('Builder');
    assert.match((await w.call(builder, 'desk_update_task', { taskId: first.taskNumber, status: 'in_review' })).error, /Set it to In progress first/);
    const parked = (await w.call(w.boss, 'desk_create_task', { title: 'Urgent later', project: 'shop', assignTo: 'builder', priority: 'urgent', status: 'backlog' })).data;
    assert.equal((await w.call(w.boss, 'desk_update_task', { taskId: parked.taskNumber, status: 'todo' })).data.status, 'todo');
    assert.equal(w.desk.localTasks.laneList(w.agents.Builder.id).at(-1).title, 'Urgent later');
  } finally { await w.done(); }
});

test('allowed as is: a worker starts a task, marks it Blocked and takes the next', async () => {
  const w = await world();
  try {
    const first = await w.make('A first', { assignee: 'builder', priority: 'high' }), second = await w.make('B second', { assignee: 'builder' });
    const builder = await w.open('Builder');
    assert.ok((await w.call(builder, 'desk_take_task', { taskId: first.taskNumber })).data);
    assert.equal((await w.call(builder, 'desk_update_task', { taskId: first.taskNumber, status: 'blocked' })).data.status, 'blocked');
    assert.ok((await w.call(builder, 'desk_take_task', { taskId: second.taskNumber })).data);
  } finally { await w.done(); }
});
