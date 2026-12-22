import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { DEFERRED_TOOLS, ROLE_DEFERRED, createMcp } from '../src/mcp.js';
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

// Every tool that ends in one of these actions: stop or close a run, change or delete a group chat, task sources, the app setting.
// args: a call on what is not the caller's. read: what a refusal must leave alone. mainOnly: managers are refused too. nobody: no agent may, not even Rex Agent. may: a caller it is meant for.
const run = id => store => store.get('run', id).state, members = store => store.get('room', 'team-room').members.length;
// With no chat named, these two use the one they are in, not the one of the task.
const inOtherChat = ['a manager in a group chat', 'a worker agent in a group chat'];
const TOOLS = {
  desk_stop_run: { args: { runId: 'stuck' }, read: run('stuck'), mainOnly: true },
  desk_close_run: { args: { runId: 'stuck' }, read: run('stuck') },
  desk_finish: { args: { runId: 'stuck', summary: 'All done.', risk: { score: 1, requiresHumanReview: false, reason: 'Small.' } }, read: run('stuck'), nobody: true },
  desk_disconnect: { args: { runId: 'outside' }, read: run('outside'), nobody: true, may: ['an outside app'] },
  desk_end_process: { args: { pid: 4242, reason: 'It is stuck' }, read: run('stuck'), mainOnly: true },
  desk_clone_kill: { args: { task: 'L77' }, read: store => Boolean(store.get('specialist', 'target-clone')), refusal: /./, sameProject: true },
  desk_room_manage: { args: { roomId: 'team-room', name: 'Taken' }, read: store => store.get('room', 'team-room').name },
  desk_room_delete: { args: { room: 'team-room' }, read: store => Boolean(store.get('room', 'team-room')), mainOnly: true },
  desk_room_say: { args: { room: 'team-room', text: 'Hello' }, read: store => store.get('room', 'team-room').endedAt || '', mainOnly: true },
  desk_task_team: { args: { task: 'L78', add: ['Banker'], roomId: 'team-room' }, read: members },
  'desk_task_team on a Rex Desk task already in the chat': { args: { task: 'L80', add: ['Banker'] }, read: members, skip: inOtherChat },
  'desk_task_team on a tracker task already in the chat': { args: { task: '555', passTo: 'Banker' }, read: members, skip: inOtherChat },
  desk_assign_task: { args: { task: 'L78', agent: 'Banker', roomId: 'team-room' }, read: members },
  desk_setting: { args: { setting: 'freshChatAt', value: 150000 }, read: store => store.config().handoffTokens },
  desk_set_task_sources: { args: { agent: 'Target', sources: ['local'] }, read: (store, agents) => store.get('specialist', agents.target.id).taskSources },
};
const useTool = (desk, scope, tool, input) => (DEFERRED_TOOLS.has(tool) || ROLE_DEFERRED[scope.role]?.has(tool) ? call(desk, scope, 'desk_run', { use: tool, input }) : call(desk, scope, tool, input));
const withThings = () => {
  const made = setup(), { store, desk, agents } = made, createdAt = new Date().toISOString();
  const task = (id, taskNumber, more = {}) => store.put('task', id, { id, local: true, taskNumber, title: 'Fix the total', status: 'in_progress', projectSlug: 'shop', active: true, createdAt, ...more });
  store.put('room', 'team-room', { id: 'team-room', name: 'Team', members: [agents.target.id, agents.boss.id], endedAt: createdAt, createdAt });
  store.put('room', 'own-room', { id: 'own-room', name: 'Own', members: [agents.builder.id], createdAt });
  store.put('run', 'stuck', { id: 'stuck', role: 'worker', specialistId: agents.target.id, taskId: 't9', state: 'waiting', createdAt });
  store.put('run', 'own-stuck', { id: 'own-stuck', role: 'worker', specialistId: agents.builder.id, taskId: 't8', state: 'waiting', createdAt });
  store.put('run', 'outside', { id: 'outside', role: 'external', external: true, state: 'running', createdAt });
  store.put('specialist', 'target-clone', { ...store.get('specialist', agents.target.id), id: 'target-clone', name: 'Target clone', slug: 'target-clone', shadowOf: agents.target.id, shadowTask: 'cloned' });
  task('cloned', 'L77'); task('shared', 'L78');
  const roomWork = { agentId: agents.target.id, roomId: 'team-room' }, team = [agents.target.id];
  task('working', 'L80', { roomWork, team }); task('tracked', '555', { local: false, externalId: '555', roomWork, team });
  store.put('run', 'builder-room', { id: 'builder-room', role: 'specialist', specialistId: agents.builder.id, roomAgent: agents.builder.id, roomOf: 'own-room', state: 'running', createdAt });
  store.put('run', 'target-clone-chat', { id: 'target-clone-chat', role: 'specialist', specialistId: 'target-clone', state: 'running', createdAt });
  made.refused['a worker agent in a group chat'] = { role: 'specialist', runId: 'builder-room' };
  made.refused['a clone of a worker'] = { role: 'specialist', runId: 'target-clone-chat' };
  desk.specialistTurn = async () => ({ id: 'none', state: 'running' }); desk.workInRoom = async () => ({});
  desk.finish = async id => desk.patchRun(id, { state: 'ready_for_review' });
  desk.monitor.snapshot = async () => ({ groups: { agents: [{ pid: 4242, runId: 'stuck', label: 'Target' }], terminals: [] } });
  return made;
};

for (const [name, { args, read, mainOnly = false, nobody = false, sameProject = false, may = [], skip = [], refusal }] of Object.entries(TOOLS)) test(`${name}: ${nobody ? 'no agent uses' : mainOnly ? 'only Rex Agent uses' : 'only Rex Agent and managers use'} it on what is not their own, and a refusal changes nothing`, async () => {
  const shared = withThings(), all = { ...shared.allowed, ...shared.refused }, tool = name.split(' ')[0];
  const everything = store => JSON.stringify(['run', 'room', 'roommsg', 'task', 'team-task', 'specialist'].map(kind => store.list(kind)));
  for (const who of Object.keys(all).filter(name => !skip.includes(name))) {
    const yes = may.includes(who) || (!nobody && who in shared.allowed && (!mainOnly || who === 'Rex Agent') && !(sameProject && who === 'a manager of another project'));
    const { store, desk, agents, allowed, refused } = yes ? withThings() : shared, before = read(store, agents), whole = everything(store), { error } = await useTool(desk, { ...allowed, ...refused }[who], tool, args);
    if (yes) { assert.notDeepEqual(read(store, agents), before, `${who} can: ${error}`); continue; }
    assert.match(error || '', refusal || (nobody ? /only your own run|Worker token is restricted to its own run/ : mainOnly ? /Only the main agent.*The person can also/ : /Only Rex Agent or a manager agent.*The person can also/), who);
    assert.deepEqual(read(store, agents), before, `${who} changed nothing`); assert.equal(everything(store), whole, `${who} left nothing behind`);
  }
});

const OWN = {
  desk_close_run: { args: { runId: 'own-stuck' }, done: store => store.get('run', 'own-stuck').state === 'stopped' },
  desk_room_manage: { args: { roomId: 'own-room', name: 'Renamed' }, done: store => store.get('room', 'own-room').name === 'Renamed' },
  desk_task_team: { args: { task: 'L79', add: ['Target'], roomId: 'own-room' }, done: store => store.get('room', 'own-room').members.length === 2 },
  desk_set_task_sources: { args: { sources: ['local'] }, done: (store, agents) => store.get('specialist', agents.builder.id).taskSources?.[0] === 'local' },
};
for (const [tool, { args, done }] of Object.entries(OWN)) test(`${tool}: a worker agent keeps what is its own, in its chat and in a room, but its task run and its helper do not`, async () => {
  const make = () => {
    const made = withThings(), { store, agents } = made, createdAt = new Date().toISOString();
    store.put('run', 'builder-task', { id: 'builder-task', role: 'worker', specialistId: agents.builder.id, taskId: 't8', state: 'running', createdAt });
    store.put('run', 'builder-helper', { id: 'builder-helper', role: 'helper', parentRunId: 'builder', state: 'running', createdAt });
    store.put('task', 'mine', { id: 'mine', local: true, taskNumber: 'L79', title: 'Fix the header', status: 'in_progress', projectSlug: 'shop', active: true, giver: agents.builder.id, roomWork: { agentId: agents.builder.id, roomId: 'own-room' }, team: [agents.builder.id], takenBy: [agents.builder.id], createdAt });
    return made;
  };
  const { store, desk, agents } = make();
  for (const [role, runId] of [['worker', 'builder-task'], ['helper', 'builder-helper']]) {
    assert.match((await useTool(desk, { role, runId }, tool, args)).error || '', /Only Rex Agent or a manager agent/, role);
    assert.ok(!done(store, agents), `${role} changed nothing`);
  }
  for (const who of ['a worker agent', 'a worker agent in a group chat']) { const fresh = make(), { error } = await useTool(fresh.desk, fresh.refused[who], tool, args); assert.ok(done(fresh.store, fresh.agents), `${who}: ${error}`); }
});

test('a run still finishes itself, and an outside app its own conversation', async () => {
  const { store, desk, agents } = withThings();
  store.put('run', 'target-task', { id: 'target-task', role: 'worker', specialistId: agents.target.id, taskId: 't7', state: 'running', createdAt: new Date().toISOString() });
  assert.ok((await useTool(desk, { role: 'worker', runId: 'target-task' }, 'desk_finish', { ...TOOLS.desk_finish.args, runId: undefined })).data);
  assert.ok((await useTool(desk, { role: 'external' }, 'desk_finish', { ...TOOLS.desk_finish.args, runId: 'outside' })).data);
});

test('desk_team_cancel: a handoff is cancelled from the chat of the agent that gave it, or by the run that gave it, by nobody else', async () => {
  const handoff = store => store.get('team-task', 'given').state;
  const make = managerRunId => { const made = withThings(), { store, agents } = made; store.put('team-task', 'given', { id: 'given', managerId: agents.boss.id, managerRunId, workerId: agents.target.id, title: 'Look', state: 'queued', createdAt: new Date().toISOString() }); return made; };
  const shared = make('boss');
  for (const who of Object.keys({ ...shared.allowed, ...shared.refused })) {
    const { store, desk, allowed, refused } = /^a manager (of the project|in a)/.test(who) ? make('boss') : shared, { error } = await useTool(desk, { ...allowed, ...refused }[who], 'desk_team_cancel', { id: 'given' });
    const yes = ['a manager of the project', 'a manager in a group chat'].includes(who);
    assert.equal(handoff(store), yes ? 'canceled' : 'queued', `${who}: ${error}`); if (!yes) assert.match(error || '', /No such task of yours|Only the agent that gave this task/, who);
  }
  const { store, desk, refused } = make('boss-task');
  assert.ok((await useTool(desk, refused['a task run of a manager'], 'desk_team_cancel', { id: 'given' })).data); assert.equal(handoff(store), 'canceled');
});

test('desk_take_task: an agent that is no longer in the group chat of its task does not come back in by taking it', async () => {
  const { store, desk, agents, refused } = withThings();
  store.put('task', 'left', { ...store.get('task', 'working'), id: 'left', taskNumber: 'L81', assignee: agents.builder.id, roomWork: { agentId: agents.builder.id, roomId: 'team-room' } });
  assert.match((await useTool(desk, refused['a worker agent in a group chat'], 'desk_take_task', { taskId: 'L81' })).error || '', /Only Rex Agent or a manager agent/);
  assert.ok(!store.get('room', 'team-room').members.includes(agents.builder.id));
});

test('only a room made as a meeting is called one, and only there an agent is told how to leave it', () => {
  const { desk, store, agents } = withThings(), room = store.get('room', 'team-room');
  assert.doesNotMatch(desk.rooms.meetingRules(room, agents.target.id), /meeting/);
  assert.match(desk.rooms.meetingRules({ ...room, host: agents.boss.id }, agents.target.id), /This is the meeting room "Team", called by Boss.*desk_meeting_leave/);
});

test('desk_remove_agent: a clone of a manager cannot remove an agent', async () => {
  const { store, desk, agents, refused } = setup();
  assert.match((await useTool(desk, refused['a clone of a manager'], 'desk_remove_agent', { agent: 'Target' })).error || '', /Only Rex Agent or a manager agent/);
  assert.ok(store.get('specialist', agents.target.id));
});

const MEETING_CALLS = [['desk_meeting_join', { room: 'Team' }], ['desk_meeting_join', { room: 'team-room' }], ['desk_meeting_leave', { room: 'Team' }], ['desk_meeting_end', { room: 'Team' }], ['desk_meeting_start', { name: ' team ', agents: ['Banker'], message: 'Hello' }]];
const withTaskRun = made => { made.store.put('run', 'target-task', { id: 'target-task', role: 'worker', specialistId: made.agents.target.id, taskId: 't7', state: 'running', createdAt: new Date().toISOString() }); return { ...made, taskRun: { role: 'worker', runId: 'target-task' } }; };

test('the meeting tools leave an ordinary group chat alone, for every caller, also the task run of an agent in it', async () => {
  const { store, desk, allowed, refused, taskRun } = withTaskRun(withThings()), before = JSON.stringify(store.get('room', 'team-room')), rooms = store.list('room').length;
  for (const [who, scope] of Object.entries({ ...allowed, ...refused, 'a task run of a member': taskRun })) for (const [tool, args] of MEETING_CALLS) {
    assert.match((await useTool(desk, scope, tool, args)).error || '', /ordinary group chat|Only a specialist agent has group chats/, `${who}: ${tool}`);
    assert.equal(JSON.stringify(store.get('room', 'team-room')), before, `${who}: ${tool} changed nothing`);
  }
  assert.equal(store.list('room').length, rooms, 'no second chat with the same name');
  const worker = refused['a worker agent'];
  await call(desk, worker, 'desk_run', { use: 'desk_meeting_join', input: { room: 'team-room' } });
  assert.match((await call(desk, worker, 'desk_run', { use: 'desk_room_manage', input: { roomId: 'team-room', name: 'Taken' } })).error || '', /Only Rex Agent or a manager agent/, 'joining is no way in');
});

test('a room made as a meeting still works: an agent joins it, leaves it, and its host ends it and opens it again', async () => {
  const { store, desk, agents, refused, taskRun } = withTaskRun(withThings()), worker = refused['a worker agent'], use = (scope, tool, input) => useTool(desk, scope, tool, input);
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
