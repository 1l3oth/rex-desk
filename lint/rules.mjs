// Runs Oxlint and compares what it finds with the breaks that were there before the rules (lint/old-breaks.json: how many per file and rule).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LIST = 'lint/old-breaks.json', BOOK = 'docs/CODE-RULES.md';
/** What the code check itself is made of: a copy of the code elsewhere needs these too. */
export const SETTINGS = ['.oxlintrc.json', 'lint/our-rules.js', 'lint/hasty-read.js'];
const FOLDERS = ['src', 'test', 'scripts', 'public', 'ui/src', 'lint'], TOOL = 'node_modules/oxlint/bin/oxlint';
const CODE = /^(?:src|test|scripts|public|ui\/src|lint)\/.*\.(?:[cm]?js|jsx|tsx?)$/;
const MOST_TEXT = 100 * 1024 * 1024;

export const isCode = file => CODE.test(file) && !file.startsWith('public/app/') && !file.endsWith('.gen.ts');
const QUIET = { cwd: root, encoding: 'utf8', maxBuffer: MOST_TEXT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
export const git = (...given) => execFileSync('git', ['-c', 'core.quotePath=false', ...given], QUIET);
export const namesOf = text => text.split('\0').filter(Boolean);

/** What `npm run lint -- ...` was asked: the files, and whether the list is written anew. */
export function asked(given) {
  const at = given.indexOf('--grow'), reason = at < 0 ? '' : given[at + 1] || '';
  const names = given.filter((word, index) => !word.startsWith('--') && (at < 0 || index !== at + 1));
  return { files: names.map(file => path.relative(root, path.resolve(file)).replaceAll('\\', '/')), update: given.includes('--update'), reason };
}

// The tool starts a program of its own for the types, so both have to end.
function end(child) {
  // oxlint-disable-next-line rex/end-by-number -- it runs still, so the number is its own
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).once('error', () => child.kill());
  else child.kill();
}
function output(command, given, { cwd, limit }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, given, { cwd, windowsHide: true });
    let late = false;
    const timer = limit ? setTimeout(() => { late = true; end(child); }, limit) : undefined;
    const parts = [], trouble = [];
    child.stdout.on('data', part => parts.push(part));
    child.stderr.on('data', part => trouble.push(part));
    child.once('error', reject);
    child.once('close', () => { clearTimeout(timer); resolve({ late, text: Buffer.concat(parts).toString('utf8'), trouble: Buffer.concat(trouble).toString('utf8') }); });
  });
}

/** Every break in these files (all code without a list), as { file, line, rule, says }. limit: after so long the rules that need types are left out (late). */
export async function breaksIn(files = FOLDERS, { cwd = root, types = true, limit = 0 } = {}) {
  if (!files.length) return { breaks: [], rules: 0 };
  const tool = path.join(root, TOOL);
  if (!existsSync(tool)) throw new Error('The code check is not installed here. Link node_modules to the shared packages (see CLAUDE.md, Packages), then try again.');
  const given = [tool, ...(types ? ['--type-aware'] : []), '--no-error-on-unmatched-pattern', '-f', 'json'];
  const { text, trouble, late } = await output(process.execPath, [...given, ...files], { cwd, limit });
  if (late) return { ...await breaksIn(files, { cwd, types: false }), late };
  let told;
  try { told = JSON.parse(text); } catch { throw new Error(`The code check could not run:\n${(trouble || text).slice(0, 2000)}`); }
  const breaks = told.diagnostics.map(item => ({
    file: item.filename.replaceAll('\\', '/'), line: item.labels?.[0]?.span?.line || 1, rule: item.code || 'syntax', says: item.message.split('\n')[0], help: item.help || '',
  }));
  return { breaks, rules: told.number_of_rules };
}

export function countsOf(breaks) {
  const counts = {};
  for (const { file, rule } of breaks) { counts[file] ||= {}; counts[file][rule] = (counts[file][rule] || 0) + 1; }
  return counts;
}
export const readList = text => JSON.parse(text);
export const loadList = () => existsSync(path.join(root, LIST)) ? readList(readFileSync(path.join(root, LIST), 'utf8')) : { grown: [], files: {} };

/** The breaks of every file and rule that has more of them than the list allows. */
export function newOnes(breaks, old) {
  const counts = countsOf(breaks);
  return breaks.filter(({ file, rule }) => counts[file][rule] > (old[file]?.[rule] || 0));
}

export function totals(files) {
  const sums = {};
  for (const rules of Object.values(files)) for (const [rule, count] of Object.entries(rules)) sums[rule] = (sums[rule] || 0) + count;
  return sums;
}
/** Rules with more old breaks than before. Code that moved to another file does not count: the sum stays the same. */
export function grownRules(before, now) {
  const was = totals(before.files);
  return Object.entries(totals(now.files)).filter(([rule, count]) => count > (was[rule] || 0)).map(([rule, count]) => ({ rule, from: was[rule] || 0, to: count }));
}

/** The lines a change touches: Map of file to [first, last] pairs. */
export function changedLines(...against) {
  const lines = new Map(); let file = '';
  for (const line of git('diff', '-U0', '--no-color', '--no-ext-diff', '--dst-prefix=b/', '--diff-filter=ACMR', ...against).split('\n')) {
    if (line.startsWith('+++ ')) { file = line.slice(4).replace(/^b\//, '').trim(); lines.set(file, []); }
    const part = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (part && part[2] !== '0') lines.get(file)?.push([Number(part[1]), Number(part[1]) + Number(part[2] || 1) - 1]);
  }
  return lines;
}
export const touches = (lines, file, from, to = from) => (lines.get(file) || []).some(([first, last]) => first <= to && from <= last);

/** Where a file already had breaks of the rule, only those on changed lines are shown: the new one is among them. */
export function shown(breaks, lines) {
  if (!lines) return breaks;
  const groups = Map.groupBy(breaks, item => `${item.file}|${item.rule}`);
  return [...groups.values()].flatMap(group => { const here = group.filter(item => touches(lines, item.file, item.line)); return here.length ? here : group.slice(0, 3); });
}

const MOST_SHOWN = 40;
export function explain(breaks) {
  const lines = breaks.slice(0, MOST_SHOWN).map(({ file, line, rule, says, help }) => `  ${file}:${line}  ${says}${help ? ` ${help.split('\n')[0]}` : ''}  [${rule}]`);
  if (breaks.length > MOST_SHOWN) lines.push(`  and ${breaks.length - MOST_SHOWN} more`);
  return lines.join('\n');
}
