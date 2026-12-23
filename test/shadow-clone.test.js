import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync, readFileSync, lstatSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Store, defaults } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { brainOf, taskKind } from '../src/shadow-clone.js';
import { temporary } from './helpers.js';

const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
function setup({ on = true } = {}) {
  const root = temporary('shadow'), projects = path.join(root, 'projects'), repo = path.join(projects, 'shop');
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop', dependencies: { react: '1' } }));
  gitIn(repo, 'init', '-q', '-b', 'main'); gitIn(repo, 'add', '.'); gitIn(repo, 'commit', '-q', '-m', 'start');
  gitIn(repo, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git');
  const store = new Store(path.join(root, 'desk')), turns = [];
  store.saveConfig({ ...defaults, repositories: [{ id: 'repo-shop', name: 'shop', path: repo, baseBranch: 'main', targetBranch: 'main', workFolder: path.join(root, 'shop-work') }] });
  const desk = new Desk(store, { root: path.join(root, 'app'), memoryDirectory: path.join(root, 'memory'), runnerFactory: () => ({ async start(prompt) { turns.push(prompt); }, async interrupt() {} }) });
  desk.memory.scan({ roots: [projects] });
  if (on) delete process.env.REX_SHADOW_CLONE; else process.env.REX_SHADOW_CLONE = '0';
  const agent = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), repositoryId: 'repo-shop' });
  desk.shadow.freeMemory = () => 8 * 1024 ** 3;
  return { root, repo, store, desk, agent, turns };
}
const on = () => {};
const idle = async desk => { for (let i = 0; i < 200 && [...desk.live.keys()].length; i++) await new Promise(resolve => setTimeout(resolve, 20)); };
const done = async desk => { await desk.shutdown?.(); desk.store.close(); delete process.env.REX_SHADOW_CLONE; };

test('nothing ever clones by itself: 10 tasks in a line, every change and every sweep start no clone, and no playbook has it on (0.0.158 hotfix)', async () => {
  const off = setup({ on: false });
  try {
    const task = await off.desk.localTasks.create({ title: 'Checkout total is wrong', project: 'shop' });
    await assert.rejects(off.desk.shadow.clone(off.agent.id, task.id), /turned off in Rex Desk/, 'REX_SHADOW_CLONE=0 turns it off');
  } finally { await done(off.desk); }
  const { desk, agent, store } = setup();
  try {
    for (let index = 1; index <= 10; index++) await desk.localTasks.create({ title: `Fix bug number ${index}`, project: 'shop', assignee: agent.id });
    assert.equal(desk.shadow.autoStart, undefined, 'there is no automatic start any more');
    for (const kind of ['bug', 'feature', 'task']) assert.equal(desk.memory.playbook('shop', kind).shadowClone, false, `${kind} playbook has no Shadow Clone switch on`);
    assert.deepEqual(Object.keys(desk.snapshot().shadow).sort(), ['available', 'onComputer', 'perAgent'], 'no guide that pops up and no "would clone" count');
    await desk.shadow.tick(); await new Promise(resolve => setTimeout(resolve, 1700)); await desk.shadow.tick();
    assert.equal(store.list('specialist').filter(item => item.shadowOf).length, 0, 'not one clone');
  } finally { await done(desk); }
});

test('clones left by 0.0.156 are stopped and removed once on the first start of this version; their tasks go back to the agent and nothing starts again', async () => {
  const { desk, agent, store } = setup();
  try {
    const task = await desk.localTasks.create({ title: 'Fix the coupon bug', project: 'shop', assignee: agent.id });
    store.delete('shadow', 'manual-clones');
    store.put('specialist', 'old-clone', { id: 'old-clone', name: 'Builder', shadowOf: agent.id, shadowTask: task.id, projectSlug: 'shop', createdAt: '2026-12-02T05:03:00.000Z' });
    store.put('run', 'old-clone-chat', { id: 'old-clone-chat', role: 'specialist', specialistId: 'old-clone', state: 'finished', createdAt: '2026-12-02T05:03:00.000Z' });
    const result = await desk.shadow.migrate();
    assert.deepEqual(result.removed, ['old-clone']);
    assert.ok(!store.get('specialist', 'old-clone')); assert.ok(!store.get('run', 'old-clone-chat'), 'its chat is gone');
    assert.equal(store.get('task', task.id).chatWork.agentId, agent.id, 'the task is back with the agent');
    assert.deepEqual((await desk.shadow.migrate()).removed, [], 'only once');
  } finally { await done(desk); }
});

test('the hard limits hold even with an OK: at most 3 clones per agent, 5 on the computer, none while free memory is low; the rest wait', async () => {
  const { desk, agent } = setup();
  try {
    desk.shadow.working = () => true;
    const tasks = [];
    for (let index = 1; index <= 5; index++) tasks.push(await desk.localTasks.create({ title: `Fix bug number ${index}`, project: 'shop', assignee: agent.id }));
    const first = await desk.shadow.startMany(agent.id, tasks.map(task => task.id));
    assert.equal(first.made.length, 3, '3 per agent'); assert.equal(first.waiting.length, 2);
    assert.match(first.waiting[0].why, /already has 3 clones/);
    const other = desk.specialists.create({ name: 'Second', projectSlug: 'shop' });
    const more = [];
    for (let index = 1; index <= 3; index++) more.push(await desk.localTasks.create({ title: `Fix the second bug ${index}`, project: 'shop', assignee: other.id }));
    const second = await desk.shadow.startMany(other.id, more.map(task => task.id));
    assert.equal(second.made.length, 2, '5 on the computer'); assert.match(second.waiting[0].why, /5 clones are already working/);
    assert.equal(desk.store.list('specialist').filter(item => item.shadowOf).length, 5);
    await desk.shadow.stopAll();
    desk.shadow.freeMemory = () => 200 * 1024 ** 2;
    await assert.rejects(desk.shadow.clone(agent.id, tasks[0].id), /low on free memory/);
  } finally { await done(desk); }
});

test('clone limits come from Settings > Agents: 3 and 5 by default, kept within 1 to 10 and 1 to 20, and a change counts on the next clone with no restart (L402)', async () => {
  const { desk, agent, store } = setup();
  try {
    desk.shadow.working = () => true;
    assert.deepEqual([store.config().clonesPerAgent, store.config().clonesOnComputer], [3, 5], 'defaults');
    const save = values => store.saveConfig({ ...store.publicConfig(), ...values });
    save({ clonesPerAgent: 10, clonesOnComputer: 20 });
    assert.deepEqual([store.config().clonesPerAgent, store.config().clonesOnComputer], [10, 20], 'the highest values are kept');
    for (const [typed, held] of [[15, [10, 20]], [0, [1, 1]], [2.4, [2, 2]]]) {
      save({ clonesPerAgent: typed, clonesOnComputer: typed === 15 ? 25 : typed });
      assert.deepEqual([store.config().clonesPerAgent, store.config().clonesOnComputer], held, `${typed} is held to the range`);
    }
    for (const bad of ['many', null, '']) {
      save({ clonesPerAgent: bad, clonesOnComputer: bad });
      assert.deepEqual([store.config().clonesPerAgent, store.config().clonesOnComputer], [3, 5], `${bad} falls back to the default`);
    }
    const tasks = [];
    for (let index = 1; index <= 6; index++) tasks.push(await desk.localTasks.create({ title: `Fix bug number ${index}`, project: 'shop', assignee: agent.id }));
    assert.equal((await desk.shadow.startMany(agent.id, tasks.slice(0, 4).map(task => task.id))).made.length, 3, '3 per agent by default');
    save({ clonesPerAgent: 4 });
    assert.equal(desk.snapshot().shadow.perAgent, 4, 'the screen sees the new value');
    assert.equal((await desk.shadow.startMany(agent.id, [tasks[4].id])).made.length, 1, 'a 4th clone starts at once after raising Clones per agent');
    const full = await desk.shadow.startMany(agent.id, [tasks[5].id]);
    assert.equal(full.made.length, 0);
    assert.match(full.waiting[0].why, /already has 4 clones.*Raise Clones per agent in Settings > Agents/, 'the refusal names the setting');
    save({ clonesOnComputer: 4 });
    const other = desk.specialists.create({ name: 'Second', projectSlug: 'shop' });
    const extra = await desk.localTasks.create({ title: 'Fix the second bug', project: 'shop', assignee: other.id });
    const crowded = await desk.shadow.startMany(other.id, [extra.id]);
    assert.equal(crowded.made.length, 0, 'the computer limit holds for every agent');
    assert.match(crowded.waiting[0].why, /4 clones are already working on this computer.*Raise Clones on this computer in Settings > Agents/);
    save({ clonesOnComputer: 5 });
    assert.equal((await desk.shadow.startMany(other.id, [extra.id])).made.length, 1, 'raising it lets the next clone start');
  } finally { await done(desk); }
});

test('a manager proposes clones in Needs you with the cost; only the person\'s OK starts them (at most 3), a No starts none, and a worker agent cannot clone', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'), { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js'), { createMcp } = await import('../src/mcp.js');
  const { desk, agent, store } = setup();
  try {
    desk.shadow.working = () => true;
    const boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }); desk.specialists.setManager(boss.id, true);
    const at = new Date().toISOString();
    store.put('run', 'boss-chat', { id: 'boss-chat', role: 'specialist', specialistId: boss.id, state: 'finished', createdAt: at });
    store.put('run', 'builder-chat', { id: 'builder-chat', role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: at });
    store.put('run', 'task-run', { id: 'task-run', role: 'worker', specialistId: boss.id, state: 'running', createdAt: at });
    const tasks = [];
    for (let index = 1; index <= 10; index++) tasks.push(await desk.localTasks.create({ title: `Fix bug number ${index}`, project: 'shop', assignee: agent.id }));
    const call = async (runId, name, args) => {
      const server = createMcp(desk, { role: 'specialist', runId }), client = new Client({ name: 'test', version: '1' });
      const [here, there] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(there), client.connect(here)]);
      try { return await client.callTool({ name: 'desk_run', arguments: { use: name, input: args } }); } finally { await client.close(); }
    };
    const ask = { agent: 'Builder', tasks: tasks.slice(0, 5).map(task => task.taskNumber), why: 'Five small bugs that do not touch each other.' };
    const worker = await call('builder-chat', 'desk_clone', ask);
    assert.equal(worker.isError, true); assert.match(worker.content[0].text, /Only a manager agent or Rex Agent can propose clones/);
    const run = await call('task-run', 'desk_clone', ask);
    assert.equal(run.isError, true); assert.match(run.content[0].text, /task run cannot/);
    const proposed = await call('boss-chat', 'desk_clone', ask);
    assert.notEqual(proposed.isError, true, JSON.stringify(proposed));
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0, 'a proposal starts nothing');
    const card = store.list('interaction').find(item => item.cloneOk && item.state === 'pending');
    assert.ok(card, 'it is in Needs you'); assert.equal(card.kind, 'approval');
    assert.match(card.title, /Clone Builder 3 times/); assert.match(card.title, /about 4 times the tokens and memory/);
    assert.match(card.request.input, /Five small bugs/); assert.match(card.request.input, /Only 3 can start now/);
    desk.answer(card.id, { action: 'decline' }); await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0, 'a refusal means no clones');
    await call('boss-chat', 'desk_clone', ask);
    const again = store.list('interaction').find(item => item.cloneOk && item.state === 'pending');
    desk.answer(again.id, { action: 'accept' });
    for (let i = 0; i < 1000 && desk.shadow.clonesOf(agent.id).length < 3; i++) await new Promise(resolve => setTimeout(resolve, 20));
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(desk.shadow.clonesOf(agent.id).length, 3, 'at most 3 start after the OK');
    assert.ok(store.events('boss-chat', { limit: 50 }).some(event => /Shadow Clone: Started 3 clones/.test(event.message || '')), 'the manager is told');
  } finally { await done(desk); }
});

test('the person\'s /clone command in an agent\'s chat: start for tasks, list, kill one (the agent takes over), stop all', async () => {
  const { desk, agent, store, turns } = setup();
  try {
    store.put('run', 'builder-chat', { id: 'builder-chat', role: 'specialist', provider: 'claude', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: 'builder-chat' });
    const a = await desk.localTasks.create({ title: 'Fix the cart bug', project: 'shop', assignee: agent.id });
    const b = await desk.localTasks.create({ title: 'Fix the menu bug', project: 'shop', assignee: agent.id });
    assert.match((await desk.shadow.command('builder-chat', `/clone ${a.taskNumber} ${b.taskNumber}`)).said, /Started 2 clones/);
    assert.equal(desk.shadow.clonesOf(agent.id).length, 2);
    await idle(desk);
    assert.match((await desk.shadow.command('builder-chat', '/clone list')).said, new RegExp(`#${a.taskNumber} at Find cause`));
    assert.match((await desk.shadow.command('builder-chat', `/clone kill ${a.taskNumber}`)).said, /takes it over from the Find cause step/);
    await idle(desk);
    assert.ok(turns.some(turn => turn.includes('You take this task over now, from the Find cause step')), 'the agent takes it over');
    assert.equal(desk.shadow.clonesOf(agent.id).length, 1);
    assert.match((await desk.shadow.command('builder-chat', '/clone stop')).said, /Stopped 1 clone/);
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0);
    await assert.rejects(desk.shadow.command('builder-chat', '/clone L999'), /No task L999/);
  } finally { await done(desk); }
});

test('an agent sees its clones live (task, step, last action, changed files) and kills one: it stops at once, vanishes with its chat, its lesson stays, and the agent carries on from the same step and folder', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'), { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js'), { createMcp } = await import('../src/mcp.js');
  const { desk, agent, store, turns } = setup();
  try {
    store.put('run', 'builder-chat', { id: 'builder-chat', role: 'specialist', provider: 'claude', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: 'builder-chat' });
    const task = await desk.localTasks.create({ title: 'Fix the coupon bug', project: 'shop', assignee: agent.id });
    const made = await desk.shadow.clone(agent.id, task.id, { by: 'you' });
    await idle(desk);
    desk.localTasks.moveStep(task.id, 'fix', { steps: desk.memory.playbook('shop', 'bug').steps });
    const folder = store.get('specialist', made.clone).shadowFolder;
    writeFileSync(path.join(folder, 'coupon.js'), 'export const coupon = 1;\n');
    const cloneRun = store.list('run').find(run => run.specialistId === made.clone);
    store.event(cloneRun.id, 'message', { message: 'Found it: the coupon is applied twice.' }, true);
    desk.specialists.learn(made.clone, 'Coupons are applied once, in cart.js.');
    const call = async (runId, name, args) => {
      const server = createMcp(desk, { role: 'specialist', runId }), client = new Client({ name: 'test', version: '1' });
      const [here, there] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(there), client.connect(here)]);
      try { return await client.callTool({ name: 'desk_run', arguments: { use: name, input: args } }); } finally { await client.close(); }
    };
    const seen = await call('builder-chat', 'desk_clones', {});
    assert.notEqual(seen.isError, true, JSON.stringify(seen));
    const view = JSON.parse(seen.content[0].text);
    assert.equal(view.clones.length, 1); assert.equal(view.clones[0].step, 'Fix'); assert.equal(view.clones[0].task, task.taskNumber);
    assert.match(view.clones[0].lastAction, /applied twice/); assert.deepEqual(view.clones[0].changedFiles, ['coupon.js']);
    const other = desk.specialists.create({ name: 'Other', projectSlug: 'shop' });
    const boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }); store.put('specialist', boss.id, { ...store.get('specialist', boss.id), manager: true });
    const away = desk.specialists.create({ name: 'Away', projectSlug: 'shop' }); store.put('specialist', away.id, { ...store.get('specialist', away.id), projectSlug: 'blog', manager: true });
    store.put('run', 'boss-chat', { id: 'boss-chat', role: 'specialist', specialistId: boss.id, state: 'finished', createdAt: new Date().toISOString() });
    store.put('run', 'away-chat', { id: 'away-chat', role: 'specialist', specialistId: away.id, state: 'finished', createdAt: new Date().toISOString() });
    store.put('run', 'rex-chat', { id: 'rex-chat', role: 'coordinator', main: true, state: 'finished', createdAt: new Date().toISOString() });
    for (const [runId, count] of [['boss-chat', 1], ['rex-chat', 1], ['away-chat', 0]]) {
      const all = await call(runId, 'desk_clones', {});
      assert.notEqual(all.isError, true, JSON.stringify(all));
      const seenAll = JSON.parse(all.content[0].text);
      assert.equal(seenAll.clones, count, runId); if (count) assert.equal(seenAll.agents[0].clones[0].task, task.taskNumber, runId);
    }
    store.put('run', 'other-chat', { id: 'other-chat', role: 'specialist', specialistId: other.id, state: 'finished', createdAt: new Date().toISOString() });
    const stranger = await call('other-chat', 'desk_clone_kill', { task: task.taskNumber });
    assert.equal(stranger.isError, true); assert.match(stranger.content[0].text, /only see or stop its own clones/);
    store.put('run', cloneRun.id, { ...store.get('run', cloneRun.id), state: 'running' });
    const killed = await call('builder-chat', 'desk_clone_kill', { task: task.taskNumber });
    assert.notEqual(killed.isError, true, JSON.stringify(killed));
    assert.ok(!store.get('specialist', made.clone), 'the clone is gone from the list');
    assert.equal(store.list('run').filter(run => run.specialistId === made.clone).length, 0, 'its chat is cleaned up');
    assert.match(desk.specialists.lessonsText(agent.id), /applied once/, 'its lesson stays');
    const after = store.get('task', task.id);
    assert.equal(after.step, 'fix', 'same step'); assert.equal(after.chatWork.agentId, agent.id, 'the agent holds it now'); assert.equal(after.cloneFolder, folder, 'same folder');
    assert.ok(existsSync(path.join(folder, 'coupon.js')), 'nothing lost');
    await idle(desk);
    const takeover = turns.find(turn => turn.includes('from the Fix step: do not start again')); assert.ok(takeover, 'the agent is told to carry on'); assert.ok(takeover.includes(folder), 'in the same folder');
  } finally { await done(desk); }
});

test('stopping an agent stops its clones (Stop all for that agent); Stop all clones stops every clone and starts nothing', async () => {
  const { desk, agent, store } = setup();
  try {
    const a = await desk.localTasks.create({ title: 'Fix the cart bug', project: 'shop', assignee: agent.id });
    const other = desk.specialists.create({ name: 'Second', projectSlug: 'shop' });
    const b = await desk.localTasks.create({ title: 'Fix the menu bug', project: 'shop', assignee: other.id });
    await desk.shadow.clone(agent.id, a.id); await desk.shadow.clone(other.id, b.id); await idle(desk);
    assert.deepEqual((await desk.shadow.stopAll({ agentId: agent.id })).removed.length, 1);
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0); assert.equal(desk.shadow.clonesOf(other.id).length, 1, 'only that agent\'s');
    assert.equal((await desk.shadow.stopAll()).removed.length, 1);
    assert.equal(store.list('specialist').filter(item => item.shadowOf).length, 0);
    assert.equal(store.get('task', b.id).chatWork.agentId, other.id, 'the task is back with its agent');
  } finally { await done(desk); }
});

test('a clone is the same agent on its own task: same name and project, the bug fix playbook from its first step, its own worktree, told to look for a skill per step', async () => {
  const { desk, agent, store, turns, root } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Checkout total is wrong after a coupon', project: 'shop' });
    const made = await desk.shadow.clone(agent.id, task.id);
    const clone = store.get('specialist', made.clone);
    assert.equal(clone.shadowOf, agent.id); assert.equal(clone.name, 'Builder'); assert.equal(clone.projectSlug, 'shop'); assert.equal(clone.shadowTask, task.id);
    assert.equal(made.kind, 'bug', 'told from the task words');
    const after = store.get('task', task.id);
    assert.equal(after.playbook, 'bug'); assert.equal(after.step, 'find-cause'); assert.equal(after.chatWork.agentId, clone.id);
    assert.ok(clone.shadowFolder.startsWith(path.join(root, 'shop-work', 'clones')), 'its worktree is in the project work folder');
    assert.ok(existsSync(path.join(clone.shadowFolder, 'package.json')));
    assert.match(turns.at(-1), /Shadow Clone of Builder/); assert.match(turns.at(-1), /desk_find/); assert.match(turns.at(-1), /desk_learn/); assert.match(turns.at(-1), /desk_memory_note/); assert.match(turns.at(-1), /reviewer has nothing left to find/); assert.match(turns.at(-1), /1\. Find cause.*\(you are here\)/);
    assert.equal(desk.specialists.list().filter(item => item.name === 'Builder')[0].id, agent.id, 'a lookup by name finds the original first');
    await assert.rejects(desk.shadow.clone(agent.id, task.id), /already on/);
  } finally { await done(desk); }
});

test('one brain: a lesson or memory note one clone saves is there for the original and every other clone at once', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const one = await desk.shadow.clone(agent.id, (await desk.localTasks.create({ title: 'Fix the login error', project: 'shop' })).id);
    const two = await desk.shadow.clone(agent.id, (await desk.localTasks.create({ title: 'Add saved searches', project: 'shop' })).id);
    assert.equal(two.kind, 'feature');
    desk.specialists.learn(one.clone, 'Review: never leave console.log in a fix.', 'review');
    for (const id of [agent.id, one.clone, two.clone]) assert.match(desk.specialists.lessonsText(id), /never leave console\.log/);
    assert.equal((store.get('specialist', one.clone).lessons || []).length, 0, 'the clone keeps nothing of its own');
    desk.notes.writeMemory(two.clone, { action: 'add', text: 'The cart lives in src/cart.js.' }, 'clone');
    assert.match(desk.notes.text(agent.id, 'memory'), /src\/cart\.js/);
    assert.equal(brainOf(store, two.clone), agent.id);
  } finally { await done(desk); }
});

test('the agent or any clone carries on from the step another reached, and a clone whose task is done goes away with its chat; only unsaved work keeps its folder', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    // The clone lets go of the task in the first hand-over; the background cleanup would remove it before the second one.
    desk.shadow.tick = async () => {};
    const task = await desk.localTasks.create({ title: 'Fix the coupon bug', project: 'shop' });
    const one = await desk.shadow.clone(agent.id, task.id);
    desk.localTasks.moveStep(task.id, 'review', { steps: desk.memory.playbook('shop', 'bug').steps });
    await idle(desk); const handed = await desk.shadow.handOver(task.id, agent.id);
    assert.equal(handed.step, 'review', 'nothing starts again from zero');
    assert.equal(store.get('task', task.id).chatWork.agentId, agent.id);
    await idle(desk); await desk.shadow.handOver(task.id, one.clone, { step: 'fix' });
    assert.equal(store.get('task', task.id).step, 'fix');
    desk.specialists.learn(one.clone, 'Coupons are stored in cents.');
    const clone = store.get('specialist', one.clone), runs = store.list('run').filter(run => run.specialistId === one.clone);
    assert.ok(runs.length, 'the clone had a chat');
    for (const run of runs) store.put('run', run.id, { ...run, state: 'finished' });
    store.put('task', task.id, { ...store.get('task', task.id), status: 'done' });
    const swept = await desk.shadow.sweep();
    assert.deepEqual(swept.removed, [one.clone]);
    assert.ok(!store.get('specialist', one.clone), 'the clone is gone');
    await assert.rejects(desk.shadow.handOver(task.id, one.clone), /That clone has finished and was removed/);
    assert.equal(store.list('run').filter(run => run.specialistId === one.clone).length, 0, 'its chat is gone');
    assert.ok(!existsSync(clone.shadowFolder), 'a clean folder is removed');
    assert.match(desk.specialists.lessonsText(agent.id), /stored in cents/, 'what it learned stays');
    const next = await desk.localTasks.create({ title: 'Fix the tax bug', project: 'shop' });
    const two = await desk.shadow.clone(agent.id, next.id), folder = store.get('specialist', two.clone).shadowFolder;
    writeFileSync(path.join(folder, 'tax.js'), 'export const tax = 0.1;\n');
    for (const run of store.list('run').filter(item => item.specialistId === two.clone)) store.put('run', run.id, { ...run, state: 'finished' });
    store.put('task', next.id, { ...store.get('task', next.id), status: 'done' });
    const again = await desk.shadow.sweep();
    assert.deepEqual(again.kept, [folder]); assert.ok(existsSync(path.join(folder, 'tax.js')));
    assert.ok(!store.get('specialist', two.clone));
  } finally { await done(desk); }
});

test('the kind of a task is told from its words when the manager does not say', () => {
  assert.equal(taskKind({ title: 'Login page crashes on submit' }), 'bug');
  assert.equal(taskKind({ title: 'Add export to CSV' }), 'feature');
  assert.equal(taskKind({ title: 'Update the README' }), 'task');
  assert.equal(taskKind({ title: 'Update the README wording', description: 'Edit it, then git add and git commit.' }), 'task', 'the title decides, not "git add" in the steps');
  assert.equal(taskKind({ title: 'Checkout', description: 'The total is wrong after a coupon.' }), 'bug', 'the description only when the title says nothing');
});

test('a manager sets which playbook a task follows: it starts at that playbook\'s first step, and a change moves it to the new one\'s first step', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'), { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js'), { createMcp } = await import('../src/mcp.js');
  const { desk, store } = setup();
  try {
    const boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }); desk.specialists.setManager(boss.id, true);
    store.put('run', 'boss-chat', { id: 'boss-chat', role: 'specialist', specialistId: boss.id, state: 'running', createdAt: new Date().toISOString() });
    const server = createMcp(desk, { role: 'specialist', runId: 'boss-chat' }), client = new Client({ name: 'test', version: '1' });
    const [here, there] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(there), client.connect(here)]);
    try {
      const made = await client.callTool({ name: 'desk_create_task', arguments: { title: 'Coupon total is wrong', playbook: 'bug', status: 'backlog' } });
      assert.notEqual(made.isError, true, JSON.stringify(made));
      const task = store.list('task').find(item => item.title === 'Coupon total is wrong');
      assert.equal(task.playbook, 'bug'); assert.equal(task.step, 'find-cause');
      const changed = await client.callTool({ name: 'desk_update_task', arguments: { taskId: task.taskNumber, playbook: 'feature' } });
      assert.notEqual(changed.isError, true, JSON.stringify(changed));
      assert.equal(store.get('task', task.id).playbook, 'feature'); assert.equal(store.get('task', task.id).step, 'plan');
    } finally { await client.close(); }
  } finally { await done(desk); }
});

test('who may make or move clones: a task run or a team session never, a manager only for its own project, Rex Agent anywhere', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const at = new Date().toISOString(), boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }); desk.specialists.setManager(boss.id, true);
    const plain = desk.specialists.create({ name: 'Plain', projectSlug: 'shop' });
    const runs = { task: { role: 'worker', specialistId: boss.id, taskId: 'x' }, worker: { role: 'worker', specialistId: boss.id }, team: { role: 'specialist', specialistId: boss.id, teamOf: boss.id },
      plain: { role: 'specialist', specialistId: plain.id }, boss: { role: 'specialist', specialistId: boss.id }, rex: { role: 'coordinator', main: true } };
    for (const [id, run] of Object.entries(runs)) store.put('run', id, { id, state: 'running', createdAt: at, ...run });
    assert.throws(() => desk.shadow.callerFrom('task'), /task run cannot/);
    assert.throws(() => desk.shadow.callerFrom('worker'), /task run cannot/);
    assert.throws(() => desk.shadow.callerFrom('team'), /not from a team session/);
    assert.throws(() => desk.shadow.callerFrom('plain'), /Only a manager agent or Rex Agent/);
    assert.throws(() => desk.shadow.checkCaller(desk.shadow.chatCaller('plain'), agent), /only see or stop its own clones/);
    desk.shadow.checkCaller(desk.shadow.chatCaller('plain'), plain);
    const outsider = { ...desk.shadow.callerFrom('boss'), projectSlug: 'billing' };
    const task = await desk.localTasks.create({ title: 'Fix the coupon bug', project: 'shop' });
    await assert.rejects(desk.shadow.clone(agent.id, task.id, { caller: outsider }), /not on billing/);
    await assert.rejects(desk.shadow.handOver(task.id, agent.id, { caller: outsider }), /not on billing/);
    assert.equal((await desk.shadow.clone(agent.id, task.id, { caller: desk.shadow.callerFrom('rex') })).kind, 'bug', 'Rex Agent may clone any agent');
  } finally { await done(desk); }
});

test('a task someone is working on gets no clone unless it is handed over', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Fix the cart bug', project: 'shop', assignee: agent.id });
    store.put('run', 'task-run', { id: 'task-run', role: 'worker', taskId: task.id, state: 'running', createdAt: new Date().toISOString() });
    await assert.rejects(desk.shadow.clone(agent.id, task.id), /a task run is working on/);
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0);
  } finally { await done(desk); }
});

test('handing over brings the code: the folder and branch go with the task, so the next one carries on with nothing lost', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Fix the coupon rounding bug', project: 'shop' });
    const first = await desk.shadow.clone(agent.id, task.id);
    const folder = store.get('specialist', first.clone).shadowFolder;
    assert.equal(store.get('task', task.id).cloneFolder, folder, 'the folder belongs to the task');
    writeFileSync(path.join(folder, 'coupon.js'), 'export const round = value => Math.round(value);\n');
    gitIn(folder, 'add', '.'); gitIn(folder, 'commit', '-q', '-m', 'half of the fix');
    for (const run of store.list('run').filter(item => item.specialistId === first.clone)) store.put('run', run.id, { ...run, state: 'finished' });
    await idle(desk); await desk.shadow.handOver(task.id, agent.id);
    assert.equal(store.get('specialist', first.clone).shadowFolder, '', 'the old clone let go of the folder');
    await desk.shadow.sweep();
    assert.ok(existsSync(path.join(folder, 'coupon.js')), 'the old clone going away did not remove the work');
    for (let i = 0; i < 150 && desk.shadow.workingOn(store.get('task', task.id)); i++) await new Promise(resolve => setTimeout(resolve, 20));
    await assert.rejects(desk.shadow.clone(agent.id, task.id), /itself holds/, 'the agent holds it now');
    await idle(desk); const next = await desk.shadow.handOver(task.id, agent.id, { newClone: true });
    assert.equal(store.get('specialist', next.clone).shadowFolder, folder, 'the new clone starts in the same folder and branch');
    assert.match(gitIn(folder, 'log', '--oneline', '-1'), /half of the fix/);
  } finally { await done(desk); }
});

test('a task the agent itself holds is never cloned, also when the agent is idle, unless it is handed over', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Fix the login bug', project: 'shop', assignee: agent.id });
    const at = new Date().toISOString();
    store.put('task', task.id, { ...store.get('task', task.id), status: 'in_progress', chatWork: { agentId: agent.id, at, pickedAt: at } });
    store.put('run', 'builder-chat', { id: 'builder-chat', role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: at });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: 'builder-chat' });
    await assert.rejects(desk.shadow.clone(agent.id, task.id), /Builder itself holds #/);
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0);
  } finally { await done(desk); }
});

test('a task is not handed over while the clone that has it is still working, so two never work in one folder', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Fix the cart total bug', project: 'shop' });
    const first = await desk.shadow.clone(agent.id, task.id);
    for (let i = 0; i < 150 && !store.list('run').some(run => run.specialistId === first.clone); i++) await new Promise(resolve => setTimeout(resolve, 20));
    const run = store.list('run').find(item => item.specialistId === first.clone);
    store.put('run', run.id, { ...run, state: 'running' });
    await assert.rejects(desk.shadow.handOver(task.id, agent.id), /still working/);
    await assert.rejects(desk.shadow.handOver(task.id, agent.id, { newClone: true }), /still working/);
  } finally { await done(desk); }
});

test('a clone works in the task\'s folder as its real working folder, a new chat and one it already had', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Fix the shipping bug', project: 'shop' });
    const first = await desk.shadow.clone(agent.id, task.id), folder = store.get('task', task.id).cloneFolder;
    const chatOf = id => store.list('run').find(run => run.specialistId === id && !run.roomOf);
    for (let i = 0; i < 150 && !chatOf(first.clone); i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(chatOf(first.clone).cwd, folder, 'a new clone chat starts in the task folder');
    const wait = async () => { for (let i = 0; i < 150 && store.list('run').some(run => desk.live.has(run.id)); i++) await new Promise(resolve => setTimeout(resolve, 20)); };
    await wait();
    const sweep = desk.shadow.sweep; desk.shadow.sweep = async () => {};
    await idle(desk); await desk.shadow.handOver(task.id, agent.id); await wait();
    desk.shadow.sweep = sweep;
    store.put('run', chatOf(first.clone).id, { ...chatOf(first.clone), cwd: 'D:/somewhere/else' });
    await idle(desk); await desk.shadow.handOver(task.id, first.clone);
    assert.equal(chatOf(first.clone).cwd, folder); assert.equal(chatOf(first.clone).projectPath, folder);
  } finally { await done(desk); }
});

test('a hand-over to a new clone waits while the agent itself is in a turn on that task', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Fix the refund bug', project: 'shop', assignee: agent.id });
    const at = new Date().toISOString();
    store.put('task', task.id, { ...store.get('task', task.id), status: 'in_progress', chatWork: { agentId: agent.id, at, pickedAt: at } });
    store.put('run', 'builder-chat', { id: 'builder-chat', role: 'specialist', specialistId: agent.id, state: 'running', createdAt: at });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: 'builder-chat' });
    await assert.rejects(desk.shadow.handOver(task.id, agent.id, { newClone: true }), /still working/);
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0);
  } finally { await done(desk); }
});

test('a hand-over to a new clone that cannot start leaves the task with the clone that had it', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Fix the invoice bug', project: 'shop' });
    const first = await desk.shadow.clone(agent.id, task.id);
    await idle(desk);
    desk.shadow.freeMemory = () => 0;
    const stepBefore = store.get('task', task.id).step;
    await assert.rejects(desk.shadow.handOver(task.id, agent.id, { newClone: true, step: 'review' }), /low on free memory/);
    assert.equal(store.get('specialist', first.clone).shadowTask, task.id, 'the old clone still has the task');
    assert.ok(store.get('specialist', first.clone).shadowFolder, 'and its folder');
    assert.equal(store.get('task', task.id).step, stepBefore, 'the step did not move either');
  } finally { await done(desk); }
});

test('a clone chat shows one plain line about its task, not the long instructions; the clone still gets them all; the Tasks page knows the step name', async () => {
  const { desk, agent, store, turns } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Checkout total is wrong', project: 'shop', playbook: 'bug' });
    const made = await desk.shadow.clone(agent.id, task.id); await idle(desk);
    const clone = store.get('specialist', made.clone), said = store.events(clone.runId, { visible: true }).filter(event => event.kind === 'human-message');
    assert.equal(said.length, 1);
    assert.match(said[0].text, new RegExp(`^Work on #${task.taskNumber} Checkout total is wrong, from the .+ step\\.$`));
    assert.ok(said[0].text.length < 120, 'one short line');
    assert.equal(store.get('run', clone.runId).instructions.length > 400, true, 'the clone itself gets the full instructions');
    assert.ok(turns.some(turn => String(turn).includes('desk_learn')) || store.get('run', clone.runId).instructions.includes('desk_learn'));
    const dots = desk.snapshot().taskSteps[task.id];
    assert.equal(typeof dots[3], 'string'); assert.ok(dots[3].length > 0, 'the current step name rides along for "Clone Â· <step>"');
  } finally { await done(desk); }
});

test('a clone starts on the agent model, also when the signed-in Claude lists it by its short name, and keeps it when the agent changes model or AI later', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    store.put('models', 'list', { id: 'list', items: [{ id: 'default', label: 'Default (recommended)' }, { id: 'opus', label: 'Opus 5.5' }, { id: 'sonnet', label: 'Sonnet 5.5' }, { id: 'haiku', label: 'Haiku 5.5' }, { id: 'claude-opus-4-8', label: 'Opus 4.8' }] });
    assert.equal(desk.specialists.cleanModel('claude-haiku-5-5'), 'haiku', 'a full id is the same model, not dropped');
    assert.equal(desk.specialists.cleanModel('claude-opus-4-8'), 'claude-opus-4-8');
    desk.specialists.update(agent.id, { model: 'claude-haiku-5-5' });
    assert.equal(store.get('specialist', agent.id).model, 'haiku');
    const task = await desk.localTasks.create({ title: 'Checkout total is wrong', project: 'shop', playbook: 'bug' });
    const made = await desk.shadow.clone(agent.id, task.id); await idle(desk);
    let clone = store.get('specialist', made.clone);
    assert.equal(clone.model, 'haiku'); assert.equal(store.get('run', clone.runId).model, 'haiku', 'the clone chat runs on Haiku');
    const kept = () => { clone = store.get('specialist', made.clone); const run = store.get('run', clone.runId); return [clone.provider, clone.model, clone.effort, run.provider, run.model]; }, before = kept();
    desk.specialists.update(agent.id, { model: 'sonnet', effort: 'low' });
    assert.deepEqual(kept(), before, 'another model for the agent leaves the clone alone');
    desk.specialists.update(agent.id, { profile: 'second' });
    assert.equal(store.get('specialist', made.clone).profile, 'second', 'the account of the same AI is shared');
    desk.specialists.update(agent.id, { provider: 'gemini' });
    assert.deepEqual(kept(), before, 'another AI for the agent leaves the clone alone');
    assert.equal(store.get('specialist', made.clone).profile, 'second');
  } finally { await done(desk); }
});

test('each step of the playbook gets a skill when the clone starts: the best match on this computer, none for the person\'s own steps', async () => {
  const { desk, agent, turns } = setup();
  try {
    on(desk);
    desk.toolbox.skills = () => [
      { name: 'systematic-debugging', description: 'Find the root cause of a bug before fixing it; debugging step by step.' },
      { name: 'test-driven-development', description: 'Implement a fix or feature test first.' },
      { name: 'requesting-code-review', description: 'Code review of a change before it is merged; handle review feedback.' },
      { name: 'writing-plans', description: 'Writing plans for a feature before building it.' },
    ];
    const bug = await desk.localTasks.create({ title: 'Checkout total is wrong after a coupon', project: 'shop' });
    await desk.shadow.clone(agent.id, bug.id);
    const told = turns.at(-1);
    assert.match(told, /1\. Find cause:[^\n]*skill: systematic-debugging/);
    assert.match(told, /2\. Fix:[^\n]*skill: test-driven-development/);
    assert.match(told, /3\. Review:[^\n]*skill: requesting-code-review/);
    assert.doesNotMatch(told, /Merge:[^\n]*skill:/, 'a step of the person has no skill');
    const feature = await desk.localTasks.create({ title: 'Add saved searches', project: 'shop' });
    await desk.shadow.clone(agent.id, feature.id);
    assert.match(turns.at(-1), /1\. Plan:[^\n]*skill: writing-plans/, 'the feature playbook, its own skills');
  } finally { await done(desk); }
});

const finish = (store, desk, ...made) => { for (const one of made) { for (const run of store.list('run').filter(item => item.specialistId === one.clone)) store.put('run', run.id, { ...run, state: 'finished' }); const task = store.list('task').find(item => item.chatWork?.agentId === one.clone); store.put('task', task.id, { ...task, status: 'done' }); } };
const lines = count => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n') + '\n';
function cloneRepo() {
  const setupResult = setup(), { repo, agent, store } = setupResult;
  gitIn(repo, 'config', 'core.autocrlf', 'false');
  writeFileSync(path.join(repo, 'cart.js'), lines(10)); gitIn(repo, 'add', 'cart.js'); gitIn(repo, 'commit', '-q', '-m', 'cart');
  gitIn(repo, 'checkout', '-q', '-b', 'dev');
  mkdirSync(path.join(repo, 'node_modules', 'left-pad'), { recursive: true }); writeFileSync(path.join(repo, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1;\n');
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), repositoryId: 'gone-from-this-computer' });
  process.env.GIT_COMMITTER_NAME = 't'; process.env.GIT_COMMITTER_EMAIL = 't@t';
  return setupResult;
}
const edit = (folder, change, message) => { const file = path.join(folder, 'cart.js'); writeFileSync(file, change(readFileSync(file, 'utf8'))); gitIn(folder, 'commit', '-q', '-am', message); };

test('two clones edit the same file in different places: each works in its own worktree from the agent branch, and both changes end up on that branch with nothing lost (L433)', async () => {
  const { desk, agent, store, repo } = cloneRepo();
  try {
    writeFileSync(path.join(repo, 'notes.txt'), 'the agent own unsaved work\n');
    const one = await desk.shadow.clone(agent.id, (await desk.localTasks.create({ title: 'Fix the first line', project: 'shop' })).id);
    const two = await desk.shadow.clone(agent.id, (await desk.localTasks.create({ title: 'Fix the last line', project: 'shop' })).id);
    const first = store.get('specialist', one.clone).shadowFolder, second = store.get('specialist', two.clone).shadowFolder;
    assert.ok(first && second && first !== second, 'a folder each');
    for (const folder of [first, second]) {
      assert.notEqual(path.resolve(folder), path.resolve(repo));
      assert.equal(gitIn(folder, 'merge-base', 'HEAD', 'dev').trim(), gitIn(repo, 'rev-parse', 'dev').trim(), 'made from the agent branch');
      assert.ok(lstatSync(path.join(folder, 'node_modules')).isSymbolicLink(), 'node_modules is linked, not copied');
      assert.ok(existsSync(path.join(folder, 'node_modules', 'left-pad', 'index.js')));
    }
    edit(first, text => text.replace('line 1\n', 'line 1 by clone one\n'), 'one');
    edit(second, text => text.replace('line 10\n', 'line 10 by clone two\n'), 'two');
    await idle(desk); finish(store, desk, one, two);
    const swept = await desk.shadow.sweep();
    assert.deepEqual(swept.kept, []);
    const cart = readFileSync(path.join(repo, 'cart.js'), 'utf8');
    assert.match(cart, /^line 1 by clone one\n/); assert.match(cart, /line 10 by clone two\n$/);
    assert.equal(gitIn(repo, 'show', 'dev:cart.js'), cart, 'committed on dev');
    assert.deepEqual(gitIn(repo, 'log', '--format=%s', 'dev', '-2').trim().split('\n').sort(), ['one', 'two']);
    assert.ok(!existsSync(first) && !existsSync(second), 'the folders are removed');
    assert.equal(gitIn(repo, 'branch', '--list', 'temp/rex/*').trim(), '', 'their short-lived branches too');
    assert.ok(existsSync(path.join(repo, 'node_modules', 'left-pad', 'index.js')), 'the shared packages are untouched');
    assert.equal(readFileSync(path.join(repo, 'notes.txt'), 'utf8'), 'the agent own unsaved work\n');
  } finally { await done(desk); }
});

test('two clones edit the same line: the first comes back, the second stops on the conflict and nothing is forced (L433)', async () => {
  const { desk, agent, store, repo } = cloneRepo();
  try {
    await desk.specialistTurn(agent.id, { prompt: 'hello' }); await idle(desk);
    const one = await desk.shadow.clone(agent.id, (await desk.localTasks.create({ title: 'Fix line five', project: 'shop' })).id);
    const two = await desk.shadow.clone(agent.id, (await desk.localTasks.create({ title: 'Fix line five again', project: 'shop' })).id);
    const first = store.get('specialist', one.clone).shadowFolder, second = store.get('specialist', two.clone).shadowFolder;
    edit(first, text => text.replace('line 5\n', 'five from one\n'), 'one');
    edit(second, text => text.replace('line 5\n', 'five from two\n'), 'two');
    const theirs = gitIn(second, 'rev-parse', 'HEAD').trim();
    await idle(desk); finish(store, desk, one, two);
    const swept = await desk.shadow.sweep();
    assert.deepEqual(swept.kept, [second]);
    assert.match(gitIn(repo, 'show', 'dev:cart.js'), /five from one/);
    assert.equal(gitIn(second, 'rev-parse', 'HEAD').trim(), theirs, 'the second clone work is where it was');
    assert.equal(gitIn(second, 'status', '--porcelain').replace(/.*node_modules.*\n?/g, ''), '', 'no rebase left half done');
    const said = store.events(store.get('specialist', agent.id).runId, { limit: 50 }).map(event => event.message || '').join('\n');
    assert.match(said, /conflict in cart\.js/); assert.match(said, new RegExp(second.replace(/\\/g, '\\\\')));
  } finally { await done(desk); }
});
test('a task a clone marks done moves its card step to the last step, so the card and the island show it finished (L447)', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'), { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js'), { createMcp } = await import('../src/mcp.js');
  const { desk, agent, store } = setup();
  try {
    const task = await desk.localTasks.create({ title: 'Fix the coupon bug', project: 'shop', playbook: 'bug' });
    const one = await desk.shadow.clone(agent.id, task.id), steps = desk.memory.playbook('shop', 'bug').steps;
    assert.equal(store.get('task', task.id).step, steps[0].id, 'the clone starts on the first step');
    await idle(desk);
    const run = store.list('run').find(item => item.specialistId === one.clone);
    const server = createMcp(desk, { role: 'specialist', runId: run.id }), client = new Client({ name: 'test', version: '1' });
    const [here, there] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(there), client.connect(here)]);
    try {
      const marked = await client.callTool({ name: 'desk_update_task', arguments: { taskId: task.taskNumber, status: 'done' } });
      assert.notEqual(marked.isError, true, JSON.stringify(marked));
    } finally { await client.close(); }
    const after = store.get('task', task.id);
    assert.equal(after.status, 'done');
    assert.equal(after.step, steps.at(-1).id, 'the step follows the finished work');
    assert.deepEqual(desk.taskStepDots()[task.id], [steps.length, steps.length - 1, 1, steps.at(-1).name]);
  } finally { await done(desk); }
});

test('a manager messages the clone on a task: a working clone gets it at its next turn, a finished one is reopened with it, and a stranger is refused (Orbit 96506120)', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'), { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js'), { createMcp } = await import('../src/mcp.js');
  const { desk, agent, store, turns } = setup();
  try {
    const task = await desk.localTasks.create({ title: 'Log in to Morningmate', project: 'shop', assignee: agent.id });
    const made = await desk.shadow.clone(agent.id, task.id, { by: 'you' });
    await idle(desk);
    const cloneRun = store.list('run').find(run => run.specialistId === made.clone);
    const boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }); store.put('specialist', boss.id, { ...store.get('specialist', boss.id), manager: true });
    const away = desk.specialists.create({ name: 'Away', projectSlug: 'shop' }); store.put('specialist', away.id, { ...store.get('specialist', away.id), projectSlug: 'blog', manager: true });
    for (const [id, who] of [['boss-chat', boss.id], ['away-chat', away.id]]) store.put('run', id, { id, role: 'specialist', specialistId: who, state: 'finished', createdAt: new Date().toISOString() });
    const call = async (runId, name, args) => {
      const server = createMcp(desk, { role: 'specialist', runId }), client = new Client({ name: 'test', version: '1' });
      const [here, there] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(there), client.connect(here)]);
      try { return await client.callTool({ name: 'desk_run', arguments: { use: name, input: args } }); } finally { await client.close(); }
    };
    const refused = await call('away-chat', 'desk_clone_say', { task: task.taskNumber, message: 'Carry on.' });
    assert.equal(refused.isError, true); assert.match(refused.content[0].text, /not on blog|only of agents of its own project/);
    desk.live.set(cloneRun.id, {}); store.put('run', cloneRun.id, { ...store.get('run', cloneRun.id), state: 'running' });
    const busy = await call('boss-chat', 'desk_clone_say', { task: task.taskNumber, message: 'Rex already logged in, carry on.' });
    assert.notEqual(busy.isError, true, JSON.stringify(busy));
    const sent = JSON.parse(busy.content[0].text);
    assert.equal(sent.delivered, true); assert.match(sent.when, /next turn/);
    assert.ok((store.get('run', cloneRun.id).queued || []).some(item => JSON.stringify(item).includes('Rex already logged in')), 'queued for its next turn, not restarted');
    desk.live.delete(cloneRun.id); store.put('run', cloneRun.id, { ...store.get('run', cloneRun.id), state: 'finished', queued: [] });
    const reopened = JSON.parse((await call('boss-chat', 'desk_clone_say', { task: task.taskNumber, message: 'The staging password is in the vault.' })).content[0].text);
    assert.equal(reopened.delivered, true); assert.match(reopened.when, /reopened/);
    await idle(desk);
    assert.ok(turns.some(turn => turn.includes('Message from Boss: The staging password is in the vault.')), 'the finished clone gets it as its next turn');
  } finally { await done(desk); }
});
