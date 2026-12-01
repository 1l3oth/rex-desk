import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, symlinkSync, readdirSync, lstatSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { safeRemoveWorktree, prepareForInstall, outsideLinks } from '../src/link-guard.js';
import { removeWorktree } from '../src/worktree-cleanup.js';

// 12-01: the main checkout's shared packages were emptied twice, once by npm ci in a worktree whose node_modules linked to them,
// once by git worktree remove --force on such a worktree. Only a throwaway repo and a throwaway packages folder are used here.
const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
function setup() {
  const root = temporary('link-guard'), repo = path.join(root, 'repo'), shared = path.join(root, 'shared', 'node_modules');
  mkdirSync(path.join(shared, 'left-pad'), { recursive: true }); writeFileSync(path.join(shared, 'left-pad', 'index.js'), 'module.exports = 1;\n');
  mkdirSync(path.join(shared, '@scope', 'kit'), { recursive: true }); writeFileSync(path.join(shared, '@scope', 'kit', 'index.js'), 'x\n');
  mkdirSync(repo); writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'repo', version: '1.0.0' }));
  writeFileSync(path.join(repo, 'package-lock.json'), JSON.stringify({ name: 'repo', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'repo', version: '1.0.0' } } }));
  gitIn(repo, 'init', '-q', '-b', 'main'); gitIn(repo, 'add', '.'); gitIn(repo, 'commit', '-q', '-m', 'start');
  const worktree = (name, branch) => { const folder = path.join(root, 'work', name); gitIn(repo, 'worktree', 'add', '-q', '-b', branch, folder, 'main'); return folder; };
  return { root, repo, shared, worktree };
}
const intact = shared => existsSync(path.join(shared, 'left-pad', 'index.js')) && existsSync(path.join(shared, '@scope', 'kit', 'index.js'));

test('removing a worktree whose node_modules is a junction to the shared packages leaves the shared packages whole, even with --force', async () => {
  const { repo, shared, worktree } = setup();
  const folder = worktree('one', 'one');
  symlinkSync(shared, path.join(folder, 'node_modules'), 'junction');
  writeFileSync(path.join(folder, 'scratch.txt'), 'unsaved\n');
  assert.equal(outsideLinks(folder).length, 1);
  await safeRemoveWorktree(repo, folder, { force: true });
  assert.ok(!existsSync(folder), 'the worktree is gone');
  assert.ok(intact(shared), 'the shared packages are untouched');
});

test('a link deeper in the worktree (an app folder\'s node_modules) is found and unlinked too, also by the merged-worktree cleanup', async () => {
  const { repo, shared, worktree } = setup();
  const folder = worktree('two', 'two');
  mkdirSync(path.join(folder, 'packages', 'app'), { recursive: true });
  symlinkSync(shared, path.join(folder, 'packages', 'app', 'node_modules'), 'junction');
  gitIn(folder, 'add', '-A'); // nothing to add: node_modules is a link, and the folder holds only it
  await removeWorktree(repo, folder).catch(() => gitIn(repo, 'worktree', 'remove', '--force', folder));
  assert.ok(intact(shared), 'the shared packages are untouched');
});

test('before setup runs npm ci, a linked node_modules is unlinked (not emptied), so the install makes a real folder of its own', async () => {
  const { shared, worktree } = setup();
  const folder = worktree('three', 'three');
  symlinkSync(shared, path.join(folder, 'node_modules'), 'junction');
  const removed = prepareForInstall(folder);
  assert.equal(removed.length, 1); assert.equal(path.basename(removed[0].path), 'node_modules');
  assert.ok(!existsSync(path.join(folder, 'node_modules')), 'the link is gone');
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--offline', '--no-audit', '--no-fund'], { cwd: folder, shell: process.platform === 'win32', stdio: 'ignore' });
  assert.ok(intact(shared), 'npm ci did not reach the shared packages');
  assert.ok(!existsSync(path.join(folder, 'node_modules')) || !lstatSync(path.join(folder, 'node_modules')).isSymbolicLink(), 'whatever npm made in the worktree is its own, not a link');
  assert.deepEqual(readdirSync(shared).sort(), ['@scope', 'left-pad']);
});

test('links that stay inside the worktree are left alone', async () => {
  const { worktree } = setup();
  const folder = worktree('four', 'four');
  mkdirSync(path.join(folder, 'real')); symlinkSync(path.join(folder, 'real'), path.join(folder, 'alias'), 'junction');
  assert.deepEqual(outsideLinks(folder), []);
});
