import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { answers, missing, needs } from '../scripts/review-check.mjs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const design = 'Design review:\n1. Nothing generic: it reuses the chat card.\n2. No decoration added.\n3. Focus and loading states are there.\n4. Checked the token names in chat.css.';
const layout = 'Layout review:\n1. The page viewer.\n2. The stage width.\n3. pv-bar, btn small.\n4. No centered column.\n5. Yes.';

test('which changes need which answers: ui/src needs the design block, a page, screen, panel or modal also the layout block, docs and server code nothing', () => {
  assert.deepEqual(needs(['docs/DESIGN-RULES.md', 'src/server.js', 'test/x.test.js']), { design: false, layout: false, ui: [] });
  assert.equal(needs(['ui/src/lib/downloads.ts']).design, true);
  assert.equal(needs(['ui/src/lib/downloads.ts']).layout, false);
  for (const file of ['ui/src/features/agents/page.tsx', 'ui/src/components/more-sheet.tsx', 'ui/src/components/files/window.tsx', 'ui/src/classic/panel.css', 'ui/src/components/confirm-modal.tsx', 'ui/src/pages/home.tsx']) assert.equal(needs([file]).layout, true, file);
});

test('answers are the lines under the heading, numbered or not, up to a blank line or the next heading', () => {
  assert.equal(answers('fix: x', 'Design review:'), null);
  assert.deepEqual(answers(`fix: x\n\n${design}\n${layout}`, 'Design review:').length, 4);
  assert.deepEqual(answers(`fix: x\n\n${design}\n${layout}`, 'Layout review:').length, 5);
  assert.deepEqual(answers('Design review:\n- one thing\n- two\n\nmore text', 'Design review:'), ['one thing', 'two']);
  // The pull request template: the questions under the heading are not answers until they are replaced.
  assert.equal(missing(read('.github/pull_request_template.md'), ['ui/src/features/x/page.tsx']).length, 2, 'an untouched template does not pass');
  assert.deepEqual(answers('Design review:\n\n1. Reuses the card.\n2. None.', 'Design review:'), ['Reuses the card.', 'None.']);
});

test('a plain message names what is missing', () => {
  const page = ['ui/src/features/agents/page.tsx'];
  assert.deepEqual(missing(`fix: x\n\n${design}\n\n${layout}`, page), []);
  assert.deepEqual(missing('fix: x', ['src/server.js']), []);
  assert.match(missing('fix: x', page).join(' '), /no "Design review:" block \(4 answers.*docs\/DESIGN-RULES\.md.*no "Layout review:" block \(5 answers.*docs\/LAYOUT-RULES\.md/);
  assert.match(missing('fix: x\n\nDesign review:\n1. one\n2. two', ['ui/src/lib/a.ts'])[0], /has 2 of 4 answers/);
});

// A repository of its own, and the check run in it as CI does.
function repository() {
  const repo = mkdtempSync(path.join(tmpdir(), 'review-check-')), script = path.resolve('scripts/review-check.mjs');
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  const run = range => { try { return { code: 0, out: execFileSync(process.execPath, [script, '--range', range], { cwd: repo, encoding: 'utf8' }) }; } catch (error) { return { code: error.status, out: String(error.stdout) }; } };
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T'); git('config', 'commit.gpgsign', 'false');
  mkdirSync(path.join(repo, 'ui/src/features/x'), { recursive: true });
  const commit = (file, text, message) => { writeFileSync(path.join(repo, file), text); git('add', '-A'); git('commit', '-qm', message); return git('rev-parse', 'HEAD'); };
  return { repo, git, run, commit, page: 'ui/src/features/x/page.tsx' };
}

test('in a real repository, a UI commit without the answers fails the check and one with them passes', () => {
  const { repo, git, run } = repository();
  try {
    writeFileSync(path.join(repo, 'README.md'), 'a'); git('add', '-A'); git('commit', '-qm', 'start');
    const start = git('rev-parse', 'HEAD');
    writeFileSync(path.join(repo, 'ui/src/features/x/page.tsx'), 'export const A = 1;'); git('add', '-A'); git('commit', '-qm', 'feat: a new page');
    const bare = run(`${start}..HEAD`);
    assert.equal(bare.code, 1); assert.match(bare.out, /"feat: a new page" changes ui\/src\/features\/x\/page\.tsx, but its message has no "Design review:" block/);
    writeFileSync(path.join(repo, 'ui/src/features/x/page.tsx'), 'export const A = 2;'); git('add', '-A'); git('commit', '-qm', `feat: the page again\n\n${design}\n\n${layout}`);
    const answered = run('HEAD~1..HEAD');
    assert.equal(answered.code, 0, answered.out);
    writeFileSync(path.join(repo, 'README.md'), 'b'); git('add', '-A'); git('commit', '-qm', 'docs: words');
    assert.equal(run('HEAD~1..HEAD').code, 0, 'docs only: nothing to answer');
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a later commit that names it answers for a commit, with the whole block and nothing less', () => {
  const { repo, git, run, commit, page } = repository();
  try {
    const start = commit('README.md', 'a', 'start'), bare = commit(page, 'export const A = 1;', 'feat: a new page'), short = bare.slice(0, 7), all = `${start}..HEAD`;
    const after = (...messages) => { git('reset', '-q', '--hard', bare); messages.forEach((message, at) => commit('README.md', `b${at}`, message)); return run(all).code; };
    assert.equal(after(`fix: x\n\nFor ${short}:\n\n${design}\n\n${layout}`), 0);
    assert.equal(after(`For ${bare}\n\n${design}`, `For ${short}\n\n${layout}`), 0, 'each block in a commit of its own');
    assert.equal(after(`fix: x\n\n${design}\n\n${layout}`), 1, 'it names nobody');
    assert.equal(after(`For ${bare.slice(0, 6)}\n\n${design}\n\n${layout}`), 1, 'too short a name');
    assert.equal(after(`For ${start.slice(0, 7)}\n\n${design}\n\n${layout}`), 1, 'it names another one');
    assert.equal(after(`For ${short}`), 1, 'a name alone is no answer');
    assert.equal(after(`For ${short}\n\n${design}`), 1, 'the layout answers are still missing');
    assert.equal(after(`For ${short}\n\n${design.split('\n').slice(0, 3).join('\n')}\n\n${layout}`), 1, 'two of the four design answers');
    assert.equal(after(`For ${short}\n\n${design}\n\n${layout}`), 0);
    commit(page, 'export const A = 2;', 'feat: one more'); assert.equal(run(all).code, 1, 'a commit after the answers has its own to give');
    assert.equal(run(`${start}..${bare}`).code, 1, 'an answer outside the range does not count');
  } finally { rmSync(repo, { recursive: true, force: true }); }
});
