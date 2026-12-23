import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const skip = !existsSync(path.join(root, 'public', 'app', 'index.html')) && 'npm run build:ui first';
const at = minutes => new Date(Date.now() - minutes * 60000).toISOString();
const task = (number, fields = {}) => ({ id: `t${number}`, taskNumber: `L${number}`, title: `Task ${number}`, local: true, active: true, status: 'todo', priority: 'normal', projectSlug: 'shop', createdAt: at(1000 - number), ...fields });
const agents = [{ id: 'a1', name: 'Builder', projectSlug: 'shop' }, { id: 'a2', name: 'Checker', projectSlug: 'shop' }];

function desk(extra = {}) {
  return {
    computer: 'pc', mainAgent: { id: 'main', name: 'Main agent', kind: 'main' }, specialists: agents, runs: [{ id: 'r1', specialistId: 'a1', state: 'idle', title: 'Builder chat' }], interactions: [], rooms: [],
    tasks: [
      task(1, { title: 'Fix the cart', status: 'in_progress', assignee: 'a1', priority: 'urgent', checklist: [{ text: 'Find the bug', done: true }, { text: 'Write the fix', done: false }], comments: [{ by: 'Builder', at: at(30), text: 'Found it.' }] }),
      task(2, { title: 'Write the shop guide', assignee: 'a1' }),
      task(3, { title: 'Check the prices', assignee: 'a1' }),
      task(4, { title: 'Old report', status: 'done' }),
      task(5, { title: 'Cart button piece', parentTaskId: 't1', assignee: 'a2' }),
      { id: 'x1', externalId: '900', title: 'Tracker bug', titleEn: 'Tracker bug', active: true, sourceId: 's1', status: 'open', statusName: 'Open', description: 'It breaks.' },
    ],
    lanes: { a1: ['t1', 't2', 't3'], a2: ['t5'] },
    config: { tourDismissed: true, sources: [{ id: 's1', type: 'flow', name: 'Team tracker' }] },
    sync: [{ sourceId: 's1', at: at(5) }],
    ...extra,
  };
}

async function open(t, { state = desk(), hash = '/tasks', routes = {}, zone, now, touch = false } = {}) {
  const app = await createApp({ dataDirectory: temporary('new-look-tasks'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'en-US', timezoneId: zone, hasTouch: touch, isMobile: touch });
  const sent = [];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), call = { method: route.request().method(), path: url.pathname.replace(/^\/api/, ''), data: route.request().postDataJSON?.() ?? null };
    if (call.path === '/events') return route.fallback();
    if (call.path === '/state') return route.fulfill({ json: state });
    if (call.path === '/memory') return route.fulfill({ json: { projects: [{ slug: 'shop' }] } });
    if (call.path.startsWith('/playbook')) return route.fulfill({ json: { slug: 'shop', steps: [] } });
    sent.push(call);
    const own = Object.entries(routes).find(([pattern]) => new RegExp(pattern).test(`${call.method} ${call.path}`));
    if (own) return own[1](route, call);
    return route.fulfill({ json: call.path === '/sync' ? [{ name: 'Team tracker' }] : {} });
  });
  if (now) await page.clock.setFixedTime(new Date(now));
  await page.goto(`${app.address}/#${hash}`);
  const posted = (method, pattern) => sent.find(call => call.method === method && pattern.test(call.path));
  const waitSent = async (method, pattern) => { for (let i = 0; i < 100 && !posted(method, pattern); i++) await page.waitForTimeout(50); return posted(method, pattern); };
  return { page, sent, waitSent };
}

const busy = { state: 'busy', label: 'Working', runId: 'r1', now: { verb: 'Writing', tool: 'cart.js' } };
const filterBy = async (page, row, option) => {
  await page.getByRole('button', { name: /^Filter(:|$)/ }).click();
  await page.getByRole('menuitem', { name: row, exact: true }).click();
  await page.getByRole('menuitemradio', { name: option, exact: true }).click();
  await page.keyboard.press('Escape');
};

// At the desk an answer waits for Undo; closing the window sends it at once, as here.
const sendNow = async page => { await page.locator('.yd-undo button').waitFor(); await page.evaluate(() => dispatchEvent(new Event('pagehide'))); };
// After a question changes, presses count again half a second later (so a double click answers one question, not two).
const settle = page => page.waitForTimeout(600);
const asks = (page, text) => page.locator('.yd-say', { hasText: text }).waitFor({ timeout: 20000 });
const bring = async (page, text) => {
  if (await page.locator('.yd-say', { hasText: text }).count()) return;
  await page.getByRole('button', { name: /^\d+ in line$/ }).click();
  await settle(page); await page.locator('.yd-all button', { hasText: text }).click(); await asks(page, text); await page.waitForTimeout(600);
};

test('List: search, one Filter button, sync, add and connectors', { skip }, async t => {
  const { page, waitSent, sent } = await open(t);
  const list = page.locator('.tk-list');
  await list.getByText('Write the shop guide').waitFor({ timeout: 20000 });
  for (const heading of ['Started', 'To do', 'Team tracker']) assert.equal(await list.locator('.tsk-group', { hasText: heading }).count(), 1, heading);
  assert.equal(await list.getByText('Old report').count(), 0, 'done tasks stay out until the filter asks for them');
  await page.getByRole('searchbox', { name: 'Search tasks' }).fill('#L3');
  await page.waitForFunction(() => document.querySelectorAll('.tk-row').length === 1);
  await page.getByRole('button', { name: 'Clear the search' }).click();
  await filterBy(page, 'Agent', 'Nobody yet');
  await list.getByText('Tracker bug').waitFor();
  assert.equal(await list.getByText('Fix the cart').count(), 0);
  assert.match(await page.locator('.tsk-filter').innerText(), /Nobody yet/, 'the button says which filter is on');
  await filterBy(page, 'Status', 'Done');
  await list.getByText('Old report').waitFor();
  await filterBy(page, 'Priority', 'Urgent');
  await page.locator('.tsk-none').getByRole('button', { name: 'Clear filters' }).click();
  await list.getByText('Fix the cart').waitFor();
  await filterBy(page, 'Source', 'Team tracker');
  assert.equal(await page.locator('.tadd').count(), 0, 'no quick add on a tracker source');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByRole('button', { name: /^Filter(:|$)/ }).click();
  await page.getByText('Team tracker, synced 5 min ago').waitFor();
  await page.getByRole('button', { name: 'Sync Team tracker' }).click();
  assert.deepEqual((await waitSent('POST', /^\/sync$/)).data, { sourceId: 's1' });
  await page.keyboard.press('Escape');
  const box = page.getByRole('textbox', { name: 'New task title' });
  await box.click(); await page.keyboard.press('Enter');
  await page.getByText('Write a name first').waitFor();
  assert.equal(sent.some(call => call.path === '/local-tasks'), false, 'an empty task is never sent');
  await page.locator('.tadd').getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('option', { name: 'shop' }).click();
  await box.fill('Paint the sign');
  await page.keyboard.press('Enter');
  assert.deepEqual((await waitSent('POST', /^\/local-tasks$/)).data, { title: 'Paint the sign', project: 'shop' });
  await page.getByRole('button', { name: /^Filter(:|$)/ }).click();
  await page.getByRole('menuitem', { name: 'Manage connectors' }).click();
  await page.waitForURL(/settings/);
});

test('List: who is working shows on top, one tile each, and its chat opens from there', { skip }, async t => {
  const state = desk({ specialists: [{ ...agents[0], status: busy }, { ...agents[1], status: { state: 'waiting', label: 'Needs you', runId: 'r2', taskId: 't5' } }], taskSteps: { t1: [4, 1, 0, 'Build'] } });
  state.tasks[1].status = 'in_progress'; state.tasks[4].status = 'in_progress'; state.tasks[2].blockedBy = ['t2'];
  const { page } = await open(t, { state });
  const seat = name => page.locator('.tsk-seat', { hasText: name });
  await seat('Fix the cart').waitFor({ timeout: 20000 });
  await page.getByRole('heading', { name: '1 agent is working, 1 waits for you' }).waitFor();
  assert.match(await seat('Fix the cart').innerText(), /Builder · Urgent[\s\S]*Build, 2 of 4/);
  assert.match(await seat('Cart button piece').innerText(), /Waiting for you/);
  assert.equal(await page.locator('.tsk-seat').count(), 2, 'an agent with two started tasks is shown once, on the first in its line');
  assert.match(await page.locator('.tk-row', { hasText: 'Write the shop guide' }).filter({ hasNotText: 'Check the prices' }).innerText(), /Paused/, 'the other started one says it is paused');
  assert.match(await page.locator('.tk-row', { hasText: 'Check the prices' }).innerText(), /after Write the shop guide/);
  await seat('Fix the cart').getByRole('button', { name: 'Open chat' }).click();
  await page.waitForURL(/r1|a1/);
});

test('An agent that asked says so in the sidebar, on its card and in its lane, all at once', { skip }, async t => {
  const app = await createApp({ dataDirectory: temporary('new-look-tasks-ask'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) }), { store, desk: real } = app;
  let browser; t.after(async () => { await browser?.close(); await app.close(); });
  store.saveConfig({ ...store.config(), tourDismissed: true });
  const agent = real.specialists.create({ name: 'Release Agent', purpose: 'Puts new versions live' });
  store.put('run', 'ask-run', { id: 'ask-run', role: 'specialist', specialistId: agent.id, state: 'running', title: 'Release Agent', createdAt: at(5) });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: 'ask-run' });
  const made = await real.localTasks.create({ title: 'Release version 2.4', status: 'in_progress', assignee: agent.id });
  real.beginAsk('ask-run', { kind: 'question', method: 'desk', title: 'Publish it now?', request: { requestedSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] } } }, { parked: true });
  browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'en-US' });
  await page.goto(`${app.address}/#/tasks`);
  const seat = page.locator('.tsk-seat', { hasText: made.title }); await seat.waitFor({ timeout: 20000 });
  const row = page.locator(`[data-id="${agent.id}"]`).first();
  assert.match(await seat.innerText(), /Waiting for you/); assert.match(await row.innerText(), /Needs you/); assert.doesNotMatch(await row.innerText(), /Working/);
  await page.getByRole('tab', { name: 'Lanes' }).click();
  assert.match(await page.locator('.tv-who', { hasText: 'Release Agent' }).innerText(), /Waiting for you/);
});

test('List: with nobody working it says so and the list still stands', { skip }, async t => {
  const quiet = await open(t);
  await quiet.page.getByRole('heading', { name: 'Nobody is working right now' }).waitFor({ timeout: 20000 });
  assert.equal(await quiet.page.locator('.tsk-seat').count(), 0);
  await quiet.page.getByText('Open a started task to carry on.').waitFor();
  const free = desk(); free.tasks = [task(8, { title: 'Paint the sign' }), task(9, { title: 'Old one', status: 'done' })];
  await (await open(t, { state: free })).page.getByText('Give the first task below to an agent and it starts.').waitFor({ timeout: 20000 });
  const given = desk(); given.tasks = [task(8, { title: 'Paint the sign', assignee: 'a1' })];
  await (await open(t, { state: given })).page.getByText('Open the first task below and press Start.').waitFor({ timeout: 20000 });
});

test('List: only waiting agents are not called working, and the tiles stand equally high', { skip }, async t => {
  const waiting = id => ({ state: 'waiting', label: 'Needs you', runId: id });
  const state = desk({ specialists: [{ ...agents[0], status: waiting('r1') }, { ...agents[1], status: waiting('r2') }] });
  state.tasks[4].status = 'in_progress'; state.tasks[4].dueDate = '2020-03-09'; state.tasks[4].title = 'Let every customer pick a color for the cart button before they pay';
  const { page } = await open(t, { state });
  await page.getByRole('heading', { name: '2 agents are waiting for you' }).waitFor({ timeout: 20000 });
  const heights = await page.locator('.tsk-tile').evaluateAll(tiles => tiles.map(tile => Math.round(tile.getBoundingClientRect().height)));
  assert.equal(new Set(heights).size, 1, heights.join(' '));
  await page.evaluate(() => localStorage.setItem('rex-lang', 'km')); await page.reload();
  await page.locator('.tsk-due', { hasText: '9 មីនា' }).waitFor();
});

test('Tree: no hint about an arrow when no task has pieces', { skip }, async t => {
  const state = desk(); state.tasks = state.tasks.filter(item => item.id !== 't5');
  const { page } = await open(t, { state });
  await page.locator('.tk-list').waitFor({ timeout: 20000 });
  await page.getByRole('tab', { name: 'Tree' }).click();
  await page.locator('.tv-row').first().waitFor();
  assert.equal(await page.locator('.tv-hint').count(), 0);
});

test('Lanes and Tree say what they leave out, what a task waits for, and when it is late', { skip }, async t => {
  const state = desk(); state.tasks.push(task(7, { title: 'Gift cards', status: 'backlog' })); state.tasks[2].blockedBy = ['t2']; state.tasks[1].dueDate = '2020-03-09';
  const { page } = await open(t, { state });
  await page.locator('.tk-list').waitFor({ timeout: 20000 });
  await page.locator('.tsk-group', { hasText: 'Not planned yet' }).getByText('Gift cards').waitFor();
  await page.getByRole('tab', { name: 'Tree' }).click();
  assert.match(await page.locator('.tv-row', { hasText: 'Check the prices' }).innerText(), /after Write the shop guide/);
  assert.equal(await page.locator('.tv-row', { hasText: 'Gift cards' }).count(), 0);
  await page.locator('.tv-hidden', { hasText: '1 not planned yet' }).getByRole('button', { name: 'Show' }).click();
  await page.locator('.tv-row', { hasText: 'Gift cards' }).waitFor();
  assert.equal(await page.locator('.tv-hidden').count(), 0);
  await page.getByRole('tab', { name: 'Lanes' }).click();
  assert.match(await page.locator('.tv-card', { hasText: 'Write the shop guide' }).innerText(), /late, Mar 9/);
  assert.match(await page.locator('.tv-who', { hasText: 'Builder' }).innerText(), /Paused/, 'a started task of an agent that is not working');
});

test('A task is late by the day where the person is, not by the day in London', { skip }, async t => {
  const state = desk(); state.tasks[1].dueDate = '2026-12-22'; state.tasks[2].dueDate = '2026-12-23';
  const { page } = await open(t, { state, zone: 'Asia/Phnom_Penh', now: '2026-12-22T23:30:00Z' });
  await page.getByRole('tab', { name: 'Lanes' }).click();
  assert.match(await page.locator('.tv-card', { hasText: 'Write the shop guide' }).innerText(), /late, Dec 22/);
  assert.doesNotMatch(await page.locator('.tv-card', { hasText: 'Check the prices' }).innerText(), /late/);
});

test('On a phone the filter is a sheet with the view switch on top, and nothing runs off the side', { skip }, async t => {
  const { page } = await open(t);
  await page.locator('.tk-list').waitFor({ timeout: 20000 });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload(); await page.locator('.tk-row').first().waitFor();
  assert.deepEqual(await page.locator('.tk-row').first().evaluate(row => { const box = row.getBoundingClientRect(); return [Math.round(box.left), Math.round(box.right)]; }), [0, 390], 'rows run edge to edge');
  await page.getByRole('button', { name: /^Filter(:|$)/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Filter' });
  await sheet.getByRole('menuitem', { name: 'Status', exact: true }).click();
  await page.getByRole('dialog', { name: 'Status' }).getByRole('menuitemradio', { name: 'All', exact: true }).click();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await page.locator('.tk-row', { hasText: 'Old report' }).waitFor();
  assert.equal(await page.locator('#feed').evaluate(feed => feed.scrollWidth - feed.clientWidth), 0);
  await page.getByRole('button', { name: /^Filter(:|$)/ }).click();
  await page.getByRole('tab', { name: 'Tree' }).click();
  await page.locator('.tv-row').first().waitFor();
  assert.equal((await page.locator('.head-title').first().innerText()).trim(), 'Tasks · Tree', 'the title says which view is on');
});

test('Lanes and Tree: Do now, chips, fold and jump to a card', { skip }, async t => {
  const { page, waitSent } = await open(t);
  await page.locator('.tk-list').waitFor({ timeout: 20000 });
  await page.getByRole('tab', { name: 'Lanes' }).click();
  const card = page.locator('.tv-card', { hasText: 'Check the prices' });
  await card.waitFor();
  assert.equal(await page.locator('.tv-lane').count(), 2);
  await card.getByRole('button', { name: 'Do now' }).click();
  assert.deepEqual((await waitSent('POST', /\/local-tasks\/t3\/lane$/)).data, { action: 'now' });
  await filterBy(page, 'Status', 'In progress');
  assert.equal(await page.locator('.tv-card.dim').count() > 0, true);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  assert.equal(await page.locator('.tv-card.dim').count(), 0);
  await page.getByRole('tab', { name: 'Tree' }).click();
  await page.locator('.tv-row', { hasText: 'Cart button piece' }).waitFor();
  await page.locator('.tv-hint').waitFor();
  await page.getByRole('button', { name: 'Fold' }).first().click();
  assert.equal(await page.locator('.tv-row', { hasText: 'Cart button piece' }).count(), 0);
  await page.getByRole('button', { name: 'Unfold' }).first().click();
  await page.locator('.tv-row .tv-name', { hasText: 'Write the shop guide' }).click();
  await page.locator('.tv-card.focus', { hasText: 'Write the shop guide' }).waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Lanes' }).getAttribute('aria-selected'), 'true');
});

const fromMenu = async (page, item) => { await page.getByRole('button', { name: 'More for this task' }).click(); await page.getByRole('menuitem', { name: item, exact: true }).click(); };

test('A Rex Desk task page saves each field, the checklist, pieces, comments and links', { skip }, async t => {
  const { page, waitSent, sent } = await open(t, { hash: '/task?id=t1' });
  await page.locator('.page.lt').waitFor({ timeout: 20000 });
  const title = page.getByRole('textbox', { name: 'Task title' });
  await title.fill('Fix the cart for good');
  await page.keyboard.press('Enter');
  assert.deepEqual((await waitSent('PUT', /\/local-tasks\/t1$/)).data, { title: 'Fix the cart for good' });
  sent.length = 0;
  await page.getByRole('button', { name: 'Priority', exact: true }).click();
  await page.getByRole('option', { name: 'Low' }).click();
  assert.deepEqual((await waitSent('PUT', /\/local-tasks\/t1$/)).data, { priority: 'low' });
  sent.length = 0;
  await page.locator('.lt-check input[type=checkbox]').nth(1).click();
  assert.equal((await waitSent('PUT', /\/local-tasks\/t1$/)).data.checklist[1].done, true);
  sent.length = 0;
  await page.getByRole('textbox', { name: 'Add a checklist step' }).fill('Test it');
  await page.keyboard.press('Enter');
  assert.equal((await waitSent('PUT', /\/local-tasks\/t1$/)).data.checklist.at(-1).text, 'Test it');
  await page.getByRole('textbox', { name: 'Add a piece' }).fill('Small piece');
  await page.keyboard.press('Enter');
  assert.deepEqual((await waitSent('POST', /^\/local-tasks$/)).data, { title: 'Small piece', parentTaskId: 't1', project: 'shop' });
  await page.getByRole('textbox', { name: 'Comment on this task' }).fill('Looks good');
  await page.keyboard.press('Enter');
  assert.deepEqual((await waitSent('POST', /\/local-tasks\/t1\/comments$/)).data, { text: 'Looks good' });
  sent.length = 0;
  await fromMenu(page, 'Wait for another task');
  await page.getByRole('button', { name: 'Add a task it waits for' }).click();
  await page.getByRole('option', { name: /L3 Check the prices/ }).click();
  assert.deepEqual((await waitSent('PUT', /\/local-tasks\/t1$/)).data, { blockedBy: ['t3'] });
  await page.getByRole('button', { name: 'Unlink this piece' }).click();
  assert.deepEqual((await waitSent('PUT', /\/local-tasks\/t5$/)).data, { parentTaskId: '' });
  await fromMenu(page, 'Delete task');
  await page.locator('.confirm [data-confirm="yes"]').click();
  await waitSent('DELETE', /\/local-tasks\/t1$/);
  await page.locator('.tk-list').waitFor();
});

test('A tracker task assigns to an agent and a room', { skip }, async t => {
  const { page, waitSent } = await open(t, { hash: '/task?id=x1' });
  await page.locator('.page.lt').waitFor({ timeout: 20000 });
  await page.getByText('It breaks.').waitFor();
  await page.getByRole('button', { name: 'Assign', exact: true }).click();
  assert.deepEqual((await waitSent('POST', /\/specialists\/a1\/assign$/)).data, { taskId: 'x1', roomId: '' });
});

test('Needs you: agents stand in line, an answer sends the front one off, and Later and a click on someone change the line', { skip }, async t => {
  const state = desk({
    interactions: [
      { id: 'q1', runId: 'r1', kind: 'approval', state: 'pending', title: 'Run the tests? They take a minute.', createdAt: at(3), request: { command: 'npm test' } },
      { id: 'q2', runId: 'r1', kind: 'question', state: 'pending', title: 'Which colour?', createdAt: at(2), request: { requestedSchema: { properties: { colour: { type: 'string', options: [{ label: 'Blue' }, { label: 'Red' }] } } } } },
      { id: 'q3', runId: 'r1', kind: 'question', state: 'pending', title: 'What name?', createdAt: at(1), request: { requestedSchema: { properties: { answer: { type: 'string' } } } } },
    ],
    wakes: [{ id: 'w1', runId: 'r1', roomId: 'room1', from: 'Checker', text: 'Wake up please', at: at(4) }],
  });
  const { page, sent, waitSent } = await open(t, { state, hash: '/inbox' });
  await asks(page, 'What name?');
  assert.equal(await page.locator('.yd-agent').count(), 4);
  assert.equal(await page.locator('.yd-count').innerText(), '4 in line');
  await page.getByRole('button', { name: 'Later', exact: true }).click();
  await asks(page, 'Which colour?'); await page.waitForTimeout(600);
  // A key answers, and Undo takes it back before the agent hears anything.
  await page.keyboard.press('1');
  await page.locator('.yd-undo', { hasText: 'Blue, sent to Builder chat.' }).waitFor();
  await asks(page, 'Run the tests?');
  assert.equal(await page.locator('.yd-count').innerText(), '3 in line');
  await page.locator('.yd-undo button').click();
  await asks(page, 'Which colour?'); await page.waitForTimeout(600);
  assert.equal(sent.filter(call => call.method === 'POST' && /answer$/.test(call.path)).length, 0, 'an undone answer was never sent');
  await page.locator('.yd-tile', { hasText: 'Red' }).click();
  await asks(page, 'Run the tests?');
  assert.equal(await page.locator('.yd-say h2').innerText(), 'Run the tests?');
  assert.match(await page.locator('.yd-rest').innerText(), /They take a minute/);
  await page.locator('.yd-cmd', { hasText: 'npm test' }).waitFor(); await page.waitForTimeout(600);
  // The next answer sends the one before it.
  await page.getByRole('button', { name: /Yes, go ahead/ }).click();
  assert.deepEqual((await waitSent('POST', /\/interactions\/q2\/answer$/)).data, { action: 'accept', content: { colour: 'Red' } });
  await asks(page, 'Wake up please'); await page.waitForTimeout(600);
  await page.locator('button.yd-agent').first().click();
  await asks(page, 'What name?'); await page.waitForTimeout(600);
  // Typed words come back into the box with Undo; a number typed there is no answer key.
  const box = page.locator('.yd-big textarea');
  await box.fill('Shop'); await box.press('1'); await box.press('Enter');
  await asks(page, 'Wake up please');
  await page.locator('.yd-undo button').click();
  await asks(page, 'What name?');
  assert.equal(await box.inputValue(), 'Shop1');
  await bring(page, 'Wake up please');
  await page.getByRole('button', { name: /Wake it up/ }).click(); await sendNow(page);
  await waitSent('POST', /\/rooms\/x\/wakes\/w1$/);
});

test('Needs you: an answer nobody takes back goes out by itself, and leaving the page sends it at once', { skip }, async t => {
  const ask = (id, minutes, title) => ({ id, runId: 'r1', kind: 'approval', state: 'pending', title, createdAt: at(minutes), request: {} });
  const { page, sent, waitSent } = await open(t, { state: desk({ interactions: [ask('q1', 1, 'First?'), ask('q2', 2, 'Second?')] }), hash: '/inbox' });
  await asks(page, 'First?');
  await page.getByRole('button', { name: /Yes, go ahead/ }).click();
  await asks(page, 'Second?');
  assert.equal(sent.some(call => /answer$/.test(call.path)), false, 'it waits while Undo is on screen');
  await page.waitForTimeout(6200);
  assert.ok(await waitSent('POST', /\/interactions\/q1\/answer$/));
  assert.equal(await page.locator('.yd-undo button').count(), 0);
  await page.getByRole('button', { name: /No, not now/ }).click();
  await page.locator('.yd-undo button').waitFor();
  await page.evaluate(() => { location.hash = '#/tasks'; });
  assert.deepEqual((await waitSent('POST', /\/interactions\/q2\/answer$/)).data, { action: 'decline', content: {} });
});

test('Needs you: a Memory check shows only what differs, keeps both, and your own words start from the whole note', { skip }, async t => {
  const whole = 'Ask me in the evening.\nAsk me in the morning.\nNever on Sunday.';
  const items = [
    { field: 'q1', key: 'a', noteId: 'n1', kind: 'merge', name: 'Best time', text: whole, full: whole, choices: ['Ask me in the evening.', 'Ask me in the morning.\nNever on Sunday.'], differ: [['Ask me in the evening.'], ['Ask me in the morning.']], from: ['Work PC', ''] },
    { field: 'q2', key: 'b', noteId: 'n2', kind: 'merge', name: 'Other', text: whole, full: whole, choices: ['Ask me in the evening.', 'Ask me in the morning.\nNever on Sunday.'], differ: [['Ask me in the evening.'], ['Ask me in the morning.']] },
    { field: 'q3', key: 'c', noteId: 'n3', kind: 'suggestion', name: 'Short', who: 'Builder', text: 'Likes short replies.' },
  ];
  const { page, waitSent } = await open(t, { state: desk({ interactions: [{ id: 'm1', runId: 'r1', kind: 'question', state: 'pending', title: 'Is this right?', createdAt: at(1), request: { requestedSchema: { properties: { q1: { type: 'string' }, q2: { type: 'string' }, q3: { type: 'string' } } } }, memoryCheck: { items } }] }), hash: '/inbox' });
  await asks(page, 'Which one is right?');
  assert.deepEqual(await page.locator('.yd-tile mark').allInnerTexts(), ['evening', 'morning']);
  assert.deepEqual(await page.locator('.yd-tile small').allInnerTexts(), ['Saved on Work PC', 'Saved on your other computer', 'Keep the two of them']);
  assert.equal(await page.locator('.yd-tile', { hasText: 'Sunday' }).count(), 0, 'a line both agree on is not on the tile');
  await page.locator('.yd-tile', { hasText: 'Both are right' }).click();
  await page.locator('.yd-who', { hasText: '2 of 3' }).waitFor(); await settle(page);
  await page.getByRole('button', { name: 'Or say it your way' }).click();
  assert.equal(await page.locator('#yd-note').inputValue(), whole);
  await page.locator('#yd-note').fill('Ask me at noon.\nNever on Sunday.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await asks(page, 'Is this right about you?');
  await page.reload(); await asks(page, 'Is this right about you?'); await settle(page);
  await page.locator('.yd-tile', { hasText: 'No, drop it' }).click(); await sendNow(page);
  assert.deepEqual((await waitSent('POST', /\/interactions\/m1\/answer$/)).data, { action: 'accept', content: { q1: 'Yes', q2: 'Ask me at noon.\nNever on Sunday.', q3: 'No' } });
});

// A picked option must look picked and stay picked, also when its label holds a comma ("Yes, ship it").
test('Needs you: picked options show as picked, with commas in their labels, single and multi, after a reload too', { skip }, async t => {
  const state = desk({ interactions: [{ id: 'q9', runId: 'r1', kind: 'question', state: 'pending', title: 'Ship it?', createdAt: at(1), request: { questions: [
    { id: 'go', question: 'Ship now?', options: [{ label: 'Yes, ship it' }, { label: 'No, wait' }] },
    { id: 'parts', question: 'Which parts?', multiSelect: true, options: [{ label: 'Cart, checkout' }, { label: 'Prices' }, { label: 'Help, guide' }] },
  ] } }] });
  const { page, waitSent } = await open(t, { state, hash: '/inbox' });
  const tile = label => page.locator('.yd-tile', { hasText: label }), on = async label => (await tile(label).getAttribute('aria-pressed')) === 'true';
  await tile('Yes, ship it').waitFor({ timeout: 20000 });
  assert.equal(await page.locator('.yd-say h2').innerText(), 'Ship now?');
  await tile('Yes, ship it').click();
  await asks(page, 'Which parts?'); await settle(page);
  await tile('Cart, checkout').click(); await tile('Help, guide').click(); await tile('Prices').click(); await tile('Prices').click();
  assert.ok(await on('Cart, checkout') && await on('Help, guide') && !await on('Prices'), 'multi picks with commas show, and a second click unpicks');
  await page.reload();
  await tile('Cart, checkout').waitFor({ timeout: 20000 });
  assert.ok(await on('Cart, checkout') && await on('Help, guide'), 'the picks stay after a reload');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await asks(page, 'Ship now?'); await settle(page);
  assert.ok(await on('Yes, ship it') && !await on('No, wait'), 'going back shows the first pick');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await asks(page, 'Which parts?'); await settle(page);
  await page.locator('.yd-row').getByRole('button', { name: 'Send', exact: true }).last().click(); await sendNow(page);
  assert.deepEqual((await waitSent('POST', /\/interactions\/q9\/answer$/)).data, { action: 'accept', content: { go: 'Yes, ship it', parts: 'Cart, checkout, Help, guide' } });
});

test('Needs you: each shared piece has its own OK, the next piece from the same agent opens, and OK all says what it covers first', { skip }, async t => {
  const piece = (id, minutes, title) => ({ id, runId: 'r1', kind: 'review', state: 'pending', parked: true, createdAt: at(minutes), title: `Is this OK? #L1 ${title}`, request: { pictures: [{ type: 'image/png', url: '/favicon.svg', title }] } });
  const state = desk({ runs: [{ id: 'r1', specialistId: 'a1', state: 'idle', title: 'Builder chat' }, { id: 'r2', specialistId: 'a2', state: 'idle', title: 'Checker chat' }],
    interactions: [{ id: 'q0', runId: 'r2', kind: 'question', state: 'pending', title: 'Checker asks', createdAt: at(0.5), request: { requestedSchema: { properties: { answer: { type: 'string' } } } } }, piece('pa', 1, 'Cart total'), piece('pb', 2, 'Login button'), piece('pc', 3, 'Menu order')] });
  const { page, sent, waitSent } = await open(t, { state, hash: '/inbox', routes: { 'POST /interactions/pa/answer': route => { state.interactions.find(item => item.id === 'pa').state = 'answered'; return route.fulfill({ json: { answered: true } }); }, 'POST /interactions/ok-all': route => route.fulfill({ json: { answered: 2 } }) } });
  await asks(page, 'Checker asks');
  assert.equal(await page.locator('.yd-count').innerText(), '4 in line', 'the count is the real number of pieces');
  await bring(page, 'Cart total');
  await bring(page, 'Checker asks'); await bring(page, 'Cart total');
  await page.locator('.yd-tile', { hasText: 'Looks good' }).click();
  await asks(page, 'Login button');
  await sendNow(page);
  assert.deepEqual((await waitSent('POST', /\/interactions\/pa\/answer$/)).data, { action: 'accept', content: {} });
  await page.waitForTimeout(600); sent.length = 0;
  await page.getByRole('button', { name: 'OK all 2', exact: true }).click();
  await asks(page, 'Say yes to all 2 from Builder chat?');
  assert.match(await page.locator('.yd-list').innerText(), /#L1 Login button[\s\S]*#L1 Menu order/);
  assert.equal(sent.filter(call => call.method === 'POST').length, 0, 'nothing is sent before the second press');
  await page.locator('.yd-tile', { hasText: 'No, one by one' }).click();
  await page.getByRole('button', { name: 'OK all 2', exact: true }).click();
  await page.locator('.yd-tile', { hasText: 'Yes, all 2' }).click();
  assert.deepEqual((await waitSent('POST', /\/interactions\/ok-all$/)).data, { ids: ['pb', 'pc'] });
  // On a phone the same question fits: its answers and the box for your own words are in view.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload(); await asks(page, 'Checker asks'); await bring(page, 'Login button');
  assert.ok(await page.locator('.head-title h1').evaluate(node => node.scrollWidth <= node.clientWidth), 'the title is whole on a phone');
  for (const box of await page.locator('.yd-tile, .yd-row').all()) { const { x, y, width, height } = await box.boundingBox(); assert.ok(x >= 0 && x + width <= 390 && y + height <= 844, JSON.stringify({ x, y, width, height })); }
});

test('Needs you: before and after of one change lie on top of each other, and the line between them moves', { skip }, async t => {
  const pictures = [{ type: 'image/svg+xml', url: '/favicon.svg?a', title: 'Cart before' }, { type: 'image/svg+xml', url: '/favicon.svg?b', title: 'Cart after' }];
  const { page } = await open(t, { state: desk({ interactions: [{ id: 'p1', runId: 'r1', kind: 'review', state: 'pending', title: 'Is this OK? Cart', createdAt: at(1), request: { pictures } }] }), hash: '/inbox' });
  const range = page.getByRole('slider', { name: 'Compare before and after' });
  await range.waitFor({ timeout: 20000 });
  await range.focus(); await page.keyboard.press('Home');
  assert.equal(await page.locator('.yd-compare').evaluate(box => box.style.getPropertyValue('--yd-cut')), '0%');
  await page.locator('.yd-tile', { hasText: 'Change it' }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA', 'Change it goes to the box for your words');
});

test('Needs you with nothing waiting says the desk is clear', { skip }, async t => {
  const { page } = await open(t, { hash: '/inbox' });
  await page.getByText('Your desk is clear').waitFor({ timeout: 20000 });
});

test('Every other control on Lanes and Tree: Do next, dragging, pieces, done, and opening a card', { skip }, async t => {
  const { page, sent, waitSent } = await open(t);
  await page.locator('.tk-list').waitFor({ timeout: 20000 });
  await page.getByRole('tab', { name: 'Lanes' }).click();
  const card = name => page.locator('.tv-card', { has: page.locator('.tv-title', { hasText: name }) });
  await card('Check the prices').getByRole('button', { name: 'Do next' }).click();
  assert.deepEqual((await waitSent('POST', /\/local-tasks\/t3\/lane$/)).data, { action: 'next' });
  sent.length = 0;
  await card('Check the prices').dragTo(card('Write the shop guide'));
  assert.deepEqual((await waitSent('POST', /\/local-tasks\/t3\/lane$/)).data, { action: 'place', position: 2 });
  sent.length = 0;
  await card('Write the shop guide').dragTo(page.locator('[data-lane-drop="a2"]'), { targetPosition: { x: 8, y: 8 } });
  const moved = (await waitSent('POST', /\/local-tasks\/t2\/lane$/)).data;
  assert.equal(moved.action, 'move');
  assert.equal(moved.agent, 'a2');
  await page.getByRole('button', { name: /^Filter(:|$)/ }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Show done' }).click();
  assert.equal(await page.getByRole('menuitemcheckbox', { name: 'Show done' }).getAttribute('aria-checked'), 'true');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '0 of 1 pieces' }).click();
  await page.locator('.page.lt[data-lt="t1"]').waitFor();
  await page.goBack();
  await card('Check the prices').locator('.tv-title').click();
  await page.locator('.page.lt[data-lt="t3"]').waitFor();
});

test('Every other control on a Rex Desk task page', { skip }, async t => {
  const state = desk({ artifacts: [{ runId: 'r1', taskId: 't2', file: 'report.html', title: 'Test page', type: 'text/html', page: true, createdAt: at(1) }] });
  Object.assign(state.tasks[1], { blockedBy: ['t3'], parentTaskId: 't1', checklist: [{ text: 'One', done: false }, { text: 'Two', done: false }] });
  state.tasks[2].blockedBy = [];
  const { page, sent, waitSent } = await open(t, { state, hash: '/task?id=t2', routes: {
    'PUT /local-tasks/t2$': (route, call) => call.data.status === 'done' && !call.data.force ? route.fulfill({ status: 400, json: { error: 'Still open: #L3. Finish those first, or pass force.' } }) : route.fulfill({ json: {} }),
  } });
  await page.locator('.page.lt').waitFor({ timeout: 20000 });
  const now = new Date(), firstDay = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const saves = async (act, want) => { sent.length = 0; await act(); assert.deepEqual((await waitSent('PUT', /\/local-tasks\/t2$/))?.data, want); await page.waitForTimeout(150); };
  const pick = (label, option) => async () => { await page.locator('.lt-side').getByRole('button', { name: label, exact: true }).click(); await page.getByRole('option', { name: option }).first().click(); };
  await saves(pick('Status', 'In review'), { status: 'in_review' });
  await saves(pick('Agent', 'Nobody yet'), { assignee: '' });
  await saves(pick('Project', 'No project'), { project: '' });
  await saves(async () => { await page.locator('#lt-due').click(); await page.locator(`[data-day="${firstDay}"]`).click(); }, { dueDate: firstDay });
  await saves(async () => { await page.locator('#lt-tags').fill('ui, bug'); await page.keyboard.press('Enter'); }, { tags: 'ui, bug' });
  await saves(async () => { await page.locator('#lt-desc').fill('New words'); await page.locator('#lt-desc').blur(); }, { description: 'New words' });
  await saves(() => page.locator('.lt-check').getByRole('button', { name: 'Remove' }).first().click(), { checklist: [{ text: 'Two', done: false }] });
  await saves(() => page.getByRole('button', { name: 'Unlink from this task' }).click(), { parentTaskId: '' });
  await saves(() => page.getByRole('button', { name: 'Stop waiting for this task' }).click(), { blockedBy: [] });
  sent.length = 0;
  await pick('Status', 'Done')();
  await page.locator('.confirm [data-confirm="yes"]').click();
  for (let i = 0; i < 100 && !sent.some(call => call.data?.force); i++) await page.waitForTimeout(50);
  assert.deepEqual(sent.find(call => call.data?.force)?.data, { status: 'done', force: true });
  sent.length = 0;
  await pick('Agent', 'Checker')();
  assert.deepEqual((await waitSent('POST', /\/local-tasks\/t2\/lane$/)).data, { action: 'move', agent: 'a2' });
  sent.length = 0;
  await page.locator('.lt-main').getByRole('button', { name: 'Do now' }).first().click();
  assert.deepEqual((await waitSent('POST', /\/local-tasks\/t2\/lane$/)).data, { action: 'now' });
  await page.getByRole('button', { name: 'Start Builder on this' }).click();
  assert.deepEqual((await waitSent('POST', /\/specialists\/a1\/assign$/)).data, { taskId: 't2', roomId: '' });
  await page.locator('.lt-ev a').click();
  await page.locator('iframe[src*="report.html"]').waitFor({ state: 'attached' });
  await page.locator('.pv').getByRole('button', { name: 'Close' }).click();
  await page.locator('.lt-links a', { hasText: 'Check the prices' }).click();
  await page.locator('.page.lt[data-lt="t3"]').waitFor();
});

test('A task nobody has asks who should do it: a free agent starts at once, a busy one only gets it in line', { skip }, async t => {
  const state = desk({ specialists: [{ ...agents[0], status: busy }, agents[1]] });
  state.tasks.push(task(7, { title: 'Gift cards', status: 'backlog' }));
  const { page, sent, waitSent } = await open(t, { state, hash: '/task?id=t7' });
  const faces = page.locator('.lt-faces');
  await faces.getByRole('button', { name: 'Checker' }).click({ timeout: 20000 });
  assert.deepEqual((await waitSent('POST', /\/local-tasks\/t7\/lane$/)).data, { action: 'move', agent: 'a2' });
  assert.deepEqual((await waitSent('POST', /\/specialists\/a2\/assign$/)).data, { taskId: 't7', roomId: '' });
  sent.length = 0;
  await faces.getByRole('button', { name: 'Builder' }).click();
  assert.deepEqual((await waitSent('POST', /\/local-tasks\/t7\/lane$/)).data, { action: 'move', agent: 'a1' });
  await page.getByText("It is in Builder's line.").waitFor();
  assert.equal(sent.some(call => /assign/.test(call.path)), false);
});

test('A task page tells its story in one line of time, folds the early part, and its details can be put away', { skip }, async t => {
  const state = desk();
  state.tasks[0].createdBy = 'you';
  state.tasks[0].comments = Array.from({ length: 9 }, (_, index) => ({ by: index % 2 ? 'Builder' : 'you', at: at(90 - index * 10), text: `Note ${index + 1}` }));
  const { page } = await open(t, { state, hash: '/task?id=t1' });
  const story = page.locator('.lt-act');
  await story.waitFor({ timeout: 20000 });
  assert.match(await story.locator('li').last().innerText(), /Note 9/, 'newest last');
  assert.equal(await story.getByText('Note 1', { exact: true }).count(), 0);
  await story.getByRole('button', { name: 'Show 4 earlier' }).click();
  await story.getByText('You added this task').waitFor();
  await page.getByRole('button', { name: 'Details' }).click();
  assert.equal(await page.locator('.lt-side').count(), 0);
  const gaps = await page.evaluate(() => { const box = document.querySelector('.lt-box').getBoundingClientRect(), room = document.querySelector('.lt-room').getBoundingClientRect(), text = document.querySelector('.lt-main').getBoundingClientRect(); return [box.left - room.left - (room.right - box.right), text.left - box.left]; });
  assert.ok(Math.abs(gaps[0]) < 2 && Math.abs(gaps[1]) < 9, `the message box is in the middle, in line with the text: ${gaps}`);
});

test('Lists, code and tables in a comment use the full width of the comment, and the timeline line stays out of them', { skip }, async t => {
  const long = 'the words of this line go on for long enough to need more than one row in a narrow column';
  const text = `Checked:\n\n- First, ${long}\n- Second, ${long}\n  - Inside, ${long}\n    - Deeper, ${long}\n  - Inside too, ${long}\n\n1. One, ${long}\n2. Two, ${long}\n   - Under two, ${long}\n\n\`\`\`\nnpm run check\n\`\`\`\n\n| Part | Result |\n| --- | --- |\n| Cart | Works |`;
  for (const touch of [false, true]) {
    const state = desk(); state.tasks[0].comments = [{ by: 'Builder', at: at(30), text }, { by: 'you', at: at(20), text: 'Thanks' }];
    const { page } = await open(t, { state, hash: '/task?id=t1', touch }); if (touch) await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.lt-act .md table').waitFor({ timeout: 20000 });
    const seen = await page.evaluate(() => {
      const box = document.querySelector('.lt-act .md:has(table)'), edge = box.getBoundingClientRect(), line = item => getComputedStyle(item, '::before').content;
      return {
        items: [...box.querySelectorAll('li')].map(item => ({ says: item.textContent.slice(0, 12), short: Math.round(edge.right - item.getBoundingClientRect().right), width: item.getBoundingClientRect().width / edge.width, display: getComputedStyle(item).display, line: line(item) })),
        rows: [...document.querySelectorAll('.lt-act > li')].map(item => ({ display: getComputedStyle(item).display, line: line(item) })),
        inside: [...box.querySelectorAll('pre, .md-table')].every(item => item.getBoundingClientRect().right <= edge.right + 1), sideways: document.documentElement.scrollWidth > innerWidth,
      };
    });
    assert.equal(seen.items.length, 8);
    for (const item of seen.items) assert.ok(item.display === 'list-item' && item.line === 'none' && Math.abs(item.short) <= 1 && item.width > 0.65, `${touch ? 'phone' : 'computer'}: ${JSON.stringify(item)}`);
    assert.ok(seen.rows.length > 1 && seen.rows.every((row, index) => row.display === 'grid' && (row.line === 'none') === (index === seen.rows.length - 1)), `the timeline itself stays: ${JSON.stringify(seen.rows)}`);
    assert.ok(seen.inside && !seen.sideways);
  }
});

test('A tracker task tells the picked room, and a task being worked on opens the work', { skip }, async t => {
  const rooms = [{ id: 'room1', name: 'Shop room', members: ['a1'] }];
  const first = await open(t, { state: desk({ rooms }), hash: '/task?id=x1' });
  await first.page.getByRole('button', { name: 'Assign to', exact: true }).click({ timeout: 20000 });
  await first.page.getByRole('option', { name: 'Checker' }).click();
  await first.page.getByRole('button', { name: 'Tell this room', exact: true }).click();
  await first.page.getByRole('option', { name: 'Shop room' }).click();
  await first.page.getByRole('button', { name: 'Assign', exact: true }).click();
  assert.deepEqual((await first.waitSent('POST', /\/specialists\/a2\/assign$/)).data, { taskId: 'x1', roomId: 'room1' });
  const busy = await open(t, { state: desk({ runs: [{ id: 'r9', specialistId: 'a1', taskId: 'x1', state: 'working', title: 'Work' }] }), hash: '/task?id=x1' });
  await busy.page.getByRole('button', { name: 'Open chat' }).click({ timeout: 20000 });
  await busy.page.waitForURL(/r9/);
});

test('Needs you: deny, always allow, typed answers, skip, reviews, phones, sign-ins, Telegram and dismiss', { skip }, async t => {
  const ask = (id, minutes, fields) => ({ id, runId: 'r1', state: 'pending', createdAt: at(minutes), ...fields });
  const words = { requestedSchema: { properties: { answer: { type: 'string' } } } };
  const state = desk({
    interactions: [
      ask('q1', 1, { kind: 'approval', title: 'Deny me', request: { command: 'x' } }),
      ask('q2', 2, { kind: 'approval', title: 'Always me', request: { command: 'x', allowAlways: true } }),
      ask('q3', 3, { kind: 'question', title: 'Type here', request: words }),
      ask('q4', 4, { kind: 'question', title: 'Skip me', request: words }),
      ask('q5', 5, { kind: 'review', title: 'OK this', request: { pictures: [{ type: 'image/png', url: '/favicon.svg', title: 'Shot' }, { type: 'text/html', url: '/artifacts/r1/page.html', title: 'Page', page: true }] } }),
      ask('q6', 6, { kind: 'review', title: 'Change this', request: { pictures: [] } }),
    ],
    wakes: [{ id: 'w1', runId: 'r1', roomId: 'room1', from: 'Checker', text: 'Dismiss me', at: at(7) }],
    phones: { pending: [{ id: 'p1', name: 'Phone one', code: '123456', createdAt: at(8) }, { id: 'p2', name: 'Phone two', code: '654321', createdAt: at(9) }] },
    mcpExpired: [{ id: 'm1', name: 'tool', label: 'Tool', at: at(10) }],
    telegramInbox: [{ id: 'g1', chatName: 'Chat', text: 'Hello there', at: at(11), runId: 'r1', agentId: 'a1' }],
  });
  const { page, sent, waitSent } = await open(t, { state, hash: '/inbox', routes: { 'POST /mcp-sign-in/start': route => route.fulfill({ json: { url: 'about:blank' } }) } });
  await asks(page, 'Deny me');
  const press = async (item, button, prepare) => { await bring(page, item); await prepare?.(); sent.length = 0; await page.locator('.yd-on').getByRole('button', { name: button }).last().click(); };
  const answered = async (id, want, undo = true) => { if (undo) await sendNow(page); assert.deepEqual((await waitSent('POST', new RegExp(`/interactions/${id}/answer$`)))?.data, want); await page.waitForTimeout(600); };
  const write = words => () => page.locator('.yd-on .composer textarea').fill(words);
  await press('Deny me', /No, not now/); await answered('q1', { action: 'decline', content: {} });
  await press('Always me', /Always allow/); await answered('q2', { action: 'accept', content: { always: true } });
  // The answer box is the chat message box (L660): words, pictures and files, sent with its Send button.
  await press('Type here', /^Send$/, write('My words')); await answered('q3', { action: 'accept', content: { answer: 'My words' } });
  await press('Skip me', /^Skip$/); await answered('q4', { action: 'decline', content: {} });
  await bring(page, 'OK this');
  await page.locator('.yd-shot img.md-media').click();
  await page.locator('#img-viewer[open], dialog[open]').first().waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Open Page' }).click();
  await page.locator('.pv iframe[src*="page.html"]').waitFor({ state: 'attached' });
  await page.locator('.pv').getByRole('button', { name: 'Close' }).click();
  await press('OK this', /Looks good/); await answered('q5', { action: 'accept', content: {} });
  await press('Change this', /^Send$/, write('Bigger')); await answered('q6', { action: 'accept', content: { change: 'Bigger' } });
  await press('Dismiss me', /Dismiss/); await sendNow(page); assert.ok(await waitSent('DELETE', /\/rooms\/x\/wakes\/w1$/)); await page.waitForTimeout(600);
  // A phone at the door is let in or kept out at once: no Undo there.
  await press('Phone one', /Deny/); assert.deepEqual((await waitSent('POST', /\/phone-relay$/)).data, { action: 'deny', device: 'p1' }); await page.waitForTimeout(900);
  await press('Phone two', /Approve/); assert.deepEqual((await waitSent('POST', /\/phone-relay$/)).data, { action: 'approve', device: 'p2', code: '654321' }); await page.waitForTimeout(900);
  await press('sign-in expired', /Sign in again/); assert.deepEqual((await waitSent('POST', /\/mcp-sign-in\/start$/)).data, { name: 'tool' });
  await page.bringToFront();
  await press('Hello there', /Open chat/);
  await page.waitForURL(/r1/);
});

test('Needs you: an answer takes the card away at once, and a refused one puts it back with the reason', { skip }, async t => {
  const state = desk({ interactions: [
    { id: 'q1', runId: 'r1', kind: 'approval', state: 'pending', title: 'Run the tests?', createdAt: at(3), request: { command: 'npm test' } },
    { id: 'q2', runId: 'r1', kind: 'approval', state: 'pending', title: 'Push the branch?', createdAt: at(2), request: { command: 'git push' } },
  ] });
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const routes = {
    'POST /interactions/q1/answer': async route => { await held; state.interactions[0].state = 'answered'; await route.fulfill({ json: { answered: true } }); },
    'POST /interactions/q2/answer': route => route.fulfill({ status: 409, json: { error: 'This question is no longer waiting for an answer.' } }),
  };
  const { page, waitSent } = await open(t, { state, hash: '/inbox', routes });
  await bring(page, 'Run the tests?');
  await page.getByRole('button', { name: /Yes, go ahead/ }).click();
  await asks(page, 'Push the branch?'); await sendNow(page);
  await waitSent('POST', /\/interactions\/q1\/answer$/);
  assert.equal(await page.locator('.yd-count').innerText(), '1 in line', 'it is gone while the answer is still on its way');
  release(); await page.waitForTimeout(600);
  await page.getByRole('button', { name: /Yes, go ahead/ }).click(); await sendNow(page);
  await page.getByText('This question is no longer waiting for an answer.').waitFor({ timeout: 5000 });
  await asks(page, 'Push the branch?');
  assert.equal(await page.locator('.yd-count').innerText(), '1 in line');
});

const oneAsk = (kind, request, title = 'The ask') => desk({ interactions: [{ id: 'z1', runId: 'r1', kind, state: 'pending', title, createdAt: at(1), request }] });
const write = async (page, words) => { const box = page.locator('.yd-on .composer textarea'); await box.fill(words); await box.press('Enter'); };
const answerOf = async waitSent => (await waitSent('POST', /\/interactions\/z1\/answer$/))?.data;

test('Needs you: words typed on an approval with fields never say yes; only its Yes button does', { skip }, async t => {
  const request = { allowAlways: true, requestedSchema: { properties: { branch: { type: 'string', title: 'Which branch?', enum: ['dev', 'master'] } }, required: ['branch'] } };
  const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', request), hash: '/inbox' });
  await asks(page, 'The ask');
  await page.locator('.yd-tile', { hasText: 'dev' }).click(); await settle(page);
  assert.equal(await page.locator('.yd-undo button').count(), 0, 'picking a branch is not yet a yes');
  await write(page, 'No'); await sendNow(page);
  const data = await answerOf(waitSent);
  assert.equal(data.action, 'decline'); assert.equal(data.content.feedback, 'No');
  sent.length = 0; await page.reload(); await asks(page, 'The ask');
  await page.locator('.yd-tile', { hasText: 'dev' }).click();
  await page.getByRole('button', { name: 'Yes, go ahead', exact: true }).click(); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { branch: 'dev' } });
});

test('Needs you: words beside picked options go along with them', { skip }, async t => {
  const request = { requestedSchema: { properties: { parts: { type: 'string', title: 'Which parts?', multiSelect: true, options: [{ label: 'Cart' }, { label: 'Prices' }] } }, required: ['parts'] } };
  const { page, waitSent } = await open(t, { state: oneAsk('question', request), hash: '/inbox' });
  await asks(page, 'Which parts?');
  await page.locator('.yd-tile', { hasText: 'Cart' }).click();
  await write(page, 'but not before noon'); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { parts: 'Cart', feedback: 'but not before noon' } });
});

test('Needs you: a double click answers one question, not the next one too', { skip }, async t => {
  const request = { questions: [{ id: 'one', question: 'First one?', options: [{ label: 'A1' }, { label: 'B1' }] }, { id: 'two', question: 'Second one?', options: [{ label: 'A2' }, { label: 'B2' }] }] };
  const { page, sent } = await open(t, { state: oneAsk('question', request), hash: '/inbox' });
  await asks(page, 'First one?');
  await page.locator('.yd-tile').first().dblclick();
  await asks(page, 'Second one?'); await settle(page);
  assert.equal(await page.locator('.yd-tile[aria-pressed=true]').count(), 0);
  assert.equal(await page.locator('.yd-undo button').count(), 0);
  assert.equal(sent.some(call => /answer$/.test(call.path)), false);
});

test('Needs you: closing the window while the tile still flies sends the answer', { skip }, async t => {
  const { page, waitSent } = await open(t, { state: oneAsk('approval', { command: 'npm test' }), hash: '/inbox' });
  await asks(page, 'The ask');
  await page.evaluate(() => { document.querySelector('.yd-tile').click(); dispatchEvent(new Event('pagehide')); });
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: {} });
});

test('Needs you: a refused answer with a file has its words and its file in the box again', { skip }, async t => {
  const routes = { 'POST /uploads': route => route.fulfill({ json: { name: 'shot.txt', path: 'D:/up/shot.txt' } }), 'POST /interactions/z1/answer': route => route.fulfill({ status: 409, json: { error: 'Try again.' } }) };
  const { page, waitSent } = await open(t, { state: oneAsk('approval', { command: 'npm test' }), hash: '/inbox', routes });
  await asks(page, 'The ask');
  await page.locator('.yd-on input[type=file]').first().setInputFiles({ name: 'shot.txt', mimeType: 'text/plain', buffer: Buffer.from('{}') });
  await page.locator('.yd-on .attach .nm', { hasText: 'shot.txt' }).waitFor();
  await write(page, 'Like this');
  assert.equal((await answerOf(waitSent)).action, 'decline');
  await page.getByText('Try again.').first().waitFor();
  await page.locator('.yd-on .attach .nm', { hasText: 'shot.txt' }).waitFor();
  assert.equal(await page.locator('.yd-on .composer textarea').inputValue(), 'Like this');
});

test('Needs you: a Memory check note can be skipped, and Undo brings back only the last one', { skip }, async t => {
  const items = ['q1', 'q2'].map((field, index) => ({ field, key: field, noteId: field, kind: 'suggestion', name: field, who: 'Builder', text: `Note ${index + 1}` }));
  const state = oneAsk('question', { requestedSchema: { properties: { q1: { type: 'string' }, q2: { type: 'string' } } } }); state.interactions[0].memoryCheck = { items };
  const { page, waitSent } = await open(t, { state, hash: '/inbox' });
  await page.locator('.yd-note', { hasText: 'Note 1' }).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.locator('.yd-note', { hasText: 'Note 2' }).waitFor(); await settle(page);
  await page.locator('.yd-tile', { hasText: 'No, drop it' }).click();
  await page.locator('.yd-undo button').click();
  await page.locator('.yd-note', { hasText: 'Note 2' }).waitFor(); await settle(page);
  await page.locator('.yd-tile', { hasText: 'Yes, keep it' }).click(); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { q2: 'Yes' } });
});

test('Needs you: number keys answer nothing while the line list or the + menu is open', { skip }, async t => {
  const { page, sent } = await open(t, { state: oneAsk('approval', { command: 'npm test' }), hash: '/inbox' });
  await asks(page, 'The ask');
  const quiet = async why => { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('1'); await page.waitForTimeout(700); assert.equal(await page.locator('.yd-undo button').count(), 0, why); assert.equal(sent.some(call => /answer$/.test(call.path)), false, why); };
  await page.getByRole('button', { name: '1 in line', exact: true }).click(); await page.locator('.yd-all').waitFor();
  await quiet('the line list is open'); await page.keyboard.press('Escape'); await page.locator('.yd-all').waitFor({ state: 'detached' });
  await page.locator('.yd-on .composer button[data-action=plus]').first().click();
  await quiet('the + menu is open'); await page.keyboard.press('Escape'); await page.mouse.click(5, 400);
  await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('1');
  await page.locator('.yd-undo button').waitFor();
});

const type = (page, words) => page.locator('.yd-on .composer textarea').fill(words);
const press = (page, name) => page.locator('.yd-on').getByRole('button', { name }).last().click();
const attach = async page => { await page.locator('.yd-on input[type=file]').first().setInputFiles({ name: 'shot.txt', mimeType: 'text/plain', buffer: Buffer.from('{}') }); await page.locator('.yd-on .attach .nm', { hasText: 'shot.txt' }).waitFor(); };
const uploads = { 'POST /uploads': route => route.fulfill({ json: { name: 'shot.txt', path: 'D:/up/shot.txt' } }) };
const quietly = async (page, sent) => { await page.waitForTimeout(700); assert.equal(await page.locator('.yd-undo button').count(), 0); assert.equal(sent.some(call => /answer$|ok-all$/.test(call.path)), false); };
const parts = { requestedSchema: { properties: { parts: { type: 'string', title: 'Which parts?', multiSelect: true, options: [{ label: 'Cart' }, { label: 'Prices' }] } }, required: ['parts'] } };

test('Needs you: Send takes along the words and the file still in the box', { skip }, async t => {
  let refuse = true;
  const { page, sent, waitSent } = await open(t, { state: oneAsk('question', parts), hash: '/inbox', routes: { ...uploads, 'POST /interactions/z1/answer': route => refuse ? route.fulfill({ status: 409, json: { error: 'Try again.' } }) : route.fulfill({ json: {} }) } });
  await asks(page, 'Which parts?');
  await page.locator('.yd-tile', { hasText: 'Cart' }).click(); await type(page, 'but not before noon'); await attach(page);
  await press(page, /^Send$/);
  const want = { action: 'accept', content: { parts: 'Cart', feedback: 'but not before noon', files: ['D:/up/shot.txt'] } };
  assert.deepEqual(await answerOf(waitSent), want);
  await page.getByText('Try again.').first().waitFor(); await page.locator('.yd-on .attach .nm', { hasText: 'shot.txt' }).waitFor(); await settle(page);
  refuse = false; sent.length = 0; await press(page, /^Send$/);
  assert.deepEqual(await answerOf(waitSent), want, 'after a refusal the file goes along again');
});

const two = { requestedSchema: { properties: { part: { type: 'string', title: 'Which part?', options: [{ label: 'Cart' }, { label: 'Prices' }] }, when: { type: 'string', title: 'When?', options: [{ label: 'Today' }, { label: 'Monday' }] } }, required: ['part', 'when'] } };
const tile = (page, name) => page.locator('.yd-tile', { hasText: name }).click();

test('Needs you: with several questions, words typed before the pick go along with it', { skip }, async t => {
  const { page, waitSent } = await open(t, { state: oneAsk('question', two), hash: '/inbox' });
  await asks(page, 'Which part?'); await type(page, 'but not before noon'); await tile(page, 'Cart');
  await asks(page, 'When?'); await settle(page); await tile(page, 'Today'); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { part: 'Cart', when: 'Today', feedback: 'Which part?: but not before noon' } });
});

test('Needs you: a file from an earlier question goes along after Later, a reload, a refusal and with Skip', { skip }, async t => {
  let refuse = true;
  const state = oneAsk('question', two); state.interactions.push({ ...state.interactions[0], id: 'z2', title: 'Another one', createdAt: at(1), request: { requestedSchema: { properties: { name: { type: 'string' } }, required: ['name'] } } });
  const { page, sent, waitSent } = await open(t, { state, hash: '/inbox', routes: { ...uploads, 'POST /interactions/z1/answer': route => refuse ? route.fulfill({ status: 409, json: { error: 'Try again.' } }) : route.fulfill({ json: {} }) } });
  const front = async text => { if (!await page.locator('.yd-say', { hasText: text }).count()) { await page.getByRole('button', { name: /^\d+ in line$/ }).click(); await settle(page); await page.locator('.yd-all button', { hasText: 'The ask' }).click(); await asks(page, text); } await settle(page); };
  await front('Which part?'); await attach(page); await tile(page, 'Cart'); await asks(page, 'When?'); await settle(page);
  await press(page, /^Later$/); await asks(page, 'Another one'); await settle(page); await page.reload(); await page.locator('.yd-say').waitFor(); await settle(page);
  await front('When?'); await tile(page, 'Today');
  const want = { action: 'accept', content: { part: 'Cart', when: 'Today', files: ['D:/up/shot.txt'] } };
  assert.deepEqual(await answerOf(waitSent), want);
  await page.getByText('Try again.').first().waitFor(); await front('When?');
  assert.equal(await page.locator('.yd-on .attach').count(), 0, 'the file stays with its own question');
  sent.length = 0; await tile(page, 'Today');
  assert.deepEqual(await answerOf(waitSent), want, 'the file goes along once, not twice');
  await page.waitForTimeout(700); await front('When?'); await settle(page);
  await press(page, /^Back$/); await asks(page, 'Which part?'); await settle(page); await page.locator('.yd-on .attach .nm', { hasText: 'shot.txt' }).waitFor();
  refuse = false; sent.length = 0; await press(page, /^Skip$/);
  assert.deepEqual(await answerOf(waitSent), { action: 'decline', content: { files: ['D:/up/shot.txt'] } });
});

test('Needs you: a file taken out of its question again does not go along', { skip }, async t => {
  const { page, waitSent } = await open(t, { state: oneAsk('question', two), hash: '/inbox', routes: uploads });
  await asks(page, 'Which part?'); await attach(page); await tile(page, 'Cart'); await asks(page, 'When?'); await settle(page);
  await press(page, /^Back$/); await asks(page, 'Which part?'); await settle(page);
  await page.locator('.yd-on .attach button').click(); await tile(page, 'Prices'); await asks(page, 'When?'); await settle(page);
  await tile(page, 'Today'); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { part: 'Prices', when: 'Today' } });
});

test('Needs you: a file taken out stays out, in the chat card and after Later', { skip }, async t => {
  const other = { id: 'z2', runId: 'r1', kind: 'question', state: 'pending', title: 'Another ask?', createdAt: at(9), request: {} };
  const both = () => { const state = oneAsk('question', two); state.interactions.push(other); return state; };
  const takeOut = async page => {
    await asks(page, 'Which part?'); await attach(page); await tile(page, 'Cart'); await asks(page, 'When?'); await settle(page);
    await press(page, /^Back$/); await asks(page, 'Which part?'); await settle(page); await page.locator('.yd-on .attach button').click();
  };
  const first = await open(t, { state: both(), hash: '/inbox', routes: uploads });
  await takeOut(first.page); await press(first.page, /^Later$/); await asks(first.page, 'Another ask?'); await settle(first.page);
  await press(first.page, /^Later$/); await asks(first.page, 'Which part?'); await settle(first.page);
  assert.equal(await first.page.locator('.yd-on .attach').count(), 0, 'it does not come back in the box');
  await first.page.evaluate(() => { location.hash = '#/run/r1'; });
  const card = first.page.locator('.qcard', { hasText: 'Which part?' }); await card.waitFor({ timeout: 20000 });
  await card.locator('.qnext').click(); await card.locator('.sugg-chip', { hasText: 'Today' }).click(); await card.locator('.qsend').click();
  assert.deepEqual(await answerOf(first.waitSent), { action: 'accept', content: { part: 'Cart', when: 'Today' } });
});

test('Needs you: a refused answer whose file is taken out in the chat goes out without it', { skip }, async t => {
  let refuse = true; const seen = [];
  const { page } = await open(t, { state: oneAsk('question', { requestedSchema: { properties: { count: { type: 'number', title: 'How many?' } }, required: ['count'] } }), hash: '/inbox', routes: { ...uploads, 'POST /interactions/z1/answer': route => { seen.push(route.request().postDataJSON()); return refuse ? route.fulfill({ status: 500, json: { error: 'Not now' } }) : route.fulfill({ json: { ok: true } }); } } });
  await asks(page, 'How many?'); await type(page, '3'); await attach(page); await press(page, /^Send$/); await page.getByText('Not now').first().waitFor(); await settle(page);
  refuse = false; await page.evaluate(() => { location.hash = '#/run/r1'; });
  const card = page.locator('.qcard', { hasText: 'How many?' }); await card.locator('.attach button').click({ timeout: 20000 }); await card.locator('.qsend').click();
  for (let tries = 0; seen.length < 2 && tries < 50; tries++) await page.waitForTimeout(100);
  assert.deepEqual(seen[0].content.files, ['D:/up/shot.txt']); assert.equal(seen[1].content.count, 3); assert.equal(seen[1].content.files, undefined);
});

test('Needs you: words and a file left on the second question go along with Skip on the first', { skip }, async t => {
  const { page, waitSent } = await open(t, { state: oneAsk('question', two), hash: '/inbox', routes: uploads });
  await asks(page, 'Which part?'); await tile(page, 'Cart'); await asks(page, 'When?'); await settle(page);
  await type(page, 'ask me in January'); await attach(page); await press(page, /^Back$/); await asks(page, 'Which part?'); await settle(page);
  await press(page, /^Skip$/);
  assert.deepEqual(await answerOf(waitSent), { action: 'decline', content: { feedback: 'When?: ask me in January', files: ['D:/up/shot.txt'] } });
});

test('Needs you: begun here and finished in the chat card, the words and the file still go along', { skip }, async t => {
  const { page, waitSent } = await open(t, { state: oneAsk('question', two), hash: '/inbox', routes: uploads });
  await asks(page, 'Which part?'); await type(page, 'but not before noon'); await attach(page); await tile(page, 'Cart'); await asks(page, 'When?');
  await page.evaluate(() => { location.hash = '#/run/r1'; });
  const box = page.locator('.qreply textarea'); await box.waitFor({ timeout: 20000 }); await box.fill('any day is fine'); await box.press('Enter');
  const data = await answerOf(waitSent);
  assert.equal(data.content.part, 'Cart'); assert.equal(data.content.feedback, 'Which part?: but not before noon\nany day is fine'); assert.deepEqual(data.content.files, ['D:/up/shot.txt']);
});

test('Needs you: the row under the answers has the same parts in the same order for every kind of question', { skip }, async t => {
  const note = { field: 'q1', key: 'a', noteId: 'n1', kind: 'merge', name: 'Time', text: 'x', full: 'x', choices: ['In the evening.', 'In the morning.'], differ: [['In the evening.'], ['In the morning.']] };
  const ask = (id, kind, title, request, more = {}) => ({ id, runId: 'r1', kind, state: 'pending', title, createdAt: at(1), request, ...more });
  const { page } = await open(t, { state: desk({ interactions: [
    ask('k1', 'approval', 'Approve this?', { command: 'npm test' }), ask('k2', 'question', 'Several?', two), ask('k3', 'question', 'One pick?', { requestedSchema: { properties: { day: { type: 'string', options: [{ label: 'Today' }, { label: 'Monday' }] } }, required: ['day'] } }),
    ask('k4', 'review', 'Is this OK? Cart', { pictures: [] }), ask('k5', 'question', 'Is this right?', { requestedSchema: { properties: { q1: { type: 'string' } } } }, { memoryCheck: { items: [note] } }),
  ] }), hash: '/inbox' });
  const rows = { k1: ['box', 'Later'], k2: ['box', 'Skip', 'Later'], k3: ['box', 'Skip', 'Later'], k4: ['box', 'Later'], k5: ['box', 'Skip', 'Later'] };
  await page.locator('.yd-say').waitFor({ timeout: 20000 });
  for (const [id, want] of Object.entries(rows)) {
    await settle(page); await page.getByRole('button', { name: /^\d+ in line$/ }).click(); await page.locator(`[data-ny-pick=${id}]`).click(); await settle(page);
    assert.deepEqual(await page.locator('.yd-row > *').evaluateAll(nodes => nodes.map(node => node.matches('.yd-write') ? 'box' : node.innerText)), want, id);
  }
});

test('Needs you: a changed stretch stays on one line when it fits its tile', { skip }, async t => {
  const sides = ['Ask me things in the evening, after 8 PM.', 'Ask me things in the morning, before 10 AM.'], state = oneAsk('question', { requestedSchema: { properties: { q1: { type: 'string' } } } });
  state.interactions[0].memoryCheck = { items: [{ field: 'q1', key: 'a', noteId: 'n1', kind: 'merge', name: 'Time', text: 'x', full: 'x', choices: sides, differ: sides.map(side => [side]), from: ['Work PC', 'Home PC'] }] };
  const { page } = await open(t, { state, hash: '/inbox' });
  await asks(page, 'Which one is right?');
  for (const width of [1440, 1280, 390]) {
    await page.setViewportSize({ width, height: 844 }); await settle(page);
    assert.deepEqual(await page.locator('.yd-tile mark').evaluateAll(nodes => nodes.map(node => Math.round(node.clientHeight / parseFloat(getComputedStyle(node).lineHeight)))), [1, 1], `${width}`);
    const tile = await page.locator('.yd-tile').last().boundingBox(), row = await page.locator('.yd-row').boundingBox(); assert.ok(tile.y + tile.height <= row.y, `${width}: the answers end above the row`);
  }
});

test('Needs you: a picture opens full size inside the app, and number keys answer nothing meanwhile', { skip }, async t => {
  const picture = title => ({ type: 'image/svg+xml', url: `/favicon.svg?${title}`, title });
  const { page, sent } = await open(t, { state: oneAsk('review', { pictures: [picture('Before'), picture('After')] }), hash: '/inbox' });
  await page.locator('.yd-compare').waitFor({ timeout: 20000 }); await settle(page);
  await page.getByRole('button', { name: 'Full size' }).click();
  const viewer = page.locator('#img-viewer[open]'); await viewer.waitFor();
  const { width, height } = await viewer.boundingBox(); assert.ok(width > 1100 && height > 700, `${width}x${height}`);
  await page.keyboard.press('1'); await quietly(page, sent);
  await page.keyboard.press('Escape'); await viewer.waitFor({ state: 'detached' }).catch(() => {}); assert.equal(await page.locator('#img-viewer[open]').count(), 0);
  assert.equal(await page.locator('.yd-compare').count(), 1, 'and the question is still there');
});

test('Needs you: the bar at the top stays away on the page and shows the number of the page everywhere else', { skip }, async t => {
  const ask = (id, runId, minutes) => ({ id, runId, kind: 'approval', state: 'pending', title: `Ask ${id}?`, createdAt: at(minutes), request: {} });
  const state = desk({ runs: [{ id: 'r1', specialistId: 'a1', state: 'idle' }, { id: 'r2', specialistId: 'a2', state: 'idle' }], interactions: [ask('q1', 'r1', 9), ask('q2', 'r2', 1)],
    phones: { pending: [{ id: 'p1', name: 'Pixel 10', code: '654321', createdAt: at(5) }] }, telegramInbox: [{ id: 'g1', agentId: 'a1', agent: 'Builder', text: 'Hello there', at: at(3), runId: 'r1' }] });
  const { page } = await open(t, { state }), bar = page.locator('#island'), go = hash => page.evaluate(to => { location.hash = to; }, hash);
  const side = () => page.locator('.place[aria-label*="Needs you"], .place[title*="Needs you"]').locator('b').first().innerText();
  await bar.locator('.isl-count').waitFor({ timeout: 20000 }); assert.deepEqual([await bar.locator('.isl-count').innerText(), await side()], ['4', '4']);
  for (const [width, height] of [[1280, 820], [844, 390], [390, 844]]) {
    await page.setViewportSize({ width, height }); await go('#/inbox'); await page.locator('.yd-say').waitFor({ timeout: 20000 }); await settle(page);
    assert.equal(await bar.isVisible(), false, `${width}x${height}`); assert.equal(await page.locator('.yd-count > button').innerText(), '4 in line');
    // On a phone the bar is a thin line without words.
    await go('#/tasks'); await bar.waitFor(); await bar.locator('.isl-count').waitFor({ state: width < 760 ? 'attached' : 'visible' }); assert.equal(await bar.locator('.isl-count').textContent(), '4');
  }
  await page.setViewportSize({ width: 1280, height: 820 }); await bar.hover(); await bar.locator('.isl-step').waitFor(); assert.equal(await bar.locator('.isl-step').innerText(), '4 in line', 'opened too');
  state.telegramInbox = []; state.phones = { pending: [] }; await page.mouse.move(600, 600); await page.reload(); await bar.locator('.isl-count').waitFor({ timeout: 20000 });
  assert.equal(await bar.locator('.isl-count').innerText(), '2'); await bar.hover(); await bar.locator('.isl-step').waitFor(); assert.equal(await bar.locator('.isl-step').innerText(), '1 of 2');
});

test('Needs you: in a short window Yes, No and Later are in view, with and without Undo', { skip }, async t => {
  const when = { type: 'string', title: 'When?', options: [{ label: 'Today' }, { label: 'Monday' }] }, many = { type: 'number', title: 'How many?' };
  const ask = (id, minutes, request, more = {}) => ({ id, runId: 'r1', kind: 'approval', state: 'pending', title: `Ask ${id}?\n\nAll 312 checks passed.`, createdAt: at(minutes), request, ...more });
  const state = desk({ interactions: [ask('plain', 1, {}), ask('command', 2, { command: 'npm run deploy '.repeat(20) }), ask('number', 3, { requestedSchema: { properties: { many }, required: ['many'] } }), ask('choice', 4, { requestedSchema: { properties: { when }, required: ['when'] } }),
    ask('steps', 5, { requestedSchema: { properties: { many, when }, required: [] } }), ask('piece', 6, { pictures: [] }, { kind: 'review' }), ask('last', 9, {})] });
  const { page } = await open(t, { state, hash: '/inbox' }), pick = async id => { await page.locator('.yd-count > button').click(); await page.locator(`[data-ny-pick=${id}]`).click(); await settle(page); };
  for (const lang of Object.keys(LANGS)) {
    await page.setViewportSize({ width: 390, height: 844 }); await speak(page, lang);
    for (const id of ['plain', 'command', 'number', 'choice', 'steps', 'piece']) for (const undo of [false, true]) {
      await page.setViewportSize({ width: 390, height: 844 });
      if (undo) { await pick('last'); await page.locator('.yd-tile').nth(1).click(); await page.locator('.yd-undo button').waitFor(); await settle(page); }
      await pick(id); if (id === 'steps' && !await page.locator('.yd-lead').count()) { await page.locator('.yd-row > .btn.primary').click(); await page.locator('.yd-lead').waitFor(); await settle(page); }
      for (const [width, height] of [[390, 420], [390, 330], [844, 390]]) {
        await page.setViewportSize({ width, height }); await page.waitForTimeout(100);
        // Every answer button of the row, and the two answers of a question that has them as tiles: whole, and with nothing lying over them.
        const lost = await page.evaluate(tiles => [...document.querySelectorAll(`.yd-row .btn, .yd-row .yd-quiet${tiles ? ', .yd-tile' : ''}`)].filter(node => {
          const box = node.getBoundingClientRect(), on = (x, y) => node.contains(document.elementFromPoint(x, y)), middle = (box.left + box.right) / 2;
          return box.top < 0 || box.bottom > innerHeight || !on(middle, box.top + 3) || !on(middle, box.bottom - 3);
        }).map(node => node.innerText), ['plain', 'command', 'piece'].includes(id));
        assert.deepEqual(lost, [], `${lang} ${id} ${width}x${height}${undo ? ' with Undo' : ''}`);
      }
    }
    await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('rex-desk-ask:')) localStorage.removeItem(key); });
  }
});

test('The question card in the chat: a yes never goes without its choice', { skip }, async t => {
  const when = { type: 'string', title: 'When?', options: [{ label: 'Today' }, { label: 'Monday' }] }, sure = { type: 'boolean', title: 'Tell the team?' };
  for (const [button, always] of [['Approve once', {}], ['Always allow for this run', { always: true }]]) {
    const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', { allowAlways: true, requestedSchema: { properties: { when, sure }, required: [] } }), hash: '/run/r1' });
    const card = page.locator('.qcard', { hasText: 'When?' }), yes = card.getByRole('button', { name: button }); await yes.waitFor({ timeout: 20000 });
    await yes.click(); await page.waitForTimeout(400); assert.equal(sent.some(call => /answer$/.test(call.path)), false, `${button}: nothing picked`); await page.getByText('Answer this one first.').first().waitFor({ timeout: 3000 });
    await card.locator('.sugg-chip', { hasText: 'Today' }).click(); await yes.click(); await page.waitForTimeout(400); assert.equal(sent.some(call => /answer$/.test(call.path)), false, `${button}: one of two picked`);
    await card.locator('.seg button').last().click(); await yes.click();
    assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { when: 'Today', sure: false, ...always } });
  }
});

test('Needs you: the small text is easy to read in dark and light', { skip }, async t => {
  const { page } = await open(t, { state: oneAsk('approval', { command: 'npm run deploy' }), hash: '/inbox' });
  await asks(page, 'The ask');
  for (const theme of ['dark', 'light']) {
    await page.evaluate(name => { document.documentElement.dataset.theme = name; }, theme); await settle(page);
    const found = await page.evaluate(() => {
      const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
      const paint = (...colours) => { pen.clearRect(0, 0, 1, 1); for (const colour of colours) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const light = rgb => { const [r, g, b] = rgb.map(part => { const c = part / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
      const ratio = (node, on, pseudo) => { const back = getComputedStyle(on).backgroundColor, a = light(paint(back, getComputedStyle(node, pseudo).color)), b = light(paint(back)); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
      const pick = selector => document.querySelector(selector);
      return { yes: ratio(pick('.yd-tile.yes small'), pick('.yd-tile.yes')), no: ratio(pick('.yd-tile:not(.yes) small'), pick('.yd-tile:not(.yes)')), box: ratio(pick('.yd-on textarea'), pick('.yd-on .box2'), '::placeholder') };
    });
    for (const [name, value] of Object.entries(found)) assert.ok(value >= 4.5, `${theme} ${name}: ${value.toFixed(2)}`);
  }
});

test('Needs you: the warning lies above the answers, on a computer and at phone size', { skip }, async t => {
  const { page } = await open(t, { state: oneAsk('approval', { command: 'npm run deploy', allowAlways: true }), hash: '/inbox' });
  for (const [width, height] of [[1280, 820], [390, 844], [390, 420]]) {
    await page.setViewportSize({ width, height }); await asks(page, 'The ask'); await type(page, 'only on staging'); await settle(page);
    await press(page, /Yes, go ahead/); await page.locator('.yd-warn').waitFor(); await page.waitForTimeout(300);
    const box = selector => page.locator(selector).evaluateAll(nodes => nodes.map(node => { const { top, bottom } = node.getBoundingClientRect(); return { top, bottom }; }));
    const [warning] = await box('.yd-warn'), [say] = await box('.yd-say h2'), [answers] = await box('.yd-on');
    assert.ok(warning.bottom <= answers.top + 1, `${width}x${height}: above the answers, which scroll in a short window`);
    assert.ok(warning.top >= say.bottom - 1, `${width}x${height}: below the question`);
    await type(page, ''); await page.locator('.yd-warn').waitFor({ state: 'detached', timeout: 3000 });
  }
});

test('Needs you: a yes stops while words are in the box, and a No takes them along', { skip }, async t => {
  const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', { command: 'npm run deploy', allowAlways: true }), hash: '/inbox' });
  await asks(page, 'The ask'); await type(page, 'only on staging');
  for (const name of [/Yes, go ahead/, /Always allow/]) { await press(page, name); await page.getByText('If you say yes, it starts right away').first().waitFor(); await quietly(page, sent); }
  assert.equal(await page.locator('.yd-on .composer textarea').inputValue(), 'only on staging');
  await press(page, /No, not now/); await page.locator('.yd-undo button').click(); await asks(page, 'The ask'); await settle(page);
  assert.equal(await page.locator('.yd-on .composer textarea').inputValue(), 'only on staging', 'Undo puts them back');
  await press(page, /No, not now/); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'decline', content: { feedback: 'only on staging' } });
});

test('Needs you: an approval with fields stops too, and one that asks for words is approved with them', { skip }, async t => {
  const request = { requestedSchema: { properties: { branch: { type: 'string', title: 'Which branch?', enum: ['dev', 'master'] }, version: { type: 'string', title: 'Which version?' } }, required: ['branch', 'version'] } };
  const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', request), hash: '/inbox' });
  await asks(page, 'The ask'); await page.locator('.yd-label', { hasText: 'Which branch?' }).waitFor(); await type(page, 'only on staging');
  await page.locator('.yd-tile', { hasText: 'dev' }).click(); await page.getByText('If you say yes, it starts right away').first().waitFor(); await quietly(page, sent);
  await type(page, ''); await press(page, /^Next$/); await page.locator('.yd-label', { hasText: 'Which version?' }).waitFor(); await settle(page);
  assert.equal(await page.locator('.yd-say h2').innerText(), 'The ask', 'the big question stays the approval itself');
  assert.equal(await page.locator('.yd-on [data-action=send]').count(), 0, 'no arrow: Yes sends the words');
  await press(page, /Yes, go ahead/); await page.getByText('Answer this one first.').first().waitFor(); await quietly(page, sent);
  await write(page, '1.2.0'); await page.getByText('Press Yes, go ahead').first().waitFor(); await quietly(page, sent);
  assert.equal(await page.locator('.yd-on .composer textarea').inputValue(), '1.2.0', 'Enter says nothing yet and keeps the words');
  await press(page, /Yes, go ahead/); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { branch: 'dev', version: '1.2.0' } });
});

test('Needs you: a no typed where an approval asks for words goes out as a no', { skip }, async t => {
  const request = { requestedSchema: { properties: { version: { type: 'string', title: 'Which version?' } }, required: ['version'] } };
  const { page, waitSent } = await open(t, { state: oneAsk('approval', request), hash: '/inbox' });
  await asks(page, 'The ask'); await type(page, 'No, do not release'); await press(page, /No, not now/); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'decline', content: { feedback: 'No, do not release' } });
});

test('Needs you: OK does not leave typed words behind, a failed OK all says why, and Later keeps a file', { skip }, async t => {
  const piece = (id, minutes, title) => ({ id, runId: 'r1', kind: 'review', state: 'pending', parked: true, createdAt: at(minutes), title: `Is this OK? ${title}`, request: { pictures: [] } });
  const { page, sent, waitSent } = await open(t, { state: desk({ interactions: [piece('pa', 1, 'Cart'), piece('pb', 2, 'Login')] }), hash: '/inbox', routes: { ...uploads, 'POST /interactions/ok-all': route => route.fulfill({ status: 409, json: { error: 'Nothing is waiting any more.' } }) } });
  await asks(page, 'Cart'); await type(page, 'Bigger');
  for (const name of [/Looks good/, /OK all 2/]) { await press(page, name); await page.getByText('Nothing was sent: your words').first().waitFor(); await quietly(page, sent); }
  await type(page, ''); await attach(page); await press(page, /^Later$/); await asks(page, 'Login'); await settle(page);
  assert.equal(await page.locator('.yd-on .attach').count(), 0);
  await press(page, /^Later$/); await asks(page, 'Cart'); await page.locator('.yd-on .attach .nm', { hasText: 'shot.txt' }).waitFor(); await settle(page);
  await page.locator('.yd-on .attach button').click();
  await press(page, /OK all 2/); await press(page, /Yes, all 2/); await waitSent('POST', /ok-all$/);
  await page.getByText('Nothing is waiting any more.').first().waitFor();
});

test('Needs you: Undo stands right above the answers, covers none of them, and is easy to press', { skip }, async t => {
  const ask = (id, minutes) => ({ id, runId: 'r1', kind: 'approval', state: 'pending', title: `Ask ${id}?`, createdAt: at(minutes), request: { command: 'npm test' } });
  const { page } = await open(t, { state: desk({ interactions: [ask('q1', 1), ask('q2', 2)] }), hash: '/inbox' });
  for (const [width, height] of [[1280, 820], [390, 844], [390, 420]]) {
    await page.setViewportSize({ width, height }); await asks(page, 'Ask q1?'); await settle(page);
    await press(page, /No, not now/); await asks(page, 'Ask q2?'); await settle(page);
    const box = selector => page.locator(selector).evaluateAll(nodes => nodes.map(node => { const { top, bottom, left, right, height } = node.getBoundingClientRect(); return { top, bottom, left, right, height }; }));
    const [undo] = await box('.yd-undo'), [button] = await box('.yd-undo button'), [say] = await box('.yd-say h2'), first = Math.min(...(await box('.yd-tile, .yd-cmd')).map(tile => tile.top));
    assert.ok(undo.bottom <= first + 1 && first - undo.bottom < 40, `${width}x${height}: right above the answers`);
    assert.ok(undo.top >= say.bottom - 1 && undo.left >= 0 && undo.right <= width && button.height >= 36, `${width}x${height}: ${JSON.stringify({ undo, button })}`);
    await page.locator('.yd-undo button').click(); await asks(page, 'Ask q1?');
  }
});

test('Needs you at phone size in Korean: no word breaks in the middle, No fits on one line, and marked words stay together', { skip }, async t => {
  const note = { field: 'q1', key: 'k', noteId: 'n', kind: 'merge', name: 'Best time to ask', text: 'x', choices: ['Ask me things in the evening, after 8 PM.', 'Ask me things in the morning, before 10 AM.'] };
  const row = (id, minutes, more) => ({ id, runId: 'r1', kind: 'approval', state: 'pending', createdAt: at(minutes), request: {}, ...more });
  const { page } = await open(t, { hash: '/inbox', state: desk({ interactions: [row('q1', 1, { title: 'Publish?', request: { command: 'npm run deploy' } }), row('q2', 2, { kind: 'question', title: 'Is this right?', memoryCheck: { items: [note] }, request: { requestedSchema: { properties: { q1: { type: 'string' } } } } })],
    phones: { pending: [{ id: 'p', name: 'Pixel 10', code: '654321', createdAt: at(3) }] }, mcpExpired: [{ id: 'm', name: 'slack', label: 'Slack', at: at(4) }] }) });
  await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => localStorage.setItem('rex-lang', 'ko')); await page.reload(); await page.locator('.yd-tile').first().waitFor({ timeout: 20000 });
  const front = async text => { await page.locator('.yd-count > button').click(); await page.locator('.yd-all button', { hasText: text }).click(); await settle(page); await settle(page); };
  // Every place where a line ends inside a word: two letters with no space between them on different lines.
  const broken = selector => page.locator(selector).evaluateAll(nodes => nodes.flatMap(node => {
    const out = [], walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), range = document.createRange(); let text;
    const top = at => { range.setStart(text, at); range.setEnd(text, at + 1); return range.getBoundingClientRect().top; };
    while ((text = walk.nextNode())) for (let at = 1; at < text.data.length; at++) if (/[\p{L}\p{N}]/u.test(text.data[at - 1]) && /[\p{L}\p{N}]/u.test(text.data[at]) && Math.abs(top(at) - top(at - 1)) > 4) out.push(text.data.slice(Math.max(0, at - 6), at + 6));
    return out;
  }));
  const lines = selector => page.locator(selector).evaluateAll(nodes => nodes.map(node => { const range = document.createRange(); range.selectNodeContents(node); return new Set([...range.getClientRects()].map(box => Math.round(box.top / 8))).size; }));
  await front('Publish?');
  assert.deepEqual(await lines('.yd-tile b'), [1, 1], 'Yes and No on one line each');
  await page.locator('.yd-on .composer textarea').fill('x'); await page.locator('.yd-tile').first().click(); await page.locator('.yd-warn').waitFor();
  assert.deepEqual(await broken('.yd-warn'), []); await page.locator('.yd-on .composer textarea').fill('');
  for (const text of ['Pixel 10', 'Slack']) { await front(text); assert.deepEqual(await broken('.yd-say, .yd-tile'), [], text); assert.doesNotMatch(await page.locator('.yd-say').innerText(), /\([가-힣]\)/, 'no particle left open'); }
  assert.ok((await page.locator('.yd-tile').boundingBox()).height < 130, 'the one answer has the height of an answer');
  await page.locator('.yd-count > button').click(); await page.locator('[data-ny-pick=q2]').click(); await settle(page); await settle(page);
  assert.deepEqual(await lines('.yd-tile mark'), [1, 1]);
  assert.ok(await page.locator('.yd-row').evaluate(node => node.getBoundingClientRect().bottom <= innerHeight), 'Skip and Later are in view');
});

const LANGS = {
  en: { next: 'Next', first: 'Answer this one first.', warn: 'If you say yes, it starts right away, without your words.', send: 'Send the words, do not start yet', sent: 'No, sent to Builder chat.' },
  km: { next: 'បន្ទាប់', warn: 'ចុច «បាទ/ចាស» វាចាប់ផ្ដើមភ្លាម ដោយគ្មានពាក្យរបស់អ្នក។', send: 'ផ្ញើពាក្យ តែកុំទាន់ចាប់ផ្ដើម', sent: 'ទេ បានផ្ញើទៅ Builder chat។' },
  ko: { next: '다음', warn: '승인하면 쓴 내용 없이 바로 시작돼요.', send: '시작하지 않고 쓴 내용만 보내기', sent: '아니요, Builder chat에게 보냄.' },
};
const SIZES = [[1280, 820], [390, 844], [390, 420]];
const speak = async (page, lang) => { await page.evaluate(code => localStorage.setItem('rex-lang', code), lang); await page.reload(); await page.locator('.yd-on').waitFor({ timeout: 20000 }); await settle(page); };
const place = (page, selector) => page.locator(selector).first().evaluate(node => { const { top, bottom, left, right, height } = node.getBoundingClientRect(); return { top, bottom, left, right, height }; });

test('Needs you: words typed on an early step of an approval have a Next button, on a computer and at phone size, in every language', { skip }, async t => {
  const request = { requestedSchema: { properties: { version: { type: 'string', title: 'Which version?' }, where: { type: 'string', title: 'Where?', options: [{ label: 'Site' }, { label: 'Shop' }] } }, required: ['version', 'where'] } };
  const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', request), hash: '/inbox' });
  for (const [lang, words] of Object.entries(LANGS)) for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await page.evaluate(() => localStorage.removeItem('rex-desk-ask:z1')); await speak(page, lang);
    const next = page.locator('.yd-row > .btn.primary');
    await page.locator('.yd-label', { hasText: 'Which version?' }).waitFor(); await type(page, '1.2.0');
    assert.equal(await next.innerText({ timeout: 3000 }), words.next, `${lang} ${width}x${height}`);
    await next.click(); await page.locator('.yd-label', { hasText: 'Where?' }).waitFor(); await quietly(page, sent);
  }
  await page.evaluate(() => localStorage.removeItem('rex-desk-ask:z1')); await speak(page, 'en');
  await press(page, /^Next$/); await page.getByText(LANGS.en.first).first().waitFor(); assert.equal(await page.locator('.yd-label').innerText(), 'Which version?', 'an empty box stays here');
  await type(page, '1.2.0'); await settle(page); await press(page, /^Next$/); await page.locator('.yd-label', { hasText: 'Where?' }).waitFor(); await settle(page);
  await tile(page, 'Site'); await press(page, /Yes, go ahead/); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { version: '1.2.0', where: 'Site' } });
});

test('Needs you: a yes with words in the box says that it takes none, and one button sends them as a no', { skip }, async t => {
  const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', { command: 'npm run deploy' }), hash: '/inbox' });
  const warning = page.locator('.yd-warn'), way = warning.locator('button');
  for (const [lang, words] of Object.entries(LANGS)) for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await speak(page, lang); await type(page, 'only on staging');
    // The second half of a double press lands where the button comes up.
    await page.locator('.yd-tile').first().click(); await warning.waitFor(); await way.click({ timeout: 3000, force: true }); await quietly(page, sent);
    assert.equal(await warning.locator('p').innerText(), words.warn); assert.equal(await way.innerText(), words.send);
    const line = await place(page, '.yd-warn p'), button = await place(page, '.yd-warn button'), box = await place(page, '.yd-warn'), on = await place(page, '.yd-on'), say = await place(page, '.yd-say h2');
    assert.ok(button.top >= line.bottom && button.height >= (width < 700 ? 43.9 : 36) && box.left >= 0 && box.right <= width && box.bottom <= on.top + 1 && box.top >= say.bottom - 1, `${lang} ${width}x${height}: ${JSON.stringify({ line, button, box, on, say })}`);
    await type(page, 'only on'); await warning.waitFor({ state: 'detached', timeout: 3000 }); await type(page, '');
  }
  await speak(page, 'en'); await type(page, 'only on staging'); await page.locator('.yd-tile').first().click(); await settle(page);
  await page.waitForTimeout(6500); await way.click(); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'decline', content: { feedback: 'only on staging' } });
});

test('Needs you: the warning on a step of an approval sends the words and the files as a no too', { skip }, async t => {
  const { page, waitSent } = await open(t, { state: oneAsk('approval', two), hash: '/inbox', routes: uploads });
  await asks(page, 'The ask'); await attach(page); await type(page, 'only on staging'); await tile(page, 'Cart');
  await page.locator('.yd-warn button').waitFor(); await settle(page); await page.locator('.yd-warn button').click();
  assert.deepEqual(await answerOf(waitSent), { action: 'decline', content: { feedback: 'only on staging', files: ['D:/up/shot.txt'] } });
});

test('Needs you: the line with Undo names the question, cuts a long one, and moves no answer when it comes or goes', { skip }, async t => {
  const long = 'Publish version 2.4 of the shop to every customer in the north and the south of the country before the weekend?';
  const ask = (id, minutes, title, kind = 'approval') => ({ id, runId: 'r1', kind, state: 'pending', title, createdAt: at(minutes), request: kind === 'review' ? { pictures: [] } : { command: 'npm test' } });
  const { page } = await open(t, { state: desk({ interactions: [ask('q1', 1, long), ask('q2', 2, 'Second one?'), ask('q3', 3, 'Is this OK? New cart page', 'review')] }), hash: '/inbox' });
  for (const [lang, words] of Object.entries(LANGS)) for (const [width, height] of SIZES) {
    const where = `${lang} ${width}x${height}`, pill = page.locator('.yd-undo');
    await page.setViewportSize({ width, height }); await speak(page, lang); await asks(page, 'Publish version');
    await page.locator('.yd-tile').nth(1).click(); await asks(page, 'Second one?'); await pill.locator('button').waitFor(); await settle(page);
    assert.equal(await pill.locator('b').textContent({ timeout: 3000 }), long, where); assert.equal(await pill.locator('small').textContent(), words.sent, where);
    assert.ok(await pill.locator('b').evaluate(node => node.scrollWidth > node.clientWidth && getComputedStyle(node).textOverflow === 'ellipsis' && node.getClientRects().length === 1), `${where}: one line, cut with dots`);
    const undo = await place(page, '.yd-undo'), shown = await place(page, '.yd-tile'), say = await place(page, '.yd-say h2');
    assert.ok(undo.left >= 0 && undo.right <= width && undo.top >= say.bottom - 1 && undo.bottom <= shown.top + 1, `${where}: ${JSON.stringify({ undo, shown, say })}`);
    await pill.locator('button').waitFor({ state: 'detached', timeout: 9000 }); await page.waitForTimeout(100);
    assert.ok(Math.abs((await place(page, '.yd-tile')).top - shown.top) < 1, `${where}: the answers stay where they are`);
  }
  await speak(page, 'en'); await bring(page, 'New cart page'); await settle(page); await page.locator('.yd-tile').first().click();
  assert.equal(await page.locator('.yd-undo b').textContent(), 'New cart page');
});

const PHONES = [[390, 844], [390, 420]];
test('Needs you on a phone: typed words and numbers go on by touch', { skip }, async t => {
  const version = { type: 'string', title: 'Which version?' }, many = { type: 'number', title: 'How many?' }, where = { type: 'string', title: 'Where?', options: [{ label: 'Site' }, { label: 'Shop' }] };
  for (const [properties, first] of [[{ version, many }, 'Which version?'], [{ many, where }, 'How many?']]) {
    const { page, sent, waitSent } = await open(t, { touch: true, state: oneAsk('approval', { requestedSchema: { properties, required: Object.keys(properties) } }), hash: '/inbox' });
    const label = text => page.locator('.yd-label', { hasText: text }).waitFor(), main = page.locator('.yd-row .btn.primary');
    for (const [width, height] of PHONES) {
      await page.setViewportSize({ width, height }); await page.evaluate(() => localStorage.removeItem('rex-desk-ask:z1')); await speak(page, 'en');
      await label(first); await type(page, '12'); await main.tap({ timeout: 3000 }); await label(properties.where ? 'Where?' : 'How many?'); await quietly(page, sent);
    }
    if (properties.where) await page.locator('.yd-tile', { hasText: 'Shop' }).tap(); else await type(page, '3');
    await settle(page); await main.tap(); await sendNow(page);
    assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: properties.where ? { many: 12, where: 'Shop' } : { version: '12', many: 3 } });
  }
});

test('Needs you on a phone: Enter on words where the last step needs a number says so at once', { skip }, async t => {
  const { page, sent } = await open(t, { touch: true, state: oneAsk('approval', { requestedSchema: { properties: { many: { type: 'number', title: 'How many?' } }, required: ['many'] } }), hash: '/inbox' });
  for (const [width, height] of PHONES) {
    await page.setViewportSize({ width, height }); await speak(page, 'en');
    for (const [words, told] of [['three', 'Type a number here.'], ['3', 'Press Yes, go ahead to send this with your yes.']]) {
      await write(page, words); await page.locator('.yd-warn').waitFor(); assert.equal(await page.locator('.yd-warn').innerText(), told, `${width}x${height}`);
      assert.equal(await page.locator('.yd-on .composer textarea').inputValue(), words); await quietly(page, sent);
    }
  }
});

test('Needs you on a phone: no answer moves while Undo comes and goes, and it lies over none of them', { skip }, async t => {
  const ask = (id, minutes) => ({ id, runId: 'r1', kind: 'approval', state: 'pending', title: `Ask ${id}?`, createdAt: at(minutes), request: { command: 'npm test', allowAlways: true } });
  const { page } = await open(t, { touch: true, state: desk({ interactions: [ask('q1', 1), ask('q2', 2), ask('q3', 3)] }), hash: '/inbox' });
  for (const [width, height] of [...PHONES, [390, 560], [390, 330], [844, 390]]) {
    await page.setViewportSize({ width, height }); await speak(page, 'en'); await asks(page, 'Ask q1?');
    // Every frame from the next question on: where its answers are, and whether Undo touches what the person can see of one.
    await page.evaluate(() => {
      const seen = window.seen = { tops: [], over: 0, shown: 0, gone: false };
      const look = () => {
        if (document.querySelector('.yd-say h2')?.textContent === 'Ask q2?') {
          const undo = document.querySelector('.yd-undo button') && document.querySelector('.yd-undo').getBoundingClientRect(), desk = document.querySelector('.yd-on').getBoundingClientRect();
          const tiles = [...document.querySelectorAll('.yd-on .yd-tile')].map(node => node.getBoundingClientRect()), tops = tiles.map(box => Math.round(box.top)).join();
          if (undo) seen.shown++; else if (seen.shown) seen.gone = true;
          if (!seen.tops.includes(tops)) seen.tops.push(tops);
          if (undo && tiles.some(box => Math.max(box.top, desk.top) < undo.bottom - 1 && Math.min(box.bottom, desk.bottom) > undo.top && box.left < undo.right && box.right > undo.left)) seen.over++;
        }
        requestAnimationFrame(look);
      };
      look();
    });
    await page.locator('.yd-tile', { hasText: 'No, not now' }).tap(); await page.waitForFunction(() => window.seen.gone, null, { timeout: 15000 }); await page.waitForTimeout(200);
    const seen = await page.evaluate(() => window.seen);
    assert.ok(seen.shown > 0 && seen.tops.length === 1 && seen.over === 0, `${width}x${height}: ${JSON.stringify(seen)}`);
  }
});

test('Needs you in a short window: a tap in the moment a warning goes away answers nothing', { skip }, async t => {
  const request = { requestedSchema: { properties: { version: { type: 'string', title: 'Which version?' } }, required: ['version'] } };
  const { page, sent, waitSent } = await open(t, { touch: true, state: oneAsk('approval', request), hash: '/inbox' });
  await page.setViewportSize({ width: 390, height: 420 }); await speak(page, 'en'); await write(page, '1.2.0'); await page.locator('.yd-warn').waitFor();
  await page.evaluate(() => { window.tapped = false; new MutationObserver((_, watch) => { if (document.querySelector('.yd-warn')) return; watch.disconnect(); window.tapped = true; document.querySelector('.yd-row .btn.primary').click(); }).observe(document.body, { childList: true, subtree: true }); });
  await page.waitForFunction(() => window.tapped, null, { timeout: 15000 }); await quietly(page, sent);
  await press(page, /Yes, go ahead/); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { version: '1.2.0' } });
});

test('Needs you: the number beside it in the sidebar and on the phone tab is the number in line', { skip }, async t => {
  const ask = (id, minutes, more = {}) => ({ id, runId: 'r1', kind: 'approval', state: 'pending', title: `Ask ${id}?`, createdAt: at(minutes), request: { command: 'npm test' }, ...more });
  const state = desk({ interactions: [ask('q1', 1), ask('q2', 2), ask('q3', 3, { heldBy: 'b1' })], wakes: [{ id: 'w1', runId: 'r1', roomId: 'room1', from: 'Checker', text: 'Wake up please', at: at(4) }],
    phones: { pending: [{ id: 'p1', name: 'Pixel 10', code: '654321', createdAt: at(5) }] }, mcpExpired: [{ id: 'm1', name: 'slack', label: 'Slack', at: at(6) }], telegramInbox: [{ id: 'g1', chatName: 'Chat', text: 'Hello there', at: at(7), runId: 'r1', agentId: 'a1' }] });
  const { page } = await open(t, { state, hash: '/inbox' });
  const numbers = () => page.evaluate(() => [...document.querySelectorAll('.place > b, .tb-badge')].filter(node => `${node.parentElement.ariaLabel} ${node.parentElement.textContent}`.includes('Needs you')).map(node => node.textContent));
  await asks(page, 'Ask q1?'); await settle(page);
  assert.equal(await page.locator('.yd-count > button').innerText(), '6 in line'); assert.deepEqual(await numbers(), ['6', '6']);
  await press(page, /No, not now/); await asks(page, 'Ask q2?'); await page.locator('.yd-undo button').waitFor();
  assert.equal(await page.locator('.yd-count > button').innerText(), '5 in line'); assert.deepEqual(await numbers(), ['5', '5'], 'without the answer that waits for Undo');
  await page.locator('.yd-undo button').click(); await asks(page, 'Ask q1?'); assert.deepEqual(await numbers(), ['6', '6']);
});

test('The pill at the top leaves out a question that Babysit is on', { skip }, async t => {
  const ask = (id, minutes, runId, more = {}) => ({ id, runId, kind: 'approval', state: 'pending', title: `Ask ${id}?`, createdAt: at(minutes), request: {}, ...more });
  const state = desk({ runs: [{ id: 'r1', specialistId: 'a1', state: 'idle' }, { id: 'r2', specialistId: 'a2', state: 'idle' }], specialists: [{ ...agents[0], runId: 'r1' }, { ...agents[1], runId: 'r2' }], interactions: [ask('q1', 9, 'r1', { heldBy: 'b1' }), ask('q2', 1, 'r2')] });
  const { page } = await open(t, { state }), pill = page.locator('#island .isl-label');
  await pill.waitFor({ timeout: 20000 }); assert.match(await pill.innerText(), /^Checker needs you/); assert.equal(await page.locator('#island .isl-count:not(.isl-one)').count(), 0, 'it counts one, not two');
  state.interactions = [state.interactions[0]]; await page.reload(); await page.locator('.tk-list').getByText('Fix the cart').waitFor({ timeout: 20000 }); await settle(page);
  assert.equal(await page.getByText('needs you', { exact: false }).locator('visible=true').filter({ hasText: 'Builder' }).count(), 0);
});

test('Needs you: the line with Undo says what was answered, for every kind of answer, and cuts only the answer', { skip }, async t => {
  const small = page => page.locator('.yd-undo small').textContent();
  const when = { requestedSchema: { properties: { when: { type: 'string', title: 'When?', options: [{ label: 'Today' }, { label: 'Monday' }] } }, required: ['when'] } }, words = { requestedSchema: { properties: { answer: { type: 'string' } } } };
  const long = 'Ask me again when the winter sale is over and every shop in the north and in the south has sent its numbers';
  const note = { field: 'q1', key: 'k', noteId: 'n', kind: 'suggestion', text: 'Likes tea' };
  const whole = page => page.locator('.yd-undo small span').evaluateAll(nodes => nodes.map(node => { const words = document.createRange(); words.selectNodeContents(node); return words.getBoundingClientRect().width <= node.getBoundingClientRect().width + .02; }));
  const cases = [
    ['question', when, page => tile(page, 'Today'), 'Today'], ['question', when, page => press(page, /^Skip$/), 'Skipped'], ['question', words, page => write(page, long), long], ['question', words, page => write(page, 'Blue.\nOr red.'), 'Blue. Or red'],
    ['approval', { command: 'x', allowAlways: true }, page => press(page, /Yes, go ahead/), 'Yes'], ['approval', { command: 'x', allowAlways: true }, page => press(page, /Always allow/), 'Always allow'],
    ['approval', { command: 'x' }, async page => { await type(page, 'only on staging'); await press(page, /No, not now/); }, 'No: only on staging'], ['approval', { command: 'x' }, page => write(page, 'only on staging'), 'No: only on staging'],
    ['approval', when, async page => { await tile(page, 'Monday'); await press(page, /Yes, go ahead/); }, 'Yes: Monday'],
    ['review', { pictures: [] }, page => press(page, /Looks good/), 'Looks good'], ['review', { pictures: [] }, page => write(page, 'Bigger'), 'Bigger'],
    ['question', { requestedSchema: { properties: { q1: { type: 'string' } } } }, page => press(page, /Yes, keep it/), 'Yes', { memoryCheck: { items: [note] } }],
  ];
  const state = desk(), { page } = await open(t, { state, hash: '/inbox' });
  for (const [index, [kind, request, act, said, more]] of cases.entries()) {
    state.interactions = [{ id: `c${index}`, runId: 'r1', kind, state: 'pending', title: 'The ask', createdAt: at(1), request, ...more }];
    await speak(page, 'en'); await act(page); await page.locator('.yd-undo button').waitFor({ timeout: 5000 }).catch(() => assert.fail(`${kind}: ${said} was not taken`));
    if (said !== long) assert.equal(await small(page), `${said}, sent to Builder chat.`, `${kind}: ${said}`);
    if (said === long) for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      const line = await small(page), [cut] = line.split('…'); assert.ok(line === `${cut}…, sent to Builder chat.` && cut.length > 3 && !/\s$/.test(cut) && long.startsWith(cut), line); assert.deepEqual(await whole(page), [true, true], `${width}x${height}`);
      const gap = await page.locator('.yd-undo small span').evaluateAll(nodes => { const [left, right] = nodes.map(node => { const words = document.createRange(); words.selectNodeContents(node); return words.getBoundingClientRect(); }); return right.left - left.right; });
      assert.ok(Math.abs(gap) < 1.5, `${width}x${height}: ${gap} px before the comma`);
      const pill = await place(page, '.yd-undo'); assert.ok(pill.left >= 0 && pill.right <= width && pill.height < 50, JSON.stringify(pill));
    }
    await page.setViewportSize({ width: 1280, height: 820 }); await page.locator('.yd-undo button').click(); await settle(page);
  }
  // A short answer is never the part that is cut: with a name like Release Agent all of it fits a phone, with a very long name the name gives way.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [title, fits] of [['Release Agent', true], ['The agent that looks after every shop', false]]) for (const lang of Object.keys(LANGS)) {
    Object.assign(state, { specialists: [], runs: [{ id: 'r1', state: 'idle', title }], interactions: [{ id: 'n1', runId: 'r1', kind: 'approval', state: 'pending', title: 'The ask', createdAt: at(1), request: { command: 'x' } }] });
    await speak(page, lang); await page.locator('.yd-tile').nth(1).click(); await page.locator('.yd-undo button').waitFor();
    assert.deepEqual(await whole(page), [true, fits], `${lang}: ${await small(page)}`); await page.locator('.yd-undo button').click(); await settle(page);
  }
});

test('Needs you: "Yes, go ahead" with nothing picked sends nothing and asks for it first', { skip }, async t => {
  const when = { type: 'string', title: 'When?', options: [{ label: 'Today' }, { label: 'Monday' }] };
  for (const required of [['when'], []]) {
    const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', { requestedSchema: { properties: { when }, required } }), hash: '/inbox' });
    await asks(page, 'The ask'); await settle(page); await press(page, /Yes, go ahead/);
    await page.locator('.yd-warn', { hasText: 'Answer this one first.' }).waitFor({ timeout: 3000 }); await quietly(page, sent);
    await tile(page, 'Today'); await press(page, /Yes, go ahead/); await sendNow(page);
    assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { when: 'Today' } });
  }
});

test('Needs you: a second tap where Next was never says yes, at every size and in every language', { skip }, async t => {
  const version = { type: 'string', title: 'Which version?' }, last = { note: { type: 'string', title: 'Anything to add?' }, parts: { type: 'string', title: 'Which parts?', multiSelect: true, options: [{ label: 'Cart' }, { label: 'Prices' }] }, many: { type: 'number', title: 'How many?' } };
  const state = desk(), { page, sent, waitSent } = await open(t, { state, hash: '/inbox' });
  for (const [name, field] of Object.entries(last)) for (const allowAlways of [false, true]) for (const lang of Object.keys(LANGS)) for (const [width, height] of [...SIZES, [1280, 540], [390, 330], [844, 390]]) {
    if (lang !== 'en' && (allowAlways || name !== 'note') || allowAlways && name !== 'note') continue;
    const where = `${name} ${allowAlways} ${lang} ${width}x${height}`, main = page.locator('.yd-row .btn.primary');
    state.interactions = [{ id: 'z1', runId: 'r1', kind: 'approval', state: 'pending', title: 'The ask', createdAt: at(2), request: { allowAlways, requestedSchema: { properties: { version, [name]: field }, required: [] } } }, { id: 'z2', runId: 'r1', kind: 'approval', state: 'pending', title: 'Other', createdAt: at(3), request: {} }];
    await page.setViewportSize({ width, height }); await page.evaluate(() => localStorage.removeItem('rex-desk-ask:z1')); await speak(page, lang);
    await page.locator('.yd-label', { hasText: 'Which version?' }).waitFor(); await main.scrollIntoViewIfNeeded();
    const next = await main.boundingBox(); await main.click(); await page.locator('.yd-label', { hasText: field.title }).waitFor();
    const under = await page.locator('.yd-row .btn.primary, .yd-lead button').evaluateAll((nodes, was) => nodes.map(node => node.getBoundingClientRect()).filter(box => box.left < was.x + was.width && box.right > was.x && box.top < was.y + was.height && box.bottom > was.y).length, next);
    assert.equal(under, 0, where);
    await settle(page); await page.mouse.click(next.x + next.width / 2, next.y + next.height / 2); await page.waitForTimeout(150);
    assert.equal(await page.locator('.yd-undo button').count(), 0, where); assert.equal(sent.some(call => /answer$/.test(call.path)), false, where);
  }
  await speak(page, 'en'); if (await page.locator('.yd-label', { hasText: 'Which version?' }).count()) await press(page, /^Next$/);
  await page.locator('.yd-label', { hasText: 'How many?' }).waitFor(); await page.waitForTimeout(1600);
  await press(page, /Yes, go ahead/); await sendNow(page); assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: {} });
});

test('Needs you: a quick second tap on a tile never lands on Yes', { skip }, async t => {
  const pick = { type: 'string', title: 'Which part?', options: [{ label: 'Cart' }, { label: 'Prices' }] };
  const { page, sent } = await open(t, { state: oneAsk('approval', { requestedSchema: { properties: { part: pick, note: { type: 'string', title: 'Anything to add?' } }, required: ['part'] } }), hash: '/inbox' });
  await asks(page, 'The ask'); await settle(page);
  // The worst case: the whole page of tiles lies where Yes comes up.
  await page.locator('.yd-tile').first().evaluate(node => { Object.assign(node.style, { position: 'fixed', inset: '0', zIndex: 99 }); }); await page.locator('.yd-tile').first().click({ position: { x: 5, y: 300 } });
  await page.locator('.yd-label', { hasText: 'Anything to add?' }).waitFor(); await settle(page); await press(page, /Yes, go ahead/); await quietly(page, sent);
});

const BOXED = {
  en: { file: ['If you say yes, it starts right away, without your file.', 'Send the file, do not start yet'], files: ['If you say yes, it starts right away, without your files.', 'Send the files, do not start yet'], both: ['If you say yes, it starts right away, without your words and files.', 'Send the words and files, do not start yet'] },
  km: { file: ['ចុច «បាទ/ចាស» វាចាប់ផ្ដើមភ្លាម ដោយគ្មានឯកសាររបស់អ្នក។', 'ផ្ញើឯកសារ តែកុំទាន់ចាប់ផ្ដើម'] },
  ko: { file: ['승인하면 첨부한 파일 없이 바로 시작돼요.', '시작하지 않고 파일만 보내기'] },
};
test('Needs you: the warning names what is in the box, goes when that changes, and never sends an empty no', { skip }, async t => {
  const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', { command: 'npm run deploy' }), hash: '/inbox', routes: uploads });
  const warning = page.locator('.yd-warn'), says = async ([line, button], where) => { await warning.waitFor({ timeout: 3000 }); assert.deepEqual([await warning.locator('p').innerText(), await warning.locator('button').innerText()], [line, button], where); };
  const gone = async () => { await warning.waitFor({ state: 'detached', timeout: 3000 }); await quietly(page, sent); }, yes = () => page.locator('.yd-tile').first().click();
  for (const lang of Object.keys(LANGS)) for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await speak(page, lang); await attach(page); await yes(); await says(BOXED[lang].file, `${lang} ${width}x${height}`);
    const box = await place(page, '.yd-warn'), on = await place(page, '.yd-on'), say = await place(page, '.yd-say h2'); assert.ok(box.left >= 0 && box.right <= width && box.bottom <= on.top + 1 && box.top >= say.bottom - 1, `${lang} ${width}x${height}: ${JSON.stringify({ box, on, say })}`);
    await page.locator('.yd-on .attach button').click(); await gone();
  }
  await page.setViewportSize({ width: 1280, height: 820 }); await speak(page, 'en');
  await attach(page); await page.locator('.yd-on input[type=file]').first().setInputFiles({ name: 'two.txt', mimeType: 'text/plain', buffer: Buffer.from('{}') }); await page.waitForFunction(() => document.querySelectorAll('.yd-on .attach').length === 2);
  await yes(); await says(BOXED.en.files); await page.locator('.yd-on .attach button').first().click(); await gone(); await yes(); await says(BOXED.en.file);
  await type(page, 'only on staging'); await gone(); await yes(); await says(BOXED.en.both); await settle(page); await warning.locator('button').click();
  assert.deepEqual(await answerOf(waitSent), { action: 'decline', content: { feedback: 'only on staging', files: ['D:/up/shot.txt'] } });
});

test('Needs you: in a low computer window every answer is whole and clear of its number', { skip }, async t => {
  const many = { requestedSchema: { properties: { answer: { type: 'string', options: [{ label: 'ចាប់ផ្ដើមលក់នៅថ្ងៃសុក្រ', description: 'អតិថិជនទាំងអស់ឃើញតម្លៃថ្មី' }, { label: 'រង់ចាំដល់ថ្ងៃច័ន្ទ', description: 'ក្រុមមានពេលពិនិត្យ' }, { label: 'Not at all' }] } } } };
  const ask = (id, minutes, title, more) => ({ id, runId: 'r1', kind: 'approval', state: 'pending', title, createdAt: at(minutes), ...more });
  const { page } = await open(t, { hash: '/inbox', state: desk({ interactions: [ask('q1', 1, 'Command?', { request: { command: 'npm run deploy '.repeat(40), allowAlways: true } }), ask('q2', 2, 'Plain?', { request: { allowAlways: true } }), ask('q3', 3, 'Pick?', { kind: 'question', request: many })] }) });
  for (const lang of Object.keys(LANGS)) for (const [width, height] of [[1280, 540], [1280, 600], [1280, 680], [1024, 540], [1280, 820]]) {
    await page.setViewportSize({ width, height }); await speak(page, lang);
    for (const id of ['q1', 'q2', 'q3']) {
      await page.locator('.yd-count > button').click(); await page.locator(`[data-ny-pick=${id}]`).click(); await settle(page);
      const wrong = await page.locator('.yd-tile').evaluateAll(nodes => nodes.flatMap(node => {
        const box = node.getBoundingClientRect(), key = node.querySelector('.yd-key').getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(node.querySelector('b'));
        const lines = [...range.getClientRects()], all = node.querySelector('small') ? [...lines, node.querySelector('small').getBoundingClientRect()] : lines;
        // Korean words stay whole: no line ends between two Korean letters.
        const text = node.querySelector('b').firstChild, top = at => { range.setStart(text, at); range.setEnd(text, at + 1); return range.getBoundingClientRect().top; };
        const split = [...text.data].some((letter, at, all) => at && /[가-힣]/.test(letter) && /[가-힣]/.test(all[at - 1]) && Math.abs(top(at) - top(at - 1)) > 4);
        return split || all.some(line => line.top < box.top + 1 || line.bottom > box.bottom + 1) || node.scrollHeight > node.clientHeight + 1 || lines.some(line => line.right > key.left && line.left < key.right && line.top < key.bottom && line.bottom > key.top) ? [node.innerText] : [];
      }));
      assert.deepEqual(wrong, [], `${lang} ${width}x${height} ${id}`);
    }
  }
});
