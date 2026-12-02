import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { Store, defaults } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { brainOf, taskKind } from '../src/shadow-clone.js';

// L199 Shadow Clone: clones of an agent, one per task, one shared memory, gone when their task is done. Stub runner only.
const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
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
  return { root, repo, store, desk, agent, turns };
}
// Shadow Clone in the shop project's bug fix and plan or feature playbooks, after the guide.
const on = desk => { desk.shadow.enable('shop', 'bug', { guideRead: true }); desk.shadow.enable('shop', 'feature'); };
// Waits until no chat is in a turn (the stub runner ends a turn almost at once).
const idle = async desk => { for (let i = 0; i < 200 && [...desk.live.keys()].length; i++) await new Promise(resolve => setTimeout(resolve, 20)); };
const done = async desk => { await desk.shutdown?.(); desk.store.close(); delete process.env.REX_SHADOW_CLONE; };

test('Shadow Clone is on by default for every code project playbook; nothing clones before the guide was read once; a playbook (or all of Rex Desk) can be turned off', async () => {
  const off = setup({ on: false });
  try {
    const task = await off.desk.localTasks.create({ title: 'Checkout total is wrong', project: 'shop' });
    await assert.rejects(off.desk.shadow.clone(off.agent.id, task.id), /not turned on in Rex Desk yet/, 'REX_SHADOW_CLONE=0 turns it off');
    assert.throws(() => off.desk.shadow.enable('shop', 'bug', { guideRead: true }), /not turned on/);
  } finally { await done(off.desk); }
  const { desk, agent } = setup();
  try {
    assert.equal(desk.shadow.available(), true, 'on with no setting at all');
    for (const kind of ['bug', 'feature', 'task']) assert.equal(desk.memory.playbook('shop', kind).shadowClone, true, `${kind} playbook on by default`);
    const task = await desk.localTasks.create({ title: 'Checkout total is wrong', project: 'shop', assignee: agent.id });
    assert.equal(desk.snapshot().shadow.wouldClone, 1, 'the screen shows the guide by itself: one task would clone');
    await assert.rejects(desk.shadow.clone(agent.id, task.id), /Read the short Shadow Clone guide first/);
    assert.equal((await desk.shadow.autoStart()).made.length, 0, 'nothing clones before the guide');
    desk.shadow.readGuide();
    assert.equal(desk.snapshot().shadow.guideRead, true); assert.equal(desk.snapshot().shadow.wouldClone, 0);
    assert.equal((await desk.shadow.autoStart()).made.length, 1, 'after the guide the task gets its clone by itself');
    // A playbook the person turned off stays off; each playbook on its own.
    desk.shadow.enable('shop', 'feature', { on: false });
    assert.equal(desk.memory.playbook('shop', 'feature').shadowClone, false); assert.equal(desk.memory.playbook('shop', 'bug').shadowClone, true);
    assert.equal(desk.memory.playbooks().find(item => item.slug === 'shop' && item.kind === 'feature').shadowClone, false, 'the Playbooks page shows it');
    const other = desk.specialists.create({ name: 'Helper', projectSlug: 'shop' });
    const feature = await desk.localTasks.create({ title: 'Add saved searches', project: 'shop' });
    await assert.rejects(desk.shadow.clone(other.id, feature.id), /not in the Plan or feature playbook of shop/);
    desk.shadow.enable('shop', 'feature'); assert.equal(desk.memory.playbook('shop', 'feature').shadowClone, true, 'on again, no guide again');
    assert.throws(() => desk.shadow.enable('nope', 'bug'), /No project/);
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

test('clones start by themselves: 10 ready tasks in the line get 10 clones at once, and the waiting one starts when the task it needs is done', async () => {
  const { desk, agent, store, turns } = setup();
  try {
    const ready = [];
    for (let index = 1; index <= 10; index++) ready.push(await desk.localTasks.create({ title: `Fix bug number ${index}`, project: 'shop', assignee: agent.id }));
    const waits = await desk.localTasks.create({ title: 'Add a price history page', project: 'shop', assignee: agent.id, blockedBy: [ready[0].id] });
    assert.equal((await desk.shadow.autoStart()).made.length, 0, 'nothing starts before the person turns it on');
    on(desk);
    await desk.shadow.autoStart();
    const clones = () => desk.shadow.clonesOf(agent.id);
    assert.equal(clones().length, 10, 'one clone per ready task, all at the same time, no cap');
    assert.deepEqual(clones().map(item => item.shadowTask).sort(), ready.map(task => task.id).sort());
    assert.ok(!clones().some(item => item.shadowTask === waits.id), 'the waiting task has no clone yet');
    assert.equal(new Set(store.list('run').filter(run => clones().some(item => item.id === run.specialistId)).map(run => run.specialistId)).size, 10, 'each clone has its own chat started');
    assert.ok(turns.length >= 10, 'every clone got its turn, none queued behind a limit');
    await assert.rejects(desk.shadow.clone(agent.id, waits.id), new RegExp(`waits for #${ready[0].taskNumber}`));
    // The task it needs is done: its clone goes, and the waiting one gets a clone.
    const first = clones().find(item => item.shadowTask === ready[0].id);
    for (const run of store.list('run').filter(item => item.specialistId === first.id)) store.put('run', run.id, { ...run, state: 'finished' });
    store.put('task', ready[0].id, { ...store.get('task', ready[0].id), status: 'done' });
    await desk.shadow.tick();
    assert.ok(!store.get('specialist', first.id), 'the finished clone removed itself');
    assert.ok(clones().some(item => item.shadowTask === waits.id), 'the waiting task started by itself');
    assert.equal(clones().length, 10);
  } finally { await done(desk); }
});

test('the agent or any clone carries on from the step another reached, and a clone whose task is done goes away with its chat; only unsaved work keeps its folder', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Fix the coupon bug', project: 'shop' });
    const one = await desk.shadow.clone(agent.id, task.id);
    desk.localTasks.moveStep(task.id, 'review', { steps: desk.memory.playbook('shop', 'bug').steps });
    await idle(desk); const handed = await desk.shadow.handOver(task.id, agent.id);
    assert.equal(handed.step, 'review', 'nothing starts again from zero');
    assert.equal(store.get('task', task.id).chatWork.agentId, agent.id);
    // Back to the clone, at the step named.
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
    assert.equal(store.list('run').filter(run => run.specialistId === one.clone).length, 0, 'its chat is gone');
    assert.ok(!existsSync(clone.shadowFolder), 'a clean folder is removed');
    assert.match(desk.specialists.lessonsText(agent.id), /stored in cents/, 'what it learned stays');
    // Work that was never committed is never thrown away.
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

test('only a manager in its own chat can make clones through desk_clone; a task run (it reads tracker text) cannot', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'), { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js'), { createMcp } = await import('../src/mcp.js');
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }); desk.specialists.setManager(boss.id, true);
    store.put('run', 'boss-chat', { id: 'boss-chat', role: 'specialist', specialistId: boss.id, state: 'running', createdAt: new Date().toISOString() });
    store.put('run', 'task-run', { id: 'task-run', role: 'worker', specialistId: boss.id, state: 'running', createdAt: new Date().toISOString() });
    const task = await desk.localTasks.create({ title: 'Fix the coupon bug', project: 'shop' });
    const call = async (runId, args) => {
      const server = createMcp(desk, { role: 'specialist', runId }), client = new Client({ name: 'test', version: '1' });
      const [here, there] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(there), client.connect(here)]);
      try { return await client.callTool({ name: 'desk_run', arguments: { use: 'desk_clone', input: args } }); } finally { await client.close(); }
    };
    const refused = await call('task-run', { agent: 'Builder', task: task.taskNumber });
    assert.equal(refused.isError, true); assert.match(refused.content[0].text, /task run cannot make or move clones/);
    const made = await call('boss-chat', { agent: 'Builder', task: task.taskNumber });
    assert.notEqual(made.isError, true, JSON.stringify(made));
    assert.equal(desk.shadow.clonesOf(agent.id).length, 1);
  } finally { await done(desk); }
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
    // Any agent may clone itself from its own chat, never another agent.
    const self = desk.shadow.callerFrom('plain'), mine = await desk.localTasks.create({ title: 'Fix the login bug', project: 'shop' });
    await assert.rejects(desk.shadow.clone(agent.id, mine.id, { caller: self }), /can clone only itself/);
    assert.equal((await desk.shadow.clone(plain.id, mine.id, { caller: self })).agent, 'Plain', 'an agent clones itself');
    const outsider = { ...desk.shadow.callerFrom('boss'), projectSlug: 'billing' };
    const task = await desk.localTasks.create({ title: 'Fix the coupon bug', project: 'shop' });
    await assert.rejects(desk.shadow.clone(agent.id, task.id, { caller: outsider }), /not on billing/);
    await assert.rejects(desk.shadow.handOver(task.id, agent.id, { caller: outsider }), /not on billing/);
    assert.equal((await desk.shadow.clone(agent.id, task.id, { caller: desk.shadow.callerFrom('rex') })).kind, 'bug', 'Rex Agent may clone any agent');
  } finally { await done(desk); }
});

test('a task someone is working on gets no clone unless it is handed over, and the automatic start leaves it alone', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const task = await desk.localTasks.create({ title: 'Fix the cart bug', project: 'shop', assignee: agent.id });
    store.put('run', 'task-run', { id: 'task-run', role: 'worker', taskId: task.id, state: 'running', createdAt: new Date().toISOString() });
    await assert.rejects(desk.shadow.clone(agent.id, task.id), /a task run is working on/);
    assert.equal((await desk.shadow.autoStart()).made.length, 0);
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
    // The agent's turn ends (the stub runner returns at once): then it is free to hand on again.
    for (let i = 0; i < 150 && desk.shadow.workingOn(store.get('task', task.id)); i++) await new Promise(resolve => setTimeout(resolve, 20));
    await assert.rejects(desk.shadow.clone(agent.id, task.id), /itself holds/, 'the agent holds it now');
    await idle(desk); const next = await desk.shadow.handOver(task.id, agent.id, { newClone: true });
    assert.equal(store.get('specialist', next.clone).shadowFolder, folder, 'the new clone starts in the same folder and branch');
    assert.match(gitIn(folder, 'log', '--oneline', '-1'), /half of the fix/);
  } finally { await done(desk); }
});

test('a clone that cannot start is tried again less and less often, stops after 3 tries until the task changes, and says so once', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    // A base branch that does not exist: every worktree fails.
    store.saveConfig({ ...store.config(), repositories: store.config().repositories.map(item => ({ ...item, baseBranch: 'missing-branch' })) });
    store.put('run', 'builder-chat', { id: 'builder-chat', role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: 'builder-chat' });
    const task = await desk.localTasks.create({ title: 'Fix the price bug', project: 'shop', assignee: agent.id });
    let clock = Date.now(); desk.shadow.clock = () => clock;
    const tries = async () => (await desk.shadow.autoStart()).failed.length;
    assert.equal(await tries(), 1, 'first try');
    for (let i = 0; i < 5; i++) assert.equal(await tries(), 0, 'not again right away');
    clock += 60_000; assert.equal(await tries(), 1, 'second try after a wait');
    clock += 10 * 60_000; assert.equal(await tries(), 1, 'third try after a longer wait');
    clock += 60 * 60_000; assert.equal(await tries(), 0, 'then it stops');
    const lines = store.events('builder-chat', { visible: true }).filter(event => /could not start a clone/.test(event.message || ''));
    assert.equal(lines.length, 1, 'the failure is said once');
    desk.localTasks.update(task.id, { title: 'Fix the price bug (new notes)' });
    assert.equal(await tries(), 1, 'a change to the task tries again');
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
    assert.equal((await desk.shadow.autoStart()).made.length, 0, 'the idle agent keeps its own task');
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
    // A clone with no task is tidied away a moment later; on a slow, busy machine that came before the task went back to it.
    const sweep = desk.shadow.sweep; desk.shadow.sweep = async () => {};
    await idle(desk); await desk.shadow.handOver(task.id, agent.id); await wait();
    desk.shadow.sweep = sweep;
    // The clone keeps its chat; the task comes back to it, and its chat now works in the task folder.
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
    desk.shadow.enable('shop', 'bug', { on: false }); // the new clone cannot start: Shadow Clone left the playbook
    const stepBefore = store.get('task', task.id).step;
    await assert.rejects(desk.shadow.handOver(task.id, agent.id, { newClone: true, step: 'review' }), /not in the Bug fix playbook/);
    assert.equal(store.get('specialist', first.clone).shadowTask, task.id, 'the old clone still has the task');
    assert.ok(store.get('specialist', first.clone).shadowFolder, 'and its folder');
    assert.equal(store.get('task', task.id).step, stepBefore, 'the step did not move either');
  } finally { await done(desk); }
});

test('cloning a whole line skips the task the agent itself holds and goes on with the rest', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    const held = await desk.localTasks.create({ title: 'Fix the cart bug', project: 'shop', assignee: agent.id });
    const at = new Date().toISOString();
    store.put('task', held.id, { ...store.get('task', held.id), status: 'in_progress', chatWork: { agentId: agent.id, at, pickedAt: at } });
    const other = await desk.localTasks.create({ title: 'Fix the menu bug', project: 'shop', assignee: agent.id });
    const line = await desk.shadow.cloneLine(agent.id);
    assert.deepEqual(line.made.map(item => item.task), [other.taskNumber]);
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
    assert.match(said[0].text, new RegExp(`^Work on #${task.taskNumber} Checkout total is wrong, from the .+ step\.$`));
    assert.ok(said[0].text.length < 120, 'one short line');
    assert.equal(store.get('run', clone.runId).instructions.length > 400, true, 'the clone itself gets the full instructions');
    assert.ok(turns.some(turn => String(turn).includes('desk_learn')) || store.get('run', clone.runId).instructions.includes('desk_learn'));
    const dots = desk.snapshot().taskSteps[task.id];
    assert.equal(typeof dots[3], 'string'); assert.ok(dots[3].length > 0, 'the current step name rides along for "Clone · <step>"');
  } finally { await done(desk); }
});

test('a clone follows the agent model, also when the signed-in Claude lists it by its short name, and when the agent changes model later', async () => {
  const { desk, agent, store } = setup();
  try {
    on(desk);
    // The list a real signed-in Claude Code reports: short names for the newest models.
    store.put('models', 'list', { id: 'list', items: [{ id: 'default', label: 'Default (recommended)' }, { id: 'opus', label: 'Opus 5.5' }, { id: 'sonnet', label: 'Sonnet 5.5' }, { id: 'haiku', label: 'Haiku 5.5' }, { id: 'claude-opus-4-8', label: 'Opus 4.8' }] });
    assert.equal(desk.specialists.cleanModel('claude-haiku-5-5'), 'haiku', 'a full id is the same model, not dropped');
    assert.equal(desk.specialists.cleanModel('claude-opus-4-8'), 'claude-opus-4-8');
    desk.specialists.update(agent.id, { model: 'claude-haiku-5-5' });
    assert.equal(store.get('specialist', agent.id).model, 'haiku');
    const task = await desk.localTasks.create({ title: 'Checkout total is wrong', project: 'shop', playbook: 'bug' });
    const made = await desk.shadow.clone(agent.id, task.id); await idle(desk);
    let clone = store.get('specialist', made.clone);
    assert.equal(clone.model, 'haiku'); assert.equal(store.get('run', clone.runId).model, 'haiku', 'the clone chat runs on Haiku');
    desk.specialists.update(agent.id, { model: 'sonnet', effort: 'low' });
    clone = store.get('specialist', made.clone);
    assert.equal(clone.model, 'sonnet'); assert.equal(clone.effort, 'low'); assert.equal(store.get('run', clone.runId).model, 'sonnet', 'from its next turn');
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
