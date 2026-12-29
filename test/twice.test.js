import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { temporary } from './helpers.js';
import { MOST_FILES, again } from './twice.mjs';

// The second try on GitHub (test/twice.mjs), with real test files that are made here.
const TWICE = fileURLToPath(new URL('./twice.mjs', import.meta.url));
const HEAD = 'import test from \'node:test\';\nimport assert from \'node:assert/strict\';\nimport { existsSync, writeFileSync } from \'node:fs\';\n';
function tryFiles(files) {
  const folder = temporary('twice'), summary = path.join(folder, 'summary.md'), names = Object.keys(files).map(name => path.join(folder, `${name}.test.js`));
  for (const [name, text] of Object.entries(files)) {
    // before: whether this file ran already.
    const mark = JSON.stringify(path.join(folder, `${name}.ran`));
    writeFileSync(path.join(folder, `${name}.test.js`), `${HEAD}const before = existsSync(${mark}); writeFileSync(${mark}, '1');\n${text}\n`);
  }
  const env = { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary };
  const { status, stdout, stderr } = spawnSync(process.execPath, [TWICE, ...names], { encoding: 'utf8', env, timeout: 120_000 });
  let told = ''; try { told = readFileSync(summary, 'utf8'); } catch { /* nothing was said */ }
  return { status, text: `${stdout}${stderr}`, told };
}
const GOOD = 'test(\'good\', () => {});', ONCE = 'test(\'fails once\', () => { assert.ok(before, \'a stumble\'); });', ALWAYS = 'test(\'fails always\', () => { assert.fail(\'a real fault\'); });';

test('a test that fails once is green the second time, and is named', { timeout: 120_000 }, () => {
  const { status, text, told } = tryFiles({ good: GOOD, once: `${GOOD}\n${ONCE}` });
  assert.equal(status, 0, text);
  assert.match(text, /Second try, by itself: \S*once\.test\.js\n/); assert.match(text, /::warning file=\S*once\.test\.js,line=\d+,title=Needed a second try: repair this test::fails once/);
  assert.match(told, /### Needed a second try[\s\S]*once\.test\.js`: fails once/);
});

test('a test that fails always stays red, also beside one that fails once', { timeout: 120_000 }, () => {
  const { status, text, told } = tryFiles({ once: ONCE, always: ALWAYS });
  assert.equal(status, 1, text); assert.match(text, /::error file=\S*always\.test\.js,line=\d+,title=Red twice::fails always/); assert.match(told, /### Red twice[\s\S]*fails always/);
  assert.doesNotMatch(text, /::warning/);
});

test('a test that is gone or skipped the second time, or another one that fails then, does not make it green', { timeout: 120_000 }, () => {
  const cases = {
    skipped: 'test(\'fails first\', { skip: before }, () => { assert.fail(\'a real fault\'); });', gone: `${GOOD}\nif (!before) test('fails first', () => { assert.fail('a real fault'); });`,
    other: `${ONCE}\ntest('fails later', () => { assert.ok(!before); });`, broken: 'throw new Error(\'this file never runs\');',
  };
  for (const [name, text] of Object.entries(cases)) { const told = tryFiles({ [name]: text }); assert.equal(told.status, 1, `${name}: ${told.text}`); }
  assert.equal(tryFiles({ good: GOOD }).status, 0);
});

test('many red files, or a failure no test names, get no second try', () => {
  const red = name => ({ ok: false, name: 'x', file: path.resolve(`test/${name}.test.js`) }), many = Array.from({ length: MOST_FILES + 1 }, (_, at) => red(`file-${at}`));
  assert.deepEqual(again(many).files, []); assert.match(again(many).why, /no stumble/); assert.equal(again(many.slice(1)).files.length, MOST_FILES);
  assert.deepEqual(again([]).files, []); assert.deepEqual(again([{ ...red('a'), known: true }]).files, [], 'a fault that is known is not red');
});
