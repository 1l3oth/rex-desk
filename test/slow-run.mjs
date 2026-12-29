// Runs the browser tests of a change twice on a slowed page, before it is handed in.
//   npm run test:slow                     what differs from master, also what is not committed yet
//   npm run test:slow -- <commit>         what differs from that commit
//   npm run test:slow -- <test files>     these files
// On a computer where tests wait in a line: git config rex.testline <program>. It gets: <name> <this folder> build <test names>.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), TIMES = 2;
const git = (...given) => execFileSync('git', given, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
const asked = (...given) => { try { return git(...given).trim(); } catch { return ''; } };
const PLAYWRIGHT = /from 'playwright'|import\('playwright'\)/;

/** Whether a test opens a browser, itself or through a helper beside it. read(name) gives the text of a file in test/. */
export function opensBrowser(name, read, seen = new Set()) {
  if (seen.has(name)) return false;
  seen.add(name);
  const text = read(name);
  return PLAYWRIGHT.test(text) || [...text.matchAll(/from '\.\/([\w-]+\.m?js)'/g)].some(([, helper]) => opensBrowser(helper, read, seen));
}

function changedSince(given) {
  const base = given || asked('merge-base', 'HEAD', 'origin/master') || 'HEAD';
  return `${git('diff', '--name-only', '--diff-filter=ACMR', base, '--', 'test')}\n${git('ls-files', '--others', '--exclude-standard', '--', 'test')}`.split('\n');
}
const readTest = name => (existsSync(path.join(root, 'test', name)) ? readFileSync(path.join(root, 'test', name), 'utf8') : '');

function main(given) {
  const named = given.filter(word => word.endsWith('.test.js')), files = named.length ? named : changedSince(given[0]);
  const tests = [...new Set(files.filter(file => file.endsWith('.test.js')).map(file => path.basename(file)))].filter(name => opensBrowser(name, readTest));
  if (!tests.length) { console.log('No browser test in this change.'); return 0; }
  console.log(`On a slowed page, ${TIMES} times each: ${tests.join(', ')}`);
  const env = { ...process.env, REXDESK_SLOW_PAGE: '1' }, options = { cwd: root, env, stdio: 'inherit' }, line = asked('config', '--get', 'rex.testline');
  const rounds = Array.from({ length: TIMES }, () => tests).flat();
  if (line) {
    const name = `slow-${path.basename(root).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`.slice(0, 24);
    return spawnSync(process.execPath, [line, name, root, 'build', ...rounds.map(test => test.replace(/\.test\.js$/, ''))], options).status ?? 1;
  }
  const setup = ['--import', './test/setup-tmp.js', '--test', '--test-timeout=600000', '--test-force-exit'];
  return rounds.map(test => spawnSync(process.execPath, [...setup, `test/${test}`], options).status ?? 1).find(Boolean) || 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
