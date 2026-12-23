import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import semver from 'semver';
import { nodeAdvice, unsafeNode } from '../src/node-version.js';

const root = fileURLToPath(new URL('..', import.meta.url)), read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const FINE = ['v24.0.0', 'v24.22.1', 'v24.99.0', 'v26.15.1', 'v26.15.2', 'v26.16.0', 'v27.0.0-alpha.0.4.0', 'v27.0.0-alpha.0.4.1', 'v27.0.0-alpha.0.5.0', 'v27.0.0-alpha.1.0.0', 'v27.0.0', 'v28.1.0'];
const UNSAFE = ['v26.0.0', 'v26.9.3', 'v26.13.1', 'v26.14.0', 'v26.15.0', 'v27.0.0-alpha.0.0.0', 'v27.0.0-alpha.0.1.1', 'v27.0.0-alpha.0.3.0'];

test('the Node versions with the JSON.parse hole are known, and every fixed one is accepted', () => {
  assert.deepEqual(FINE.filter(version => unsafeNode(version)), []); assert.deepEqual(UNSAFE.filter(version => !unsafeNode(version)), []);
});

test('package.json leaves out the same versions, in the file and in the lock', () => {
  const range = JSON.parse(read('package.json')).engines.node; assert.equal(JSON.parse(read('package-lock.json')).packages[''].engines.node, range);
  // npm looks at it with includePrerelease.
  for (const includePrerelease of [true, false]) { assert.deepEqual(FINE.filter(version => !semver.satisfies(version, range, { includePrerelease })), []); assert.deepEqual([...UNSAFE, 'v22.13.0'].filter(version => semver.satisfies(version, range, { includePrerelease })), []); }
});

// Runs a file as if it were on another Node version.
const as = (version, ...files) => spawnSync(process.execPath, ['--import', `data:text/javascript,Object.defineProperty(process,'version',{value:'${version}'})`, ...files], { cwd: root, encoding: 'utf8', timeout: 60000 });

test('an installer is not made with such a Node: it stops before anything is built, with what to install', () => {
  const result = as('v26.13.1', 'desktop/stage.mjs'); assert.notEqual(result.status, 0); assert.ok(result.stderr.includes(nodeAdvice('v26.13.1')), result.stderr); assert.equal(result.stdout, '');
});

test('the launcher gets the line to show on such a Node, and nothing on a fixed one', () => {
  assert.equal(as('v26.15.0', 'src/node-version.js').stdout.trim(), nodeAdvice('v26.15.0')); for (const version of ['v24.22.1', 'v26.15.1']) assert.equal(as(version, 'src/node-version.js').stdout, '');
});
