import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Memory, PLAYBOOK_TRACKS } from '../src/memory.js';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
function project(root, name, files) {
  const directory = path.join(root, name);
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(path.join(directory, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/acme/' + name + '.git\n');
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(directory, file), text);
  return directory;
}

test('a project with no saved steps reads its default track and writes nothing', () => {
  const root = temporary('pb-default'), home = temporary('pb-home'), memory = new Memory(home);
  project(root, 'shop', { 'package.json': JSON.stringify({ name: 'shop', dependencies: { react: '1' } }) });
  memory.scan({ roots: [root] });
  const code = memory.playbook('shop');
  assert.equal(code.source, 'default');
  assert.equal(code.track, 'code');
  assert.deepEqual(code.steps.map(step => step.name), PLAYBOOK_TRACKS.code.map(step => step.name));
  assert.ok(code.steps.every(step => step.id), 'every step has a stable id');
  // Reading a default must not create a file.
  assert.ok(!existsSync(path.join(home, 'playbooks', 'shop.json')), 'nothing is written for a default');
});

test('no project at all gives the short general track; a non-code folder gives the not-code track', () => {
  const root = temporary('pb-kind'), memory = new Memory(temporary('pb-home2'));
  // A folder the person added that is not a code repo: no manifest, no remote.
  const docs = path.join(root, 'docs'); mkdirSync(docs, { recursive: true }); writeFileSync(path.join(docs, 'README.md'), 'A notes folder for the team, updated often.');
  memory.scan({ roots: [root], folders: [docs] });
  assert.equal(memory.playbook('').track, 'general');
  assert.deepEqual(memory.playbook('').steps.map(step => step.name), PLAYBOOK_TRACKS.general.map(step => step.name));
  assert.equal(memory.playbook('docs').track, 'noncode');
  // "Your OK" is owned by the person in every track.
  assert.ok(memory.playbook('').steps.some(step => step.name === 'Your OK' && step.owner === 'you'));
});

test('steps can be set and read back, and ids survive a rename', () => {
  const root = temporary('pb-set'), memory = new Memory(temporary('pb-home3'));
  project(root, 'app', { 'package.json': '{"name":"app"}' });
  memory.scan({ roots: [root] });
  const saved = memory.setPlaybook('app', [
    { name: 'Gather', owner: 'you', doneWhen: 'brief is ready' },
    { name: 'Write', owner: 'agent' },
    { name: 'Review', owner: 'reviewer' },
    { name: 'Publish', owner: 'agent' },
  ]);
  assert.equal(saved.saved, true);
  assert.equal(saved.steps.length, 4);
  const back = memory.playbook('app');
  assert.equal(back.source, 'saved');
  assert.deepEqual(back.steps.map(step => step.name), ['Gather', 'Write', 'Review', 'Publish']);
  const writeId = back.steps.find(step => step.name === 'Write').id;
  // Rename "Write" by its id; its id must stay the same so a task on that step keeps its place.
  memory.setPlaybook('app', back.steps.map(step => step.name === 'Write' ? { ...step, name: 'Draft' } : step));
  const after = memory.playbook('app');
  assert.equal(after.steps.find(step => step.name === 'Draft').id, writeId);
  assert.ok(!after.steps.some(step => step.name === 'Write'));
});

test('a playbook must have 3 to 8 steps, and an unknown project is refused', () => {
  const root = temporary('pb-limit'), memory = new Memory(temporary('pb-home4'));
  project(root, 'api', { 'package.json': '{"name":"api"}' });
  memory.scan({ roots: [root] });
  assert.throws(() => memory.setPlaybook('api', [{ name: 'One' }, { name: 'Two' }]), /3 to 8 steps/);
  assert.throws(() => memory.setPlaybook('api', Array.from({ length: 9 }, (_, i) => ({ name: `S${i}` }))), /3 to 8 steps/);
  assert.throws(() => memory.setPlaybook('missing', [{ name: 'A' }, { name: 'B' }, { name: 'C' }]), /No project/);
  // Empty-named steps are dropped before the count check, so three real steps with blanks still save.
  const saved = memory.setPlaybook('api', [{ name: 'A' }, { name: '' }, { name: 'B' }, { name: 'C' }]);
  assert.equal(saved.steps.length, 3);
});

test('secrets in a "done when" line are stripped, and clearing falls back to the default', () => {
  const root = temporary('pb-sec'), memory = new Memory(temporary('pb-home5'));
  project(root, 'svc', { 'package.json': '{"name":"svc"}' });
  memory.scan({ roots: [root] });
  memory.setPlaybook('svc', [{ name: 'A', doneWhen: 'token: abc123' }, { name: 'B' }, { name: 'C' }]);
  assert.ok(!JSON.stringify(memory.playbook('svc')).includes('abc123'), 'secrets are redacted');
  memory.clearPlaybook('svc');
  assert.equal(memory.playbook('svc').source, 'default');
});

test('adding a playbook leaves the workflow rules and other project data untouched', () => {
  const root = temporary('pb-coexist'), memory = new Memory(temporary('pb-home6'));
  project(root, 'shop', { 'package.json': '{"name":"shop"}', 'CLAUDE.md': 'Keep commits small.' });
  memory.scan({ roots: [root] });
  memory.learnWorkflow('shop', 'Branch from master.', { by: 'Rex' });
  memory.note('shop', 'Needs Node 20.', 'run-1');
  memory.setPlaybook('shop', [{ name: 'Plan' }, { name: 'Build' }, { name: 'Done' }]);
  // Old data still loads after the playbook is saved.
  assert.match(memory.workflow('shop'), /Branch from master/);
  assert.match(memory.readDoc('shop'), /Needs Node 20/);
  assert.match(memory.readDoc('shop'), /Keep commits small/);
  assert.equal(memory.playbook('shop').steps.length, 3);
});

// L199: a code project has a playbook for each kind of task, and the Playbooks page lists every playbook of every project.
test('a code project has an everyday, a bug fix and a plan or feature playbook; a non-code folder has only its everyday one', () => {
  const root = temporary('pb-kinds'), home = temporary('pb-kinds-home'), memory = new Memory(home);
  project(root, 'shop', { 'package.json': JSON.stringify({ name: 'shop', dependencies: { react: '1' } }) });
  const docs = path.join(root, 'docs'); mkdirSync(docs, { recursive: true }); writeFileSync(path.join(docs, 'README.md'), 'A notes folder for the team, updated often.');
  memory.scan({ roots: [root], folders: [docs] });
  const bug = memory.playbook('shop', 'bug');
  assert.equal(bug.kind, 'bug'); assert.equal(bug.source, 'default');
  assert.deepEqual(bug.steps.map(step => step.name), ['Find cause', 'Fix', 'Review', 'Report', 'Pull request', 'PR review', 'Merge'], 'Rex\'s drawing, in order; a lesson is not a step');
  assert.match(bug.steps.find(step => step.name === 'Review').doneWhen, /become a lesson/, 'a lesson comes from review changes, inside Review');
  assert.ok(!memory.playbook('shop', 'feature').steps.some(step => step.name === 'Share lesson'));
  assert.equal(bug.steps.find(step => step.name === 'PR review').owner, 'reviewer');
  assert.deepEqual(memory.playbook('shop', 'feature').steps.map(step => step.name).slice(0, 3), ['Plan', 'Your OK', 'Build']);
  assert.equal(memory.playbook('shop').kind, 'task', 'the everyday one stays the default');
  assert.equal(memory.playbook('docs', 'bug').kind, 'task', 'a folder that is not code has no bug fix playbook');
  assert.throws(() => memory.setPlaybook('docs', PLAYBOOK_TRACKS.bug, { kind: 'bug' }), /Only a code project/);
  // Each kind saves on its own: editing the bug fix one leaves the everyday one alone.
  memory.setPlaybook('shop', [{ name: 'Find cause' }, { name: 'Fix' }, { name: 'Check' }], { kind: 'bug' });
  assert.deepEqual(memory.playbook('shop', 'bug').steps.map(step => step.name), ['Find cause', 'Fix', 'Check']);
  assert.equal(memory.playbook('shop').source, 'default');
  assert.ok(existsSync(path.join(home, 'playbooks', 'shop--bug.json')) && !existsSync(path.join(home, 'playbooks', 'shop.json')));
  const list = memory.playbooks();
  assert.deepEqual(list.filter(item => item.slug === 'shop').map(item => [item.kind, item.source]), [['task', 'default'], ['bug', 'saved'], ['feature', 'default']]);
  assert.deepEqual(list.filter(item => item.slug === 'docs').map(item => item.kind), ['task']);
  memory.clearPlaybook('shop', 'bug');
  assert.equal(memory.playbook('shop', 'bug').source, 'default');
});
