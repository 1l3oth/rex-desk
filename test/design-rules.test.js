import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RULES, explain, newBreaks, ruleLine, scanSource } from '../scripts/design-check.mjs';

const rules = readFileSync(new URL('../docs/DESIGN-RULES.md', import.meta.url), 'utf8');

test('new code in ui/src keeps docs/DESIGN-RULES.md: no new raw colors, effects, off-scale sizes, unlabeled fields, locked type, unfocusable clicks or overlong translations', () => {
  const fresh = newBreaks();
  assert.equal(fresh.length, 0, `\n${fresh.map(item => explain(item, rules)).join('\n')}\nFix the code. Run node scripts/design-check.mjs to see them again.`);
});

test('every check points at a real line of the design rules', () => {
  for (const rule of Object.keys(RULES)) {
    const line = rules.split('\n')[ruleLine(rule, rules) - 1];
    assert.ok(line.includes(RULES[rule].rule), `${rule} points at "${RULES[rule].rule}", which is not in docs/DESIGN-RULES.md`);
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

  assert.deepEqual(rulesOf('.x{color:var(--ink);padding:8px 12px;border-radius:8px;font-size:13px;--accent:#0969da}', 'ui/src/x.css'), []);
  assert.deepEqual(rulesOf('<label>{t("Name")}<input placeholder="Alex" /></label>'), []);
  assert.deepEqual(rulesOf('<div role="button" tabIndex={0} onClick={open} onKeyDown={key}>Open</div>'), []);
  assert.deepEqual(rulesOf('if (open) input.blur();'), []);
});

test('a break says in plain words which rule it breaks and where that rule is written', () => {
  const [item] = scanSource('.x{border-radius:28px}', 'ui/src/x.css');
  const said = explain(item, rules);
  assert.match(said, /^ui\/src\/x\.css:1 breaks a design rule \(docs\/DESIGN-RULES\.md:\d+, radius\)\. A corner radius off the scale/);
});
