import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

// L127: the person orders work from the Tasks page like a manager does. Do now, Do next, a place in the line (drag) and a move
// to another agent's line all go through POST /api/local-tasks/:id/lane, and the state carries each agent's line in order.
// The agent card's Manager switch flips the manager mark through POST /api/specialists/:id/manager.
async function start() {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-l127-'));
  process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const { createApp } = await import('../src/server.js');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, ...(data ? { body: JSON.stringify(data) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  const close = async () => { await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ } };
  return { app, call, close };
}

test('the person reorders a line with Do now, Do next and a drag, and moves a task to another agent', async () => {
  const { app, call, close } = await start();
  try {
    const builder = app.desk.specialists.create({ name: 'Builder', purpose: 'Test agent' }), tester = app.desk.specialists.create({ name: 'Tester', purpose: 'Test agent' });
    const make = async title => (await call('/api/local-tasks', { title, assignee: builder.id })).body;
    const a = await make('A'), b = await make('B'), c = await make('C'), d = await make('D');
    const line = async id => ((await call('/api/state')).body.lanes || {})[id] || [];
    assert.deepEqual(await line(builder.id), [a.id, b.id, c.id, d.id], 'the state carries the line in order');

    assert.equal((await call(`/api/local-tasks/${d.id}/lane`, { action: 'now' })).status, 200);
    assert.deepEqual(await line(builder.id), [d.id, a.id, b.id, c.id], 'Do now puts it at the front');

    await app.desk.localTasks.update(d.id, { status: 'in_progress' });
    await call(`/api/local-tasks/${c.id}/lane`, { action: 'next' });
    assert.deepEqual(await line(builder.id), [d.id, c.id, a.id, b.id], 'Do next goes just after the work under way, never before it');

    await call(`/api/local-tasks/${b.id}/lane`, { action: 'place', position: 2 });
    assert.deepEqual(await line(builder.id), [d.id, b.id, c.id, a.id], 'a drag sets the place');

    const moved = await call(`/api/local-tasks/${a.id}/lane`, { action: 'move', agent: tester.id });
    assert.equal(moved.status, 200);
    assert.equal(moved.body.task.assignee, tester.id);
    assert.deepEqual(await line(tester.id), [a.id]);
    assert.deepEqual(await line(builder.id), [d.id, b.id, c.id]);
    const history = app.desk.store.get('task', a.id).laneHistory.at(-1);
    assert.equal(history.by, 'you', 'every move is kept on the task, by the person');

    const bad = await call(`/api/local-tasks/${a.id}/lane`, { action: 'sideways' });
    assert.equal(bad.status, 400);
  } finally { await close(); }
});

test('a task cannot be put before a task it waits on, and the refusal says why', async () => {
  const { app, call, close } = await start();
  try {
    const builder = app.desk.specialists.create({ name: 'Builder', purpose: 'Test agent' });
    const first = (await call('/api/local-tasks', { title: 'First', assignee: builder.id })).body;
    const after = (await call('/api/local-tasks', { title: 'After', assignee: builder.id, blockedBy: [first.id] })).body;
    const refused = await call(`/api/local-tasks/${after.id}/lane`, { action: 'now' });
    assert.notEqual(refused.status, 200);
    assert.match(refused.body.error, /waits on/);
  } finally { await close(); }
});

test('the Manager switch on the agent card marks and unmarks a manager', async () => {
  const { app, call, close } = await start();
  try {
    const helper = app.desk.specialists.create({ name: 'Helper', purpose: 'Test agent' });
    assert.equal((await call(`/api/specialists/${helper.id}/manager`, { on: true })).status, 200);
    assert.equal(app.desk.store.get('specialist', helper.id).manager, true);
    const listed = (await call('/api/state')).body.specialists.find(item => item.id === helper.id);
    assert.equal(listed.manager, true, 'the page sees the mark, so the switch shows it');
    await call(`/api/specialists/${helper.id}/manager`, { on: false });
    assert.equal(app.desk.store.get('specialist', helper.id).manager, false);
  } finally { await close(); }
  // The switch is on the card's Work tab, and the Tasks page offers List, Lanes and Tree with Do now and Do next.
  const card = readFileSync(new URL('../public/chat-agents.js', import.meta.url), 'utf8');
  assert.match(card, /data-spec-manager/);
  assert.match(card, /\/manager`, \{ method: 'POST', data: \{ on \} \}/);
  const lanes = readFileSync(new URL('../public/chat-lanes.js', import.meta.url), 'utf8');
  for (const action of ['lane-now', 'lane-next', 'tasks-view']) assert.match(lanes, new RegExp(`data-action="${action}"`));
  assert.match(lanes, /action: 'move', agent: to/);
  assert.match(lanes, /action: 'place', position/);
});

test('the state carries each task\'s playbook step for the step dots, and Tree jumps to the task in Lanes', async () => {
  const { app, call, close } = await start();
  try {
    const builder = app.desk.specialists.create({ name: 'Builder', purpose: 'Test agent' });
    const task = (await call('/api/local-tasks', { title: 'Dots', assignee: builder.id })).body;
    const steps = app.desk.memory.playbook('').steps;
    assert.ok(steps.length > 1, 'a task with no project uses the default track');
    assert.deepEqual((await call('/api/state')).body.taskSteps[task.id].slice(0, 3), [steps.length, -1, 0], 'no step yet');
    app.desk.localTasks.moveStep(task.id, steps[1].id, { by: 'test', steps });
    assert.deepEqual((await call('/api/state')).body.taskSteps[task.id], [steps.length, 1, 0, steps[1].name], 'on the second step');
    await app.desk.localTasks.update(task.id, { status: 'done' });
    assert.equal((await call('/api/state')).body.taskSteps[task.id][2], 1, 'a done task shows every dot done');
  } finally { await close(); }
  const lanes = readFileSync(new URL('../public/chat-lanes.js', import.meta.url), 'utf8');
  assert.match(lanes, /data-action="tv-jump"/, 'a Tree row in a line jumps to Lanes');
  assert.match(lanes, /data-action="lt-sub-remove"/, 'a piece keeps its unlink button');
  assert.doesNotMatch(lanes, /<article[^>]*data-open="task"/, 'only the title opens the task page in Lanes, so drag and buttons never open it');
});
