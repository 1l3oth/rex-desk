// Runs the tests on GitHub. A test file that failed runs once more by itself: a stumble of the machine does not turn the round red.
//   node test/twice.mjs [--test-shard=1/8] "test/*.test.js"
// Red twice stays red. What needed the second try is named as a warning and in the summary of the run, so that it gets repaired.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..');
// More than this is no stumble: something is broken, and a second look at all of it only costs time.
export const MOST_FILES = 4;
const FIRST_MS = 600_000, SECOND_MS = 300_000;

function run(given, { limit, notes }) {
  const env = { ...process.env, REXDESK_TEST_NOTES: notes };
  delete env.NODE_TEST_CONTEXT;
  const reporters = ['--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${pathToFileURL(path.join(here, 'failed-files.mjs'))}`, '--test-reporter-destination=stderr'];
  const setup = ['--import', pathToFileURL(path.join(here, 'setup-tmp.js')).href];
  const { status } = spawnSync(process.execPath, [...setup, '--test', `--test-timeout=${limit}`, '--test-force-exit', ...reporters, ...given], { cwd: root, env, stdio: 'inherit' });
  return { green: status === 0, tests: existsSync(notes) ? readFileSync(notes, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [] };
}

const short = file => path.relative(root, file).replaceAll('\\', '/');
// A file that broke before or after its tests is noted under its own name.
const fileOf = test => path.resolve(root, test.file || test.name);
const isFile = test => test.name.endsWith('.test.js') && path.resolve(root, test.name) === fileOf(test);
export const failed = tests => tests.filter(test => !test.ok && !test.known);

/** Which files run again, or why none does. */
export function again(tests) {
  const red = failed(tests), files = [...new Set(red.map(fileOf))];
  if (!files.length) return { files: [], why: 'The run failed and no test says why, so there is no second try.' };
  if (files.some(file => !file.endsWith('.test.js'))) return { files: [], why: 'Something outside of a test file failed, so there is no second try.' };
  if (files.length > MOST_FILES) return { files: [], why: `${files.length} test files failed. That is no stumble, so there is no second try.` };
  return { files, why: '' };
}
/** The tests of the first try that did not really run and pass in the second one. A test that is skipped now, or gone, is still red. */
export function stillRed(first, second) {
  const passed = new Set(second.tests.filter(test => test.ok && !test.skipped).map(test => `${fileOf(test)}|${test.name}`));
  return failed(first).filter(test => (isFile(test) ? !second.green : !passed.has(`${fileOf(test)}|${test.name}`)));
}

const plain = text => String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
function say(kind, tests, words) {
  for (const test of tests) {
    const file = short(fileOf(test));
    const mark = `::${kind} file=${file},line=${test.line},title=${words}::${plain(test.name)}`;
    console.log(process.env.GITHUB_ACTIONS ? mark : `${words}: ${file}:${test.line} ${test.name}`);
  }
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (!summary || !tests.length) return;
  const lines = tests.map(test => `- \`${short(fileOf(test))}\`: ${test.name.replaceAll('\n', ' ')}`);
  appendFileSync(summary, `### ${words}\n\n${lines.join('\n')}\n\n`);
}

function main(given) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'rex-desk-twice-'));
  try {
    const first = run(given, { limit: FIRST_MS, notes: path.join(folder, 'first') });
    if (first.green) return 0;
    const { files, why } = again(first.tests), red = failed(first.tests).filter(test => !test.suite);
    if (!files.length) { console.log(`\n${why}`); return 1; }
    console.log(`\nSecond try, by itself: ${files.map(short).join(', ')}\n`);
    const second = run(files, { limit: SECOND_MS, notes: path.join(folder, 'second') }), left = second.green ? stillRed(first.tests, second) : failed(second.tests);
    if (!second.green || left.length) { say('error', left.length ? left : red, 'Red twice'); return 1; }
    say('warning', red, 'Needed a second try: repair this test');
    return 0;
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
