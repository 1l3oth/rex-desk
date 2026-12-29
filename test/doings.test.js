import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { ClaudeRunner } from '../src/runners.js';
import { CodexRunner } from '../src/codex.js';
import { AntigravityRunner } from '../src/antigravity.js';
import { aiPlan, plainLine } from '../src/doing-line.js';
import { CHATS, ROWS, STEPS, testCount } from '../src/doings.js';
import { planFrom, planNow } from '../src/work-notes.js';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { quietRunner, testFolder } from './test-desk.js';
import { temporary } from './helpers.js';

const now = () => new Date().toISOString();
function setup() {
  const store = new Store(temporary('doings')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  for (const [id, name] of [['shop', 'Shop'], ['critic', 'Code Reviewer']]) {
    store.put('specialist', id, { id, name, slug: id, kind: 'specialist', runId: `run-${id}`, createdAt: now() });
    store.put('run', `run-${id}`, { id: `run-${id}`, role: 'specialist', specialistId: id, provider: 'claude', state: 'finished', createdAt: now() });
  }
  const event = (kind, value = {}, visible = true) => store.event('run-shop', kind, value, visible);
  const tool = (name, input = {}, more = {}) => event('agent-tool', { id: more.id || `t${Math.random()}`, tool: name, input, ...more });
  return { store, desk, event, tool, read: input => desk.doings.read('run-shop', input) };
}
const titles = rows => rows.map(row => row.title ? plainLine(row.title) : row.text);

test('steps between two short lines of the agent are one row with that line as its name; without a line the plain fact is the name', () => {
  const { event, tool, read } = setup();
  event('human-message', { text: 'The names do not fit' });
  event('agent-text', { text: 'Finding where the names are drawn:' });
  tool('Read', { file_path: '/a/names.ts' }); tool('Grep', { pattern: 'names' });
  event('agent-text', { text: 'A long answer.\n\nWith two parts.' });
  tool('Edit', { file_path: '/a/names.ts' }, { change: { file: '/a/names.ts', added: 4, removed: 1 } });
  tool('Edit', { file_path: '/a/desk.ts' }, { change: { file: '/a/desk.ts', added: 2, removed: 0 } });
  event('agent-text', { text: 'All six names fit now.' });
  event('agent-result', {});
  const { rows, whole, plan } = read();
  assert.equal(whole, true); assert.equal(plan, null);
  assert.deepEqual(rows.map(row => row.kind), ['you', 'did', 'did', 'answer']);
  assert.deepEqual(titles(rows), ['The names do not fit', 'Finding where the names are drawn', 'Changed 2 files', 'All six names fit now.']);
  assert.deepEqual(rows.map(row => row.state), [undefined, 'done', 'done', undefined]);
  assert.deepEqual(rows[1].steps.map(step => plainLine(step.line)), ['Reads names.ts', 'Searches for “names”']);
  assert.deepEqual([rows[2].steps[0].file, rows[2].steps[0].added, rows[2].steps[0].removed, rows[2].files], ['names.ts', 4, 1, 2]);
  assert.ok(rows[1].end && rows[2].end);
});

test('the row it works on is open; what a helper does and a hidden step are no rows', () => {
  const { event, tool, read } = setup();
  event('human-message', { text: 'go' }); event('agent-text', { text: 'Reading the page' });
  tool('Read', { file_path: 'a.ts' }); tool('Read', { file_path: 'b.ts' }, { parent: 'helper-1' });
  event('agent-tool', { id: 'x', tool: 'Read', input: { file_path: 'c.ts' } }, false);
  const row = read().rows.at(-1);
  assert.equal(row.state, 'now'); assert.equal(row.steps.length, 1);
});

test('a test that failed is red until the tests pass; another command that works does not clear it', () => {
  const { event, tool, read } = setup();
  const run = (id, command, text, failed) => { event('agent-text', { text: `Step ${id}` }); tool('Bash', { command }, { id }); event('agent-tool-result', { id, text, failed }); };
  run('1', 'npm test', '# pass 310\n# fail 2', true); run('2', 'node a.js', 'boom', true); run('3', 'node a.js', 'ok', false);
  assert.deepEqual(read().rows.map(row => row.state), ['failed', 'fixed', 'now']);
  tool('Bash', { command: 'npm test' }, { id: '4' }); event('agent-tool-result', { id: '4', text: '# pass 312\n# fail 0', failed: false });
  assert.deepEqual(read().rows.map(row => row.state), ['fixed', 'fixed', 'now']);
});

test('the tests say how many passed, for the programs people use', () => {
  assert.deepEqual(testCount('ℹ tests 5\nℹ pass 4\nℹ fail 1'), { pass: 4, fail: 1 });
  assert.deepEqual(testCount('Test Suites: 1 failed, 1 total\nTests:       3 failed, 309 passed, 312 total\nTest Suites: 1 passed, 1 total'), { pass: 309, fail: 3 });
  assert.deepEqual(testCount(' Test Files  2 passed (2)\n      Tests  \u001b[32m312 passed\u001b[39m (312)'), { pass: 312, fail: 0 });
  assert.deepEqual(testCount('=== 1 failed, 11 passed in 0.12s ==='), { pass: 11, fail: 1 });
  assert.equal(testCount('nothing here'), null);
  const { event, tool, read } = setup();
  tool('Bash', { command: 'npm test' }, { id: '1' }); event('agent-tool-result', { id: '1', text: '# pass 312\n# fail 0', failed: false }); event('agent-text', { text: 'Again' });
  assert.equal(plainLine(read().rows[0].title), 'All 312 tests passed');
});

test('the page gets only what changed since it last asked, and all of it when the list was made anew', () => {
  const { store, event, tool, read, desk } = setup();
  event('human-message', { text: 'one' }); event('agent-text', { text: 'Looking' }); tool('Read', { file_path: 'a.ts' });
  const first = read(); assert.equal(first.rows.length, 2);
  const none = read({ after: first.rev, list: first.list }); assert.deepEqual([none.whole, none.rows], [false, []]);
  tool('Read', { file_path: 'b.ts' });
  const next = read({ after: first.rev, list: first.list });
  assert.deepEqual(next.rows.map(row => [row.id, row.steps.length]), [[first.rows[1].id, 2]]);
  const said = store.events('run-shop').find(item => item.kind === 'human-message'); store.unsendEvent('run-shop', said.sequence);
  const gone = read({ after: next.rev, list: next.list });
  assert.equal(gone.whole, true); assert.deepEqual(gone.rows.map(row => row.kind), ['did']);
  desk.doings.lists.clear(); assert.equal(read({ after: gone.rev, list: gone.list }).whole, true);
});

test('a chat nobody looks at costs nothing, a long one stays short, and only some chats are kept', () => {
  const { store, desk, event, tool, read } = setup();
  event('agent-text', { text: 'Working' }); for (let i = 0; i < STEPS + 7; i++) tool('Read', { file_path: `f${i}.ts` });
  assert.equal(desk.doings.lists.size, 0);
  const row = read().rows[0]; assert.deepEqual([row.steps.length, row.earlier], [STEPS, 7]);
  store.transaction(() => { for (let i = 0; i < ROWS + 30; i++) { event('agent-text', { text: `Part ${i}` }); tool('Read', { file_path: 'a.ts' }); } });
  assert.equal(read().rows.length, ROWS);
  for (let i = 0; i < CHATS + 5; i++) desk.doings.read(`other-${i}`);
  assert.equal(desk.doings.lists.size, CHATS);
});

test('a task for another agent and what comes back are rows with that agent, on both sides; the answer names who it goes to', () => {
  const { store, desk, tool, read } = setup(), at = seconds => new Date(Date.now() + seconds * 1000).toISOString();
  tool('desk_team_task', { agent: 'critic', task: 'Look at it' });
  const task = { id: 'task-1', managerId: 'shop', managerRunId: 'run-shop', workerId: 'critic', workerName: 'Code Reviewer', runId: 'run-critic', title: 'Look at the names', text: 'Look', state: 'working', createdAt: at(0), startedAt: at(1) };
  store.put('team-task', task.id, task);
  const before = read(); assert.deepEqual(before.rows.map(row => [row.kind, row.who.name, row.state]), [['sent', 'Code Reviewer', 'working']]);
  store.event('run-critic', 'agent-text', { text: 'It is good.' }, true); store.event('run-critic', 'agent-result', {}, true);
  store.put('team-task', task.id, { ...task, state: 'done', answer: 'It is good.', endedAt: at(2) });
  const after = read({ after: before.rev, list: before.list });
  assert.deepEqual(after.rows.map(row => [row.kind, row.state, row.text]), [['sent', 'done', undefined], ['back', 'done', 'It is good.']]);
  const worker = desk.doings.read('run-critic').rows;
  assert.deepEqual(worker.map(row => row.kind).sort(), ['answer', 'got']);
  assert.equal(worker.find(row => row.kind === 'answer').to.name, 'Shop');
  assert.equal(worker.find(row => row.kind === 'got').who.name, 'Shop');
});

test('steps in the notes: time per step, kept while the work is the same, shown before every other list', () => {
  const steps = ['Find the place', 'Make six names fit', 'Show it to you'], t = minute => `2026-12-29T10:${String(minute).padStart(2, '0')}:00.000Z`;
  let plan = planFrom(null, { goal: 'Names', steps }, t(0)); assert.equal(plan.at, 1);
  plan = planFrom(plan, { goal: 'Names', steps, at: 2 }, t(6)); plan = planFrom(plan, { goal: 'Names' }, t(8));
  assert.deepEqual(planNow(plan, Date.parse(t(10))).steps.map(step => step.seconds), [360, 240, undefined]);
  plan = planFrom(plan, { goal: 'Names', steps: [steps[0], 'Look at the desk', ...steps.slice(1)], at: 3 }, t(12));
  assert.deepEqual(planNow(plan, Date.parse(t(13))).steps.map(step => step.seconds), [360, undefined, 420, undefined]);
  assert.deepEqual(planNow(plan).steps.map(step => step.from), [t(0), undefined, t(6), undefined], 'when each step began for the first time');
  assert.equal(planFrom(plan, { goal: 'Something else' }), undefined);
  assert.equal(planFrom(plan, { goal: 'Names', steps: ['x'.repeat(200), 'b'] }).steps[0].text.length, 48);

  const { desk, event, read } = setup();
  event('agent-plan', { steps: ['Its own'], at: 1 }, false); assert.deepEqual([read().plan.from, read().plan.steps.map(step => step.text)], ['ai', ['Its own']]); assert.ok(read().plan.steps[0].from, 'when it began');
  const { file } = desk.saveWorkNotes('run-shop', { goal: 'Names', next: 'Go on', steps, at: 2 });
  assert.match(readFileSync(file, 'utf8'), /## Steps\n1\. Find the place \(done\)\n2\. Make six names fit \(now\)\n3\. Show it to you\n/);
  assert.deepEqual([read().plan.from, read().plan.at], ['notes', 2]); assert.equal(desk.doings.stepNow('run-shop'), 'Make six names fit');
  desk.saveWorkNotes('run-shop', { goal: 'Names', next: 'Nothing', at: 4 }); assert.equal(read().plan.at, 4);
});

test('a plan that is done goes away with the next message of the person', async () => {
  const { event, read } = setup();
  event('agent-plan', { steps: ['One', 'Two'], at: 3 }, false); assert.equal(read().plan.at, 3);
  await new Promise(resolve => setTimeout(resolve, 5));
  event('human-message', { text: 'Now something else' }); assert.equal(read().plan, null);
});

test('without steps of its own an agent on a card shows the playbook of the card', async () => {
  const { store, desk, read } = setup();
  const card = await desk.localTasks.create({ title: 'Names', assignee: 'shop' }), steps = desk.memory.playbook('', card.playbook).steps;
  store.put('task', card.id, { ...store.get('task', card.id), step: steps[1].id, chatWork: { agentId: 'shop', pickedAt: now() } });
  const { plan } = read(); assert.deepEqual([plan.from, plan.at, plan.steps.length], ['card', 2, steps.length]);
});

test('the list every AI keeps of its steps comes out the same', () => {
  const heard = [], event = (kind, data) => { if (kind === 'agent-plan') heard.push(data); };
  const claude = Object.assign(Object.create(ClaudeRunner.prototype), { event });
  claude.notePlan({ name: 'TodoWrite', input: { todos: [{ content: 'One', status: 'completed' }, { content: 'Two', status: 'in_progress' }] } });
  for (const [id, subject] of [['a', 'One'], ['b', 'Two']]) { claude.notePlan({ id, name: 'TaskCreate', input: { subject } }); claude.planMade({ tool_use_id: id, content: `Task #${id === 'a' ? 7 : 8} created successfully: ${subject}` }); }
  claude.notePlan({ name: 'TaskUpdate', input: { taskId: '7', status: 'completed' } }); claude.notePlan({ name: 'TaskUpdate', input: { taskId: '8', status: 'in_progress' } });
  const codex = Object.assign(Object.create(CodexRunner.prototype), { event });
  codex.notification('turn/plan/updated', { plan: [{ step: 'One', status: 'completed' }, { step: 'Two', status: 'inProgress' }] });
  const gemini = Object.assign(Object.create(AntigravityRunner.prototype), { event, live: true });
  gemini.notification('session/update', { update: { sessionUpdate: 'plan', entries: [{ content: 'One', status: 'completed' }, { content: 'Two', status: 'in_progress' }] } });
  const same = { steps: ['One', 'Two'], at: 2 };
  assert.deepEqual([heard[0], ...heard.slice(-3)], [same, same, same, same]);
  assert.equal(aiPlan([]), null); assert.equal(aiPlan([{ text: 'One', status: 'completed' }]).at, 2);
});

test('a key never shows in a row', () => {
  const { event, tool, read } = setup(), key = 'sk-ant-abcdefghijklmnop1234567890';
  event('human-message', { text: `use ${key}` }); tool('Bash', { command: 'x', description: `Tries ${key}` }); event('error', { message: `token=${key}` });
  assert.ok(!JSON.stringify(read()).includes('abcdefghijkl'));
});

test('the page reads it at one address, on the computer of the agent and on another one; a chat that is not there is refused', { timeout: 60000 }, async () => {
  const { dir, remove } = testFolder('doings-page'), apps = [], RUN = 'e767b000-1b2c-4d3e-8f90-a1b2c3d4e5f7';
  try {
    for (const name of ['home', 'work']) apps.push(await createApp({ dataDirectory: path.join(dir, name), port: 0, requireAccount: false, runnerFactory: quietRunner, catchUp: false }));
    const [home, work] = apps, agent = home.desk.specialists.create({ name: 'Shop', purpose: 'Sells' });
    home.store.put('run', RUN, { id: RUN, title: 'Shop', role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', createdAt: now() });
    home.store.put('specialist', agent.id, { ...home.store.get('specialist', agent.id), runId: RUN });
    home.store.event(RUN, 'human-message', { text: 'Go' }, true); home.store.event(RUN, 'agent-text', { text: 'Reading the page' }, true); home.store.event(RUN, 'agent-tool', { id: '1', tool: 'Read', input: { file_path: 'a.ts' } }, true);
    const ask = async (app, query = '') => (await fetch(`${app.address}/api/runs/${RUN}/doing${query}`)).json();
    const first = await ask(home); assert.deepEqual(titles(first.rows), ['Go', 'Reading the page']);
    assert.deepEqual((await ask(home, `?after=${first.rev}&list=${first.list}`)).rows, []);
    home.desk.peers.copyChat(RUN);
    for (const kind of ['specialist', 'chatcopy']) for (const item of home.store.list(kind)) work.store.put(kind, item.id, { ...item, node: home.store.nodeId });
    assert.deepEqual(titles((await ask(work)).rows), ['Go', 'Reading the page']);
    assert.notEqual((await fetch(`${home.address}/api/runs/nobody/doing`)).status, 200);
  } finally { for (const app of apps) await app.close?.(); remove(); }
});
