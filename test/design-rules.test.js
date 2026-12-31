import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ADVICE, adviceFor, hintFor, nameFor } from '../scripts/design-hints.mjs';
import { RULES, explain, newBreaks, ruleFile, ruleLine, scanSource } from '../scripts/design-check.mjs';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const rules = { 'docs/DESIGN-RULES.md': read('docs/DESIGN-RULES.md'), 'docs/LAYOUT-RULES.md': read('docs/LAYOUT-RULES.md') };

test('new code keeps docs/DESIGN-RULES.md and docs/LAYOUT-RULES.md: no new raw colors, effects, off-scale sizes, unlabeled fields, locked type, unfocusable clicks, overlong translations or unexplained centered columns', () => {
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
  assert.deepEqual(rulesOf('.x{-webkit-backdrop-filter:none;backdrop-filter: none}', 'ui/src/x.css'), [], 'taking an effect away is no effect');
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
  assert.deepEqual(rulesOf('<main className="mx-auto max-w-3xl">{body}</main>'), ['centered-column']);

  assert.deepEqual(rulesOf('.x{color:var(--ink);padding:8px 12px;border-radius:8px;font-size:13px;--accent:#0969da}', 'ui/src/x.css'), []);
  assert.deepEqual(rulesOf('<label>{t("Name")}<input placeholder="Alex" /></label>'), []);
  assert.deepEqual(rulesOf('<div role="button" tabIndex={0} onClick={open} onKeyDown={key}>Open</div>'), []);
  assert.deepEqual(rulesOf('if (open) input.blur();'), []);
  assert.deepEqual(rulesOf('/* layout: release notes are prose, so they keep a readable line length. */\n.notes{max-width:68ch;margin:0 auto}', 'ui/src/x.css'), []);
  assert.deepEqual(rulesOf('.owner{margin-left:auto;max-width:45%}', 'ui/src/x.css'), []);
  assert.deepEqual(rulesOf('.page{max-width:none;margin:0 auto}', 'ui/src/x.css'), []);
  assert.deepEqual(rulesOf('/* layout: wide */\n.page{max-width:960px;margin:0 auto}', 'ui/src/x.css'), ['centered-column'], 'a reason has to say something');
});

test('a break says in plain words which rule it breaks and where that rule is written', () => {
  const [item] = scanSource('.x{border-radius:28px}', 'ui/src/x.css');
  const said = explain(item, rules);
  assert.match(said, /^ui\/src\/x\.css:1 breaks a design rule \(docs\/DESIGN-RULES\.md:\d+, radius\)\. A corner radius off the scale/);
  const [column] = scanSource('.page{max-width:960px;margin:0 auto}', 'ui/src/x.css');
  assert.match(explain(column, rules), /^ui\/src\/x\.css:1 breaks a design rule \(docs\/LAYOUT-RULES\.md:\d+, centered-column\)\. A centered max-width column/);
});

test('a break names what to use instead, so that a small AI can repair it', () => {
  const said = (source, file = 'ui/src/x.css') => explain(scanSource(source, file)[0], rules);
  assert.match(said('.x{background:#1b1e24}'), /#1b1e24 -> var\(--solid\)/);
  assert.match(said('.x{color:#e6e8ec}'), /#e6e8ec -> var\(--ink\)/);
  assert.match(said('.x{border:1px solid #ddd}'), /#ddd -> var\(--line\)/);
  assert.match(said('.x{color:rgb(208, 34, 45)}'), /-> var\(--bad\)/);
  assert.doesNotMatch(said('#feed{color:#fff}'), /#feed ->/);
  assert.match(said('.x{backdrop-filter:blur(12px)}'), /Glass is our look, but it comes from the parts: Block, AgentDesk, PopupButton/);
  assert.match(said('.x{padding:7px 12px}'), /7px -> 6px/);
  assert.match(said('.x{border-radius:28px}'), /28px -> 16px/);
  assert.match(said('<input placeholder={t("Name")} />', 'ui/src/x.tsx'), /TextField/);
  assert.deepEqual([nameFor('#12', 'words'), hintFor('focus', 'x')], ['', '']);
});

test('advice is given for glass by hand, movement, wordless and small buttons and small text, and never counts as a break', () => {
  const adviceOf = (source, file = 'ui/src/x.css') => adviceFor(source, file).map(item => item.rule), found = [
    [['glass'], '.x{background:var(--pane-shine),var(--pane-body)}'], [[], '.x{background:var(--pane-body)}', 'ui/src/design/x.css'],
    [['movement'], '.x{animation:turn 2s linear infinite}'], [[], 'html:not([data-calm=on]) .x{animation:turn 2s linear infinite}'],
    [['small-button'], '.x-btn{height:28px}'], [[], '.x-btn{height:32px}.x-btn::before{height:8px}.x-btn svg{height:16px}'],
    [['small-text'], '.x{font:400 11px/1.4 var(--sans)}'], [[], '.x{font:400 12px/1.4 var(--sans)}'], [[], '.x{font-size:1.2em}'],
    [['wordless-button'], '<button type="button" aria-label={t("Copy")}>{ICONS.copy}</button>', 'ui/src/x.tsx'],
    [[], '<button type="button" aria-label={t("Close")}>{ICONS.cross}</button><button type="button">{ICONS.copy}{t("Copy")}</button>', 'ui/src/x.tsx'],
  ];
  for (const [wanted, source, file] of found) assert.deepEqual(adviceOf(source, file), wanted, source);
  assert.deepEqual(Object.keys(ADVICE).filter(rule => rule in RULES), [], 'advice is no rule');
});

test('the styles of the design parts reach only the parts: a screen that is there already never changes because of them', () => {
  const bare = read('ui/src/design/design.css').replaceAll(/\/\*[\s\S]*?\*\//g, ''), loose = [];
  for (const [, selector] of bare.matchAll(/([^{}]+)\{/g)) {
    const one = selector.trim(); if (!one || /^(?:@|\d+%$|from$|to$)/.test(one)) continue;
    if (!/\.ds-/.test(one.replaceAll(/:not\([^)]*\)/g, ''))) loose.push(one);
  }
  assert.deepEqual(loose, [], 'name a class of the parts (ds-) in each of them');
});
