// Checks one change, and says in plain words what to do when it cannot go in.
//   node lint/change-check.mjs                    what is staged now (.githooks/pre-commit)
//   node lint/change-check.mjs --message <file>   the text of a commit (.githooks/commit-msg)
//   node lint/change-check.mjs --base <commit>    everything since that commit (CI)
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { BOOK, LIST, breaksIn, changedLines, explain, git, grownRules, isCode, loadList, namesOf, newOnes, readList, root, shown } from './rules.mjs';
import { missingImports } from './imports.mjs';
import { newCopies } from './new-copies.mjs';

const AI_AUTHOR = /^\s*co-authored-by:.*(?:claude|anthropic|openai|chatgpt|codex|gemini|copilot|cursor|devin)|generated with \[?(?:claude|codex|cursor|gemini)/im;
const AI_LINE = 'The commit text names an AI as an author. Take out the "Co-Authored-By" or "Generated with" line and commit again.';
export const namesAi = text => AI_AUTHOR.test(text);

// A file staged only in part: what goes into the commit is checked, not what lies in the folder. Without its neighbours there is no type check.
const HALF = '.local/staged';
async function halfStaged(files) {
  if (!files.length) return [];
  const place = path.join(root, HALF);
  rmSync(place, { recursive: true, force: true });
  try {
    mkdirSync(path.join(place, 'lint'), { recursive: true });
    execFileSync('git', ['checkout-index', `--prefix=${HALF}/`, '--', ...files], { cwd: root, windowsHide: true });
    for (const file of ['.oxlintrc.json', 'lint/our-rules.js']) copyFileSync(path.join(root, file), path.join(place, file));
    return (await breaksIn(files, { cwd: place, types: false })).breaks;
  } finally { rmSync(place, { recursive: true, force: true }); }
}

// A commit waits for this on a busy computer too. CI has no limit.
const TYPES_MS = 10_000;
async function code(files, { staged, against }) {
  const changed = staged ? new Set(namesOf(git('diff', '-z', '--name-only'))) : new Set();
  const [whole, half] = await Promise.all([breaksIn(files.filter(file => !changed.has(file)), { limit: staged ? TYPES_MS : 0 }), halfStaged(files.filter(file => changed.has(file)))]);
  if (whole.late) console.error('This computer is busy, so the rules about promises and types were left out here. CI checks them.');
  const fresh = newOnes([...whole.breaks, ...half], loadList().files);
  if (!fresh.length) return '';
  return `New code breaks a rule. Repair these lines, stage them and commit again (the rules stand in ${BOOK}):\n${explain(shown(fresh, changedLines(...against)))}`;
}

function list(base) {
  let before;
  try { before = readList(git('show', `${base}:${LIST}`)); } catch { return ''; /* the list came with this change */ }
  const now = loadList(), grown = grownRules(before, now);
  if (!grown.length || now.grown.length > before.grown.length) return '';
  return `The list of old breaks grew (${grown.map(({ rule, from, to }) => `${rule}: ${from} to ${to}`).join(', ')}). It may only shrink: take ${LIST} back and repair the new code.`;
}

async function design(files) {
  if (!files.some(file => /^(?:ui\/src|public)\/.*\.(?:tsx?|css|json)$/.test(file))) return '';
  const { explain: say, newBreaks } = await import('../scripts/design-check.mjs');
  const breaks = newBreaks();
  return breaks.length ? `The page breaks a design rule. Repair it:\n${breaks.slice(0, 20).map(item => `  ${say(item)}`).join('\n')}` : '';
}

async function khmer(files) {
  if (!files.some(file => /^(?:ui\/src|public)\//.test(file) || file === 'src/doing-line.js')) return '';
  const { collectKeys, loadLanguage } = await import('../scripts/i18n-keys.mjs');
  const known = loadLanguage('km'), missing = [...collectKeys()].filter(([key]) => !(key in known));
  return missing.length ? `Text without Khmer. Add it to public/i18n/km.json:\n${missing.slice(0, 20).map(([key, places]) => `  ${places[0]}  ${JSON.stringify(key)}`).join('\n')}` : '';
}

async function imports(files, { staged }) {
  const named = files.filter(isCode);
  if (!named.length) return '';
  const half = staged ? new Set(namesOf(git('diff', '-z', '--name-only'))) : new Set();
  const texts = named.map(file => [file, half.has(file) ? git('show', `:${file}`) : readFileSync(path.join(root, file), 'utf8')]);
  const missing = missingImports(texts, new Set(namesOf(git('ls-files', '-z'))));
  return missing.length ? `A file this change needs is not in it. Add it with git add <file>:\n${missing.map(({ file, wanted }) => `  ${file} imports ${wanted}`).join('\n')}` : '';
}

async function nextCommit() {
  const files = namesOf(git('diff', '--cached', '-z', '--name-only', '--diff-filter=ACMR'));
  const found = await Promise.all([code(files.filter(isCode), { staged: true, against: ['--cached'] }), design(files), khmer(files), imports(files, { staged: true })]);
  return files.includes(LIST) ? [...found, list('HEAD')] : found;
}

// A push that made a branch, or took commits back, has no base that is still there.
function realBase(base) {
  try { return git('merge-base', base, 'HEAD').trim(); } catch { return git('rev-parse', 'HEAD~1').trim(); }
}
async function since(given) {
  const base = realBase(given), files = namesOf(git('diff', '-z', '--name-only', '--diff-filter=ACMR', base, 'HEAD')).filter(file => existsSync(path.join(root, file)));
  const messages = git('log', '--no-merges', '--format=%B%x00', `${base}..HEAD`).split('\0');
  const found = await Promise.all([code(files.filter(isCode), { against: [base, 'HEAD'] }), design(files), khmer(files), imports(files, { staged: false })]);
  return [...found, list(base), newCopies(base), messages.some(namesAi) ? AI_LINE : ''];
}

async function run([how, value]) {
  if (how === '--message') return [namesAi(readFileSync(value, 'utf8')) ? AI_LINE : ''];
  return how === '--base' ? since(value) : nextCommit();
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.join(root, 'lint', 'change-check.mjs')) {
  const found = (await run(process.argv.slice(2)).catch(error => [error.message])).filter(Boolean);
  if (found.length) { console.error(`\nNot accepted yet.\n\n${found.join('\n\n')}\n`); process.exitCode = 1; }
}
