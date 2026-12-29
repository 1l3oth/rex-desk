import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk, activityVerb, ACTIVITY_VERBS } from '../src/coordinator.js';
import { plainLine } from '../src/doing-line.js';
import { temporary } from './helpers.js';

const waitFor = async (check, what = 'it') => { for (let i = 0; i < 400; i++) { if (check()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error(`timed out waiting for ${what}`); };

function setup(script = []) {
  const projects = temporary('projects'), directory = path.join(projects, 'notes');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'notes' }));
  const store = new Store(temporary('activity')), seen = [];
  store.on('activity', payload => seen.push(payload.verb));
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'), runnerFactory: options => ({ async start() {
    options.event('session', { sessionId: crypto.randomUUID() });
    for (const step of script) { options.event(step.kind, step.data); await new Promise(r => setTimeout(r, 10)); }
    options.event('agent-text', { text: 'done' });
  }, async interrupt() {} }) });
  desk.memory.scan({ roots: [projects] });
  return { store, desk, seen };
}

test('each AI family maps its tool to one fixed verb; an unknown tool is "Running a command", never a guess', () => {
  assert.equal(activityVerb('Read'), 'Reading');
  assert.equal(activityVerb('Edit'), 'Writing');
  assert.equal(activityVerb('Bash', { command: 'npm test' }), 'Testing');
  assert.equal(activityVerb('Bash', { command: 'node server.js' }), 'Running a command');
  assert.equal(activityVerb('desk_verify'), 'Testing');
  assert.equal(activityVerb('desk_publish'), 'Opening a pull request');
  assert.equal(activityVerb('Agent', { description: 'a side task' }), 'Asking another agent');
  assert.equal(activityVerb('local_shell', { command: 'ls' }), 'Running a command');
  assert.equal(activityVerb('apply_patch'), 'Writing');
  assert.equal(activityVerb('shell', { command: 'pytest -q' }), 'Testing');
  assert.equal(activityVerb('read_file'), 'Reading');
  assert.equal(activityVerb('write_file'), 'Writing');
  assert.equal(activityVerb('mcp__rex_desk__desk_browser'), 'Checking the screen');
  assert.equal(activityVerb('mcp__weird__do_thing'), 'Running a command');
  assert.ok(ACTIVITY_VERBS.includes(activityVerb('Bash', { command: 'echo testing the waters' })));
  assert.equal(activityVerb('Bash', { command: 'echo testing the waters' }), 'Running a command');
});

test('a turn sets the live line from its tool events and clears it at the end', async () => {
  const { store, desk, seen } = setup([
    { kind: 'agent-text-partial', data: { text: 'let me look' } },
    { kind: 'agent-tool', data: { id: '1', tool: 'Read', input: { file_path: 'a.js' } } },
    { kind: 'agent-tool', data: { id: '2', tool: 'Bash', input: { command: 'npm test' } } },
    { kind: 'agent-tool', data: { id: '3', tool: 'Grep', input: {}, parent: 'sub' } },
  ]);
  const rex = await desk.startMain({ prompt: 'hi' });
  await waitFor(() => store.get('run', rex.id).state === 'finished', 'the turn to finish');
  assert.deepEqual(seen.filter(v => v), ['Thinking', 'Reading', 'Testing']);
  assert.equal(desk.activityOf(rex.id), null);
  assert.equal(store.get('run', rex.id).activity, undefined);
  assert.equal(seen.at(-1), '', 'the last activity signal is the clear');
  await desk.shutdown?.(); store.close();
});

test('the one read gives the verb and how long it has run, and nothing once the run ended', () => {
  const { store, desk } = setup();
  store.put('run', 'r1', { id: 'r1', role: 'specialist', state: 'running' });
  desk.setActivity('r1', 'Testing'); desk.activity.get('r1').at = new Date(Date.now() - 125000).toISOString();
  const live = desk.activityOf('r1');
  assert.equal(live.verb, 'Testing');
  assert.ok(live.seconds >= 120 && live.seconds <= 130, 'about two minutes');
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'finished' });
  assert.equal(desk.activityOf('r1'), null);
  store.close();
});

test('an AI that sends no tool and no partial text gets no activity line', async () => {
  const { store, desk, seen } = setup([]);
  const rex = await desk.startMain({ prompt: 'hi' });
  await waitFor(() => store.get('run', rex.id).state === 'finished', 'finish');
  assert.deepEqual(seen.filter(v => v), [], 'nothing was ever shown');
  assert.equal(desk.activityOf(rex.id), null);
  await desk.shutdown?.(); store.close();
});

test('a hidden turn (the quiet memory tidy) sets no activity', () => {
  const { store, desk } = setup();
  store.put('run', 'r1', { id: 'r1', role: 'specialist', state: 'running', memoryNudge: true });
  desk.setActivity('r1', 'Reading');
  assert.equal(desk.activityOf('r1'), null);
  store.put('run', 'r2', { id: 'r2', role: 'specialist', state: 'running' });
  desk.setActivity('r2', 'Reading');
  assert.equal(desk.activityOf('r2').verb, 'Reading');
  desk.clearActivity('r2');
  assert.equal(desk.activityOf('r2'), null);
  store.close();
});

test('the live line moves as each step starts: thinking, then the tool being written, then thinking again once it returns', async () => {
  const { store, desk, seen } = setup([
    { kind: 'agent-step', data: {} },
    { kind: 'agent-step', data: { tool: 'Write' } },
    { kind: 'agent-step', data: {} },
    { kind: 'agent-step', data: { tool: 'mcp__rex_desk__desk_verify' } },
  ]);
  const rex = await desk.startMain({ prompt: 'hi' });
  await waitFor(() => store.get('run', rex.id).state === 'finished', 'the turn to finish');
  assert.deepEqual(seen.filter(v => v), ['Thinking', 'Writing', 'Thinking', 'Testing']);
  assert.equal(store.events(rex.id, { limit: 50 }).some(event => event.kind === 'agent-step'), false, 'a step start is a live signal, not a chat line');
  await desk.shutdown?.(); store.close();
});

test('the live line reaches the pages and the copy for other computers without saving the run on every step', async () => {
  const steps = [];
  for (const tool of ['Read', 'Read', 'Read', 'Edit', 'Edit', 'Bash']) steps.push({ kind: 'agent-step', data: {} }, { kind: 'agent-step', data: { tool } }, { kind: 'agent-tool', data: { tool, input: {} } }, { kind: 'agent-step', data: {} });
  const { store, desk, seen } = setup(steps);
  let writes = 0, pinged = 0, shownMidTurn = null; const put = store.put.bind(store);
  store.put = (kind, ...rest) => { if (kind === 'run') writes += 1; return put(kind, ...rest); };
  store.on('change', event => { if (event.kind === 'activity') { pinged += 1; shownMidTurn ||= desk.snapshot().runs.find(run => run.id === event.id)?.activity?.verb; } });
  const rex = await desk.startMain({ prompt: 'hi' });
  await waitFor(() => store.get('run', rex.id).state === 'finished', 'the turn to finish');
  assert.ok(seen.filter(v => v).length >= 12, 'every step still shows live');
  assert.ok(pinged >= 12, 'every step tells the open pages');
  assert.equal(shownMidTurn, 'Thinking', 'the page reads the live step from the desk state');
  assert.ok(writes < 10, `a turn of 24 steps saved the run ${writes} times`);
  assert.equal(desk.snapshot().runs.find(run => run.id === rex.id).activity, undefined, 'nothing is left once the turn ends');
  await desk.shutdown?.(); store.close();
});

test('a line the agent wrote holds for a few steps or minutes, then the step itself shows', () => {
  const { store, desk } = setup(), says = () => plainLine(desk.liveStatus('r1').says), call = file => desk.setActivity('r1', 'Writing', 'Edit', { call: { tool: 'Edit', input: { file_path: file } } });
  store.put('run', 'r1', { id: 'r1', role: 'specialist', state: 'running' }); desk.live.set('r1', {});
  desk.heardLine('r1', 'I read the plan first.');
  for (let step = 1; step <= 5; step++) { call(`${step}.js`); assert.equal(says(), 'I read the plan first.', `step ${step}`); }
  call('6.js'); assert.equal(says(), 'Changes 6.js');
  desk.heardLine('r1', 'Now the names.'); call('7.js'); assert.equal(says(), 'Now the names.', 'a new line counts from the start');
  desk.activity.get('r1').saidAt -= 4 * 60000; call('8.js'); assert.equal(says(), 'Changes 8.js');
  desk.live.delete('r1'); store.close();
});

test('the sentence of a turn: the short line holds through its steps, a longer answer ends it, and it goes with the turn', async () => {
  const { store, desk } = setup([
    { kind: 'agent-step', data: {} },
    { kind: 'agent-tool', data: { tool: 'Read', input: { file_path: 'src/desk.js' } } },
    { kind: 'agent-step', data: {} },
    { kind: 'agent-tool', data: { tool: 'create_task', server: 'orbit', input: {} } },
    { kind: 'agent-text', data: { text: 'Making six names fit on one desk.' } },
    { kind: 'agent-tool', data: { tool: 'Edit', input: { file_path: 'src/names.js' } } },
    { kind: 'agent-tool', data: { tool: 'result', failed: true, text: 'old_string not found' } },
    { kind: 'agent-step', data: { tool: 'Bash' } },
    { kind: 'agent-text-partial', data: { text: 'All six names fit now. ' } },
    { kind: 'agent-text-partial', data: { text: `All six names fit now. ${'I checked it with long names, two of them and none at all. '.repeat(2)}` } },
    { kind: 'agent-step', data: { tool: 'Write' } },
  ]);
  store.put('task', 't1', { id: 't1', source: 'local', local: true, title: 'New sidebar', status: 'in_progress', chatWork: { agentId: 'main', at: new Date().toISOString() } });
  const lines = [];
  store.on('change', event => { if (event.kind === 'activity') { const line = desk.doing(event.id); if (line && line !== lines.at(-1)) lines.push(line); } });
  const rex = await desk.startMain({ prompt: 'hi' });
  await waitFor(() => store.get('run', rex.id).state === 'finished', 'the turn to finish');
  assert.deepEqual(lines.slice(0, 6), ['New sidebar', 'Reads desk.js', 'Uses Orbit', 'Making six names fit on one desk.', 'New sidebar', 'Writes a file']);
  assert.equal(desk.doing(rex.id), '', 'nothing is left once the turn ended');
  await desk.shutdown?.(); store.close();
});
