import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk, activityVerb, ACTIVITY_VERBS } from '../src/coordinator.js';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const waitFor = async (check, what = 'it') => { for (let i = 0; i < 400; i++) { if (check()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error(`timed out waiting for ${what}`); };

// A runner that plays a fixed list of events, like one AI's turn, through the same event callback the real runners use.
function setup(script = []) {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop' }));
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
  // Claude Code tool names.
  assert.equal(activityVerb('Read'), 'Reading');
  assert.equal(activityVerb('Edit'), 'Writing');
  assert.equal(activityVerb('Bash', { command: 'npm test' }), 'Testing');
  assert.equal(activityVerb('Bash', { command: 'node server.js' }), 'Running a command');
  assert.equal(activityVerb('desk_verify'), 'Testing');
  assert.equal(activityVerb('desk_publish'), 'Opening a pull request');
  assert.equal(activityVerb('Agent', { description: 'a side task' }), 'Asking another agent');
  // Codex / local shell + patch tools.
  assert.equal(activityVerb('local_shell', { command: 'ls' }), 'Running a command');
  assert.equal(activityVerb('apply_patch'), 'Writing');
  assert.equal(activityVerb('shell', { command: 'pytest -q' }), 'Testing');
  // Gemini-normalised names.
  assert.equal(activityVerb('read_file'), 'Reading');
  assert.equal(activityVerb('write_file'), 'Writing');
  // MCP-prefixed and unknown.
  assert.equal(activityVerb('mcp__rex_desk__desk_browser'), 'Checking the screen');
  assert.equal(activityVerb('mcp__weird__do_thing'), 'Running a command');
  // Every verb it returns is in the fixed list; loose text never becomes Testing.
  assert.ok(ACTIVITY_VERBS.includes(activityVerb('Bash', { command: 'echo testing the waters' })));
  assert.equal(activityVerb('Bash', { command: 'echo testing the waters' }), 'Running a command');
});

test('a turn sets the live line from its tool events and clears it at the end', async () => {
  const { store, desk, seen } = setup([
    { kind: 'agent-text-partial', data: { text: 'let me look' } }, // Thinking
    { kind: 'agent-tool', data: { id: '1', tool: 'Read', input: { file_path: 'a.js' } } }, // Reading
    { kind: 'agent-tool', data: { id: '2', tool: 'Bash', input: { command: 'npm test' } } }, // Testing
    { kind: 'agent-tool', data: { id: '3', tool: 'Grep', input: {}, parent: 'sub' } }, // sub-agent: ignored
  ]);
  const rex = await desk.startMain({ prompt: 'hi' });
  await waitFor(() => store.get('run', rex.id).state === 'finished', 'the turn to finish');
  // The line followed the tools, and a sub-agent's own tool never changed it.
  assert.deepEqual(seen.filter(v => v), ['Thinking', 'Reading', 'Testing']);
  // Cleared at the end: a finished agent shows nothing.
  assert.equal(desk.activityOf(rex.id), null);
  assert.equal(store.get('run', rex.id).activity, undefined);
  assert.equal(seen.at(-1), '', 'the last activity signal is the clear');
  await desk.shutdown?.(); store.close();
});

test('the one read gives the verb and how long it has run, and nothing once the run ended', () => {
  const { store, desk } = setup();
  // A card opened mid-turn reads the current line straight off the run.
  store.put('run', 'r1', { id: 'r1', role: 'specialist', state: 'running', activity: { verb: 'Testing', at: new Date(Date.now() - 125000).toISOString() } });
  const live = desk.activityOf('r1');
  assert.equal(live.verb, 'Testing');
  assert.ok(live.seconds >= 120 && live.seconds <= 130, 'about two minutes');
  // A finished run shows nothing even if a stale line is left on the record.
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'finished' });
  assert.equal(desk.activityOf('r1'), null);
  store.close();
});

test('an AI that sends no tool and no partial text gets no activity line', async () => {
  const { store, desk, seen } = setup([]); // the runner still sends only the final agent-text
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
  assert.equal(store.get('run', 'r1').activity, undefined);
  // A normal run does get it, and clearing removes it.
  store.put('run', 'r2', { id: 'r2', role: 'specialist', state: 'running' });
  desk.setActivity('r2', 'Reading');
  assert.equal(store.get('run', 'r2').activity.verb, 'Reading');
  desk.clearActivity('r2');
  assert.equal(store.get('run', 'r2').activity, undefined);
  store.close();
});
