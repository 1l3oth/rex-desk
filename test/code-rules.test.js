import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { temporary } from './helpers.js';
import { namesAi } from '../lint/change-check.mjs';
import { copiesIn } from '../lint/new-copies.mjs';
import { breaksIn, countsOf, explain, grownRules, newOnes, root, shown } from '../lint/rules.mjs';

// The real settings on made-up files.
async function found(file, text) {
  const cwd = temporary('code-rules');
  for (const name of ['.oxlintrc.json', 'lint/our-rules.js']) { mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true }); copyFileSync(path.join(root, name), path.join(cwd, name)); }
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
  assert.ok(lines.length <= 40, `${lines.length} rules`);
  const settings = execFileSync(process.execPath, [path.join(root, 'node_modules/oxlint/bin/oxlint'), '--print-config'], { cwd: root, encoding: 'utf8' });
  const named = lines.flatMap(line => [...line.matchAll(/`((?:[a-z-]+\/)?[a-z-]+)`(?=,|$)/g)].map(match => match[1]));
  assert.ok(named.length > 40);
  assert.deepEqual(named.filter(name => !settings.includes(name.split('/').at(-1))), []);
});
