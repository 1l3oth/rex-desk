import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { Store, defaults, now } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { git } from '../src/processes.js';
import { pushProblem } from '../src/push-problem.js';
import { temporary } from './helpers.js';

async function project(name) {
  const directory = temporary(name), origin = path.join(directory, 'origin.git'), repository = path.join(directory, 'repo'), tree = path.join(directory, 'tree');
  mkdirSync(repository); mkdirSync(origin); await git(repository, ['init', '-b', 'main']); await git(repository, ['config', 'user.name', 'Test']); await git(repository, ['config', 'user.email', 'test@example.invalid']);
  await git(repository, ['commit', '--allow-empty', '-m', 'First']); await git(origin, ['init', '--bare', '-b', 'main']); await git(repository, ['remote', 'add', 'origin', origin]); await git(repository, ['push', '-q', 'origin', 'main']);
  await git(repository, ['worktree', 'add', '-q', '-b', 'temp/rex/fix', tree, 'HEAD']); const baseCommit = await git(tree, ['rev-parse', 'HEAD']); await git(tree, ['commit', '--allow-empty', '-m', 'fix: it']);
  const store = new Store(temporary(`${name}-store`)); store.saveConfig({ ...defaults, repositories: [{ id: 'repo-1', name: 'studybook', path: repository, baseBranch: 'main', targetBranch: 'main', push: 'direct' }] });
  const desk = new Desk(store, { root: temporary(`${name}-root`) }); store.put('task', 'task-1', { id: 'task-1', title: 'Fix', active: true, sourceName: 'Rex Desk', externalId: '1' });
  store.put('run', 'run-1', { id: 'run-1', role: 'worker', state: 'ready_for_review', taskId: 'task-1', repositoryId: 'repo-1', branch: 'temp/rex/fix', worktree: tree, baseCommit, targetBranch: 'main', createdAt: now() });
  const hook = (folder, file, lines) => { const at = path.join(folder, 'hooks', file); mkdirSync(path.dirname(at), { recursive: true }); writeFileSync(at, `#!/bin/sh\n${lines}\n`); chmodSync(at, 0o755); };
  const why = async run => { try { await run(); } catch (error) { return error; } assert.fail('the push should have failed'); };
  return { origin, repository, tree, desk, store, hook, why };
}

test('a direct push stopped by the project\'s own check says so, with the line that matters and no token or address', async () => {
  const { repository, desk, store, hook, why } = await project('push-check'), gitFolder = path.join(repository, '.git');
  hook(gitFolder, 'pre-push', 'echo "> studybook@1.0.0 check"; echo "0 errors in docs"; echo "src/app.js  3:1  error  total is not defined, rejected"; echo "2 problems"; echo "npm error Lifecycle script failed"; exit 1');
  const told = (await why(() => desk.requestPublish('run-1', {}))).message;
  assert.match(told, /check .*before a push.* failed/i); assert.match(told, /src\/app\.js {1,2}3:1 +error +total is not defined/); assert.doesNotMatch(told, /Command failed|npm error|Rebase onto/); assert.equal(told.split('\n').length, 1);
  const token = `ghp_${'a1B2'.repeat(9)}`; hook(gitFolder, 'pre-push', `echo "Error: 401 from https://rex:${token}@github.com/x/y sign in at https://github.com/login/device?user_code=ABCD-1234 token=${token}"; exit 1`);
  const hidden = (await why(() => desk.requestPublish('run-1', {}))).message; assert.match(hidden, /401 from/); assert.doesNotMatch(hidden, /ghp_|a1B2|login\/device|ABCD-1234|https?:/);
  store.close();
});

test('a push that ran out of time says so, with the last thing it said', async () => {
  const { repository, tree, store, hook, why } = await project('push-slow'); hook(path.join(repository, '.git'), 'pre-push', 'echo "running 900 tests"; sleep 8');
  const told = pushProblem(await why(() => git(tree, ['push', 'origin', 'HEAD:refs/heads/main'], { limit: 2500 })), 'main');
  assert.match(told, /not done after 20 minutes/); assert.match(told, /running 900 tests/); store.close();
});

test('a push refused by the other side is not blamed on the check, and only a branch that is behind is told to rebase', async () => {
  const { origin, repository, desk, store, hook, why } = await project('push-refused');
  hook(origin, 'pre-receive', 'echo "error: main is protected"; exit 1'); const refused = (await why(() => desk.requestPublish('run-1', {}))).message;
  assert.match(refused, /main is protected/); assert.doesNotMatch(refused, /Rebase onto|before a push|Command failed/);
  hook(origin, 'pre-receive', 'exit 0'); await git(repository, ['commit', '--allow-empty', '-m', 'Second']); await git(repository, ['push', '-q', 'origin', 'main']);
  assert.match((await why(() => git(path.join(repository, '..', 'tree'), ['push', 'origin', 'HEAD:refs/heads/main']).catch(error => { throw new Error(pushProblem(error, 'main')); }))).message, /Rebase onto origin\/main/); store.close();
  assert.match(pushProblem({ message: 'Command failed', stderr: "fatal: unable to access 'https://rex:secretpass@github.com/x/y/': Could not resolve host: github.com\n" }, 'main'), /Could not resolve host/);
  assert.doesNotMatch(pushProblem({ message: 'Command failed', stderr: "fatal: Authentication failed for 'https://rex:secretpass@github.com/x/y/'\n" }, 'main'), /secretpass|https/);
});

test('a check that passed is never named as the reason, and a branch that does not exist is not blamed on the check', () => {
  const failed = stdout => pushProblem({ message: 'Command failed', stdout, stderr: "error: failed to push some refs to 'origin'\n" }, 'main');
  assert.match(failed('✔ a missing file is refused (3ms)\nError: exit 1\n✖ the total is right (5ms)\nℹ fail 1\n'), /It said: ✖ the total is right/);
  assert.match(failed('ok 1 - a missing file is refused\nnot ok 2 - the total is right\n'), /It said: not ok 2 - the total is right/);
  assert.match(failed('✔ a missing file is refused\n'), /did not say why/);
  assert.match(failed('✔ 12 passed, ✖ 3 failed\n'), /It said: ✔ 12 passed, ✖ 3 failed/); assert.match(failed('OK: lint done, 2 tests failed\n'), /2 tests failed/);
  assert.match(failed('src/app.js\n  3:1  error  total is not defined  no-undef\n\n✖ 1 problem (1 error, 0 warnings)\n'), /It said: 3:1 +error +total is not defined/);
  assert.match(failed('Checking\n✖ 2 problems\nBye\n'), /It said: ✖ 2 problems/);
  const gone = pushProblem({ message: 'Command failed', stderr: "error: src refspec nope does not match any\nerror: failed to push some refs to 'origin'\n" }, 'main');
  assert.match(gone, /src refspec nope does not match any/); assert.doesNotMatch(gone, /check this project runs/);
});
