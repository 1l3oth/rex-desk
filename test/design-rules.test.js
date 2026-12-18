import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RULES, explain, newBreaks, ruleFile, ruleLine, scanSource } from '../scripts/design-check.mjs';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const rules = { 'docs/DESIGN-RULES.md': read('docs/DESIGN-RULES.md'), 'docs/LAYOUT-RULES.md': read('docs/LAYOUT-RULES.md') };

test('new code keeps docs/DESIGN-RULES.md and docs/LAYOUT-RULES.md: no new raw colors, effects, off-scale sizes, unlabeled fields, locked type, unfocusable clicks, overlong translations, side gutters around list rows or unexplained centered columns', () => {
  const fresh = newBreaks();
  assert.equal(fresh.length, 0, `\n${fresh.map(item => explain(item, rules)).join('\n')}\nFix the code. Run node scripts/design-check.mjs to see them again.`);
});

test('every check points at a real line of the design rules', () => {
  for (const rule of Object.keys(RULES)) {
    const text = rules[ruleFile(rule)], line = text.split('\n')[ruleLine(rule, text) - 1];
    assert.ok(line.includes(RULES[rule].rule), `${rule} points at "${RULES[rule].rule}", which is not in ${ruleFile(rule)}`);
  }
});

test('the check catches each kind of break, and leaves good code alone', () => {
  const rulesOf = (source, file = 'ui/src/x.tsx') => scanSource(source, file).map(item => item.rule);
  assert.deepEqual(rulesOf("const s = { color: '#ff00aa' };"), ['raw-color']);
  assert.deepEqual(rulesOf('.x{background:linear-gradient(90deg,var(--a),var(--b))}', 'ui/src/x.css'), ['decoration']);
  assert.deepEqual(rulesOf('.x{backdrop-filter:blur(12px)}', 'ui/src/x.css'), ['decoration']);
  assert.deepEqual(rulesOf('.x{padding:7px 12px}', 'ui/src/x.css'), ['spacing']);
  assert.deepEqual(rulesOf('.x{border-radius:28px}', 'ui/src/x.css'), ['radius']);
  assert.deepEqual(rulesOf('<input placeholder={t("Search")} value={q} />'), ['placeholder-label']);
  assert.deepEqual(rulesOf('.x{font-size:2vw}', 'ui/src/x.css'), ['locked-type']);
  assert.deepEqual(rulesOf('<div className="row" onClick={open}>Open</div>'), ['focus']);
  assert.deepEqual(rulesOf('.x:focus{outline:none}', 'ui/src/x.css'), ['focus']);
  assert.deepEqual(rulesOf('.page{max-width:960px;margin:0 auto;padding:0 20px}', 'ui/src/x.css'), ['centered-column']);
  assert.deepEqual(rulesOf('.page{max-width:960px;margin-inline:auto}', 'ui/src/x.css'), ['centered-column']);
  assert.deepEqual(rulesOf('.page{max-width:960px;\n  margin-left:auto;\n  margin-right:auto}', 'ui/src/x.css'), ['centered-column']);
  assert.deepEqual(rulesOf("<main style={{ maxWidth: 720, margin: '0 auto' }}>{body}</main>"), ['centered-column']);
  assert.deepEqual(rulesOf('.rail .rail-scroll{padding:0 4px 8px}', 'ui/src/x.css'), ['list-gutter'], 'a list scroller with side padding');
  assert.deepEqual(rulesOf('.m-row{margin:0 8px}', 'ui/src/x.css'), ['list-gutter'], 'a row with side margins');
  assert.deepEqual(rulesOf('@media (min-width:761px){.rail .item{margin-left:6px}}', 'ui/src/x.css'), ['list-gutter']);
  assert.deepEqual(rulesOf('.rail{border:1px solid var(--line);border-radius:12px}', 'ui/src/x.css'), ['list-gutter'], 'the sidebar as a rounded card');
  assert.deepEqual(rulesOf('.rail{margin:0 0 0 10px}', 'ui/src/x.css'), ['list-gutter'], 'the sidebar pulled off the window edge');
  assert.deepEqual(rulesOf('/* layout: a picker inside a dialog keeps its rows inset to line up with the fields. */\n.picker .drag-list{padding:0 8px}', 'ui/src/x.css'), [], 'a layout: reason lets it through');
  assert.deepEqual(rulesOf('.rail{margin:-10px 0 -10px -10px;border-radius:0;border-right:1px solid var(--line)}', 'ui/src/x.css'), [], 'a flush sidebar with one hairline is fine');
  assert.deepEqual(rulesOf('.stage-main,.stage>.side{border:1px solid var(--line);border-radius:12px}', 'ui/src/x.css'), ['flat-pane'], 'the chat as a rounded card');
  assert.deepEqual(rulesOf('html[data-skin=x] :is(.stage-main,.stage>.side){clip-path:polygon(0 0,100% 0,100% 100%)}', 'ui/src/x.css'), ['flat-pane'], 'a cut-shape pane');
  assert.deepEqual(rulesOf('.stage>.side{margin:8px}', 'ui/src/x.css'), ['flat-pane'], 'an inset side panel');
  assert.deepEqual(rulesOf('@media (min-width:761px){.chat-shell{padding:10px;gap:10px}}', 'ui/src/x.css'), ['flat-pane'], 'a gap round the panes');
  assert.deepEqual(rulesOf('.stage{gap:10px}', 'ui/src/x.css'), ['flat-pane'], 'a gap between the chat and the side panel');
  assert.deepEqual(rulesOf('.stage-main,.stage>.side{border:0;border-radius:0!important;box-shadow:none}.stage>.side{border-left:1px solid var(--line)}.chat-shell{padding:40px 0 0;gap:0}', 'ui/src/x.css'), [], 'flush panes with a hairline are fine');
  assert.deepEqual(rulesOf('<main className="mx-auto max-w-3xl">{body}</main>'), ['centered-column']);

  assert.deepEqual(rulesOf('.x{color:var(--ink);padding:8px 12px;border-radius:8px;font-size:13px;--accent:#0969da}', 'ui/src/x.css'), []);
  assert.deepEqual(rulesOf('<label>{t("Name")}<input placeholder="Alex" /></label>'), []);
  assert.deepEqual(rulesOf('<div role="button" tabIndex={0} onClick={open} onKeyDown={key}>Open</div>'), []);
  assert.deepEqual(rulesOf('if (open) input.blur();'), []);
  assert.deepEqual(rulesOf('/* layout: release notes are prose, so they keep a readable line length. */\n.notes{max-width:68ch;margin:0 auto}', 'ui/src/x.css'), []);
  assert.deepEqual(rulesOf('.owner{margin-left:auto;max-width:45%}', 'ui/src/x.css'), []);
  assert.deepEqual(rulesOf('.page{max-width:none;margin:0 auto}', 'ui/src/x.css'), []);
  assert.deepEqual(rulesOf('.rail .rail-scroll{padding:0 0 8px}.rail .item{padding:4px 12px;margin:2px 0}.sec-head .cnt{margin-left:6px}', 'ui/src/x.css'), [], 'inner padding, top and bottom space and things inside a row are fine');
  assert.deepEqual(rulesOf('/* layout: wide */\n.page{max-width:960px;margin:0 auto}', 'ui/src/x.css'), ['centered-column'], 'a reason has to say something');
});

test('a break says in plain words which rule it breaks and where that rule is written', () => {
  const [item] = scanSource('.x{border-radius:28px}', 'ui/src/x.css');
  const said = explain(item, rules);
  assert.match(said, /^ui\/src\/x\.css:1 breaks a design rule \(docs\/DESIGN-RULES\.md:\d+, radius\)\. A corner radius off the scale/);
  const [column] = scanSource('.page{max-width:960px;margin:0 auto}', 'ui/src/x.css');
  assert.match(explain(column, rules), /^ui\/src\/x\.css:1 breaks a design rule \(docs\/LAYOUT-RULES\.md:25, centered-column\)\. A centered max-width column/);
});
