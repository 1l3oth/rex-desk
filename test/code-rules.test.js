import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { becomes } from './becomes.js';
import { temporary } from './helpers.js';
import { namesAi } from '../lint/change-check.mjs';
import { copiesIn } from '../lint/new-copies.mjs';
import { missingImports } from '../lint/imports.mjs';
import { testOf, testsFor } from '../lint/tests-for.mjs';
import { SETTINGS, asked, breaksIn, countsOf, explain, grownRules, newOnes, root, shown } from '../lint/rules.mjs';

// The real settings on made-up files.
async function found(file, text) {
  const cwd = temporary('code-rules');
  for (const name of SETTINGS) { mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true }); copyFileSync(path.join(root, name), path.join(cwd, name)); }
  mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true }); writeFileSync(path.join(cwd, file), text);
  return (await breaksIn([file], { cwd, types: false })).breaks.map(item => item.rule);
}

test('our own rules find what goes to a shell, into a page or into SQL, and errors that disappear', async () => {
  const bad = [
    ['rex(shell-text)', 'import { execSync } from \'node:child_process\';\nexport const run = name => execSync(`git show ${name}`);\n'],
    ['rex(shell-text)', 'import { spawn } from \'node:child_process\';\nexport const run = name => spawn(name, [], { shell: true });\n'],
    ['rex(silent-catch)', 'export const quiet = job => job().catch(() => {});\n'],
    ['rex(raw-html)', 'export const draw = (node, text) => { node.innerHTML = text; };\n'],
    ['rex(sql-text)', 'export const read = (db, id) => db.prepare(`SELECT * FROM run WHERE id = \'${id}\'`).get();\n'],
    ['rex(long-line)', `export const long = '${'x'.repeat(220)}';\n`],
    ['rex(disable-reason)', 'export const one = 1; // oxlint-disable-line no-shadow\n'],
  ];
  for (const [rule, text] of bad) assert.deepEqual(await found('src/made-up.js', text), [rule], text);
  const good = [
    'import { execFileSync, execSync } from \'node:child_process\';\nexport const run = name => [execFileSync(\'git\', [\'show\', name]), execSync(\'git status\'), /a/.exec(name)];\n',
    'export const quiet = job => job().catch(() => { /* closed meanwhile */ });\n',
    'export const read = (db, id) => db.prepare(\'SELECT * FROM run WHERE id = ?\').get(id);\n',
  ];
  for (const text of good) assert.deepEqual(await found('src/made-up.js', text), [], text);
});

test('our own rules find a call without a limit, an end by number, an unseen sign taken out, an address from outside and a tight clock', async () => {
  const src = 'src/made-up.js', page = 'ui/src/made-up.ts', tests = 'test/made-up.test.js';
  const cases = [
    [src, 'rex(call-limit)',
      'export const ask = url => fetch(url, { method: \'POST\' });\n',
      'export const ask = (url, all) => [fetch(url, { signal: AbortSignal.timeout(9) }), fetch(url, all)];\n'],
    [src, 'rex(end-by-number)', 'export const end = pid => process.kill(pid, \'SIGTERM\');\n', 'export const there = (pid, child) => [process.kill(pid, 0), child.kill()];\n'],
    [src, 'rex(end-by-number)', 'import { execFile } from \'node:child_process\';\nexport const end = pid => execFile(\'taskkill\', [\'/PID\', pid]);\n', ''],
    [src, 'rex(khmer-signs)',
      'export const bare = text => text.replace(/[\\u200b-\\u200f]/g, \'\');\n',
      'export const name = text => text.replace(/[^\\p{L}\\p{M}]+/gu, \'-\').replace(/[\\u202a-\\u202e]/g, \'\');\n'],
    [page, 'rex(open-address)',
      'export const show = (url: string) => { window.open(url, \'_blank\', \'noopener\'); };\n',
      'export const show = (id: string) => { window.open(`/files#${id}`); window.open(`https://rexdesk.app/${id}`); };\n'],
    [tests, 'rex(tight-clock)',
      'import assert from \'node:assert/strict\';\nconst at = Date.now();\nassert.ok(Date.now() - at < 240);\n',
      'import assert from \'node:assert/strict\';\nconst at = Date.now();\nassert.ok(Date.now() - at < 5000);\nassert.ok([1].length < 5);\n'],
  ];
  for (const [file, rule, bad, good] of cases) {
    assert.deepEqual(await found(file, bad), [rule], bad);
    if (good) assert.deepEqual(await found(file, good), [], good);
  }
});

const HEAD = 'import assert from \'node:assert/strict\';\nimport { chromium } from \'playwright\';\nimport { becomes } from \'./becomes.js\';\n';
const inTest = (lines, before = '') => `${HEAD}${before}export async function look(page, store) {\n  void [chromium, becomes, store, idOf, settled];\n${lines.map(line => `  ${line}\n`).join('')}}\n`;
const FOCUS = 'assert.equal(await page.evaluate(() => document.activeElement.id), \'side-page\');';
const SEEN = 'const seen = await page.evaluate(() => document.body.innerText);';
const AWAY = 'assert.ok(seen.includes(\'Cannot reach your computer\'));';
const OFFLINE = 'await page.waitForFunction(() => document.querySelector(\'.offline\'));', CHANGE = 'store.event(\'chat\', \'agent-text\', {});';
const PRESSED = 'await page.locator(\'.open\').click();', HELPERS = 'const idOf = page => page.locator(\'#a\').getAttribute(\'id\');\nconst settled = page => page.locator(\'#a\').waitFor();\n';

test('a browser test that reads the page once, right after a press or a change, is refused', async () => {
  const bad = [
    [PRESSED, FOCUS], // side-board-browser line 43, red three times on 12-29
    [CHANGE, OFFLINE, SEEN, AWAY], // relay-cut-off line 56, red on 12-29
    ['await page.keyboard.press(\'Delete\');', 'assert.equal(await idOf(page), \'a\');'],
    [PRESSED, 'const count = await page.locator(\'.row\').count();', 'assert.equal(count, 3);'],
    [CHANGE, 'assert.match(await page.locator(\'.row\').innerText(), /three/);'],
  ];
  for (const lines of bad) assert.deepEqual(await found('test/made-up.test.js', inTest(lines, HELPERS)), ['rex(hasty-read)'], lines.join('\n'));
  const good = [
    [PRESSED, 'await page.waitForFunction(() => document.activeElement?.id === \'side-page\');', FOCUS],
    [CHANGE, OFFLINE, 'await page.waitForFunction(() => document.body.innerText.includes(\'Cannot reach your computer\'));', SEEN, AWAY],
    [CHANGE, OFFLINE, SEEN, 'assert.ok(!seen.includes(\'That chat is gone\'));'],
    [PRESSED, 'await becomes(() => page.locator(\'.row\').count(), 3);', 'assert.equal(await idOf(page), \'a\');'],
    [PRESSED, 'await settled(page);', FOCUS],
    [FOCUS, PRESSED],
    [PRESSED, 'assert.equal(Array(3).fill(0).length, 3);'],
  ];
  for (const lines of good) assert.deepEqual(await found('test/made-up.test.js', inTest(lines, HELPERS)), [], lines.join('\n'));
});

test('becomes waits for the value, and says what stands there when it never comes', async () => {
  let reads = 0;
  await becomes(() => ++reads, 3); assert.equal(reads, 3);
  await becomes(async () => `row ${++reads}`, /row 5/);
  await assert.rejects(becomes(() => 'old', 'new', 'the new word', { limit: 100 }), /the new word/);
  await assert.rejects(becomes(() => 'old', /new/, undefined, { limit: 100 }), /old/);
});

test('a file that a commit imports and does not hold is named', () => {
  const all = new Set(['test/a.test.js', 'src/a.js', 'ui/src/lib/b.ts']);
  const text = 'import { a } from \'../src/a.js\';\nimport {\n  one,\n} from \'./pretend.js\';\nconst made = "import x from \'./not-real.js\'";\n';
  const address = 'export const ROOT = new URL(\'../..\', import.meta.url), FILE = \'./none.txt\';\nexport { a } from \'./lost.js\';\nexport type { B } from \'../lib/b\';\n';
  const texts = [['test/a.test.js', text], ['src/x/c.js', address], ['ui/src/c.tsx', 'import { b } from \'./lib/b\';\nimport \'./tree.gen\';\n']];
  assert.deepEqual(missingImports(texts, all), [{ file: 'test/a.test.js', wanted: 'test/pretend.js' }, { file: 'src/x/c.js', wanted: 'src/x/lost.js' }, { file: 'src/x/c.js', wanted: 'src/lib/b' }]);
});

test('the tests for a change: those that read it as text, hold its words or import it', () => {
  const tests = Object.entries({
    text: 'const page = readFileSync(new URL(\'../ui/src/lib/b.ts\', import.meta.url), \'utf8\');',
    old: 'import { source } from \'./ui-source.js\';\nconst box = source(\'chat-composer.js\');',
    folder: 'for (const name of readdirSync(path.join(root, \'src\'))) look(name);', words: 'assert.equal(told, \'Not signed in on this computer\');',
    direct: 'const { a } = await import(\'../src/a.js\');', other: 'import { c } from \'../src/c.js\';\nassert.equal(name, \'b.ts\');',
  }).map(([name, body]) => testOf(`test/${name}.test.js`, body));
  const named = (changed, touched = '') => {
    const { texts, words, imports } = testsFor({ changed, touched, tests });
    return [texts, words, imports].map(files => files.map(file => /\/(\w+)/.exec(file)[1]));
  };
  assert.deepEqual(named(['src/a.js'], 'throw new Error(\'Not signed in on this computer\');'), [['folder'], ['words'], ['direct']]);
  assert.deepEqual(named(['ui/src/lib/b.ts']), [['text'], [], []]);
  assert.deepEqual(named(['ui/src/components/chat/composer.tsx']), [['old'], [], []]);
});

test('the page has the React rules', async () => {
  const rules = await found('ui/src/made-up.tsx', 'export const List = ({ all }: { all: string[] }) => <ul>{all.map(text => <li><button onClick={() => open(text)}>{text}</button></li>)}</ul>;\n');
  assert.ok(rules.includes('react(jsx-key)') && rules.includes('react(button-has-type)'), rules.join(', '));
});

test('only what is more than the list allows is new, and moving code does not make the list grow', () => {
  const one = { file: 'src/a.js', line: 1, rule: 'x', says: 'Bad.', help: '' }, two = { ...one, line: 9 };
  assert.deepEqual(newOnes([one], { 'src/a.js': { x: 1 } }), []);
  assert.deepEqual(newOnes([one, two], { 'src/a.js': { x: 1 } }), [one, two]);
  assert.deepEqual(shown([one, two], new Map([['src/a.js', [[8, 10]]]])), [two]);
  assert.match(explain([two]), /src\/a\.js:9 {2}Bad\./);
  const list = files => ({ grown: [], files });
  assert.deepEqual(grownRules(list(countsOf([one, two])), list({ 'src/a.js': { x: 1 }, 'src/b.js': { x: 1 } })), []);
  assert.deepEqual(grownRules(list(countsOf([one])), list(countsOf([one, two]))), [{ rule: 'x', from: 1, to: 2 }]);
});

test('every file that is named is looked at, also the first', () => {
  const here = file => path.join(root, file);
  assert.deepEqual(asked([here('src/a.js'), here('src/b.js')]), { files: ['src/a.js', 'src/b.js'], update: false, reason: '' });
  assert.deepEqual(asked(['--update', '--grow', 'A new rule']), { files: [], update: true, reason: 'A new rule' });
});

test('a copy counts when most of it was written now', () => {
  const place = name => ({ name: path.join(root, name), start: 10, end: 20 }), report = { duplicates: [{ firstFile: place('src/a.js'), secondFile: place('src/b.js') }] };
  assert.equal(copiesIn(report, new Map([['src/b.js', [[1, 40]]]])).length, 1);
  assert.equal(copiesIn(report, new Map([['src/b.js', [[12, 13]]]])).length, 0);
  const long = process.platform === 'win32' ? '\\\\?\\' : '', told = { duplicates: [{ firstFile: { ...place('src/a.js'), name: long + place('src/a.js').name }, secondFile: place('src/b.js') }] };
  assert.equal(copiesIn(told, new Map([['src/a.js', [[1, 40]]]]))[0][0].file, 'src/a.js');
});

test('an AI is no author of a commit, a person is', () => {
  assert.ok(namesAi('Fix it\n\nCo-Authored-By: Claude <noreply@anthropic.com>'));
  assert.ok(namesAi('Fix it\n\nGenerated with [Claude Code](https://claude.com)'));
  assert.ok(!namesAi('The Claude sign-in opens again\n\nCo-authored-by: Dara <dara@example.com>'));
});

test('the rule book is short, and every rule it names is on', () => {
  const book = readFileSync(path.join(root, 'docs/CODE-RULES.md'), 'utf8'), lines = book.split('\n').filter(line => /^\d+\. /.test(line));
  assert.ok(lines.length <= 45, `${lines.length} rules`);
  const settings = execFileSync(process.execPath, [path.join(root, 'node_modules/oxlint/bin/oxlint'), '--print-config'], { cwd: root, encoding: 'utf8' });
  const named = lines.flatMap(line => [...line.matchAll(/`((?:[a-z-]+\/)?[a-z-]+)`(?=,|$)/g)].map(match => match[1]));
  assert.ok(named.length > 40);
  assert.deepEqual(named.filter(name => !settings.includes(name.split('/').at(-1))), []);
});
