import { source } from './ui-source.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from '../public/i18n.js';
import { renderTrack, playbookView } from '../ui/src/parts/playbook.ts';

useLanguage('en', {});
const read = file => source(file);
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
  assert.match(html, /pbp-chip" data-open="task" data-id="local:1"[^>]*><span class="pbp-chip-t">#L1 Fix the login<\/span><\/button>/, 'a live task on Build is a chip');
  assert.doesNotMatch(html, /class="pbp-track"/, 'the cards list the steps, so there is no extra track row on top');
  assert.doesNotMatch(html, /Old one/, 'a done task is not shown on the step');
  assert.match(html, /data-pb-act="edit"/);
  assert.doesNotMatch(html, /No tasks on this step/, 'empty steps are quiet, not a repeated line on every card');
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
  assert.match(html, /data-pb-field="owner"[^>]*value="Reviewer"/, 'a role owner shows in words, not as a raw key');
  assert.match(html, /<option value="You">/); assert.doesNotMatch(html, /value="(you|agent|reviewer)"/);
});

test('Round 2 sits outside the shortened chip title, so a long title never hides it', () => {
  const ctx = { esc, ui: { snap: { tasks: [{ id: 'local:3', title: 'A very long task title that will not fit on one chip at all', projectSlug: 'shop', status: 'todo', step: 'build', stepRound: 2 }], specialists: [] } } };
  const html = playbookView(ctx, 'shop', { slug: 'shop', steps: track.steps }, '');
  assert.match(html, /<span class="pbp-chip-t">A very long[^<]*<\/span><span class="pbp-chip-r">Round 2<\/span>/);
  assert.match(read('playbook.css'), /\.pbp-chip-r\{flex:none/);
});

test('the Playbook page fills the main pane and never runs past a 390 px phone', () => {
  const css = read('playbook.css');
  assert.match(css, /\.page\.pbp\{max-width:none;margin:0/, 'full width like the other pages, not a centred column');
  assert.match(css, /\.pbp-cards\{[^}]*grid-template-columns:minmax\(0,1fr\)/, 'a long chip cannot widen the cards');
  assert.match(css, /\.pbp-hint-x\{[^}]*white-space:nowrap/, '"Got it" never wraps');
  assert.match(css, /@media \(max-width:560px\)\{[^\n]*\.pbe-op\{width:40px;height:40px/, 'phone buttons are at least 40 px');
});

test('in Khmer, unchanged default step names and done-when lines are translated, typed text stays as typed', () => {
  useLanguage('km', JSON.parse(read('i18n/km.json')));
  try {
    const steps = [...track.steps, { id: 'mine', name: 'Ask Sok', owner: 'Dev', doneWhen: 'Sok says yes' }];
    const ctx = { esc, ui: { snap: { tasks: [], specialists: [] } } };
    const html = playbookView(ctx, 'shop', { slug: 'shop', steps }, '');
    assert.doesNotMatch(html, />Build<|the tests pass|the reviewer approves/, 'defaults are not left in English');
    assert.match(html, />Ask Sok</); assert.match(html, /Sok says yes/); assert.match(html, /pbp-card-owner">Dev</);
    assert.doesNotMatch(renderTrack(track, { stepId: 'build' }, esc), />Build</, 'the track shows the translated name too');
  } finally { useLanguage('en', {}); }
});

test('the stylesheet is calm and respects reduced motion, and the page is wired up', () => {
  const css = read('playbook.css');
  assert.match(css, /prefers-reduced-motion:reduce\)\{[\s\S]*animation:none/);
  assert.match(css, /\.pbt-steps\{[^}]*overflow-x:auto/, 'the track scrolls sideways on a narrow pane');
  // A mask that fades a clipped step row's edges is allowed; a gradient anyone can see as a colour is not.
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?:-webkit-)?mask-image:[^;}]*/g, ''), /linear-gradient|radial-gradient/i, 'no gradients');
  assert.match(readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8'), /href="\/playbook\.css"/);
  assert.match(read('../src/server.js'), /'\/playbook\.css': 'playbook\.css'/);
  assert.match(readFileSync(new URL('../ui/src/features/pages/classic.tsx', import.meta.url), 'utf8'), /wirePlaybook\(live\)/);
});

test('the Experimental page has no Playbook tab, and the example team sits on the real Playbook page', () => {
  const exp = read('chat-exp.js');
  assert.doesNotMatch(exp, /data-exp-tab|playbookPanel|USE_PROMPT/, 'no Playbook tab or copy on the Experimental page');
  const ctx = { esc, ui: { snap: { tasks: [] } } };
  const html = playbookView(ctx, 'shop', { source: 'default', steps: track.steps }, '');
  assert.match(html, /pbp-example/); assert.match(html, /data-pb-act="use"/); assert.match(html, /Set up a team like this/);
  const busy = playbookView({ esc, ui: { snap: { tasks: [{ id: 't', title: 'x', projectSlug: 'shop', status: 'in_progress', step: 'build' }] } } }, 'shop', { source: 'saved', steps: track.steps }, '');
  assert.doesNotMatch(busy, /pbp-example/, 'the example shows only while the playbook has no live task');
});
