import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store, defaults, now } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { setCriteria } from '../src/criteria.js';
import { git } from '../src/processes.js';
import { temporary } from './helpers.js';

const idle = () => ({ start: async () => ({ status: 'completed' }), interrupt: async () => {}, close() {} });
const STEPS = [{ name: 'Build', signal: 'owner' }, { name: 'Verify', owner: 'agent', signal: 'criteria' }, { name: 'Your OK', owner: 'you', signal: 'answered' }];

async function setup(name) {
  const root = temporary(`${name}-projects`), original = path.join(root, 'app');
  mkdirSync(original, { recursive: true });
  await git(original, ['init', '-b', 'develop']);
  await git(original, ['config', 'user.name', 'Rex Desk Test']); await git(original, ['config', 'user.email', 'test@example.invalid']);
  writeFileSync(path.join(original, 'package.json'), JSON.stringify({ name: 'app' }));
  writeFileSync(path.join(original, '.ax-free'), 'fixture\n');
  await git(original, ['add', '.']); await git(original, ['commit', '-m', 'Initial test fixture']);
  const store = new Store(temporary(`${name}-store`));
  store.saveConfig({ ...defaults, autonomy: false, repositories: [{ id: 'repo', name: 'app', path: original, baseBranch: 'develop', targetBranch: 'develop', testCommand: 'node -e "process.exit(0)"' }] });
  const desk = new Desk(store, { root: temporary(`${name}-root`), memoryDirectory: temporary(`${name}-memory`), runnerFactory: idle });
  desk.memory.scan({ roots: [root] });
  desk.memory.setPlaybook('app', STEPS);
  store.put('specialist', 'dev', { id: 'dev', kind: 'specialist', name: 'Dev', slug: 'dev', projectSlug: 'app', provider: 'claude' });
  const task = await desk.localTasks.create({ title: 'Export works', project: 'app' });
  const steps = desk.memory.playbook('app').steps;
  desk.localTasks.moveStep(task.id, steps[1].id, { by: 'test', steps });
  store.put('run', 'run-v', { id: 'run-v', role: 'worker', taskId: task.id, specialistId: 'dev', repositoryId: 'repo', worktree: original, port: 1, state: 'running', createdAt: now() });
  const server = createMcp(desk, { role: 'worker', runId: 'run-v' }), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  const call = async input => {
    const answer = await client.callTool({ name: 'desk_run', arguments: { use: 'desk_criteria', input } });
    const text = answer.content?.[0]?.text || '';
    if (answer.isError) { let message = text; try { message = JSON.parse(text).error || text; } catch {} throw new Error(message); }
    try { return JSON.parse(text); } catch { return text; }
  };
  const evidence = (result = 'passed') => desk.evidence.attach('run-v', 'proof.txt', 'Proof', 'text/plain', { taskId: task.id, result }).id;
  return { store, desk, task, call, evidence, close: async () => { await client.close(); store.close(); } };
}

test('criteria start NOT TESTED; PASS needs real, passing evidence of this task; FAIL and BLOCKED need a note', async () => {
  const { store, task, call, evidence, close } = await setup('crit-rules');
  try {
    const set = await call({ set: ['CSV export has every column', 'Large exports finish under 5 seconds'] });
    assert.deepEqual(set.criteria.map(item => [item.id, item.status]), [['c1', 'NOT TESTED'], ['c2', 'NOT TESTED']]);
    await assert.rejects(call({ mark: { id: 'c1', status: 'PASS' } }), /PASS needs evidence/);
    await assert.rejects(call({ mark: { id: 'c1', status: 'PASS', evidence: ['made-up'] } }), /No evidence "made-up"/);
    await assert.rejects(call({ mark: { id: 'c1', status: 'PASS', evidence: [evidence('failed')] } }), /shows a failure/);
    const other = store.put('artifact', 'elsewhere', { id: 'elsewhere', runId: 'run-v', file: 'x.txt', taskId: 'local:another', result: 'passed' });
    await assert.rejects(call({ mark: { id: 'c1', status: 'PASS', evidence: [other.id] } }), /another task/);
    await assert.rejects(call({ mark: { id: 'c2', status: 'BLOCKED' } }), /BLOCKED needs a note/);
    const marked = await call({ mark: { id: 'c1', status: 'PASS', evidence: [evidence()] } });
    assert.deepEqual(marked.summary, { total: 2, pass: 1, fail: 0, blocked: 0, notTested: 1, allPass: false });
    await call({ mark: { id: 'c2', status: 'BLOCKED', note: 'Needs the staging dataset, which is not on this computer.' } });
    assert.equal(store.get('task', task.id).criteria[1].status, 'BLOCKED');
  } finally { await close(); }
});

test('a reworded criterion starts again at NOT TESTED, one kept word for word keeps its status', () => {
  const before = [{ id: 'c1', text: 'Saves the file', status: 'PASS', evidence: ['e1'] }, { id: 'c2', text: 'Shows an error', status: 'FAIL', note: 'no message' }];
  const after = setCriteria(before, ['Saves the file', 'Shows a clear error', 'Works offline']);
  assert.deepEqual(after.map(item => [item.id, item.text, item.status]), [['c1', 'Saves the file', 'PASS'], ['c3', 'Shows a clear error', 'NOT TESTED'], ['c4', 'Works offline', 'NOT TESTED']]);
});

test('with criteria not all PASS, passing tests are not enough: finish is not ready, done is refused, and the criteria step does not move by hand', async () => {
  const { store, desk, task, call, close } = await setup('crit-gates');
  try {
    await call({ set: ['CSV export has every column'] });
    const verified = await desk.verify('run-v');
    assert.equal(verified.passed, true); assert.ok(verified.checks[0].evidenceId, 'desk_verify names the evidence it kept');
    const done = await desk.finish('run-v', 'Built the export.', { score: 1, requiresHumanReview: true, reason: 'Small change.' });
    assert.equal(done.readyForReview, false); assert.equal(store.get('run', 'run-v').state, 'needs_evidence');
    assert.equal(store.get('run', 'run-v').checks.criteria.notTested, 1);
    assert.throws(() => desk.localTasks.update(task.id, { status: 'done' }, { by: 'Dev' }), /Acceptance criteria not met: c1 NOT TESTED/);
    assert.throws(() => desk.stepByOwner('run-v'), /Acceptance criteria not met/);
    assert.equal(desk.localTasks.update(task.id, { status: 'in_review' }, { by: 'you' }).status, 'in_review', 'other changes still work');
  } finally { await close(); }
});

test('when the last criterion becomes PASS, a criteria step moves on by itself, and the person may still mark a task done', async () => {
  const { store, desk, task, call, evidence, close } = await setup('crit-step');
  try {
    await call({ set: ['CSV export has every column', 'Totals match'] });
    const first = await call({ mark: { id: 'c1', status: 'PASS', evidence: [evidence()] } });
    assert.equal(first.step, undefined, 'one PASS of two does not move the step');
    const last = await call({ mark: { id: 'c2', status: 'PASS', evidence: [evidence()] } });
    assert.equal(last.summary.allPass, true);
    assert.deepEqual([last.step.from, last.step.to], ['Verify', 'Your OK']);
    assert.equal(store.get('task', task.id).step, desk.memory.playbook('app').steps[2].id);

    const other = await desk.localTasks.create({ title: 'Untested thing', project: 'app', criteria: ['It works'] });
    assert.equal(other.criteria[0].status, 'NOT TESTED');
    assert.equal(desk.localTasks.update(other.id, { status: 'done' }, { by: 'you' }).status, 'done', 'the person decides; only agents are held back');
  } finally { await close(); }
});
