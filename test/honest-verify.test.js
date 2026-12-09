import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store, defaults, now } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { Memory } from '../src/memory.js';
import { createMcp } from '../src/mcp.js';
import { axChecks } from '../src/verify-profile.js';
import { git } from '../src/processes.js';
import { temporary } from './helpers.js';

const idle = () => ({ start: async () => ({ status: 'completed' }), interrupt: async () => {}, close() {} });
const exit = code => `node -e "process.exit(${code})"`;
async function setup(name, files = {}) {
  const original = path.join(temporary(name), 'repo');
  mkdirSync(original);
  await git(original, ['init', '-b', 'develop']);
  await git(original, ['config', 'user.name', 'Rex Desk Test']); await git(original, ['config', 'user.email', 'test@example.invalid']);
  writeFileSync(path.join(original, 'README.md'), 'fixture\n');
  for (const [file, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(original, file)), { recursive: true }); writeFileSync(path.join(original, file), text); }
  await git(original, ['add', '.']); await git(original, ['commit', '-m', 'Initial test fixture']);
  const store = new Store(temporary(`${name}-store`));
  store.saveConfig({ ...defaults, autonomy: false, repositories: [{ id: 'repo', name: 'repo', path: original, baseBranch: 'develop', targetBranch: 'develop' }] });
  store.put('run', 'run-v', { id: 'run-v', role: 'worker', taskId: 'task-1', repositoryId: 'repo', worktree: original, port: 1, state: 'running', createdAt: now() });
  return { store, desk: new Desk(store, { root: temporary(`${name}-root`), runnerFactory: idle }) };
}
const yaml = commands => `schemaVersion: 1\nproject:\n  name: fixture\ncommands:\n# a comment at the margin\n${Object.entries(commands).map(([key, value]) => `  ${key}: ${value}`).join('\n')}\ntools:\n  codebase:\n    enabled: true\n`;

test('a project with no test command is NOT TESTED, never passed, and finish does not call it ready', async () => {
  const { store, desk } = await setup('no-tests');
  const none = await desk.verify('run-v');
  assert.equal(none.passed, false, 'nothing ran, so nothing passed');
  assert.equal(none.result, 'NOT TESTED'); assert.equal(none.noTests, true);
  assert.match(none.note, /NOT TESTED/);
  const done = await desk.finish('run-v', 'Changed the readme.', { score: 1, requiresHumanReview: true, reason: 'A one-line readme change.' });
  assert.equal(done.readyForReview, false);
  assert.equal(store.get('run', 'run-v').state, 'needs_evidence');
  store.close();
});

test('.ax/project.yaml checks run one by one, each with its own evidence, and a failure leaves the rest NOT TESTED', async () => {
  const { store, desk } = await setup('ax-fail', { '.ax/project.yaml': yaml({ build: exit(0), lint: exit(0), test: exit(3), typecheck: exit(0), security: 'npm audit' }) });
  const result = await desk.verify('run-v');
  assert.equal(result.passed, false); assert.equal(result.result, 'FAIL'); assert.equal(result.source, 'project.yaml');
  assert.deepEqual(result.checks.map(check => [check.name, check.result]), [['build', 'PASS'], ['lint', 'PASS'], ['typecheck', 'PASS'], ['test', 'FAIL']], 'security is not a check, and the order is the pipeline order');
  assert.equal(result.exitCode, 3);
  const evidence = store.list('artifact').filter(item => item.runId === 'run-v').map(item => item.title).sort();
  assert.deepEqual(evidence, ['Failing test output', 'Passing build output', 'Passing lint output', 'Passing typecheck output']);
  store.close();
});

test('after a failing check the later ones are NOT TESTED and are not run', async () => {
  const { store, desk } = await setup('ax-stop', { '.ax/project.yaml': yaml({ build: exit(2), test: exit(0) }) });
  const result = await desk.verify('run-v');
  assert.deepEqual(result.checks.map(check => [check.name, check.result, check.exitCode]), [['build', 'FAIL', 2], ['test', 'NOT TESTED', null]]);
  assert.equal(store.list('artifact').filter(item => item.runId === 'run-v').length, 1, 'only the check that ran leaves evidence');
  store.close();
});

test('.ax checks that all pass verify the run, and a command saved in Settings still wins', async () => {
  const { store, desk } = await setup('ax-pass', { '.ax/project.yaml': yaml({ lint: exit(0), test: exit(0) }) });
  const passed = await desk.verify('run-v');
  assert.equal(passed.passed, true); assert.equal(passed.result, 'PASS');
  assert.deepEqual(passed.checks.map(check => check.result), ['PASS', 'PASS']);
  store.saveConfig({ ...store.config(), repositories: store.config().repositories.map(item => ({ ...item, testCommand: exit(0) })) });
  const settings = await desk.verify('run-v');
  assert.equal(settings.source, 'settings'); assert.deepEqual(settings.checks.map(check => check.name), ['test']);
  store.close();
});

test('the .ax reader keeps only build, lint, typecheck and test, in pipeline order, and skips gates turned off', () => {
  const root = temporary('ax-read');
  mkdirSync(path.join(root, '.ax'));
  writeFileSync(path.join(root, '.ax', 'project.yaml'), [
    'commands:', '  # pnpm workspace', '  test: "pnpm test"  # quoted', '  lint: pnpm lint', '  typecheck: pnpm tsc', '  build: pnpm build', '  security: pnpm audit', '  nested:', '    deep: no',
    'quality:', '  typecheck: false', '  tests: true', 'limits:', '  build: ignored',
  ].join('\n'));
  assert.deepEqual(axChecks(root), [{ name: 'build', command: 'pnpm build' }, { name: 'lint', command: 'pnpm lint' }, { name: 'test', command: 'pnpm test' }]);
  assert.deepEqual(axChecks(temporary('ax-none')), [], 'no file, no checks');
});

test('desk_set_playbook keeps each step\'s signal: given, or kept from the step with the same id', async () => {
  const root = temporary('sig-root'), home = temporary('sig-home'), memory = new Memory(home), directory = path.join(root, 'app');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, '.git', 'HEAD'), 'ref: refs/heads/main\n'); writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'app' }));
  memory.scan({ roots: [root] });
  const desk = { authorize: () => {}, run: () => null, projectOf: () => '', memory, store: { get: () => null } };
  const server = createMcp(desk, { role: 'coordinator', runId: '' }), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  const set = input => client.callTool({ name: 'desk_run', arguments: { use: 'desk_set_playbook', input } });
  const answer = await set({ project: 'app', steps: [{ name: 'Plan' }, { name: 'Build', signal: 'tests' }, { name: 'Review', owner: 'reviewer', signal: 'review' }, { name: 'Ship', signal: 'publish' }] });
  assert.notEqual(answer.isError, true, JSON.stringify(answer.content));
  const saved = memory.playbook('app');
  assert.deepEqual(saved.steps.map(step => step.signal), ['owner', 'tests', 'review', 'publish']);
  await set({ project: 'app', steps: saved.steps.map(({ id, name }) => ({ id, name: `${name}!` })) });
  assert.deepEqual(memory.playbook('app').steps.map(step => step.signal), ['owner', 'tests', 'review', 'publish'], 'renaming steps never drops their signals');
  await client.close();
});
