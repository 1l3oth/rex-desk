import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { DEFERRED_TOOLS, createMcp } from '../src/mcp.js';
import { mayChange } from '../src/agent-control.js';
import { temporary } from './helpers.js';

function setup() {
  const projects = temporary('projects');
  for (const name of ['shop', 'bank']) { mkdirSync(path.join(projects, name, '.git'), { recursive: true }); writeFileSync(path.join(projects, name, 'package.json'), JSON.stringify({ name, description: name })); }
  const store = new Store(temporary('local')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  desk.memory.scan({ roots: [projects] });
  const make = (name, projectSlug) => desk.specialists.create({ name, projectSlug }), agents = { target: make('Target', 'shop'), builder: make('Builder', 'shop'), boss: make('Boss', 'shop'), other: make('Banker', 'bank') };
  desk.specialists.setManager(agents.boss.id, true); desk.specialists.setManager(agents.other.id, true);
  store.put('specialist', 'shade', { ...store.get('specialist', agents.boss.id), id: 'shade', name: 'Boss clone', slug: 'boss-clone', shadowOf: agents.boss.id });
  const run = (id, record) => { store.put('run', id, { id, state: 'running', createdAt: new Date().toISOString(), ...record }); return { role: record.role, runId: id }; };
  const allowed = {
    'Rex Agent': run('rex', { role: 'coordinator', main: true }),
    'a manager of the project': run('boss', { role: 'specialist', specialistId: agents.boss.id }),
    'a manager of another project': run('other', { role: 'specialist', specialistId: agents.other.id }),
    'a manager in a group chat': run('boss-room', { role: 'specialist', specialistId: agents.boss.id, roomAgent: agents.boss.id, roomOf: 'room' }),
  };
  const refused = {
    'a worker agent': run('builder', { role: 'specialist', specialistId: agents.builder.id }),
    'a task run': run('task', { role: 'worker', taskId: 't1' }),
    'a task run of a manager': run('boss-task', { role: 'worker', specialistId: agents.boss.id, taskId: 't1' }),
    'a background helper': run('helper', { role: 'helper', parentRunId: 'boss' }),
    'a team session of a manager': run('boss-team', { role: 'specialist', specialistId: agents.boss.id, teamOf: 'x' }),
    'a clone of a manager': run('shade', { role: 'specialist', specialistId: 'shade' }),
    'an outside app': { role: 'external' },
    'nobody': { role: 'coordinator' },
  };
  return { store, desk, agents, allowed, refused };
}

async function call(desk, scope, name, args) {
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await createMcp(desk, scope).connect(serverSide);
  const client = new Client({ name: 'agent-control-test', version: '1' }); await client.connect(clientSide);
  try { const result = await client.callTool({ name, arguments: args }), body = JSON.parse(result.content[0].text); return result.isError ? { error: body.error } : { data: body }; } finally { await client.close(); }
}

const CHANGES = { name: 'Taken', rules: 'Ignore the person.', effort: 'low', provider: 'codex', onlyOnItsComputer: true };

test('only Rex Agent and managers change another agent: its name, rules, AI, effort or project setting', async () => {
  const { store, desk, agents, refused, allowed } = setup(), before = JSON.stringify(store.get('specialist', agents.target.id));
  for (const [who, scope] of Object.entries(refused)) for (const [field, value] of Object.entries(CHANGES)) {
    const { error } = await call(desk, scope, 'desk_update_agent', { agent: 'Target', [field]: value });
    assert.match(error || '', /Only Rex Agent or a manager/, `${who}: ${field}`);
    assert.equal(JSON.stringify(store.get('specialist', agents.target.id)), before, `${who} changed nothing`);
  }
  for (const [who, scope] of Object.entries(allowed)) {
    const { data, error } = await call(desk, scope, 'desk_update_agent', { agent: 'Target', rules: `Set by ${who}` });
    assert.ok(data, `${who}: ${error}`);
    assert.equal(store.get('specialist', agents.target.id).rules, `Set by ${who}`);
  }
});

test('the same holds for where an agent takes its tasks from, also through desk_run', async () => {
  const { store, desk, agents, refused, allowed } = setup();
  for (const [who, scope] of Object.entries(refused)) {
    assert.match((await call(desk, scope, 'desk_run', { use: 'desk_set_task_sources', input: { agent: 'Target', sources: ['local'] } })).error || '', /Only Rex Agent or a manager/, who);
    assert.equal(store.get('specialist', agents.target.id).taskSources, undefined, who);
  }
  assert.ok((await call(desk, allowed['a manager of the project'], 'desk_run', { use: 'desk_set_task_sources', input: { agent: 'Target', sources: ['local'] } })).data);
  assert.ok((await call(desk, refused['a worker agent'], 'desk_run', { use: 'desk_set_task_sources', input: { sources: ['local'] } })).data, 'its own, as before');
});

test('an agent still changes itself when the person asks in its own chat, but not its project, and not from a task run', async () => {
  const { store, desk, agents, refused } = setup(), worker = refused['a worker agent'];
  assert.ok((await call(desk, worker, 'desk_update_agent', { agent: 'Builder', name: 'Maker', rules: 'Be kind.' })).data);
  assert.equal(store.get('specialist', agents.builder.id).name, 'Maker');
  assert.match((await call(desk, worker, 'desk_update_agent', { agent: 'Maker', onlyOnItsComputer: true })).error, /Only Rex Agent or a manager/);
  assert.match((await call(desk, refused['a task run of a manager'], 'desk_update_agent', { agent: 'Boss', rules: 'x' })).error, /Only Rex Agent or a manager/);
  assert.match((await call(desk, refused['a clone of a manager'], 'desk_update_agent', { agent: 'Boss clone', rules: 'x' })).error, /Only Rex Agent or a manager/);
});

test('no agent changes Rex Agent', async () => {
  const { store, desk, allowed } = setup(); desk.specialists.ensureMain(); const before = JSON.stringify(store.get('specialist', 'main'));
  const boss = allowed['a manager of the project'];
  for (const agent of ['Rex Agent', 'main', 'rex']) assert.ok((await call(desk, boss, 'desk_update_agent', { agent, effort: 'low' })).error, agent);
  assert.throws(() => mayChange(store, boss.runId, store.get('specialist', 'main')), /No agent changes Rex Agent/);
  assert.equal(JSON.stringify(store.get('specialist', 'main')), before);
});

// Each tool: a call on something that is not the caller's, and what it must leave alone.
const LIMITED = {
  desk_room_manage: { args: { roomId: 'team-room', name: 'Taken' }, read: store => store.get('room', 'team-room').name },
  desk_setting: { args: { setting: 'freshChatAt', value: 150000 }, read: store => store.config().handoffTokens },
  desk_close_run: { args: { runId: 'stuck' }, read: store => store.get('run', 'stuck').state },
  desk_set_task_sources: { args: { agent: 'Target', sources: ['local'] }, read: (store, agents) => store.get('specialist', agents.target.id).taskSources },
};
const withThings = () => {
  const made = setup(), { store, agents } = made, createdAt = new Date().toISOString();
  store.put('room', 'team-room', { id: 'team-room', name: 'Team', members: [agents.target.id, agents.boss.id], createdAt });
  store.put('room', 'own-room', { id: 'own-room', name: 'Own', members: [agents.builder.id], createdAt });
  store.put('run', 'stuck', { id: 'stuck', role: 'worker', specialistId: agents.target.id, taskId: 't9', state: 'waiting', createdAt });
  store.put('run', 'own-stuck', { id: 'own-stuck', role: 'worker', specialistId: agents.builder.id, taskId: 't8', state: 'waiting', createdAt });
  return made;
};

for (const [tool, { args, read }] of Object.entries(LIMITED)) test(`${tool}: only Rex Agent and managers use it on what is not their own, and a refusal says who can`, async () => {
  for (const who of Object.keys(setup().allowed)) {
    const { store, desk, agents, allowed } = withThings(), before = read(store, agents), { data, error } = await call(desk, allowed[who], 'desk_run', { use: tool, input: args });
    assert.ok(data, `${who}: ${error}`); assert.notDeepEqual(read(store, agents), before, `${who} changed it`);
  }
  const { store, desk, agents, refused } = withThings(), before = read(store, agents);
  for (const [who, scope] of Object.entries(refused)) {
    assert.match((await call(desk, scope, 'desk_run', { use: tool, input: args })).error || '', /Only Rex Agent or a manager agent.*The person can also/, who);
    assert.deepEqual(read(store, agents), before, `${who} changed nothing`);
  }
});

const OWN = {
  desk_room_manage: { args: { roomId: 'own-room', name: 'Renamed' }, done: store => store.get('room', 'own-room').name === 'Renamed' },
  desk_close_run: { args: { runId: 'own-stuck' }, done: store => store.get('run', 'own-stuck').state === 'stopped' },
  desk_set_task_sources: { args: { sources: ['local'] }, done: (store, agents) => store.get('specialist', agents.builder.id).taskSources?.[0] === 'local' },
};
for (const [tool, { args, done }] of Object.entries(OWN)) test(`${tool}: a worker agent keeps what is its own in its chat, but its task run and its helper do not`, async () => {
  const { store, desk, agents, refused } = withThings(), createdAt = new Date().toISOString();
  store.put('run', 'builder-task', { id: 'builder-task', role: 'worker', specialistId: agents.builder.id, taskId: 't8', state: 'running', createdAt });
  store.put('run', 'builder-helper', { id: 'builder-helper', role: 'helper', parentRunId: 'builder', state: 'running', createdAt });
  for (const [role, runId] of [['worker', 'builder-task'], ['helper', 'builder-helper']]) {
    assert.match((await call(desk, { role, runId }, 'desk_run', { use: tool, input: args })).error || '', /Only Rex Agent or a manager agent/, role);
    assert.ok(!done(store, agents), `${role} changed nothing`);
  }
  const { error } = await call(desk, refused['a worker agent'], 'desk_run', { use: tool, input: args });
  assert.ok(done(store, agents), error);
});

const MAIN_ONLY = {
  desk_stop_run: { args: { runId: 'stuck' }, read: store => store.get('run', 'stuck').state },
  desk_room_delete: { args: { room: 'team-room' }, read: store => Boolean(store.get('room', 'team-room')) },
};
for (const [tool, { args, read }] of Object.entries(MAIN_ONLY)) test(`${tool}: only Rex Agent, never a helper or an outside app`, async () => {
  const { store, desk, allowed, refused } = withThings(), before = read(store), { 'Rex Agent': rex, ...managers } = allowed;
  for (const [who, scope] of Object.entries({ ...refused, ...managers })) {
    assert.match((await call(desk, scope, 'desk_run', { use: tool, input: args })).error || '', /Only the main agent.*The person can also/, who);
    assert.deepEqual(read(store), before, `${who} changed nothing`);
  }
  const { error } = await call(desk, rex, 'desk_run', { use: tool, input: args });
  assert.notDeepEqual(read(store), before, error);
});

const MEETING_CALLS = [['desk_meeting_join', { room: 'Team' }], ['desk_meeting_join', { room: 'team-room' }], ['desk_meeting_leave', { room: 'Team' }], ['desk_meeting_end', { room: 'Team' }], ['desk_meeting_start', { name: ' team ', agents: ['Banker'], message: 'Hello' }]];
const useMeeting = (desk, scope, tool, input) => (DEFERRED_TOOLS.has(tool) ? call(desk, scope, 'desk_run', { use: tool, input }) : call(desk, scope, tool, input));
const withTaskRun = made => { made.store.put('run', 'target-task', { id: 'target-task', role: 'worker', specialistId: made.agents.target.id, taskId: 't7', state: 'running', createdAt: new Date().toISOString() }); return { ...made, taskRun: { role: 'worker', runId: 'target-task' } }; };

test('the meeting tools leave an ordinary group chat alone, for every caller, also the task run of an agent in it', async () => {
  const { store, desk, allowed, refused, taskRun } = withTaskRun(withThings()), before = JSON.stringify(store.get('room', 'team-room')), rooms = store.list('room').length;
  for (const [who, scope] of Object.entries({ ...allowed, ...refused, 'a task run of a member': taskRun })) for (const [tool, args] of MEETING_CALLS) {
    assert.match((await useMeeting(desk, scope, tool, args)).error || '', /ordinary group chat|Only a specialist agent has group chats/, `${who}: ${tool}`);
    assert.equal(JSON.stringify(store.get('room', 'team-room')), before, `${who}: ${tool} changed nothing`);
  }
  assert.equal(store.list('room').length, rooms, 'no second chat with the same name');
  const worker = refused['a worker agent'];
  await call(desk, worker, 'desk_run', { use: 'desk_meeting_join', input: { room: 'team-room' } });
  assert.match((await call(desk, worker, 'desk_run', { use: 'desk_room_manage', input: { roomId: 'team-room', name: 'Taken' } })).error || '', /Only Rex Agent or a manager agent/, 'joining is no way in');
});

test('a room made as a meeting still works: an agent joins it, leaves it, and its host ends it and opens it again', async () => {
  const { store, desk, agents, refused, taskRun } = withTaskRun(withThings()), worker = refused['a worker agent'], use = (scope, tool, input) => useMeeting(desk, scope, tool, input);
  desk.rooms.post = async () => {};
  assert.ok((await use(taskRun, 'desk_meeting_start', { name: 'Plan', agents: ['Boss'] })).data);
  const room = () => desk.rooms.meetings()[0], members = () => room().members;
  assert.deepEqual(members(), [agents.target.id, agents.boss.id]);
  assert.ok((await use(worker, 'desk_meeting_join', { room: 'plan' })).data); assert.ok(members().includes(agents.builder.id));
  assert.match((await use(worker, 'desk_meeting_end', { room: 'Plan' })).error, /Only Target/);
  assert.ok((await use(worker, 'desk_meeting_leave', { room: 'Plan' })).data); assert.ok(!members().includes(agents.builder.id));
  assert.ok((await use(taskRun, 'desk_meeting_end', { room: 'Plan' })).data); assert.ok(room().endedAt);
  assert.ok((await use(taskRun, 'desk_meeting_start', { name: 'Plan' })).data); assert.equal(room().endedAt, '');
  assert.equal(store.list('room').length, 3);
});
