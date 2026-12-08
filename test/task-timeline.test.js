import { source } from './ui-source.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from '../public/i18n.js';
import { taskTrack, renderTrack, centerTrack, timelineEvents } from '../ui/src/parts/playbook.ts';

useLanguage('en', {});
const read = file => source(file);
const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const steps = [
  { id: 'plan', name: 'Plan', owner: 'agent', doneWhen: 'the plan is agreed' },
  { id: 'build', name: 'Build', owner: 'agent', doneWhen: 'the tests pass' },
  { id: 'review', name: 'Review', owner: 'reviewer', doneWhen: 'the reviewer approves' },
  { id: 'ok', name: 'Your OK', owner: 'you', doneWhen: 'you approve' },
];
const book = { slug: 'shop', source: 'default', steps };
const localTask = extra => ({ id: 'local:1', taskNumber: 'L1', title: 'Fix the login', status: 'in_progress', projectSlug: 'shop', ...extra });
const track = (task, playbook = book) => taskTrack({ esc, ui: { taskPlaybook: playbook } }, task);

test('a task page shows the one timeline: full step names, the current step and its plain done-when, never an id', () => {
  const html = track(localTask({ step: 'build', stepRound: 1 }));
  assert.match(html, /tp-track/, 'the timeline section is on the page');
  assert.match(html, /Plan/); assert.match(html, /Build/); assert.match(html, /Your OK/);
  assert.match(html, /pbt-step current" aria-current="step".*Build/s, 'Build is the current step');
  assert.match(html, /tp-track-next.*the tests pass/s, "the current step's done-when guides what happens next");
  assert.doesNotMatch(html, /\bbuild\b(?![ -])/, 'the raw step id is never shown');
});

test('a task sent back shows Round 2 on the current step', () => {
  assert.match(track(localTask({ step: 'build', stepRound: 2 })), /pbt-round">Round 2</);
});

test('a Your OK step marks the person as the owner', () => {
  assert.match(track(localTask({ step: 'ok', stepRound: 1 })), /pbt-av you"[^>]*>Y</);
});

test('a task not on a step shows a quiet line, never a false "Working" on the card', () => {
  const html = track(localTask({ status: 'todo', step: '' }));
  assert.match(html, /tp-track/, 'the steps still show as a quiet overview');
  assert.match(html, /Not on a step yet\./);
  assert.doesNotMatch(html, /aria-current/, 'nothing is highlighted');
  assert.doesNotMatch(html, /Working/, 'a not-started task is not called working');
});

test('a finished task says so and highlights no step', () => {
  const html = track(localTask({ status: 'done', step: 'ok' }));
  assert.match(html, /This task is finished\./);
  assert.doesNotMatch(html, /aria-current/);
  assert.equal((html.match(/pbt-step done" data-done="1"/g) || []).length, steps.length, 'every step is checked');
});

test('the island track marks one clear current step, checks the done ones, and draws no empty dots when the step is unknown', () => {
  const known = renderTrack(book, { stepId: 'review' }, esc);
  assert.match(known, /pbt-step current" aria-current="step"[^<]*<span class="pbt-dot"[^>]*><\/span><span class="pbt-name">Review/, 'the current step is marked');
  assert.match(known, /pbt-step done" data-done="1"/, 'steps behind the current one are checked as done');
  assert.equal((known.match(/pbt-step /g) || []).length, steps.length, 'a known track draws every step');

  const unknown = renderTrack(book, {}, esc);
  assert.match(unknown, /pbt-working">Working/, 'it says Working in plain words');
  assert.doesNotMatch(unknown, /pbt-step /, 'and draws no step dots at all');

  const overview = renderTrack(book, { definition: true }, esc);
  assert.equal((overview.match(/pbt-step /g) || []).length, steps.length);
  assert.doesNotMatch(overview, /aria-current|pbt-working/, 'the overview highlights nothing and shows no Working label');
});

test('a task whose playbook is missing or stale still shows the Progress section with a quiet line, never nothing', () => {
  for (const playbook of [null, { slug: 'other', source: 'default', steps }, { slug: 'shop', source: 'default', steps: [] }]) {
    const html = track(localTask({ step: 'build' }), playbook);
    assert.match(html, /tp-track/); assert.doesNotMatch(html, /pbt-step /, 'a stale track is never drawn');
    assert.match(html, /No steps yet\. It fills in as agents work on this task\./);
  }
});

test('a project with no saved track shows the default track on its tasks', () => {
  const html = track(localTask({ step: '' }), { slug: 'shop', source: 'default', steps });
  assert.equal((html.match(/pbt-step /g) || []).length, steps.length);
});

test('a team handoff linked to the task adds events, and an unlinked one does not', () => {
  const task = localTask({ id: 'local:1' });
  const handoff = { deskTaskId: 'local:1', workerName: 'Ana', managerName: 'Max', state: 'done', createdAt: '2026-11-30T01:00:00Z', startedAt: '2026-11-30T01:05:00Z', endedAt: '2026-11-30T02:00:00Z', limitAt: '2026-11-30T01:30:00Z', limitResumeAt: '2026-11-30T01:40:00Z' };
  const other = { deskTaskId: 'local:2', workerName: 'Bo', createdAt: '2026-11-30T01:00:00Z' };
  const events = timelineEvents(task, [handoff, other], Date.parse('2026-11-30T03:00:00Z')).map(event => event.text);
  assert.deepEqual(events, ['Handed to Ana by Max', 'Ana started', 'Ana stopped on a usage limit', 'Ana reported done']);
  const html = taskTrack({ esc, ui: { taskPlaybook: book, snap: { teamTasks: [handoff, other] } } }, task);
  assert.match(html, /Handed to Ana by Max/); assert.doesNotMatch(html, /Bo/); assert.doesNotMatch(html, /No steps yet/);
  assert.match(html, /data-open="project" data-id="shop"[^>]*>Edit steps</, 'Edit steps opens the project Playbook page');
});

test('the Playbooks page (every playbook) has its own entry in the rail and the phone More sheet, and Edit steps opens its Playbook tab', () => {
  const chat = read('chat.js');
  assert.match(chat, /onClick=\{\(\) => open\('playbooks'\)\}/, 'the rail tool opens the list of every playbook (L199)');
  assert.match(chat, /data-open="playbooks" data-id=""/, 'and the phone More sheet');
  assert.match(readFileSync(new URL('../ui/src/features/pages/classic.tsx', import.meta.url), 'utf8'), /target\.dataset\.projectTabOpen/, 'Edit steps opens its Playbook tab');
});

test('both task stages render the timeline, and the page loads and centers it', () => {
  const page = readFileSync(new URL('../ui/src/components/tasks/task.tsx', import.meta.url), 'utf8');
  assert.match(page, /import \{ taskTrack, centerTrack \} from '[./]*public\/chat-playbook\.js'/);
  assert.match(page, /<Track snap=\{snap\} task=\{task\} book=\{book\} part="steps" \/>/, 'the Rex Desk task page has the island track on top');
  assert.match(page, /<summary>\{t\('History'\)\}<\/summary><Track snap=\{snap\} task=\{task\} book=\{book\} part="events" \/>/, 'and only the events under History, so the track shows once');
  assert.equal((page.match(/<Track snap=\{snap\} task=\{task\} book=\{book\} \/>/g) || []).length, 1, 'the tracker-task page shows the whole section');
  assert.match(page, /api<Playbook>\(`\/playbook\?project=/, 'the task page loads its project playbook');
  assert.match(page, /useEffect\(\(\) => \{ if \(box\.current\) centerTrack\(box\.current[^)]*\); \}, \[html\]\);/, 'the current step is centered on the task page too');
  assert.match(read('playbook.css'), /\.tp-track \.pbt\{border:1px solid var\(--line\)/, 'the card timeline is boxed in the native style');
});

test('centering the current step scrolls only the step row, never the page, and the island edge fade applies at every width', () => {
  const source = read('chat-playbook.js');
  assert.doesNotMatch(source, /\.scrollIntoView\(/, 'a refresh never moves the page');
  const marks = [], steps = { classList: { add: name => marks.push(name) }, scrollWidth: 600, clientWidth: 300, scrollLeft: 40, getBoundingClientRect: () => ({ left: 10 }) };
  const current = { closest: () => steps, getBoundingClientRect: () => ({ left: 310, width: 80 }) };
  centerTrack({ querySelectorAll: () => [current] });
  assert.equal(steps.scrollLeft, 230, 'the current step lands in the middle of the row');
  assert.deepEqual(marks, ['clipped'], 'a row that does not fit is marked for the edge fade');
  assert.match(read('playbook.css'), /\.tp-track \.pbt-steps\.clipped\{-webkit-mask-image:/, 'and the task page fades it');
  assert.match(read('chat.css'), /^\.island \.isl-prog-full \.pbt-steps\{-webkit-mask-image:/m, 'the fade is not limited to phones');
});

test('in Khmer the default step names and the status lines are translated', () => {
  useLanguage('km', JSON.parse(read('i18n/km.json')));
  try {
    assert.doesNotMatch(track(localTask({ status: 'todo', step: '' })), /Not on a step yet\.|>Build</, 'the quiet line and default names are translated');
    assert.doesNotMatch(track(localTask({ step: 'build' })), />Build<|the tests pass/, 'a current step and its done-when are translated');
  } finally { useLanguage('en', {}); }
});

test('on a Rex Desk task page the track shows once on top, and History holds only the events', () => {
  const task = localTask({ step: 'build', stepRound: 1 }), ctx = { esc, ui: { taskPlaybook: book } };
  const top = taskTrack(ctx, task, 'steps'), history = taskTrack(ctx, task, 'events');
  assert.match(top, /pbt-step current/); assert.match(top, /the tests pass/); assert.match(top, /Edit steps/);
  assert.doesNotMatch(top, /tp-events/, 'no events on top');
  assert.match(history, /No steps yet\. It fills in/); assert.doesNotMatch(history, /pbt-|Progress|Edit steps/, 'no second track');
  assert.equal(taskTrack({ esc, ui: { taskPlaybook: null } }, task, 'steps'), '', 'nothing to draw without a playbook');
});
