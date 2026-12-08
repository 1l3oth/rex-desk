import { source } from './ui-source.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from '../public/i18n.js';
import { trackView, stepText, ownerName } from '../ui/src/lib/playbook.ts';

useLanguage('en', {});
const read = file => source(file);
const view = readFileSync(new URL('../ui/src/components/playbook.tsx', import.meta.url), 'utf8').replace(/\r/g, '');
const track = { steps: [
  { id: 'plan', name: 'Plan', owner: 'agent', doneWhen: 'the plan is agreed' },
  { id: 'build', name: 'Build', owner: 'agent', doneWhen: 'the tests pass' },
  { id: 'review', name: 'Review', owner: 'reviewer', doneWhen: 'the reviewer approves' },
  { id: 'ok', name: 'Your OK', owner: 'you', doneWhen: 'you approve' },
] };
const phases = state => trackView(track, state).steps.map(step => `${step.name}:${step.phase}`);

test('the track shows full step names, a current highlight, done and to-do, and never an id', () => {
  assert.deepEqual(phases({ stepId: 'build', round: 1 }), ['Plan:done', 'Build:current', 'Review:todo', 'Your OK:todo']);
  assert.equal(trackView(track, { stepId: 'build', round: 1 }).steps[1].round, 0, 'round 1 shows no round mark');
  assert.match(view, /<span className="pbt-name">\{step\.name\}<\/span>/, 'the name is shown, never the id');
  assert.match(view, /aria-current=\{step\.phase === 'current' \? 'step' : undefined\}/);
});

test('round 2 is marked, the current owner is shown, and an unknown step reads as Working with no highlight', () => {
  assert.equal(trackView(track, { stepId: 'build', round: 2 }).steps[1].round, 2);
  assert.match(view, /<span className="pbt-round">\{t`Round \$\{step\.round\}`\}<\/span>/);
  const ok = trackView(track, { stepId: 'ok', round: 1 }).steps[3];
  assert.equal(ok.owner, 'You'); assert.equal(ok.you, true, 'the person owns Your OK');
  const working = trackView(track, { stepId: '', activity: 'Running tests' });
  assert.equal(working.known, false); assert.equal(working.working, 'Working · Running tests'); assert.deepEqual(working.steps, [], 'nothing is highlighted when the step is unknown');
});

test('the Playbook page shows step cards with owners, live task chips, and an edit button', () => {
  assert.match(view, /<span className="pbp-card-name">\{tr\(step\.name\)\}<\/span><span className="pbp-card-owner">\{ownerName\(step\.owner\)\}<\/span>/);
  assert.equal(ownerName('reviewer'), 'Reviewer', 'a role owner is shown in words');
  assert.match(view, /task\.projectSlug === slug && task\.status !== 'done' && task\.step === stepId/, 'a live task on a step is a chip; a done one is not');
  assert.match(view, /className="pbp-chip" onClick=\{\(\) => nav\.open\?\.\('task', task\.id\)\}/);
  assert.doesNotMatch(view, /pbp-track|No tasks on this step/, 'the cards list the steps; empty steps are quiet');
  assert.match(view, /onClick=\{\(\) => setEditing\(true\)\}>\{t`Edit steps`\}/);
});

test('the inline editor has a row per step with name, owner and done-when, plus reorder and save', () => {
  for (const field of ['pbe-name', 'pbe-owner', 'pbe-done']) assert.match(view, new RegExp(`className="${field}"`));
  assert.match(view, /title=\{t`Move up`\}/); assert.match(view, /title=\{t`Move down`\}/); assert.match(view, /\{t`Add step`\}/); assert.match(view, /type="submit"/);
  assert.match(view, /\{owners\.map\(name => <option key=\{`a-\$\{name\}`\} value=\{name\} \/>\)\}/, 'agents are offered as owners');
  assert.match(view, /owner: ownerName\(step\.owner \|\| 'agent'\)/, 'a role owner shows in words, not as a raw key');
  assert.match(view, /owner: ownerKey\(step\.owner\)/, 'and is saved as the role again');
});

test('Round 2 sits outside the shortened chip title, so a long title never hides it', () => {
  assert.match(view, /<span className="pbp-chip-t">[^\n]*<\/span>\{Number\(task\.stepRound\) > 1 \? <span className="pbp-chip-r">/);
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
    assert.notEqual(stepText('Build'), 'Build'); assert.notEqual(stepText('the tests pass'), 'the tests pass', 'defaults are not left in English');
    assert.equal(stepText('Ask Sok'), 'Ask Sok'); assert.equal(stepText('Sok says yes'), 'Sok says yes'); assert.equal(ownerName('Dev'), 'Dev');
    assert.notEqual(trackView(track, { stepId: 'build' }).steps[1].name, 'Build', 'the track shows the translated name too');
  } finally { useLanguage('en', {}); }
});

test('the stylesheet is calm and respects reduced motion, and the page is wired up', () => {
  const css = read('playbook.css');
  assert.match(css, /prefers-reduced-motion:reduce\)\{[\s\S]*animation:none/);
  assert.match(css, /\.pbt-steps\{[^}]*overflow-x:auto/, 'the track scrolls sideways on a narrow pane');
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?:-webkit-)?mask-image:[^;}]*/g, ''), /linear-gradient|radial-gradient/i, 'no gradients');
  assert.match(readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8'), /href="\/playbook\.css"/);
  assert.match(read('../src/server.js'), /'\/playbook\.css': 'playbook\.css'/);
  assert.match(readFileSync(new URL('../ui/src/features/pages/project.tsx', import.meta.url), 'utf8'), /<PlaybookView /);
});

test('the Experimental page has no Playbook tab, and the example team sits on the real Playbook page', () => {
  const exp = read('chat-exp.js');
  assert.doesNotMatch(exp, /data-exp-tab|playbookPanel|USE_PROMPT/, 'no Playbook tab or copy on the Experimental page');
  assert.match(view, /\{!anyTasks \? <div className="pbp-example">[^\n]*\{t`Set up a team like this`\}/, 'the example shows only while the playbook has no live task');
});
