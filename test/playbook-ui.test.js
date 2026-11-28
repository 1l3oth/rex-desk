import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from '../public/i18n.js';
import { renderTrack, playbookView } from '../public/chat-playbook.js';

useLanguage('en', {});
const read = file => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const track = { steps: [
  { id: 'plan', name: 'Plan', owner: 'agent', doneWhen: 'the plan is agreed' },
  { id: 'build', name: 'Build', owner: 'agent', doneWhen: 'the tests pass' },
  { id: 'review', name: 'Review', owner: 'reviewer', doneWhen: 'the reviewer approves' },
  { id: 'ok', name: 'Your OK', owner: 'you', doneWhen: 'you approve' },
] };

test('the track shows full step names, a current highlight, done and to-do, and never an id', () => {
  const html = renderTrack(track, { stepId: 'build', round: 1 }, esc);
  assert.match(html, /Plan/); assert.match(html, /Build/); assert.match(html, /Your OK/);
  assert.match(html, /pbt-step done[^>]*>.*Plan/s, 'Plan is done');
  assert.match(html, /pbt-step current" aria-current="step".*Build/s, 'Build is current');
  assert.match(html, /pbt-step todo[^>]*>.*Review/s, 'Review is still to do');
  assert.doesNotMatch(html, /\bbuild\b(?![ -])/, 'the step id is not shown as text');
  assert.doesNotMatch(html, /Round/, 'round 1 shows no round mark');
});

test('round 2 is marked, the current owner is shown, and an unknown step reads as Working with no highlight', () => {
  const r2 = renderTrack(track, { stepId: 'build', round: 2 }, esc);
  assert.match(r2, /pbt-round">Round 2</);
  const ok = renderTrack(track, { stepId: 'ok', round: 1 }, esc);
  assert.match(ok, /pbt-av you"[^>]*>Y</, 'the person owns Your OK');
  const working = renderTrack(track, { stepId: '', activity: 'Running tests' }, esc);
  assert.match(working, /pbt unknown/); assert.match(working, /Working · Running tests/);
  assert.doesNotMatch(working, /aria-current/, 'nothing is highlighted when the step is unknown');
});

test('the Playbook page shows step cards with owners, live task chips, and an edit button', () => {
  const ctx = { esc, ui: { snap: { tasks: [
    { id: 'local:1', taskNumber: 'L1', title: 'Fix the login', projectSlug: 'shop', status: 'in_progress', step: 'build', stepRound: 1 },
    { id: 'local:2', taskNumber: 'L2', title: 'Old one', projectSlug: 'shop', status: 'done', step: 'build' },
  ], specialists: [] } } };
  const html = playbookView(ctx, 'shop', { slug: 'shop', source: 'default', steps: track.steps }, '');
  assert.match(html, /pbp-card-name">Build</);
  assert.match(html, /pbp-card-owner">Reviewer</, 'a role owner is shown in words');
  assert.match(html, /pbp-chip" data-open="task" data-id="local:1"[^>]*>#L1 Fix the login/, 'a live task on Build is a chip');
  assert.doesNotMatch(html, /Old one/, 'a done task is not shown on the step');
  assert.match(html, /data-pb-act="edit"/);
  assert.match(html, /No tasks on this step\./, 'empty steps say so');
});

test('the inline editor renders a row per step with name, owner and done-when, plus reorder and save', () => {
  const ctx = { esc, ui: { pbEdit: 'shop', pbDraft: track.steps, snap: { specialists: [{ id: 'a', name: 'Dev' }, { id: 'main', name: 'Rex' }] } } };
  const html = playbookView(ctx, 'shop', { slug: 'shop', steps: track.steps }, '');
  assert.match(html, /data-pb-form data-slug="shop"/);
  assert.match(html, /data-pb-field="name"[^>]*value="Plan"/);
  assert.match(html, /data-pb-field="owner"/); assert.match(html, /data-pb-field="doneWhen"/);
  assert.match(html, /data-pb-act="up"/); assert.match(html, /data-pb-act="down"/); assert.match(html, /data-pb-act="add"/);
  assert.match(html, /type="submit"/);
  assert.match(html, /<option value="Dev">/, 'agents are offered as owners');
});

test('the stylesheet is calm and respects reduced motion, and the page is wired up', () => {
  const css = read('playbook.css');
  assert.match(css, /prefers-reduced-motion:reduce\)\{[\s\S]*animation:none/);
  assert.match(css, /\.pbt-steps\{[^}]*overflow-x:auto/, 'the track scrolls sideways on a narrow pane');
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /linear-gradient|radial-gradient/i, 'no gradients');
  assert.match(read('chat.html'), /href="\/playbook\.css"/);
  assert.match(read('../src/server.js'), /'\/playbook\.css': 'playbook\.css'/);
  assert.match(read('chat.js'), /wirePlaybook\(ctx\)/);
});
