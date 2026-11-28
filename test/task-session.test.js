import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const waitFor = async (check, what = 'it') => { for (let attempt = 0; attempt < 400; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`timed out waiting for ${what}`); };
const now = () => new Date().toISOString();

function setup(reply = () => 'ok') {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop' }));
  const dataDir = temporary('session'), store = new Store(dataDir), turns = [];
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'), runnerFactory: options => ({ async start(prompt) {
    turns.push({ run: options.run, prompt });
    options.event('session', { sessionId: crypto.randomUUID() });
    await new Promise(resolve => setTimeout(resolve, 40));
    options.event('agent-text', { text: reply(prompt, options.run) });
  }, async interrupt() {} }) });
  desk.memory.scan({ roots: [projects] });
  return { store, desk, turns, dataDir };
}
const chatRun = (store, agentId) => { const id = `run-${agentId}-chat`; store.put('run', id, { id, role: 'specialist', specialistId: agentId, state: 'finished' }); return id; };
const roomRun = (store, agentId, roomId) => { const id = `run-${agentId}-${roomId}`; store.put('run', id, { id, role: 'specialist', roomAgent: agentId, roomOf: roomId, state: 'finished' }); return id; };

test('a chat session reads its one open task; two open tasks in one chat read as none', async () => {
  const { store, desk } = setup();
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const run = chatRun(store, dev.id);
  const a = await desk.localTasks.create({ title: 'One', project: 'shop' });
  store.put('task', a.id, { ...store.get('task', a.id), chatWork: { agentId: dev.id, at: now() } });
  assert.equal(desk.sessionTask(run), a.id);
  // A second open task marked as the same agent's chat work: no clear one, so none, and no signal can cross.
  const b = await desk.localTasks.create({ title: 'Two', project: 'shop' });
  store.put('task', b.id, { ...store.get('task', b.id), chatWork: { agentId: dev.id, at: now() } });
  assert.equal(desk.sessionTask(run), '');
});

test('a done task, and a task handed to another agent, drop out', async () => {
  const { store, desk } = setup();
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const qa = desk.specialists.create({ name: 'QA', projectSlug: 'shop' });
  const run = chatRun(store, dev.id);
  const task = await desk.localTasks.create({ title: 'Fix', project: 'shop' });
  store.put('task', task.id, { ...store.get('task', task.id), chatWork: { agentId: dev.id, at: now() } });
  assert.equal(desk.sessionTask(run), task.id);
  desk.localTasks.update(task.id, { status: 'done' });
  assert.equal(desk.sessionTask(run), '', 'a done task is no longer current');
  desk.localTasks.update(task.id, { status: 'in_progress' });
  store.put('task', task.id, { ...store.get('task', task.id), chatWork: { agentId: qa.id, at: now() } });
  assert.equal(desk.sessionTask(run), '', 'handed to another agent: not current here');
});

test('a room session and the same agent chat are read apart', async () => {
  const { store, desk } = setup();
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const chat = chatRun(store, dev.id), room = roomRun(store, dev.id, 'room-1');
  const task = await desk.localTasks.create({ title: 'Room work', project: 'shop' });
  store.put('task', task.id, { ...store.get('task', task.id), roomWork: { agentId: dev.id, roomId: 'room-1', at: now() }, team: [dev.id] });
  assert.equal(desk.sessionTask(room), task.id, 'the room session is on it');
  assert.equal(desk.sessionTask(chat), '', 'the personal chat is not');
  // A different room session of the same agent is also not on it.
  assert.equal(desk.sessionTask(roomRun(store, dev.id, 'room-2')), '');
});

test('a separate worker run is on its own task, and none once it is done; and the current task survives a restart', async () => {
  const { store, desk, dataDir } = setup();
  const task = await desk.localTasks.create({ title: 'Worker task', project: 'shop' });
  const run = 'worker-1';
  store.put('run', run, { id: run, role: 'worker', taskId: task.id, state: 'running' });
  store.put('task', task.id, { ...store.get('task', task.id), chatWork: { agentId: 'someone', at: now() } });
  assert.equal(desk.sessionTask(run), task.id);
  await desk.shutdown?.(); store.close();
  // Reopen the data folder: the run and task records persist, so the session reads the same current task.
  const store2 = new Store(dataDir), desk2 = new Desk(store2, { root: temporary('root2'), memoryDirectory: temporary('memory2') });
  try {
    assert.equal(desk2.sessionTask(run), task.id, 'survives a restart');
    desk2.localTasks.update(task.id, { status: 'done' });
    assert.equal(desk2.sessionTask(run), '', 'done worker task is no longer current');
    assert.equal(desk2.sessionTask('no-such-run'), '', 'an unknown run reads as none');
  } finally { await desk2.shutdown?.(); store2.close(); }
});

test('a queued team task becomes the worker current task only when it starts; two never cross', async () => {
  const { store, desk } = setup(() => 'done for now');
  try {
    const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => store.get('run', rex.id).state === 'finished', 'the first turn');
    const one = await desk.localTasks.create({ title: 'Login', project: 'shop' });
    const two = await desk.localTasks.create({ title: 'README', project: 'shop' });
    // startNext starts the first and queues the second (one at a time). The current task is set synchronously as the first
    // starts, before its turn runs, so we can read it right away.
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Fix the login page.', title: 'Login', deskTaskId: one.id });
    const second = await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Update the README.', title: 'README', deskTaskId: two.id });
    assert.equal(second.state, 'queued', 'one at a time');
    assert.equal(store.get('task', one.id).chatWork?.agentId, dev.id, 'the started task is the worker current task');
    assert.equal(store.get('task', two.id).chatWork, undefined, 'a queued team task sets no current task');
    const devChat = store.list('run').find(run => run.specialistId === dev.id && !run.teamOf);
    assert.equal(desk.sessionTask(devChat.id), one.id, 'the worker chat is current on the started task only');
    await waitFor(() => store.list('run').every(run => !desk.live.has(run.id)), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});
