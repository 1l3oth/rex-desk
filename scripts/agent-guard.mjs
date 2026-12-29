// Claude Code PreToolUse hook: exit code 2 refuses the command and shows stderr to the agent.
import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { placeOf, steps, withoutTexts } from './guard-words.mjs';

// The computer where many agents work at once. Elsewhere the whole test set and a build of the app are fine.
const SHARED = 'D:/dev/products/rex-desk-work';
const SAYS = {
  worktree: 'Never force-remove a worktree: it deletes uncommitted work and can follow a node_modules link. Remove the link with cmd /c rmdir, commit or ask, then remove without force.',
  install: 'node_modules here is a link to the shared packages: npm would empty them for every agent. Do not install in this folder.',
  set: 'The whole test set runs on GitHub, never on this computer. Name the test files: npm run test:one -- test/<name>.test.js (node lint/tests-for.mjs names those your change can break).',
  bare: 'A test without --import ./test/setup-tmp.js can write into the real desk. Run it with: npm run test:one -- test/<name>.test.js',
  tmp: 'This folder holds tens of thousands of test folders, and one look through it blocks the drive for everyone. Name the one folder inside it that you need.',
  build: 'The desktop app is never built on this computer: it freezes. Let GitHub build it (.github/workflows/desktop.yml).',
  add: 'This also takes files of others and leftovers into the commit. Name your files: git add <file> <file>',
  nodes: 'This ends every program on Node, also Rex Desk and the work of other agents. End only your own program, by its process id.',
};

// ---- the two oldest ones ----
const START = String.raw`(?:^|[;&|({])\s*(?:\w+=\S*\s+)*`;
const FORCED = new RegExp(START + String.raw`git(?:\.exe)?\s[^\n;&|]*\bworktree\s+remove\b[^\n;&|]*\s(?:--force|-f+)(?=\s|$|[;&|)])`, 'm');
const INSTALL = new RegExp(START + String.raw`npm(?:\.cmd)?((?:\s+--?[\w-]+(?:[= ]\S+)?)*)\s+(?:ci|i|install)\b([^\n;&|]*)`, 'm');
function isLink(folder) {
  try { return lstatSync(folder).isSymbolicLink(); } catch { return false; /* there is none */ }
}
function installsOverLink(plain, folder) {
  const [, before, behind] = INSTALL.exec(plain) || [], given = `${before}${behind}`;
  if (before === undefined || /\s(-g|--global)\b/.test(given)) return false;
  return isLink(path.resolve(folder, /\s(?:--prefix|-C)[= ](\S+)/.exec(given)?.[1] || '.', 'node_modules'));
}

// ---- tests ----
const isCheckout = folder => Boolean(folder) && existsSync(`${folder}/test/setup-tmp.js`);
const TAKES_VALUE = new Set([
  '--import', '--require', '-r', '--test-name-pattern', '--test-skip-pattern', '--test-reporter', '--test-reporter-destination',
  '--test-timeout', '--test-concurrency', '--test-shard',
]);
const isTurned = word => /^\d?[<>]/.test(word);
// What a program gets to work on: no options, no values of options, nothing about where its output goes.
const givenTo = words => words.filter((word, at) => !word.startsWith('-') && !isTurned(word) && !TAKES_VALUE.has(words[at - 1]) && !/^\d?>+$/.test(words[at - 1] || ''));
const isEveryTest = word => /^(?:\.\/)?test(?:\/(?:\*\*?(?:\/\*)?(?:\.test)?(?:\.[cm]?js)?)?)?$/.test(word.replaceAll('\\', '/'));
const isSetup = words => words.some((word, at) => word.endsWith('setup-tmp.js') && (words[at - 1] === '--import' || word.startsWith('--import=')));

function npmTest({ words, folder }, shared) {
  if (!shared || !isCheckout(folder)) return '';
  const [first, second, ...rest] = words.filter(word => !/^--?(?:silent|s)$/.test(word)), script = /^(?:run|run-script)$/.test(first) ? second : first;
  // The files behind npm test come on top of all the others.
  if (/^(?:test|t|tst)$/.test(script)) return SAYS.set;
  return script === 'test:one' && !givenTo(rest).some(word => !isEveryTest(word)) ? SAYS.set : '';
}
function nodeTest({ words, folder }, shared) {
  const files = givenTo(words), all = words.includes('--test') && (!files.length || files.some(isEveryTest));
  if (!isCheckout(folder)) return '';
  if (all && shared) return SAYS.set;
  const [file = ''] = files, place = placeOf(file, folder), isOurs = /\.test\.[cm]?js$/.test(file) && (place === null || place.toLowerCase().startsWith(`${folder}/test/`.toLowerCase()));
  return isOurs && !isSetup(words) && !words.includes('--check') && !words.includes('-c') ? SAYS.bare : '';
}

// ---- the folder with too much in it ----
const LISTS = new Set(['ls', 'dir', 'gci', 'get-childitem', 'tree', 'du', 'find', 'rg', 'fd']);
const DEEP = new Set(['find', 'rg', 'fd', 'du', 'tree']), DEEP_WORD = /^(?:-[a-zA-Z]{0,8}[rR][a-zA-Z]{0,4}|--recursive|-Recurse)$/, DEEP_IN_POWERSHELL = /^-(?:r|rec\w*|s)$/i;
// Only a pattern that is looked for, not a place.
const PATTERN_FIRST = new Set(['rg', 'fd', 'grep']);
function looksThrough({ name, words, folder }) {
  const shape = /^(?:gci|get-childitem|dir)$/.test(name) || words.some(word => /^-(?:Path|Directory|File|Filter|Recurse|Force)$/i.test(word)) ? DEEP_IN_POWERSHELL : DEEP_WORD;
  const deep = DEEP.has(name) || words.some(word => shape.test(word));
  if (!LISTS.has(name) && !(name === 'grep' && deep)) return false;
  const until = name === 'find' ? words.findIndex(word => /^[-(!]/.test(word)) : -1;
  const plain = (until < 0 ? words : words.slice(0, until)).filter(word => !word.startsWith('-') && !isTurned(word));
  const given = PATTERN_FIRST.has(name) && !words.includes('-e') && !words.includes('--files') ? plain.slice(1) : plain;
  // `ls -d` names the folder and does not open it.
  if (name === 'ls' && words.includes('-d') && !given.some(word => word.includes('*'))) return false;
  return (given.length ? given : ['.']).some(word => isTooMuch(placeOf(word, folder), deep));
}
function isTooMuch(place, deep) {
  if (!place) return false;
  const lower = place.toLowerCase(), tmp = `${SHARED}/tmp`.toLowerCase();
  // `tmp/*/x` opens every folder in it; `tmp/one/*` and `tmp/l1981*` name what is meant.
  if (lower === tmp || (lower.startsWith(`${tmp}/`) && /^.?\*/.test(lower.slice(tmp.length + 1)))) return true;
  return deep && tmp.startsWith(`${lower}/`);
}

// ---- the rest ----
function buildsApp({ name, words, folder }) {
  const made = /^(?:npx|npm|pnpm|yarn)$/.test(name) ? words.slice(words.findIndex(word => /^(?:tauri|@tauri-apps\/cli)$/.test(word))) : [];
  if (/^(?:tauri|@tauri)/.test(made[0] || '')) return /^(?:build|dev|bundle)$/.test(made.filter(word => word !== '--')[1] || '');
  if (name === 'tauri' || name === 'cargo-tauri') return /^(?:build|dev|bundle)$/.test(words[0]);
  if (name !== 'cargo' || !words.some(word => /^(?:build|b|run|r|test|t|check|c|clippy|tauri)$/.test(word))) return false;
  return /src-tauri/.test(`${folder} ${words.join(' ')}`);
}
function addsAll({ name, words, known }) {
  const at = words.indexOf('add');
  // A copy with a list of its own (work tree or index named) is nobody else's.
  if (name !== 'git' || at < 0 || words.some(word => word.startsWith('--work-tree')) || known.has('GIT_INDEX_FILE')) return false;
  if (words.slice(0, at).some((word, index) => !word.startsWith('-') && !/^-[cC]$/.test(words[index - 1] || ''))) return false;
  const files = words.slice(at + 1).filter(word => !word.startsWith('-') && !isTurned(word)), all = words.slice(at + 1).some(word => /^(?:-A|--all)$/.test(word));
  return files.some(word => /^(?:\.\/?|\*|:\/)$/.test(word)) || (all && !files.length);
}
const isNode = word => /^['"]?node(?:\.exe|\*)?['"]?$/i.test(word);
function endsAllNodes({ name, words }, before) {
  if (name === 'taskkill') return words.some((word, at) => /^\/{1,2}im$/i.test(word) && /^node/i.test(words[at + 1] || ''));
  if (name === 'killall') return words.some(isNode);
  if (name === 'pkill') return !words.includes('-P') && words.filter(word => !word.startsWith('-')).every(isNode) && words.some(isNode);
  if (!/^(?:stop-process|spps|kill)$/.test(name)) return false;
  if (words.some((word, at) => /^-(?:name|processname)$/i.test(word) && isNode(words[at + 1] || ''))) return true;
  // Get-Process node | Stop-Process, with nothing in between that picks some.
  return Boolean(before) && before.end === '|' && /^(?:get-process|gps|ps)$/.test(before.name) && before.words.some(isNode);
}

/** What the agent reads when this command is refused, or nothing. home: this is the shared computer. */
export function refusal(command, folder, home = existsSync(SHARED)) {
  const plain = withoutTexts(command).replace(/"[^"]*"|'[^']*'/g, 'Q');
  if (FORCED.test(plain)) return SAYS.worktree;
  if (installsOverLink(plain, folder)) return SAYS.install;
  // `test:one -- $(...)`: which files is not known here.
  const all = steps(command, folder).filter(step => step.end !== '$(' || step.name === 'git');
  for (const [at, step] of all.entries()) {
    if (looksThrough(step)) return SAYS.tmp;
    if (addsAll(step)) return SAYS.add;
    if (endsAllNodes(step, all[at - 1])) return SAYS.nodes;
    if (home && buildsApp(step)) return SAYS.build;
    const why = { npm: npmTest, node: nodeTest }[step.name]?.(step, home);
    if (why) return why;
  }
  return '';
}

async function main() {
  let input = '', call;
  for await (const chunk of process.stdin) input += chunk;
  try { call = JSON.parse(input); } catch { return; /* not a call this hook knows */ }
  const why = refusal(String(call.tool_input?.command || ''), call.cwd || process.cwd());
  if (why) { console.error(why); process.exitCode = 2; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
