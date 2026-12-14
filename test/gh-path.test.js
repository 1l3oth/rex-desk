import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { windowsGh } from '../src/processes.js';
import { ghProblem } from '../src/github.js';

const env = { PATH: 'C:\\Windows\\system32;C:\\Windows', ProgramFiles: 'C:\\Program Files', USERPROFILE: 'C:\\Users\\a', LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' };

test('gh is found in its install folder when the PATH Rex Desk started with lacks it', () => {
  const installed = path.join('C:\\Program Files', 'GitHub CLI', 'gh.exe');
  assert.equal(windowsGh({ env, exists: file => file === installed }), installed);
});

test('a gh on PATH wins over the install folders, and none found gives an empty answer', () => {
  const onPath = path.join('D:\\tools', 'gh.exe');
  assert.equal(windowsGh({ env: { ...env, PATH: `D:\\tools;${env.PATH}` }, exists: file => file === onPath || file.includes('GitHub CLI') }), onPath);
  assert.equal(windowsGh({ env, exists: () => false }), '');
});

test('gh failures become plain messages for missing and signed out', () => {
  assert.match(ghProblem(Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' })).message, /not installed.*cli\.github\.com/);
  assert.match(ghProblem(Object.assign(new Error('failed'), { stderr: 'To get started with GitHub CLI, please run:  gh auth login' })).message, /not signed in.*Settings > Projects/);
  const other = new Error('pull request already exists');
  assert.equal(ghProblem(other), other);
});
