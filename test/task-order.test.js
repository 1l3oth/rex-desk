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
import { temporary } from './helpers.js';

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
  store.put('run', 'boss-run', { id: 'boss-run', state: 'finished', role: 'specialist', specialistId: agents.Boss.id, createdAt: new Date().toISOString() });
  const boss = { role: 'specialist', runId: 'boss-run' };
  const session = name => { const runId = store.get('specialist', agents[name].id).runId; assert.ok(runId, `${name} has a session`); return { role: 'specialist', runId }; };
  const open = async name => { if (!store.get('specialist', agents[name].id).runId) { await desk.specialistTurn(agents[name].id, { prompt: 'hello', quiet: true }); await pause(100); } return session(name); };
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
    assert.ok(w.store.get('team-task', waiting[0].id));
    w.desk.localTasks.update(old.id, { status: 'done' }); // as the person does in the app: no tool call, no timer
    await pause(300);
    const started = w.store.get('team-task', waiting[0].id);
    assert.equal(started.state, 'working', 'it started by itself as soon as it reached the front');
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
    assert.equal(w.task(second.id).giverKind, 'handoff', 'sending a task to its owner makes the sender only a handoff giver');
    assert.match((await w.call(peer, 'desk_update_task', { taskId: second.taskNumber, status: 'done' })).error, /never started/);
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
    assert.match((await w.call(peer, 'desk_update_task', { taskId: second.taskNumber, status: 'done' })).error, /never started/);
    assert.equal((await w.call(peer, 'desk_team_task', { agent: 'Builder', task: 'Do A', taskId: first.taskNumber })).data.state, 'working');
    assert.equal(w.task(first.id).giverKind, 'handoff');
    assert.ok((await w.call(peer, 'desk_update_task', { taskId: first.taskNumber, status: 'in_review' })).data, 'started work goes on to review');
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

for (const via of ['desk_team_task', 'desk_assign_task']) test(`review fix 1: the boss loop on a task the person put in Builder's line, handed over with ${via}`, async () => {
  const w = await world();
  try {
    const task = await w.make('Feature', { assignee: 'builder' });
    const args = via === 'desk_team_task' ? { agent: 'Builder', task: 'Build it', taskId: task.taskNumber } : { agent: 'Builder', task: task.taskNumber };
    assert.equal((await w.call(w.boss, via, args)).data.state, 'working');
    assert.equal(w.task(task.id).giver, w.agents.Boss.id); assert.equal(w.task(task.id).giverKind, 'handoff');
    assert.equal((await w.call(w.session('Builder'), 'desk_update_task', { taskId: task.taskNumber, status: 'in_review' })).data.status, 'in_review');
    await w.end('Builder');
    assert.equal((await w.call(w.boss, 'desk_team_task', { agent: 'Peer', task: 'Review it', taskId: task.taskNumber })).data.state, 'working', 'the handoff giver sends started work to review');
    assert.ok((await w.call(w.boss, 'desk_update_task', { taskId: task.taskNumber, status: 'done' })).data, 'and closes it');
  } finally { await w.done(); }
});

test('review fix 1: a handoff from before givers were kept still counts, and a handoff giver cannot send on work that never started', async () => {
  const w = await world();
  try {
    await w.make('A first', { assignee: 'builder', priority: 'high' }); const task = await w.make('B second', { assignee: 'builder' });
    w.store.put('team-task', 'old', { id: 'old', managerId: w.agents.Boss.id, workerId: w.agents.Builder.id, workerName: 'Builder', deskTaskId: task.id, state: 'done', createdAt: new Date().toISOString() });
    const giver = w.desk.localTasks.giverOf(w.task(task.id)); assert.equal(giver.id, w.agents.Boss.id); assert.equal(giver.kind, 'handoff');
    assert.match((await w.call(w.boss, 'desk_team_task', { agent: 'Peer', task: 'Review it', taskId: task.taskNumber })).error, /not yours/, 'never started');
    w.store.put('task', task.id, { ...w.task(task.id), takenBy: [w.agents.Builder.id], startedAt: new Date().toISOString(), status: 'in_review' });
    assert.equal((await w.call(w.boss, 'desk_team_task', { agent: 'Peer', task: 'Review it', taskId: task.taskNumber })).data.state, 'working');
  } finally { await w.done(); }
});

test('review fix 2: a handoff still waiting for its turn does not block a team task back to its giver', async () => {
  const w = await world();
  try {
    await w.make('Builder first', { assignee: 'builder', priority: 'high' });
    const later = await w.make('Builder later', { assignee: 'builder' });
    assert.equal((await w.call(w.boss, 'desk_team_task', { agent: 'Builder', task: 'Do it later', taskId: later.taskNumber })).data.state, 'queued');
    const builder = await w.open('Builder');
    assert.equal((await w.call(builder, 'desk_team_task', { agent: 'Boss', task: 'A quick look', title: 'Look' })).data.agent, 'Boss', 'the waiting handoff is not open work');
  } finally { await w.done(); }
});

for (const via of ['desk_team_task', 'desk_assign_task']) test(`review fix 3: a waiting handoff to an agent on another computer is refused with ${via}, and nothing is saved`, async () => {
  const w = await world();
  try {
    await w.make('A first', { assignee: 'builder', priority: 'high' }); const second = await w.make('B second', { assignee: 'builder' });
    w.store.put('specialist', w.agents.Builder.id, { ...w.store.get('specialist', w.agents.Builder.id), node: 'other-computer' });
    const plain = task => { const { _v, ...rest } = task; return JSON.stringify(rest); }, before = plain(w.task(second.id));
    const args = via === 'desk_team_task' ? { agent: 'Builder', task: 'Do B', taskId: second.taskNumber } : { agent: 'Builder', task: second.taskNumber };
    assert.match((await w.call(w.boss, via, args)).error, /cannot travel to another computer/);
    assert.equal(plain(w.task(second.id)), before, 'the task is as it was');
    assert.equal(w.store.list('team-task').length, 0); assert.equal(w.store.list('peercmd').length, 0);
  } finally { await w.done(); }
});

test('review fix 4: refused team tasks save nothing', async () => {
  const w = await world();
  try {
    const loose = await w.make('Loose'), feature = await w.make('Feature');
    const builder = await w.open('Builder');
    assert.match((await w.call(builder, 'desk_team_task', { agent: 'Builder', task: 'Do it now', taskId: loose.taskNumber })).error, /That is you/);
    assert.equal(w.task(loose.id).assignee || '', ''); assert.equal(w.task(loose.id).giver, undefined);
    await w.end('Builder');
    await w.call(w.boss, 'desk_assign_task', { agent: 'Builder', task: feature.taskNumber });
    assert.match((await w.call(w.session('Builder'), 'desk_team_task', { agent: 'Boss', task: 'Check this', taskId: loose.taskNumber })).error, /still open/);
    assert.equal(w.task(loose.id).assignee || '', '', 'not put in the line of Boss'); assert.equal(w.desk.localTasks.laneList(w.agents.Boss.id).length, 0);
  } finally { await w.done(); }
});

test('review fix 5: a room pass of an unowned task puts it at the end of the line of the target, where it waits', async () => {
  const w = await world();
  try {
    await w.make('A first', { assignee: 'builder', priority: 'high' }); const loose = await w.make('Loose');
    const room = w.desk.rooms.create('Team', [w.agents.Builder.id, w.agents.Peer.id]);
    const peer = await w.open('Peer'); const builder = await w.open('Builder');
    const passed = (await w.call(peer, 'desk_task_team', { task: loose.taskNumber, passTo: 'Builder', roomId: room.id })).data;
    assert.match(passed.queued, /number 2 of 2/);
    assert.equal(w.task(loose.id).assignee, w.agents.Builder.id); assert.equal(w.task(loose.id).giver, w.agents.Peer.id);
    assert.match((await w.call(builder, 'desk_take_task', { taskId: loose.taskNumber })).error, /first task in your line/);
  } finally { await w.done(); }
});

test('review fix: desk_dispatch from an agent that is not a manager never starts a task out of turn', async () => {
  const w = await world();
  try {
    await w.make('A first', { assignee: 'builder', priority: 'high' }); const second = await w.make('B second', { assignee: 'builder' });
    // A project agent loads desk_dispatch only through desk_run (ROLE_DEFERRED); either way it is refused.
    const asked = await w.call(w.boss, 'desk_run', { use: 'desk_dispatch', input: { taskId: second.taskNumber } });
    assert.match(asked.error || JSON.stringify(asked.data), /Only the main agent|not the first task in Builder's line/);
    assert.equal(w.store.list('run').filter(run => run.taskId === second.id).length, 0);
  } finally { await w.done(); }
});

test('review 0.0.147, problem 1: a peer that hands over a task its owner already started gets no say over it', async () => {
  const w = await world();
  try {
    const task = await w.make('Started', { assignee: 'builder' });
    const builder = await w.open('Builder');
    assert.equal((await w.call(builder, 'desk_update_task', { taskId: task.taskNumber, status: 'in_progress' })).data.status, 'in_progress', 'Builder starts its own task');
    await w.end('Builder');
    const peer = await w.open('Peer');
    await w.call(peer, 'desk_team_task', { agent: 'Builder', task: 'Keep going on it', taskId: task.taskNumber });
    assert.notEqual(w.task(task.id).giver, w.agents.Peer.id, 'the peer does not become the giver of started work');
    assert.match((await w.call(peer, 'desk_update_task', { taskId: task.taskNumber, status: 'done' })).error || '', /another agent's line/, 'the peer cannot close it');
    assert.notEqual(w.task(task.id).status, 'done');
    assert.match((await w.call(peer, 'desk_update_task', { taskId: task.taskNumber, assignTo: 'Peer' })).error || '', /not yours/, 'nor move it to its own line');
    assert.equal(w.desk.localTasks.laneOf(w.task(task.id)), w.agents.Builder.id);
    assert.match((await w.call(peer, 'desk_team_task', { agent: 'QA', task: 'Check it', taskId: task.taskNumber })).error || '', /not yours/, 'nor send it on');
    w.store.put('task', task.id, { ...w.task(task.id), giver: undefined, giverKind: undefined, giverAt: undefined });
    w.store.put('team-task', 'late', { id: 'late', managerId: w.agents.Peer.id, workerId: w.agents.Builder.id, workerName: 'Builder', deskTaskId: task.id, state: 'done', createdAt: new Date(Date.now() + 1000).toISOString() });
    assert.match((await w.call(peer, 'desk_update_task', { taskId: task.taskNumber, status: 'done' })).error || '', /./);
  } finally { await w.done(); }
});

test('review 0.0.147, problem 2: a failed change undoes only its own writes, and keeps what other agents did meanwhile', async () => {
  const w = await world();
  try {
    const loose = await w.make('Loose'), shared = await w.make('Shared');
    let release; const gate = new Promise(resolve => { release = resolve; });
    const real = w.desk.assignTask.bind(w.desk);
    w.desk.assignTask = async () => { await gate; throw new Error('start failed'); };
    const pending = w.call(w.boss, 'desk_assign_task', { agent: 'Builder', task: loose.taskNumber });
    for (let i = 0; i < 50 && !w.task(loose.id).assignee; i++) await pause(20);
    assert.ok(w.task(loose.id).assignee, 'the change was saved before the failure');
    const other = await w.make('Made meanwhile');
    w.store.put('task', shared.id, { ...w.task(shared.id), title: 'Shared, renamed', updatedAt: new Date().toISOString() });
    release();
    assert.match((await pending).error, /start failed/);
    w.desk.assignTask = real;
    assert.equal(w.task(loose.id).assignee || '', '', 'its own change is undone');
    assert.equal(w.task(loose.id).giver, undefined);
    assert.ok(w.task(other.id), 'the task another agent made is kept');
    assert.equal(w.task(shared.id).title, 'Shared, renamed', 'the change by the other agent is kept');
  } finally { await w.done(); }
});

test('a queued card starts by itself when a manager moves it to the front of an idle agent\'s line', async () => {
  const w = await world();
  try {
    await w.make('Old work', { assignee: 'builder' });
    const made = (await w.call(w.boss, 'desk_create_task', { title: 'Urgent work', project: 'shop', assignTo: 'builder' })).data;
    const [waiting] = w.teamOf('Builder'); assert.equal(waiting.state, 'queued');
    w.desk.localTasks.placeInLane(made.id, null, 1, { by: 'you', note: '' });
    await pause(300);
    assert.equal(w.store.get('team-task', waiting.id).state, 'working', 'moved to the front of a free agent, it starts at once');
  } finally { await w.done(); }
});

test('a clone sends the card it works on to a reviewer: the reviewer starts at once when free, and the card stays where it was', async () => {
  const w = await world();
  try {
    for (const [id, title, owner] of [['clone-1', 'A card in no line', ''], ['clone-2', 'A card already in the line of the reviewer', 'qa']]) {
      const card = await w.make(title, owner ? { assignee: owner } : {});
      w.store.put('specialist', id, { id, name: 'Builder', slug: `builder-${id}`, shadowOf: w.agents.Builder.id, shadowTask: card.id, projectSlug: 'shop' });
      w.store.put('run', `${id}-run`, { id: `${id}-run`, role: 'specialist', specialistId: id, state: 'finished', createdAt: new Date().toISOString() });
      const clone = { role: 'specialist', runId: `${id}-run` };
      const given = await w.call(clone, 'desk_team_task', { agent: 'QA', task: `Review: ${title}`, taskId: card.taskNumber });
      assert.equal(given.data?.state, 'working', `${title}: ${JSON.stringify(given)}`);
      assert.equal(w.task(card.id).assignee || '', owner ? w.agents.QA.id : '', `${title}: it moved to another line`);
      await w.end('QA');
      assert.equal(w.teamOf('QA').at(-1).state, 'done', title);
    }
  } finally { await w.done(); }
});

test('a clone gives the whole card it works on to the agent whose line it stands in: that agent starts when the clone is done, not beside it', async () => {
  const w = await world();
  try {
    const card = await w.make('One card', { assignee: 'qa' });
    w.store.put('specialist', 'clone-1', { id: 'clone-1', name: 'Builder', slug: 'builder-clone-1', shadowOf: w.agents.Builder.id, shadowTask: card.id, projectSlug: 'shop' });
    w.store.put('run', 'clone-run', { id: 'clone-run', role: 'specialist', specialistId: 'clone-1', state: 'finished', createdAt: new Date().toISOString() });
    const given = await w.call({ role: 'specialist', runId: 'clone-run' }, 'desk_assign_task', { agent: 'QA', task: card.taskNumber });
    assert.equal(given.data?.state, 'queued', JSON.stringify(given)); assert.deepEqual(w.teamOf('QA').map(item => item.state), ['queued']);
    w.store.delete('specialist', 'clone-1'); w.desk.team.recheck(); await pause(300);
    assert.deepEqual(w.teamOf('QA').map(item => item.state), ['working'], 'the clone is gone');
  } finally { await w.done(); }
});

test('work that waits for its turn in a line starts when it is given again and need not wait any more', async () => {
  const w = await world();
  try {
    const card = await w.make('A card in the line of the reviewer', { assignee: 'qa' });
    w.store.put('specialist', 'clone-1', { id: 'clone-1', name: 'Builder', slug: 'builder-clone-1', shadowOf: w.agents.Builder.id, shadowTask: card.id, projectSlug: 'shop' });
    w.store.put('run', 'clone-run', { id: 'clone-run', role: 'specialist', specialistId: 'clone-1', state: 'finished', createdAt: new Date().toISOString() });
    // As versions up to 0.1.4 left it: the clone is on the card, so its turn never comes.
    w.store.put('team-task', 'stuck', { id: 'stuck', managerId: 'clone-1', managerRunId: 'clone-run', workerId: w.agents.QA.id, workerName: 'QA', title: 'Review it', text: 'Review it', deskTaskId: card.id, waitTurn: true, state: 'queued', createdAt: new Date().toISOString() });
    await w.desk.team.startNext(w.agents.QA.id); assert.equal(w.store.get('team-task', 'stuck').state, 'queued');
    const given = await w.call({ role: 'specialist', runId: 'clone-run' }, 'desk_team_task', { agent: 'QA', task: 'Review it', taskId: card.taskNumber });
    assert.equal(given.data?.state, 'working', JSON.stringify(given)); assert.deepEqual(w.teamOf('QA').map(item => [item.id, item.state]), [['stuck', 'working']], 'the same work, once');
  } finally { await w.done(); }
});
