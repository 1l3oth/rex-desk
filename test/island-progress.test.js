import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk, ACTIVITY_VERBS } from '../src/coordinator.js';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const now = () => new Date().toISOString();
function setup() {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop', dependencies: { react: '1' } }));
  const store = new Store(temporary('local')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  desk.memory.scan({ roots: [projects] });
  return { desk, store };
}

test('progress() lists one entry per task an agent works now, with its track, step, round and activity', async () => {
  const { desk, store } = setup();
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps;
  const task = await desk.localTasks.create({ title: 'Fix login', project: 'shop' });
  desk.localTasks.moveStep(task.id, steps[2].id, { steps }); // Build
  store.put('task', task.id, { ...store.get('task', task.id), chatWork: { agentId: dev.id, at: now(), pickedAt: now() } });
  const run = 'worker-1';
  store.put('run', run, { id: run, role: 'worker', taskId: task.id, specialistId: dev.id, state: 'running', activity: { verb: 'Testing', at: now() } });

  const prog = desk.progress();
  assert.equal(prog.length, 1);
  assert.equal(prog[0].taskId, task.id);
  assert.equal(prog[0].stepId, steps[2].id);
  assert.equal(prog[0].agentId, dev.id);
  assert.equal(prog[0].activity.verb, 'Testing');
  assert.equal(prog[0].playbook.steps.length, steps.length, 'it carries the whole track for the one component');

  // Honest: a task on no tracked step still shows one clear current step, worked out from the agent's role on the playbook
  // (the first step this agent owns, else the first step), so the island never shows a row of empty dots.
  store.put('task', task.id, { ...store.get('task', task.id), step: '' });
  assert.equal(desk.progress()[0].stepId, steps[0].id, 'an untracked step falls back to the first step the agent owns');

  // The switch off hides all progress.
  store.saveConfig({ ...store.publicConfig(), showTaskProgress: false });
  assert.deepEqual(desk.progress(), []);

  // A finished run shows nothing.
  store.saveConfig({ ...store.publicConfig(), showTaskProgress: true });
  store.put('run', run, { ...store.get('run', run), state: 'finished' });
  assert.deepEqual(desk.progress(), []);
});

test('progress() shows the team task an agent is really on now, not its chat session stale current task', async () => {
  const { desk, store } = setup();
  const manager = desk.specialists.create({ name: 'Manager', projectSlug: 'shop' });
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const steps = desk.memory.playbook('shop').steps;
  // The agent's chat still points at an old task (its stale "current task").
  const old = await desk.localTasks.create({ title: 'Old workflow task', project: 'shop' });
  store.put('task', old.id, { ...store.get('task', old.id), chatWork: { agentId: dev.id, at: now(), pickedAt: now() } });
  const run = 'dev-run';
  store.put('run', run, { id: run, role: 'specialist', specialistId: dev.id, state: 'running', activity: { verb: 'Running a command', at: now() } });

  // A desk_team_task handoff linked to a real Rex Desk task: the island must show THAT task and its step.
  const real = await desk.localTasks.create({ title: 'Island hotfix', project: 'shop' });
  desk.localTasks.moveStep(real.id, steps[2].id, { steps });
  store.put('team-task', 'tt-1', { id: 'tt-1', managerId: manager.id, workerId: dev.id, workerName: 'Dev', title: '#9 Island hotfix', deskTaskId: real.id, state: 'working', runId: run, startedAt: now(), createdAt: now() });
  let prog = desk.progress();
  assert.equal(prog.length, 1, 'one entry for the one working agent, not both tasks');
  assert.equal(prog[0].taskId, real.id, 'the team task wins over the chat stale current task');
  assert.equal(prog[0].stepId, steps[2].id, 'with the real task step');

  // A bare handoff (no linked Rex Desk task): show its title, working, and no track (no empty dots).
  store.put('team-task', 'tt-1', { ...store.get('team-task', 'tt-1'), deskTaskId: '' });
  prog = desk.progress();
  assert.equal(prog.length, 1);
  assert.equal(prog[0].title, '#9 Island hotfix', 'the handoff title is shown');
  assert.equal(prog[0].stepId, '', 'a bare handoff is on no step');
  assert.equal(prog[0].playbook.steps.length, 0, 'and carries no track, so the island shows a plain Working with no dots');
});

test('progress() leaves out a queued run: the island shows only work that has really started', async () => {
  const { desk, store } = setup();
  const dev = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' });
  const task = await desk.localTasks.create({ title: 'Fix login', project: 'shop' });
  store.put('task', task.id, { ...store.get('task', task.id), chatWork: { agentId: dev.id, at: now(), pickedAt: now() } });
  store.put('run', 'worker-q', { id: 'worker-q', role: 'worker', taskId: task.id, specialistId: dev.id, state: 'queued' });
  assert.deepEqual(desk.progress(), [], 'a queued run has not started, so it is not shown as working');
  store.put('run', 'worker-q', { ...store.get('run', 'worker-q'), state: 'running' });
  assert.equal(desk.progress().length, 1, 'once it runs it shows');
});

test('the island reuses the one track in its pill and card, and opens that agent chat', () => {
  const island = readFileSync(new URL('../public/chat-island.js', import.meta.url), 'utf8');
  assert.match(island, /import \{ renderTrack \} from '\/chat-playbook\.js'/, 'reuses the one track component');
  assert.match(island, /function progPill\(ctx, prog\)/);
  assert.match(island, /function progCard\(ctx, prog\)/);
  assert.match(island, /data-prog-open="\$\{esc\(entry\.agentId \|\| ''\)\}"/, 'Open chat names the agent');
  assert.match(island, /ctx\.openChatFor\(agentId\)/, 'clicking it opens that agent own chat, not the raw run');
  assert.match(island, /if \(prog\.length\) \{ state\.shownId = ''; return state\.open \? progCard\(ctx, prog\) : progPill\(ctx, prog\); \}/, 'asks win, then progress');
});

test('every live activity verb has a Khmer translation, so the activity line is never half English', () => {
  const km = JSON.parse(readFileSync(new URL('../public/i18n/km.json', import.meta.url), 'utf8'));
  for (const verb of ACTIVITY_VERBS) assert.ok(km[verb] && km[verb] !== verb, `missing Khmer for activity verb "${verb}"`);
});

test('the read-aloud speaker stays on the progress pill and card when reading aloud is on', () => {
  const island = readFileSync(new URL('../public/chat-island.js', import.meta.url), 'utf8');
  assert.match(island, /isl-prog-pill">\$\{avatar\}<div class="isl-prog-mini">\$\{track\}<\/div>\$\{more\}\$\{speaker\(ctx\)\}/, 'the speaker is on the progress pill');
  assert.match(island, /const voice = speaker\(ctx\);\s*\n\s*return `<div class="isl-body isl-prog">\$\{rows\}\$\{voice \? `<div class="isl-prog-voice">\$\{voice\}<\/div>` : ''\}/, 'and on the progress card');
  assert.match(island, /if \(!list\.length\) \{ state\.change = ''; if \(!state\.userOpen\) state\.open = false; \}/, 'an ask that ends folds the island unless the person opened it');
});
