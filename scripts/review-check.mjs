// CI check: a change to ui/src carries its review answers. A commit (or a pull request body) that changes ui/src needs a
// "Design review:" block with the 4 answers of docs/DESIGN-RULES.md "Review before finishing"; one that changes a page,
// screen, panel or modal also needs a "Layout review:" block with the 5 answers of docs/LAYOUT-RULES.md "Acceptance check".
// One answer per line under the heading, up to the next blank line:
//   Design review:
//   1. ...
//   2. ...
// A pushed commit without its block is answered by a later commit of the same push that names its hash (7 signs or more) and has the whole block.
//   node scripts/review-check.mjs --range <from>..<to>     checks each commit in the range (a push)
//   node scripts/review-check.mjs --pr <base> <head>       checks the PR_BODY environment variable against the whole pull request
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Commits up to this one came before the check and are never held to it (a release push carries them to master).
export const SINCE = '01dd0ba';
export const BLOCKS = {
  design: { heading: 'Design review:', answers: 4, where: 'docs/DESIGN-RULES.md "Review before finishing"' },
  layout: { heading: 'Layout review:', answers: 5, where: 'docs/LAYOUT-RULES.md "Acceptance check"' },
};
// A path that names a page, screen, panel or modal (or anything under ui/src/features, where the pages live).
const SURFACE = /^ui\/src\/features\/|(?:^|[/._-])(?:pages?|screens?|panels?|modals?|dialogs?|sheets?|views?|windows?)(?:[/._-]|$)/i;

export function needs(files) {
  const ui = files.filter(file => file.startsWith('ui/src/'));
  return { design: ui.length > 0, layout: ui.some(file => SURFACE.test(file)), ui };
}

// The answers under a heading: the lines after it, up to a blank line or the next "... review:" heading.
export function answers(text, heading) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const at = lines.findIndex(line => line.trim().toLowerCase().startsWith(heading.toLowerCase()));
  if (at < 0) return null;
  const found = [], inline = lines[at].trim().slice(heading.length).trim();
  if (inline) found.push(inline);
  for (const line of lines.slice(at + 1)) {
    const plain = line.trim();
    if (!plain && !found.length) continue; // blank lines right under the heading
    if (!plain || /^[\w ]+ review:/i.test(plain) || plain.startsWith('#')) break;
    found.push(plain);
  }
  // A question left as it is (the pull request template's own lines end in "?") is not an answer.
  return found.map(line => line.replace(/^(?:[-*]|\d+[.)])\s*/, '').trim()).filter(line => line.length >= 3 && !line.endsWith('?'));
}

// What a message is missing for the files it changes, in plain words. Empty when it is fine. later: the messages that answer for it.
export function missing(text, files, later = []) {
  const need = needs(files), out = [];
  for (const kind of ['design', 'layout']) {
    if (!need[kind]) continue;
    const { heading, answers: count, where } = BLOCKS[kind], got = answers(text, heading);
    if (later.some(message => (answers(message, heading) ?? []).length >= count)) continue;
    if (!got) out.push(`no "${heading}" block (${count} answers, one per line, from ${where})`);
    else if (got.length < count) out.push(`"${heading}" has ${got.length} of ${count} answers (${where})`);
  }
  return out;
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
const before = sha => { try { git('merge-base', '--is-ancestor', sha, SINCE); return true; } catch { return false; } };
const filesOf = (...range) => git('diff', '--name-only', ...range).split('\n').filter(Boolean);

// The messages of the commits after this one, up to the end of the range, that name it by its hash.
const answeredLater = (sha, end) => git('log', '--ancestry-path', '--format=%B%x00', `${sha}..${end}`).split('\0')
  .filter(message => (message.match(/\b[0-9a-f]{7,40}\b/g) ?? []).some(name => sha.startsWith(name)));

export function checkRange(range) {
  const problems = [], end = range.split('..')[1];
  for (const sha of git('rev-list', '--no-merges', range).split('\n').filter(Boolean)) {
    if (before(sha)) continue;
    const files = filesOf(`${sha}^`, sha);
    if (!needs(files).ui.length) continue;
    const lack = missing(git('log', '-1', '--format=%B', sha), files, answeredLater(sha, end));
    if (lack.length) problems.push(`${sha.slice(0, 7)} "${git('log', '-1', '--format=%s', sha).slice(0, 70)}" changes ${needs(files).ui.slice(0, 3).join(', ')}${needs(files).ui.length > 3 ? ' and more' : ''}, but its message has ${lack.join(', and ')}.`);
  }
  return problems;
}

export function checkPull(body, base, head) {
  const files = filesOf(`${base}...${head}`), lack = missing(body, files);
  return lack.length ? [`This pull request changes ${needs(files).ui.slice(0, 3).join(', ')}, but its description has ${lack.join(', and ')}.`] : [];
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [mode, a, b] = process.argv.slice(2);
  let problems;
  if (mode === '--range') {
    // A new branch or a forced push has no usable "before": check the last commit only.
    const [from, to] = a.split('..'), known = from && !/^0+$/.test(from) && (() => { try { git('cat-file', '-e', `${from}^{commit}`); return true; } catch { return false; } })();
    problems = checkRange(known ? `${from}..${to}` : `${to}~1..${to}`);
  } else if (mode === '--pr') problems = checkPull(process.env.PR_BODY || '', a, b);
  else { console.error('Use --range <from>..<to> or --pr <base> <head>.'); process.exit(2); }
  for (const line of problems) console.log(line);
  console.log(problems.length ? `\nA change to ui/src needs its review answers in the commit message (or the pull request description). Add the missing blocks, one answer per line: amend the commit if it is not pushed yet, or answer in a follow-up commit that names it.` : 'Review answers are there for every ui/src change.');
  process.exitCode = problems.length ? 1 : 0;
}
