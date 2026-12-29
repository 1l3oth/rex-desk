import { source } from './ui-source.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from '../public/i18n.js';
import { taskTrackView, timelineEvents } from '../ui/src/lib/playbook.ts';
import { renderTrack } from './playbook-view.js';

useLanguage('en', {});
const read = file => source(file);
const steps = [
  { id: 'plan', name: 'Plan', owner: 'agent', doneWhen: 'the plan is agreed' },
  { id: 'build', name: 'Build', owner: 'agent', doneWhen: 'the tests pass' },
  { id: 'review', name: 'Review', owner: 'reviewer', doneWhen: 'the reviewer approves' },
  { id: 'ok', name: 'Your OK', owner: 'you', doneWhen: 'you approve' },
];
const book = { slug: 'shop', source: 'default', steps };
const localTask = extra => ({ id: 'local:1', taskNumber: 'L1', title: 'Fix the login', status: 'in_progress', projectSlug: 'shop', ...extra });
const view = (task, playbook = book, team = []) => taskTrackView(task, playbook, team);
const phases = seen => seen.track.steps.map(step => step.phase);

test('a task on a step shows the full step names, the current step and its plain done-when', () => {
  const seen = view(localTask({ step: 'build', stepRound: 1 }));
  assert.deepEqual(seen.track.steps.map(step => step.name), ['Plan', 'Build', 'Review', 'Your OK']);
  assert.deepEqual(phases(seen), ['done', 'current', 'todo', 'todo']);
  assert.equal(seen.next.doneWhen, 'the tests pass');
});

test('a task sent back shows its round, and a Your OK step belongs to the person', () => {
  assert.equal(view(localTask({ step: 'build', stepRound: 2 })).track.steps[1].round, 2);
  assert.equal(view(localTask({ step: 'ok', stepRound: 1 })).track.steps[3].you, true);
});

test('a task not on a step highlights nothing and is never called working', () => {
  const seen = view(localTask({ status: 'todo', step: '' }));
  assert.equal(seen.quiet, 'Not on a step yet.');
  assert.deepEqual(phases(seen), ['todo', 'todo', 'todo', 'todo']);
  assert.equal(seen.track.working, '');
});

test('a finished task says so and checks every step', () => {
  const seen = view(localTask({ status: 'done', step: 'ok' }));
  assert.equal(seen.quiet, 'This task is finished.');
  assert.deepEqual(phases(seen), ['done', 'done', 'done', 'done']);
});

test('a missing, stale or empty playbook draws no steps', () => {
  for (const playbook of [null, { slug: 'other', source: 'default', steps }, { slug: 'shop', source: 'default', steps: [] }]) assert.equal(view(localTask({ step: 'build' }), playbook).track, null);
});

test('the island track marks one clear current step, checks the done ones, and draws no empty dots when the step is unknown', () => {
  const known = renderTrack(book, { stepId: 'review' });
  assert.match(known, /pbt-step current" aria-current="step"[^<]*<span class="pbt-dot"[^>]*><\/span><span class="pbt-name">Review/, 'the current step is marked');
  assert.match(known, /pbt-step done" data-done="1"/, 'steps behind the current one are checked as done');
  assert.equal((known.match(/pbt-step /g) || []).length, steps.length, 'a known track draws every step');

  const unknown = renderTrack(book, {});
  assert.match(unknown, /pbt-working">Working/, 'it says Working in plain words');
  assert.doesNotMatch(unknown, /pbt-step /, 'and draws no step dots at all');

  const overview = renderTrack(book, { definition: true });
  assert.equal((overview.match(/pbt-step /g) || []).length, steps.length);
  assert.doesNotMatch(overview, /aria-current|pbt-working/, 'the overview highlights nothing and shows no Working label');
});

test('a team handoff linked to the task adds events, and an unlinked one does not', () => {
  const task = localTask({ id: 'local:1' });
  const handoff = { deskTaskId: 'local:1', workerName: 'Ana', managerName: 'Max', state: 'done', createdAt: '2026-11-30T01:00:00Z', startedAt: '2026-11-30T01:05:00Z', endedAt: '2026-11-30T02:00:00Z', limitAt: '2026-11-30T01:30:00Z', limitResumeAt: '2026-11-30T01:40:00Z' };
  const other = { deskTaskId: 'local:2', workerName: 'Bo', createdAt: '2026-11-30T01:00:00Z' };
  const events = timelineEvents(task, [handoff, other], Date.parse('2026-11-30T03:00:00Z')).map(event => event.text);
  assert.deepEqual(events, ['Handed to Ana by Max', 'Ana started', 'Ana stopped on a usage limit', 'Ana reported done']);
  assert.deepEqual(view(task, book, [handoff, other]).events.map(event => event.text), events);
  assert.equal(view(task).editSlug, 'shop', 'its steps are edited on the project Playbook page');
});

test('the Playbooks page (every playbook) has its own entry in the rail and the phone More sheet, and Edit steps opens its Playbook tab', () => {
  const chat = read('chat.js');
  assert.match(chat, /\{ type: 'playbooks', name: t\('Playbooks'\)/, 'the tools have it');
  assert.match(chat, /onClick=\{\(\) => act\.open\(tool\.type\)\}/, 'and a press on it opens the list of every playbook (L199)');
  assert.match(chat, /open: \(type, id\) => latest\.current\.open\(type, id\)/);
  assert.match(readFileSync(new URL('../ui/src/components/more-sheet.tsx', import.meta.url), 'utf8'), /\[SVG\.tasks, t\('Playbooks'\), \(\) => nav\.open\?\.\('playbooks'\)\]/, 'and the phone More sheet');
  assert.match(readFileSync(new URL('../ui/src/components/tasks/task.tsx', import.meta.url), 'utf8'), /openProject\(/, 'Edit the steps opens its Playbook tab');
});

test('in Khmer the default step names and the status lines are translated', () => {
  useLanguage('km', JSON.parse(read('i18n/km.json')));
  try {
    const seen = view(localTask({ step: 'build' }));
    assert.notEqual(seen.track.steps[1].name, 'Build'); assert.notEqual(seen.next.doneWhen, 'the tests pass');
    assert.notEqual(view(localTask({ status: 'todo', step: '' })).quiet, 'Not on a step yet.');
  } finally { useLanguage('en', {}); }
});
