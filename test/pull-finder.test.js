import test from 'node:test';
import assert from 'node:assert/strict';
import { PullFinder } from '../src/pull-finder.js';
import { Store, defaults } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { temporary } from './helpers.js';

const START = Date.parse('2026-12-31T09:00:00Z'), MINUTE = 60_000, DAY = 24 * 60 * MINUTE;

function setup(t, answer = () => []) {
  const store = new Store(temporary('pulls')); t.after(() => store.close());
  const folder = temporary('pulls-project');
  store.saveConfig({ ...defaults, repositories: ['one', 'two'].map(id => ({ id, name: id, path: folder, baseBranch: 'main', targetBranch: 'main' })) });
  const desk = new Desk(store, { root: temporary('pulls-root'), runnerFactory: () => ({ start: async () => ({ status: 'completed' }), interrupt: async () => {}, close() {} }) });
  const time = { now: START }, asked = [];
  const run = async (command, args) => {
    asked.push(args); const list = await Promise.resolve(answer(args));
    return { stdout: JSON.stringify(list) };
  };
  const add = (id, more = {}) => {
    const day = new Date(START - DAY).toISOString(), own = { id, taskId: `task-${id}`, branch: `temp/${id}` };
    store.put('run', id, { ...own, role: 'worker', repositoryId: 'one', state: 'interrupted', createdAt: day, endedAt: day, ...more });
  };
  return { store, finder: new PullFinder(desk, { run, clock: () => time.now }), time, asked, add };
}
const pull = (branch, more = {}) => ({ url: 'https://github.com/example/app/pull/2247', number: 2247, state: 'OPEN', baseRefName: 'release', headRefName: branch, ...more });

test('forty branches are one question per project in fifteen minutes', async t => {
  const { finder, time, asked, add } = setup(t);
  for (let index = 0; index < 40; index += 1) add(`b${index}`, { repositoryId: index % 2 ? 'one' : 'two' });
  for (let minute = 0; minute < 15; minute += 1) { time.now = START + minute * MINUTE; await finder.look(); }
  assert.equal(asked.length, 2); assert.ok(asked.every(args => !args.includes('--head')));
  time.now = START + 15 * MINUTE; await finder.look(); assert.equal(asked.length, 4);
});

test('branches older than two weeks, and those with a pull request, start nothing', async t => {
  const { finder, asked, add } = setup(t), old = new Date(START - 15 * DAY).toISOString();
  add('old', { createdAt: old, endedAt: old }); add('has', { prUrl: 'https://github.com/example/app/pull/1' });
  await finder.look(); assert.equal(asked.length, 0);
});

test('two rounds never run at the same time', async t => {
  let go; const { finder, asked, add } = setup(t, () => new Promise(done => { go = () => done([]); }));
  add('a'); const first = finder.look(), second = finder.look();
  await new Promise(done => { setImmediate(done); }); assert.equal(asked.length, 1); go(); await Promise.all([first, second]); assert.equal(asked.length, 1);
});

test('a pull request opened outside Rex Desk is found by its branch and settles the run', async t => {
  const { finder, store, add } = setup(t, () => [pull('temp/other'), pull('temp/a')]);
  add('a'); add('b'); await finder.look();
  const run = store.get('run', 'a'); assert.equal(run.state, 'published'); assert.equal(run.prNumber, 2247); assert.equal(run.targetBranch, 'release');
  assert.equal(store.get('run', 'b').prUrl, undefined);
});

test('an opened card is looked up at once, also an old one, and not again and again', async t => {
  const { finder, store, time, asked, add } = setup(t, args => args.includes('temp/old') ? [pull('temp/old')] : []), old = new Date(START - 60 * DAY).toISOString();
  add('old', { createdAt: old, endedAt: old }); add('a'); await finder.look(); assert.equal(asked.length, 1);
  await finder.open('task-a'); await finder.open('task-a'); assert.equal(asked.length, 2); assert.deepEqual(asked[1].slice(-4), ['--head', 'temp/a', '--limit', '1']);
  time.now += MINUTE; await finder.open('task-a'); assert.equal(asked.length, 3);
  await finder.open('task-old'); assert.equal(store.get('run', 'old').prNumber, 2247);
});

test('without GitHub nothing breaks and it is not asked again at once', async t => {
  const { finder, asked, add } = setup(t, () => { throw new Error('gh is not signed in'); });
  add('a'); await finder.look(); await finder.look(); assert.equal(asked.length, 1);
});
