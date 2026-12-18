import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Store, defaults } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { IDLE_EVERY_MS, IDLE_WAKES_PER_DAY } from '../src/idle-check.js';
import { temporary } from './helpers.js';

const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
const schema = { requestedSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] } };

function setup(name) {
  const root = temporary(name), projects = path.join(root, 'projects'), repo = path.join(projects, 'shop');
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  gitIn(repo, 'init', '-q', '-b', 'main'); gitIn(repo, 'add', '.'); gitIn(repo, 'commit', '-q', '-m', 'start');
  const store = new Store(path.join(root, 'desk')), turns = [];
  store.saveConfig({ ...defaults, repositories: [{ id: 'repo-shop', name: 'shop', path: repo, baseBranch: 'main', targetBranch: 'main', workFolder: path.join(root, 'work') }] });
  const desk = new Desk(store, { root: path.join(root, 'app'), memoryDirectory: path.join(root, 'memory'), runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  desk.memory.scan({ roots: [projects] });
  desk.resume = async (runId, { prompt = '' } = {}) => { turns.push({ runId, prompt }); const run = store.get('run', runId); store.put('run', runId, { ...run, queued: [] }); return { id: runId }; };
  const made = desk.specialists.create({ name: 'App', projectSlug: 'shop' }), chat = `chat-${made.id}`;
  store.put('run', chat, { id: chat, role: 'specialist', specialistId: made.id, state: 'finished', createdAt: new Date().toISOString() });
  // The own loop is off, as on Rex's agents: the idle check runs anyway.
  store.put('specialist', made.id, { ...store.get('specialist', made.id), repositoryId: 'repo-shop', runId: chat, loop: { ...made.loop, on: false, hours: { on: true, start: '00:00', end: '00:00', days: [0, 1, 2, 3, 4, 5, 6] } } });
  return { store, desk, turns, agent: store.get('specialist', made.id), chat };
}
const later = (minutes, from = Date.now()) => from + minutes * 60000;

test('an idle agent picks its unfinished task up by itself with no message, once per change of its open work', async () => {
  const { store, desk, turns, agent, chat } = setup('idle-resume');
  try {
    const task = await desk.localTasks.create({ title: 'Coupon total is wrong', project: 'shop', assignee: agent.id });
    store.put('task', task.id, { ...store.get('task', task.id), status: 'in_progress' });
    const start = Date.now();
    await desk.loopTick(start, { memory: false });
    assert.equal(turns.length, 1, 'the idle agent was woken with no message from anyone');
    assert.equal(turns[0].runId, chat, 'in its own chat');
    assert.match(turns[0].prompt, /Always on: you are idle[\s\S]*Coupon total is wrong \(in progress\)[\s\S]*Carry on with the first one you can move/);
    assert.match(desk.alwaysOn(agent.id).idle.pick, /Coupon total is wrong/, 'the Always on view says what it will pick up');

    await desk.loopTick(later(10, start), { memory: false });
    assert.equal(turns.length, 1, 'no second check inside 30 minutes');
    await desk.loopTick(later(31, start), { memory: false });
    assert.equal(turns.length, 1, 'nothing changed, so no repeat wake');

    const next = await desk.localTasks.create({ title: 'Customer export', project: 'shop', assignee: agent.id });
    await desk.loopTick(later(45, start), { memory: false });
    assert.equal(turns.length, 1, 'a change still waits for the next check time');
    await desk.loopTick(later(62, start), { memory: false });
    assert.equal(turns.length, 2, 'the change wakes it once at the next check');
    assert.match(turns[1].prompt, /Customer export/);
    assert.ok(next.id);
  } finally { await desk.shutdown(); store.close(); }
});

test('blocked on the person: one Needs you notice and no wakes until something changes; nothing open means nothing at all', async () => {
  const { store, desk, turns, agent, chat } = setup('idle-blocked');
  try {
    const start = Date.now();
    await desk.idleCheck.tick(start);
    assert.equal(turns.length, 0, 'nothing open: no wake');
    assert.equal(store.list('notice').length, 0, 'and no notice');

    const task = await desk.localTasks.create({ title: 'Coupon total is wrong', project: 'shop', assignee: agent.id });
    store.put('task', task.id, { ...store.get('task', task.id), status: 'in_review' });
    desk.beginAsk(chat, { kind: 'question', title: 'Which coupon rounding do you want?', request: schema }, { parked: true });
    const notices = () => store.list('notice').filter(item => item.kind === 'ask' && /App is waiting on you/.test(item.title));
    desk.idleCheck.checked.clear(); await desk.idleCheck.tick(Date.now());
    assert.equal(notices().length, 0, 'a fresh question already reached Needs you: no second notice for it yet');
    desk.idleCheck.checked.clear();
    await desk.idleCheck.tick(later(31, start));
    assert.equal(turns.length, 0, 'it cannot move anything, so it is not woken');
    assert.equal(notices().length, 1, 'it says so once in Needs you');
    assert.match(notices()[0].body, /Which coupon rounding/);
    assert.equal(notices()[0].target.type, 'inbox');
    assert.equal(desk.alwaysOn(agent.id).idle.waitingOnYou, true);

    await desk.idleCheck.tick(later(62, start));
    await desk.idleCheck.tick(later(93, start));
    assert.equal(notices().length, 1, 'not again while nothing changes');
    assert.equal(turns.length, 0);
  } finally { await desk.shutdown(); store.close(); }
});

test('the loop guard holds: a daily cap, work hours, a usage limit, a busy agent and the off switch all keep the idle check from waking it', async () => {
  const { store, desk, turns, agent, chat } = setup('idle-guard');
  try {
    const task = await desk.localTasks.create({ title: 'Coupon total is wrong', project: 'shop', assignee: agent.id });
    const put = loop => store.put('specialist', agent.id, { ...store.get('specialist', agent.id), loop: { ...store.get('specialist', agent.id).loop, ...loop } });
    let at = new Date().setHours(0, 30, 0, 0);
    const allDay = { on: true, start: '00:00', end: '00:00', days: [0, 1, 2, 3, 4, 5, 6] };
    put({ hours: allDay });
    const step = async () => { at += IDLE_EVERY_MS + 60000; store.put('task', task.id, { ...store.get('task', task.id), status: store.get('task', task.id).status === 'todo' ? 'in_progress' : 'todo' }); await desk.idleCheck.tick(at); };

    put({ idle: false }); await step();
    assert.equal(turns.length, 0, 'off switch');
    put({ idle: true });
    const off = (new Date(at).getDay() + 3) % 7;
    put({ hours: { on: true, start: '08:00', end: '17:00', days: [off] } }); await step();
    assert.equal(turns.length, 0, 'outside work hours');
    put({ hours: allDay });

    store.put('run', chat, { ...store.get('run', chat), resumeAt: new Date(at + 6 * 3600000).toISOString() }); await step();
    assert.equal(turns.length, 0, 'waiting for a usage limit to reset');
    store.put('run', chat, { ...store.get('run', chat), resumeAt: undefined });

    store.put('wait', 'w1', { key: 'w1', kind: 'ci', id: '42', runId: chat, state: 'open', until: new Date(Date.now() + 3600000).toISOString() }); await step();
    assert.equal(turns.length, 0, 'it is waiting on a CI run it set');
    store.put('wait', 'w1', { ...store.get('wait', 'w1'), state: 'ended' });

    store.put('run', chat, { ...store.get('run', chat), state: 'running' }); await step();
    assert.equal(turns.length, 0, 'busy');
    store.put('run', chat, { ...store.get('run', chat), state: 'finished' });

    for (let index = 0; index < IDLE_WAKES_PER_DAY + 3; index++) await step();
    assert.equal(turns.length, IDLE_WAKES_PER_DAY, `a wake per change, capped at ${IDLE_WAKES_PER_DAY} a day`);
    await desk.localTasks.create({ title: 'Customer export', project: 'shop', assignee: agent.id });
    at = new Date(at).setHours(24, 30, 0, 0); await desk.idleCheck.tick(at);
    assert.equal(turns.length, IDLE_WAKES_PER_DAY + 1, 'the next day it may wake again');
  } finally { await desk.shutdown(); store.close(); }
});

test('with no work hours set, idle pick-up keeps to daytime: nothing at 3 at night, the pick-up at 9 in the morning', async () => {
  const { store, desk, turns, agent } = setup('idle-daytime');
  try {
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), loop: { ...store.get('specialist', agent.id).loop, hours: { on: false, start: '08:00', end: '17:00', days: [1, 2, 3, 4, 5] } } });
    const task = await desk.localTasks.create({ title: 'Coupon total is wrong', project: 'shop', assignee: agent.id });
    store.put('task', task.id, { ...store.get('task', task.id), status: 'in_progress' });
    await desk.idleCheck.tick(new Date().setHours(3, 0, 0, 0));
    assert.equal(turns.length, 0, 'asleep at night');
    assert.equal(desk.idleCheck.view(store.get('specialist', agent.id), new Date().setHours(3, 0, 0, 0)).offDuty, true);
    await desk.idleCheck.tick(new Date().setHours(9, 0, 0, 0));
    assert.equal(turns.length, 1, 'picks up its work in the morning');
  } finally { await desk.shutdown(); store.close(); }
});
