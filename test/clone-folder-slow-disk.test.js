import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git, gitLimit } from '../src/processes.js';
import { testFolder } from './test-desk.js';

function project(dir) {
  const run = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { stdio: 'pipe', windowsHide: true });
  run('init', '-q', '-b', 'main'); writeFileSync(path.join(dir, 'a.txt'), 'a\n'); run('add', 'a.txt'); run('commit', '-q', '-m', 'first');
  return dir;
}

test('filling a new work folder gets 30 minutes, a push with the project\'s own checks 20, any other git command 2', () => {
  assert.equal(gitLimit(['worktree', 'add', '-b', 'x', 'folder', 'main']), 30 * 60000);
  for (const args of [['push', 'origin', 'HEAD:refs/heads/dev'], ['push', '-u', '--force', 'origin', 'topic']]) assert.equal(gitLimit(args), 20 * 60000, args.join(' '));
  for (const args of [['status'], ['worktree', 'list'], ['worktree', 'remove', 'folder']]) assert.equal(gitLimit(args), 2 * 60000, args.join(' '));
});

test('a work folder that cannot be made says why in one plain line, without git output', async t => {
  const { dir, remove } = testFolder('slow-folder'); t.after(remove); project(dir);
  // A slow disk: git waits for this hook after it filled the folder.
  const hook = path.join(dir, '.git', 'hooks', 'post-checkout'); writeFileSync(hook, '#!/bin/sh\necho "Updating files: 1% (1/100)" >&2\nsleep 4\n'); chmodSync(hook, 0o755);
  await assert.rejects(git(dir, ['worktree', 'add', '-b', 'slow', path.join(dir, 'slow'), 'main'], { limit: 1500 }), error => { assert.equal(error.message, 'Making its work folder took too long, because the disk is very busy. Try again in a while.'); return true; });
  await assert.rejects(git(dir, ['worktree', 'add', '-b', 'main', path.join(dir, 'taken'), 'main']), error => { assert.match(error.message, /^Its work folder could not be made: .*already exists/); assert.doesNotMatch(error.message, /Command failed|\n/); return true; });
  await new Promise(resolve => { setTimeout(resolve, 3500); }); // the hook outlives git and holds the folder
});
