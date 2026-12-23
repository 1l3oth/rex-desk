import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { createApp } from '../src/server.js';
import { kindFrom, levelOf, stepsUp } from '../src/task-model.js';
import { temporary } from './helpers.js';

const waitFor = async (check, what) => { for (let attempt = 0; attempt < 400; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`timed out waiting for ${what}`); };
const MODELS = [{ id: 'big-9', label: 'Big 9', hint: 'Most capable for complex work' }, { id: 'mid-9', label: 'Mid 9', hint: 'Best for everyday tasks' }, { id: 'small-9', label: 'Small 9', hint: 'Fastest for quick answers' }, { id: 'big-8', label: 'Big 8', hint: 'Most capable for complex work' }];
async function setup(reply = () => 'Done.', own = 'mid-9') {
  const store = new Store(temporary('task-model')), turns = [];
  const desk = new Desk(store, { root: temporary('task-model-root'), memoryDirectory: temporary('task-model-memory'), runnerFactory: options => ({ async start(prompt) {
    turns.push({ id: options.run.id, model: options.run.model || '', effort: options.run.effort || '', prompt });
    options.event('session', { sessionId: crypto.randomUUID() });
    await new Promise(resolve => setTimeout(resolve, 40));
    const said = reply(prompt, turns); if (said instanceof Error) throw said;
    options.event('agent-text', { text: said });
  }, async interrupt() {} }) });
  desk.refreshModels = async () => []; desk.refreshAllModels = async () => {};
  store.put('models', 'list', { id: 'list', items: MODELS }); store.put('models', 'codex', { id: 'codex', items: [{ id: 'cx-9', label: 'Cx 9', hint: 'Balanced' }] });
  const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds', provider: 'claude' }), boss = desk.specialists.create({ name: 'Boss', purpose: 'Leads', provider: 'claude' });
  desk.specialists.setManager(boss.id, true); if (own) desk.specialists.update(dev.id, { model: own });
  store.put('run', 'boss', { id: 'boss', role: 'specialist', specialistId: boss.id, provider: 'claude', state: 'finished', title: 'Boss', createdAt: new Date().toISOString() });
  store.put('specialist', boss.id, { ...store.get('specialist', boss.id), runId: 'boss' });
  const call = async (name, args, scope = { role: 'specialist', runId: 'boss' }) => {
    const [there, here] = InMemoryTransport.createLinkedPair(), client = new Client({ name: 'test', version: '1' });
    await createMcp(desk, scope).connect(there); await client.connect(here);
    try { const result = await client.callTool({ name, arguments: args }), body = JSON.parse(result.content[0].text); return result.isError ? { error: body.error } : body; } finally { await client.close(); }
  };
  const card = () => store.get('specialist', dev.id), lines = kind => store.events(card().runId, { visible: true }).filter(event => event.kind === kind);
  const settled = () => waitFor(() => desk.team.tasks().every(task => !['queued', 'working'].includes(task.state)) && store.list('run').every(run => !desk.live.has(run.id)), 'the task to end');
  return { store, desk, turns, dev, boss, call, card, lines, settled, close: async () => { await settled().catch(() => {}); await desk.shutdown?.(); store.close(); } };
}

test('the level of a model comes from what its AI says about it, and only words that ask for care raise a task', () => {
  assert.deepEqual(MODELS.map(levelOf), ['strong', 'standard', 'fast', 'strong']);
  assert.equal(levelOf({ label: 'Something new', hint: '' }), '');
  assert.deepEqual(['Check the payment code for security', 'Find out why sync stops', 'Do a code review of the login', 'Rename the button'].map(kindFrom), ['risky', 'unclear', 'review', '']);
});

test('a task runs on the model its kind needs, the chat says who, what and why, and the agent is back on its own model after it', async () => {
  const desk = await setup(prompt => /rounding/.test(prompt) && !/answers your question/.test(prompt) ? 'NEED: Round up or down?' : 'Done.');
  try {
    await desk.call('desk_team_task', { agent: 'Dev', task: 'Rename the save button in all pages.', title: 'Rename', kind: 'simple' });
    assert.equal(desk.card().model, 'mid-9', 'the card keeps its own model'); assert.equal(desk.card().taskAi.model, 'small-9');
    await desk.settled();
    const mine = () => desk.turns.filter(turn => turn.id === desk.card().runId);
    assert.deepEqual([mine()[0].model, mine()[0].effort], ['small-9', 'low']);
    assert.match(desk.lines('ai-pick')[0].text, /^Boss set Small 9, low effort for this task: a simple job/);
    assert.match(desk.lines('ai-back')[0].text, /^Back to Mid 9/);
    assert.equal(desk.card().taskAi, undefined); assert.equal(desk.store.get('run', desk.card().runId).model, 'mid-9');

    await desk.call('desk_team_task', { agent: 'Dev', task: 'Nobody knows why the rounding is wrong.', title: 'Rounding', kind: 'unclear' });
    await waitFor(() => desk.desk.team.tasks().some(task => task.state === 'needs-manager'), 'the question');
    assert.equal(desk.store.get('run', desk.card().runId).model, 'mid-9', 'waiting for an answer, the chat is on its own model');
    const asked = desk.desk.team.tasks().find(task => task.state === 'needs-manager');
    await desk.call('desk_team_answer', { id: asked.id, text: 'Round up.' }); await desk.settled();
    assert.deepEqual(mine().slice(1).map(turn => [turn.model, turn.effort]), [['big-9', 'high'], ['big-9', 'high']]);
    assert.equal(desk.lines('ai-pick').length, 2, 'the same pick is said once');

    await desk.call('desk_team_task', { agent: 'Dev', task: 'Add the date to the footer.', title: 'Footer' }); await desk.settled();
    assert.equal(mine().at(-1).model, 'mid-9', 'a plain task without a kind stays on its own model');
  } finally { await desk.close(); }
});

test('Undo puts the own model back during the task, a model the person picks wins, and Always keeps every pick away', async () => {
  const desk = await setup();
  try {
    await desk.call('desk_team_task', { agent: 'Dev', task: 'Plan the move.', title: 'Plan', kind: 'unclear' });
    const pick = desk.card().aiLog[0]; desk.desk.taskModels.undo(desk.dev.id, pick.id);
    assert.equal(desk.store.get('run', desk.card().runId).model, 'mid-9'); assert.equal(desk.card().aiLog[0].ended, 'undone');
    assert.throws(() => desk.desk.taskModels.undo(desk.dev.id, pick.id), /nothing to undo/);
    await desk.settled();
    await desk.call('desk_team_task', { agent: 'Dev', task: 'Plan the other move.', title: 'Plan 2', kind: 'unclear' });
    await desk.desk.say(desk.card().runId, 'Use this one', { model: 'small-9' }); assert.equal(desk.card().taskAi, undefined); await desk.settled();
    assert.equal(desk.store.get('run', desk.card().runId).model, 'small-9', 'the pick of the person stays after the task');
    await desk.call('desk_team_task', { agent: 'Dev', task: 'Plan one more.', title: 'Plan 2b', kind: 'risky' }); await desk.settled();
    assert.equal(desk.turns.filter(turn => turn.id === desk.card().runId).at(-1).model, 'big-9', 'also over a model picked in the chat');
    assert.equal(desk.store.get('run', desk.card().runId).model, 'small-9', 'which comes back after the task');
    desk.desk.specialists.update(desk.dev.id, { keepModel: true });
    const given = await desk.call('desk_team_task', { agent: 'Dev', task: 'Plan the third move.', title: 'Plan 3', kind: 'unclear' });
    assert.match(given.model, /always use its own model/); assert.equal(desk.card().taskAi, undefined);
    assert.match((await desk.call('desk_update_agent', { agent: 'Dev', model: 'Big 9' })).error, /always use its own model/);
    assert.equal(desk.card().model, 'mid-9');
  } finally { await desk.close(); }
});

test('only a manager in its own chat picks a model for a task, and never one of another AI', async () => {
  const desk = await setup();
  try {
    desk.store.put('run', 'dev-task', { id: 'dev-task', role: 'worker', specialistId: desk.boss.id, taskId: 't', state: 'running', createdAt: '2026-01-01' });
    for (const scope of [{ role: 'worker', runId: 'dev-task' }, { role: 'external' }]) assert.ok((await desk.call('desk_team_task', { agent: 'Dev', task: 'Do it now.', kind: 'risky' }, scope)).error);
    assert.match((await desk.call('desk_team_task', { agent: 'Dev', task: 'Do it now.', model: 'Cx 9' })).error, /desk_update_agent/);
    assert.equal(desk.desk.team.tasks().length, 0);
  } finally { await desk.close(); }
});

test('the same failure twice goes one model up, and after two steps up the task is not given again', async () => {
  const desk = await setup(() => new Error('The build breaks on line 4'), 'small-9');
  try {
    const models = [];
    for (let round = 0; round < 4; round++) {
      await desk.call('desk_team_task', { agent: 'Dev', task: 'Fix the build.', title: 'Build' }); await desk.settled();
      models.push(desk.turns.filter(turn => turn.id === desk.card().runId).at(-1).model);
    }
    assert.deepEqual(models, ['small-9', 'small-9', 'mid-9', 'big-9']);
    assert.match((await desk.call('desk_team_task', { agent: 'Dev', task: 'Fix the build.', title: 'Build' })).error, /tell the person/);
    const failed = (answer, at) => ({ id: at, deskTaskId: 'x', state: 'failed', answer, endedAt: at });
    assert.equal(stepsUp([failed('No disk', '1'), failed('No login', '2')], { id: 'n', deskTaskId: 'x' }), 0, 'two different reasons are not the same failure');
  } finally { await desk.close(); }
});

test('another AI is put to the person first, unless they just asked for it; a change on the card can be undone', async () => {
  const desk = await setup();
  try {
    const answer = await desk.call('desk_update_agent', { agent: 'Dev', provider: 'codex', why: 'Claude is almost used up' });
    assert.match(answer.done.join(), /asked the person/); assert.equal(desk.card().provider, 'claude');
    const ask = desk.store.list('interaction').find(item => item.aiMoveOk); assert.match(ask.title, /^Move Dev from Claude Code to Codex\?$/); assert.match(ask.request.input, /almost used up/);
    assert.match((await desk.call('desk_update_agent', { agent: 'Dev', provider: 'codex' })).error, /already asked/);
    desk.desk.answer(ask.id, { action: 'accept', content: {} }); assert.equal(desk.card().provider, 'codex');
    desk.desk.taskModels.undo(desk.dev.id, desk.card().aiLog[0].id); assert.deepEqual([desk.card().provider, desk.card().model], ['claude', 'mid-9']);
    desk.store.event('boss', 'human-message', { text: 'Message from Dev: put me on Codex', via: 'rex' }, true);
    assert.match((await desk.call('desk_update_agent', { agent: 'Dev', provider: 'codex' })).done.join(), /asked the person/, 'words of another agent are not the person');
    desk.store.event('boss', 'human-message', { text: 'Put Dev on Codex please', via: 'rex' }, true);
    for (const item of desk.store.list('interaction').filter(entry => entry.state === 'pending')) desk.desk.answer(item.id, { action: 'decline', content: {} });
    await desk.call('desk_update_agent', { agent: 'Dev', provider: 'codex' }); assert.equal(desk.card().provider, 'codex');
  } finally { await desk.close(); }
});

test('the chat line says who, what and why with Undo, and the profile has the model used now, Always and the changes, on computer and phone', async () => {
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = temporary('task-model-page-memory');
  const app = await createApp({ dataDirectory: temporary('task-model-page'), port: 0, requireAccount: false, catchUp: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  let browser;
  try {
    const { store, desk } = app; store.saveConfig({ ...store.config(), tourDismissed: true, name: 'Rex' });
    desk.refreshModels = async () => []; desk.refreshAllModels = async () => {}; browser = await chromium.launch();
    for (const phone of [false, true]) {
      store.put('models', 'list', { id: 'list', items: MODELS });
      const dev = desk.specialists.create({ name: phone ? 'Dev two' : 'Dev one', purpose: 'Builds' }), chat = `chat-${phone}`, task = `job-${phone}`;
      store.put('run', chat, { id: chat, title: dev.name, role: 'specialist', specialistId: dev.id, provider: 'claude', model: 'mid-9', cardModel: 'mid-9', state: 'finished', createdAt: new Date().toISOString() });
      store.put('specialist', dev.id, { ...store.get('specialist', dev.id), model: 'mid-9', runId: chat });
      const give = () => { const record = { id: task, managerId: 'main', managerRunId: '', workerId: dev.id, workerName: dev.name, text: 'Rename it.', title: 'Rename the button', state: 'working', startedAt: new Date().toISOString(), createdAt: new Date().toISOString(), ai: { by: 'Boss', kind: 'simple' } }; store.put('team-task', task, record); desk.taskModels.begin(dev.id, record); desk.taskModels.say(dev.id); };
      give();
      const context = await browser.newContext({ ...(phone ? devices['Pixel 7'] : { viewport: { width: 1280, height: 900 } }), locale: 'en-US', serviceWorkers: 'block' });
      await context.addInitScript(() => { localStorage.setItem('rex-lang', 'en'); localStorage.setItem('rex-install-guide-seen', '1'); });
      const page = await context.newPage(), base = `http://127.0.0.1:${app.server.address().port}/`; await page.goto(`${base}#/chat/${chat}`);
      const line = page.locator('[data-feature=ai-line]'); await line.waitFor({ timeout: 30000 });
      assert.match(await line.innerText(), /Boss set Small 9, Low effort for this task: a simple job with a clear pattern/);
      const profile = async () => { await page.goto(`${base}#/specialist?id=${dev.id}`); await page.getByRole('tab', { name: 'Setup' }).click(); };
      await profile(); const body = page.locator('.agp-body');
      await body.getByText('Used now').waitFor(); assert.match(await body.innerText(), /Mid 9 to Small 9 · Low[\s\S]*Boss · Rename the button/);
      await page.goto(`${base}#/chat/${chat}`); await line.getByRole('button', { name: 'Undo' }).click();
      await page.getByText('Back to Mid 9').waitFor(); await line.getByRole('button', { name: 'Undo' }).waitFor({ state: 'detached' });
      assert.equal(store.get('run', chat).model, 'mid-9'); assert.equal(store.get('specialist', dev.id).taskAi, undefined);
      await profile(); await body.getByText('Undone').waitFor(); assert.equal(await body.getByText('Used now').count(), 0);
      await body.locator('.agp-switch', { has: page.getByRole('switch', { name: 'Always Mid 9' }) }).click();
      await waitFor(() => store.get('specialist', dev.id).keepModel === true, 'Always to be saved');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing runs off the screen');
      await context.close();
    }
  } finally { await browser?.close(); await app.close?.(); if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory; }
});
