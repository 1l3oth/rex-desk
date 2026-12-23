import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { chromium, devices } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store, defaults, now } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { createApp } from '../src/server.js';

const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
const MODELS = { list: [{ id: 'default', label: 'Default' }, { id: 'big-one', label: 'Big 9' }, { id: 'small-one', label: 'Small 9' }], gemini: [{ id: 'gem-fast', label: 'Gem Fast' }], codex: [{ id: 'dex', label: 'Dex' }] };
const until = async (check, what) => { for (let i = 0; i < 500; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`timed out: ${what}`); };
const signIns = (desk, out = ['codex']) => { desk.agents.status = async provider => ({ installed: true, loggedIn: !out.includes(provider) }); desk.agents.alternative = async () => null; };
function people(store, desk) {
  for (const [id, items] of Object.entries(MODELS)) store.put('models', id, { id, items });
  const agent = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' }), boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' });
  desk.specialists.update(agent.id, { model: 'big-one', effort: 'high' }); desk.specialists.setManager(boss.id, true);
  for (const [run, who] of [['boss-chat', boss], ['builder-chat', agent]]) { store.put('run', run, { id: run, title: who.name, role: 'specialist', specialistId: who.id, provider: 'claude', state: 'finished', createdAt: now(), updatedAt: now() }); store.put('specialist', who.id, { ...store.get('specialist', who.id), runId: run }); }
  desk.shadow.freeMemory = () => 8 * 1024 ** 3; signIns(desk);
  return { agent, boss };
}
function shop(root) {
  const projects = path.join(root, 'projects'), repo = path.join(projects, 'shop'); mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  gitIn(repo, 'init', '-q', '-b', 'main'); gitIn(repo, 'add', '.'); gitIn(repo, 'commit', '-q', '-m', 'start');
  return { projects, repo };
}
function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rex-clone-ai-')), { projects, repo } = shop(root), store = new Store(path.join(root, 'desk'));
  store.saveConfig({ ...defaults, repositories: [{ id: 'repo-shop', name: 'shop', path: repo, baseBranch: 'main', targetBranch: 'main', workFolder: path.join(root, 'work') }] });
  const desk = new Desk(store, { root: path.join(root, 'app'), memoryDirectory: path.join(root, 'memory'), runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  desk.memory.scan({ roots: [projects] });
  const noticed = []; desk.notifier.notify = item => { noticed.push(item); };
  const tasks = async count => { const made = []; while (made.length < count) made.push(await desk.localTasks.create({ title: `Task ${made.length + 1}`, project: 'shop' })); return made; };
  const clones = agent => desk.shadow.clonesOf(agent.id), on = (agent, task) => clones(agent).find(item => item.shadowTask === task.id);
  return { store, desk, noticed, tasks, clones, on, ...people(store, desk) };
}
const done = async desk => { await desk.shutdown?.(); desk.store.close(); };

test('each clone starts on the AI its card shows, and the change the person made on the card wins', async () => {
  const { store, desk, agent, tasks, clones, on } = setup();
  try {
    const [one, two, three] = await tasks(3);
    const asked = desk.shadow.propose('boss-chat', agent.id, [one.id, two.id, three.id], { why: 'Separate parts.', picks: { [two.id]: { provider: 'gemini', model: 'gem-fast', effort: 'medium', why: 'Clear writing job' }, [three.id]: { provider: 'claude', model: 'small-one', effort: 'medium', why: 'Tests from examples' } } });
    const card = store.get('interaction', asked.question);
    assert.deepEqual(card.clonePlan.rows.map(row => [row.provider, row.model, row.effort, row.why]), [['claude', 'big-one', 'high', ''], ['gemini', 'gem-fast', 'medium', 'Clear writing job'], ['claude', 'small-one', 'medium', 'Tests from examples']]);
    assert.match(card.request.input, /Task 2: Gem Fast, medium/, 'a place that shows only text names the AI too');
    const bad = clones => () => desk.answer(card.id, { action: 'accept', content: { clones } });
    assert.throws(bad({ [one.id]: { provider: 'claude', model: 'not-a-model' } }), /does not offer that model/);
    assert.throws(bad({ 'local:other': { provider: 'claude' } }), /not on this card/);
    assert.throws(bad({ [one.id]: { provider: 'nobody' } }), /Choose one of the listed AIs/);
    assert.equal(store.get('interaction', card.id).state, 'pending', 'a wrong pick leaves the card open');
    desk.answer(card.id, { action: 'accept', content: { clones: { [three.id]: { provider: 'claude', model: 'big-one', effort: 'low' } } } });
    await until(() => clones(agent).length === 3 && clones(agent).every(item => item.runId), 'three clones');
    const has = task => { const clone = on(agent, task), run = store.get('run', clone.runId); return [clone.provider, clone.model, clone.effort, run.provider, run.model]; };
    assert.deepEqual(has(one), ['claude', 'big-one', 'high', 'claude', 'big-one']);
    assert.deepEqual(has(two), ['gemini', 'gem-fast', 'medium', 'gemini', 'gem-fast']);
    assert.deepEqual(has(three), ['claude', 'big-one', 'low', 'claude', 'big-one']);
  } finally { await done(desk); }
});

test('a clone whose AI went away before the OK does not start on another one, and the person is told why', async () => {
  const { store, desk, agent, tasks, clones, noticed } = setup();
  try {
    const [task] = await tasks(1), asked = desk.shadow.propose('boss-chat', agent.id, [task.id], { picks: { [task.id]: { provider: 'gemini', model: 'gem-fast', why: 'Clear writing job' } } });
    signIns(desk, ['gemini']);
    desk.answer(asked.question, { action: 'accept' });
    await until(() => noticed.length, 'the notice');
    assert.equal(clones(agent).length, 0); assert.match(noticed[0].body, /Gemini.* is not signed in on this computer\. Nothing was swapped/);
    signIns(desk, []); store.put('usage', 'gemini:default', { id: 'gemini:default', provider: 'gemini', windows: { seven_day: { used: 100, resetsAt: Date.now() + 86400000 } } }); desk.agents.selected = () => '';
    desk.answer(desk.shadow.propose('boss-chat', agent.id, [task.id], { picks: { [task.id]: { provider: 'gemini', model: 'gem-fast' } } }).question, { action: 'accept' });
    await until(() => noticed.length > 1, 'the second notice');
    assert.match(noticed[1].body, /no usage left until \d{4}-/);
    store.delete('usage', 'gemini:default');
    const last = desk.shadow.propose('boss-chat', agent.id, [task.id], { picks: { [task.id]: { provider: 'gemini', model: 'gem-fast' } } }).question;
    store.put('models', 'gemini', { id: 'gemini', items: [{ id: 'gem-new', label: 'Gem New' }] });
    desk.answer(last, { action: 'accept' });
    await until(() => noticed.length > 2, 'the third notice');
    assert.match(noticed[2].body, /does not offer gem-fast now\. Nothing was swapped/); assert.equal(clones(agent).length, 0);
  } finally { await done(desk); }
});

test('tasks over the limit start by themselves on their own AI when a place comes free, and Stop all clones empties the line', async () => {
  const { store, desk, agent, tasks, clones, on } = setup();
  try {
    store.saveConfig({ ...store.config(), clonesPerAgent: 1 });
    const [one, two, three] = await tasks(3), asked = desk.shadow.propose('boss-chat', agent.id, [one.id, two.id, three.id], { picks: { [two.id]: { provider: 'gemini', model: 'gem-fast', effort: 'low' } } });
    assert.deepEqual(store.get('interaction', asked.question).clonePlan.rows.map(row => row.waits), [false, true, true]);
    desk.answer(asked.question, { action: 'accept' });
    await until(() => on(agent, one) && desk.shadow.line().length === 2, 'one clone and two in line');
    await until(() => !desk.live.size, 'the first turn to end');
    assert.deepEqual(await desk.shadow.nextInLine(), [], 'no free place, nothing starts');
    store.put('task', one.id, { ...store.get('task', one.id), status: 'done' });
    await until(() => on(agent, two), 'the next clone');
    assert.deepEqual([on(agent, two).provider, on(agent, two).model], ['gemini', 'gem-fast']);
    assert.equal(desk.shadow.line().length, 1);
    await desk.shadow.stopAll({ agentId: agent.id });
    assert.deepEqual([desk.shadow.line().length, clones(agent).length], [0, 0]);
    await desk.shadow.nextInLine(); assert.equal(clones(agent).length, 0, 'nothing starts after Stop all clones');
  } finally { await done(desk); }
});

test('desk_clone names a model in plain words per task, and refuses an AI that cannot be used here before asking the person', async () => {
  const { store, desk, agent, tasks } = setup();
  try {
    const [one, two] = await tasks(2), server = createMcp(desk, { role: 'specialist', runId: 'boss-chat' }), client = new Client({ name: 'test', version: '1' });
    const [here, there] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(there), client.connect(here)]);
    const propose = ai => client.callTool({ name: 'desk_run', arguments: { use: 'desk_clone', input: { agent: 'Builder', tasks: [one.taskNumber, two.taskNumber], why: 'Separate parts.', ai } } });
    const refused = await propose([{ task: one.taskNumber, model: 'dex', why: 'Another view' }]);
    assert.equal(refused.isError, true); assert.match(refused.content[0].text, /Codex is not signed in on this computer/);
    assert.equal(store.list('interaction').length, 0, 'the person is not asked');
    const asked = await propose([{ task: two.taskNumber, model: 'small', effort: 'low', why: 'Only names change' }]);
    assert.notEqual(asked.isError, true, JSON.stringify(asked));
    assert.deepEqual(store.list('interaction')[0].clonePlan.rows.map(row => [row.model, row.effort]), [['big-one', 'high'], ['small-one', 'low']]);
    await client.close();
    assert.equal(desk.shadow.clonesOf(agent.id).length, 0);
  } finally { await done(desk); }
});

test('the clone card: the AI of a task is changed on the card, an AI that cannot be used is said, on the computer and the phone', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-clone-card-')), memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); mkdirSync(process.env.REX_DESK_MEMORY);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  let browser;
  try {
    const { store, desk } = app; store.saveConfig({ ...store.config(), tourDismissed: true, name: 'Rex' });
    desk.memory.scan({ roots: [shop(dir).projects] });
    const { agent } = people(store, desk), started = []; desk.shadow.startMany = async (id, ids, { picks }) => { started.push(picks); return { made: [], waiting: [] }; };
    browser = await chromium.launch();
    for (const phone of [false, true]) {
      const tasks = []; for (const title of ['Coupon box', 'Receipt email']) tasks.push(await desk.localTasks.create({ title, project: 'shop' }));
      desk.shadow.propose('boss-chat', agent.id, tasks.map(task => task.id), { why: 'Separate parts.', picks: { [tasks[1].id]: { provider: 'gemini', model: 'gem-fast', effort: 'medium', why: 'Clear writing job' } } });
      const context = await browser.newContext({ ...(phone ? devices['Pixel 7'] : { viewport: { width: 1280, height: 900 } }), locale: 'en-US', serviceWorkers: 'block' });
      await context.addInitScript(() => { localStorage.setItem('rex-lang', 'en'); localStorage.setItem('rex-install-guide-seen', '1'); });
      const page = await context.newPage(); await page.goto(`http://127.0.0.1:${app.server.address().port}/?lang=en#/chat/boss-chat`);
      const card = page.locator('[data-feature=clone-card]').first(), row = card.locator('.cc-row'); await card.waitFor({ timeout: 30000 });
      assert.match(await card.innerText(), /Start 2 clones of Builder, so 2 tasks run at the same time\?/);
      assert.match(await row.nth(0).innerText(), /Same as Builder[\s\S]*Big 9 · High/);
      assert.match(await row.nth(1).innerText(), /Clear writing job[\s\S]*Gem Fast · Medium/);
      await card.getByText('runs on another AI: what it does not get').click();
      assert.match(await card.locator('.cc-missing').innerText(), /The talk so far, files already read/);
      await row.nth(1).locator('.cc-ai').click();
      await row.nth(1).locator('[data-pick^=cc-ai] button').click();
      const codex = page.locator('.pop [role=option]').filter({ hasText: 'Codex' }); assert.match(await codex.innerText(), /Not signed in/); assert.equal(await codex.getAttribute('aria-disabled') === 'true' || await codex.isDisabled(), true);
      await page.locator('.pop [role=option]').filter({ hasText: 'Claude Code' }).click();
      await row.nth(1).locator('[data-pick^=cc-model] button').click(); await page.locator('.pop [role=option]').filter({ hasText: 'Small 9' }).click();
      await row.nth(1).getByRole('radio', { name: 'Low' }).click();
      assert.match(await row.nth(1).innerText(), /Your pick[\s\S]*Small 9 · Low/);
      assert.equal(await card.locator('.cc-missing').count(), 0, 'no clone runs on another AI now');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing runs off the screen');
      const start = card.getByRole('button', { name: 'Start 2 clones' });
      store.put('models', 'list', { id: 'list', items: MODELS.list.filter(item => item.id !== 'small-one') });
      await row.nth(1).getByText('Claude Code does not offer this model now. Pick another one.').waitFor(); assert.equal(await start.isDisabled(), true);
      store.put('models', 'list', { id: 'list', items: MODELS.list });
      await row.nth(1).locator('.cc-bad').waitFor({ state: 'detached' });
      const before = started.length; await card.getByRole('button', { name: 'Start 2 clones' }).click();
      await until(() => started.length > before, 'the OK');
      assert.deepEqual(started.at(-1), { [tasks[0].id]: { provider: 'claude', model: 'big-one', effort: 'high' }, [tasks[1].id]: { provider: 'claude', model: 'small-one', effort: 'low' } });
      await card.waitFor({ state: 'detached' }); await context.close();
    }
  } finally { await browser?.close(); await app.close?.(); if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory; }
});
