// A finished clone goes: off the list at once, its chat and folders in the background, and none of its work is lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { saveChanges, sharedGit } from '../src/clone-work.js';
import { Desk } from '../src/coordinator.js';
import { createApp } from '../src/server.js';
import { Store, defaults } from '../src/store.js';
import { quietRunner, testFolder } from './test-desk.js';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const inState = (store, cloneId, state) => { for (const run of store.list('run')) if (run.specialistId === cloneId) store.put('run', run.id, { ...run, state }); };

function project(dir) {
  const repo = path.join(dir, 'projects', 'notes'), packages = path.join(repo, 'node_modules', 'words');
  mkdirSync(packages, { recursive: true });
  writeFileSync(path.join(packages, 'index.js'), 'export {};\n');
  writeFileSync(path.join(repo, 'package.json'), '{"name":"notes"}\n');
  writeFileSync(path.join(repo, 'list.js'), 'one\ntwo\nthree\n');
  git(repo, 'init', '-q', '-b', 'dev'); git(repo, 'config', 'core.autocrlf', 'false');
  git(repo, 'add', 'package.json', 'list.js'); git(repo, 'commit', '-q', '-m', 'start');
  return repo;
}
function openDesk(dir, repo) {
  const store = new Store(path.join(dir, 'desk'));
  store.saveConfig({ ...defaults, repositories: [{ id: 'notes', name: 'notes', path: repo, baseBranch: 'dev', targetBranch: 'dev', workFolder: path.join(dir, 'notes-work') }] });
  const desk = new Desk(store, { root: path.join(dir, 'app'), memoryDirectory: path.join(dir, 'memory'), runnerFactory: () => quietRunner() });
  desk.shadow.freeMemory = () => 8 * 1024 ** 3;
  return { store, desk, close: async () => { await desk.shutdown(); store.close(); } };
}
async function setup(t) {
  const { dir, remove } = testFolder('clone-close'), repo = project(dir), made = openDesk(dir, repo), { desk, store } = made;
  const open = { ...made, dir, repo };
  t.after(async () => { await open.close(); remove(); });
  desk.memory.scan({ roots: [path.join(dir, 'projects')] });
  const agent = desk.specialists.create({ name: 'Builder', projectSlug: 'notes' });
  store.put('run', 'builder', { id: 'builder', role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), repositoryId: 'notes', runId: 'builder' });
  // Each test says itself when a clone is looked at.
  desk.shadow.tick = async () => {};
  return Object.assign(open, { agent });
}
async function cloneOn(open, title) {
  const { desk, store, agent } = open, task = await desk.localTasks.create({ title, project: 'notes' });
  const made = await desk.shadow.clone(agent.id, task.id);
  for (let round = 0; round < 200 && desk.live.size; round++) await wait(20);
  inState(store, made.clone, 'finished');
  return { id: made.clone, folder: made.folder, task: store.get('task', task.id), mark: made.clone.slice(0, 6) };
}
const markDone = (store, task) => store.put('task', task.id, { ...store.get('task', task.id), status: 'done' });
const said = store => store.events('builder', { limit: 100 }).map(event => event.message || '').join('\n');
async function goAway({ desk, store }, clone) {
  markDone(store, clone.task);
  await desk.shadow.sweep();
  assert.ok(!store.get('specialist', clone.id), 'off the list before the work of removing starts');
  await desk.shadow.closing.settled();
}

test('Rex Desk answers within a second while a clone with a big chat closes on a slow disk', { timeout: 120000 }, async t => {
  const { dir, remove } = testFolder('clone-big');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => quietRunner() });
  t.after(async () => { await app.close(); remove(); });
  const { store, desk } = app, rows = 1000;
  store.put('specialist', 'builder', { id: 'builder', kind: 'specialist', name: 'Builder', slug: 'builder' });
  store.put('task', 'big', { id: 'big', taskNumber: 'L1', title: 'Big one', status: 'done' });
  store.put('run', 'clone-chat', { id: 'clone-chat', role: 'specialist', specialistId: 'copy', state: 'finished', createdAt: new Date().toISOString() });
  store.put('run', 'other', { id: 'other', role: 'specialist', specialistId: 'builder', state: 'finished', createdAt: new Date().toISOString() });
  store.transaction(() => { for (let index = 0; index < rows; index++) store.event('clone-chat', 'agent-text', { text: `Line ${index}` }, true);
  store.event('other', 'agent-text', { text: 'Stays' }, true); });
  // Each removed row takes as long as on a busy hard disk: all at once would hold the desk for three seconds.
  const prepare = store.db.prepare.bind(store.db), buffer = new Int32Array(new SharedArrayBuffer(4));
  store.db.prepare = sql => {
    const statement = prepare(sql);
    if (!sql.startsWith('DELETE FROM events')) return statement;
    return { run: (...given) => { const result = statement.run(...given); if (result.changes) Atomics.wait(buffer, 0, 0, Number(result.changes) * 3); return result; } };
  };
  store.put('specialist', 'copy', { id: 'copy', kind: 'specialist', name: 'Builder', slug: 'copy', shadowOf: 'builder', shadowTask: 'big', node: store.nodeId });
  let slowest = 0, asked = 0, closing = true;
  const asking = (async () => {
    while (closing) {
      const at = performance.now(), answer = await fetch(`${app.address}/api/state`);
      await answer.text(); slowest = Math.max(slowest, performance.now() - at); asked += 1;
      await wait(20);
    }
  })();
  await desk.shadow.sweep();
  assert.ok(!store.get('specialist', 'copy') && !store.get('run', 'clone-chat'), 'gone from the list at once');
  await desk.shadow.closing.settled(); closing = false; await asking;
  assert.ok(asked > 5, `asked ${asked} times while it closed`); assert.ok(slowest < 1000, `the slowest answer took ${Math.round(slowest)} ms`);
  const left = id => Number(prepare('SELECT COUNT(*) AS n FROM events WHERE run_id=?').get(id).n);
  assert.equal(left('clone-chat'), 0); assert.equal(left('other'), 1, 'only its own chat goes'); assert.deepEqual(desk.shadow.closing.open(), []);
});

test('open changes are saved on a branch without the checks of the project; both folders go and the shared packages stay', async t => {
  const open = await setup(t), { repo, store, dir } = open, clone = await cloneOn(open, 'Sort the list');
  for (const hook of ['pre-commit', 'commit-msg', 'reference-transaction']) { const file = path.join(repo, '.git', 'hooks', hook); writeFileSync(file, '#!/bin/sh\nexit 1\n'); chmodSync(file, 0o755); }
  const other = path.join(dir, 'other'); mkdirSync(other); writeFileSync(path.join(other, 'keep.txt'), 'keep\n');
  writeFileSync(path.join(clone.folder, 'list.js'), 'one\nthree\ntwo\n'); writeFileSync(path.join(clone.folder, 'new file.js'), 'new\n');
  const beside = `${clone.folder}-work`; mkdirSync(path.join(beside, 'tmp', 'deep'), { recursive: true });
  writeFileSync(path.join(beside, 'tmp', 'deep', 'a.txt'), 'a'); symlinkSync(other, path.join(beside, 'tmp', 'link'), 'junction');
  const before = git(repo, 'rev-parse', 'dev'); await goAway(open, clone);
  const branch = `temp/rex/${clone.task.taskNumber}/open-${clone.mark}`;
  assert.equal(git(repo, 'show', `${branch}:list.js`), 'one\nthree\ntwo'); assert.equal(git(repo, 'show', `${branch}:new file.js`), 'new');
  assert.deepEqual(git(repo, 'ls-tree', '--name-only', branch).split('\n'), ['list.js', 'new file.js', 'package.json'], 'no packages on the branch');
  assert.equal(git(repo, 'rev-parse', 'dev'), before, 'nothing half done comes to dev');
  assert.ok(!existsSync(clone.folder) && !existsSync(beside), 'both folders are gone');
  assert.ok(existsSync(path.join(repo, 'node_modules', 'words', 'index.js')) && existsSync(path.join(other, 'keep.txt')), 'what stands behind the links is untouched');
  assert.doesNotMatch(git(repo, 'worktree', 'list'), new RegExp(clone.mark));
  assert.ok(said(store).includes(`saved on branch ${branch}.`), said(store)); assert.equal(store.get('task', clone.task.id).cloneFolder, '');
});

test('commits that already stand on another branch are left there, commits on the clone\'s own branch come back', async t => {
  const open = await setup(t), { repo, store } = open, change = (folder, name) => { writeFileSync(path.join(folder, name), 'x\n'); git(folder, 'add', name); git(folder, 'commit', '-q', '-m', name); };
  const named = await cloneOn(open, 'On a branch with a name'), joined = await cloneOn(open, 'Joined somewhere else'), loose = await cloneOn(open, 'On no branch');
  git(named.folder, 'checkout', '-q', '-b', 'next/named'); change(named.folder, 'named.js');
  change(joined.folder, 'joined.js'); git(repo, 'branch', 'next/joined', git(joined.folder, 'rev-parse', 'HEAD'));
  git(loose.folder, 'checkout', '-q', '--detach'); change(loose.folder, 'loose.js');
  const before = git(repo, 'rev-parse', 'dev');
  for (const clone of [named, joined, loose]) { await goAway(open, clone); assert.ok(!existsSync(clone.folder)); }
  assert.equal(git(repo, 'rev-parse', 'dev'), before, 'dev did not move');
  assert.equal(git(repo, 'show', 'next/named:named.js'), 'x'); assert.equal(git(repo, 'show', 'next/joined:joined.js'), 'x');
  assert.equal(git(repo, 'show', `temp/rex/${loose.task.taskNumber}/kept-${loose.mark}:loose.js`), 'x');
  assert.match(said(store), /stay on branch next\/named\./); assert.match(said(store), /stay on branch next\/joined\./);
  const own = await cloneOn(open, 'On its own branch'); change(own.folder, 'own.js');
  await goAway(open, own); assert.equal(git(repo, 'show', 'dev:own.js'), 'x'); assert.match(said(store), /Its 1 commit is on dev now/);
  assert.doesNotMatch(git(repo, 'branch', '--list'), new RegExp(`clone-(${own.mark}|${joined.mark})`), 'a short-lived branch that another branch holds goes too');
});

test('Rex Desk stops in the middle: the next start carries on, and the agent is told once', { timeout: 60000 }, async t => {
  const open = await setup(t), { repo, dir } = open, clone = await cloneOn(open, 'Many files');
  for (let index = 0; index < 400; index++) writeFileSync(path.join(clone.folder, `file${index}.txt`), 'x\n');
  const chat = open.store.list('run').find(run => run.specialistId === clone.id).id;
  open.store.transaction(() => { for (let index = 0; index < 500; index++) open.store.event(chat, 'agent-text', { text: 'x' }, true); });
  markDone(open.store, clone.task); await open.desk.shadow.sweep();
  while (!open.store.get('shadow', `close-${clone.id}`)?.going || readdirSync(clone.folder).length > 380) await wait(2);
  await open.close();
  assert.ok(existsSync(clone.folder), 'it stopped with files left');
  Object.assign(open, openDesk(dir, repo)); const { closing } = open.desk.shadow;
  assert.equal(closing.open().length, 1); closing.wake(); await closing.settled();
  assert.deepEqual(closing.open(), []); assert.ok(!existsSync(clone.folder));
  assert.equal(Number(open.store.db.prepare('SELECT COUNT(*) AS n FROM events WHERE run_id=?').get(chat).n), 0, 'no message of its chat is left');
  assert.equal(git(repo, 'ls-tree', '--name-only', `temp/rex/${clone.task.taskNumber}/open-${clone.mark}`).split('\n').length, 402);
  assert.equal(said(open.store).split('A clone finished').length, 2, 'said once');
});

test('a clone that is stopped in the middle keeps its folder for its agent; closing a finished one takes it away', async t => {
  const open = await setup(t), { desk, store } = open, middle = await cloneOn(open, 'Half way'), finished = await cloneOn(open, 'Ready');
  writeFileSync(path.join(middle.folder, 'half.js'), 'half\n');
  const stopped = await desk.shadow.kill(middle.id, { takeOver: false }); await desk.shadow.closing.settled();
  assert.equal(stopped.folder, middle.folder); assert.equal(readFileSync(path.join(middle.folder, 'half.js'), 'utf8'), 'half\n');
  assert.ok(existsSync(path.join(middle.folder, 'node_modules', 'words')));
  markDone(store, finished.task); const closed = await desk.shadow.kill(finished.id);
  assert.equal(closed.finished, true); assert.ok(!store.get('specialist', finished.id)); await desk.shadow.closing.settled();
  assert.ok(!existsSync(finished.folder)); assert.ok(!desk.live.size, 'its agent does not start on a task that is done');
});

test('a folder that is not a work folder of git is never touched', async t => {
  const open = await setup(t), { repo, store } = open, clone = await cloneOn(open, 'Wrong folder');
  store.put('task', clone.task.id, { ...store.get('task', clone.task.id), cloneFolder: repo }); await goAway(open, clone);
  assert.ok(existsSync(path.join(repo, 'list.js')) && existsSync(path.join(repo, 'node_modules', 'words', 'index.js')));
  assert.match(said(store), /was kept, because it is not a work folder git made/);
});

test('new files are saved also when git was told to leave them out of its list', async t => {
  const open = await setup(t), { repo } = open, clone = await cloneOn(open, 'Quiet git');
  git(repo, 'config', 'status.showUntrackedFiles', 'no');
  writeFileSync(path.join(clone.folder, 'new.js'), 'new\n');
  await goAway(open, clone);
  assert.ok(!existsSync(clone.folder));
  assert.equal(git(repo, 'show', `temp/rex/${clone.task.taskNumber}/open-${clone.mark}:new.js`), 'new');
});

test('a folder that holds a git project of its own is kept, also when only that project has changes', async t => {
  const open = await setup(t), { dir, store } = open, clone = await cloneOn(open, 'With a part');
  const part = path.join(dir, 'part'), inside = path.join(clone.folder, 'part');
  mkdirSync(part);
  writeFileSync(path.join(part, 'part.js'), 'part\n');
  git(part, 'init', '-q'); git(part, 'add', '.'); git(part, 'commit', '-q', '-m', 'part');
  git(clone.folder, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', part, 'part');
  git(clone.folder, 'commit', '-q', '-m', 'with a part');
  writeFileSync(path.join(inside, 'part.js'), 'changed\n');
  await goAway(open, clone);
  assert.equal(readFileSync(path.join(inside, 'part.js'), 'utf8'), 'changed\n');
  assert.match(said(store), /was kept, because it holds a git project of its own/);
});

test('the project itself is refused, also when git keeps its files somewhere else', async t => {
  const open = await setup(t), { dir } = open, apart = path.join(dir, 'apart');
  mkdirSync(apart);
  git(apart, 'init', '-q', '--separate-git-dir', path.join(dir, 'apart-git'));
  writeFileSync(path.join(apart, 'a.js'), 'a\n');
  git(apart, 'add', '.'); git(apart, 'commit', '-q', '-m', 'a');
  await assert.rejects(sharedGit(apart), /git does not know it as a work folder/);
});

test('open changes that are on their branch already are not saved a second time', async t => {
  const open = await setup(t), { repo } = open, clone = await cloneOn(open, 'Saved twice');
  writeFileSync(path.join(clone.folder, 'list.js'), 'other\n');
  assert.equal(await saveChanges(clone.folder, [], 'temp/rex/x/open'), 'temp/rex/x/open');
  assert.equal(await saveChanges(clone.folder, [], 'temp/rex/x/open'), 'temp/rex/x/open');
  writeFileSync(path.join(clone.folder, 'list.js'), 'more\n');
  assert.equal(await saveChanges(clone.folder, [], 'temp/rex/x/open'), 'temp/rex/x/open-2');
  assert.equal(git(repo, 'show', 'temp/rex/x/open:list.js'), 'other');
});

test('a folder in which a terminal of the person still runs something waits for the next try', async t => {
  const open = await setup(t), { desk, store } = open, clone = await cloneOn(open, 'With a terminal'), asked = [];
  let free = false;
  desk.terminals = { leaves: async folder => { asked.push(folder); return free; } };
  writeFileSync(path.join(clone.folder, 'half.js'), 'half\n');
  await goAway(open, clone);
  assert.deepEqual(asked, [clone.folder]);
  assert.ok(existsSync(path.join(clone.folder, 'half.js')) && existsSync(path.join(clone.folder, 'node_modules', 'words')), 'nothing in it was touched');
  free = true; desk.shadow.closing.wake(); await desk.shadow.closing.settled();
  assert.ok(!existsSync(clone.folder)); assert.deepEqual(desk.shadow.closing.open(), []);
  assert.equal(said(store).split('A clone finished').length, 2, 'said once');
});
