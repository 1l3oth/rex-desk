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

async function open(t, { state = desk(), hash = '/tasks', routes = {}, zone, now } = {}) {
  const app = await createApp({ dataDirectory: temporary('new-look-tasks'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'en-US', timezoneId: zone });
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

test('Needs you: groups, picks, approvals, quick answers, wake-ups and the chat card', { skip }, async t => {
  const state = desk({
    interactions: [
      { id: 'q1', runId: 'r1', kind: 'approval', state: 'pending', title: 'Run the tests?', createdAt: at(3), request: { command: 'npm test' } },
      { id: 'q2', runId: 'r1', kind: 'question', state: 'pending', title: 'Which colour?', createdAt: at(2), request: { requestedSchema: { properties: { colour: { type: 'string', options: [{ label: 'Blue' }, { label: 'Red' }] } } } } },
      { id: 'q3', runId: 'r1', kind: 'question', state: 'pending', title: 'Two things', createdAt: at(1), request: { questions: [{ id: 'a', question: 'First?' }, { id: 'b', question: 'Second?' }] } },
    ],
    wakes: [{ id: 'w1', runId: 'r1', roomId: 'room1', from: 'Checker', text: 'Wake up please', at: at(4) }],
  });
  const { page, waitSent } = await open(t, { state, hash: '/inbox' });
  await page.locator('.ny-list').waitFor({ timeout: 20000 });
  assert.equal(await page.locator('.ny-item').count(), 4);
  await page.locator('.ny-pane .qcard').waitFor();
  await page.getByRole('radio', { name: 'Agent' }).click();
  await page.locator('.ny-sec', { hasText: 'Builder' }).waitFor();
  await page.getByRole('radio', { name: 'Newest' }).click();
  await page.locator('.ny-item', { hasText: 'Which colour?' }).click();
  await page.locator('.ny-opts .btn', { hasText: 'Blue' }).click();
  assert.deepEqual((await waitSent('POST', /\/interactions\/q2\/answer$/)).data, { action: 'accept', content: { colour: 'Blue' } });
  await page.locator('.ny-item', { hasText: 'Run the tests?' }).click();
  await page.locator('.ny-cmd', { hasText: 'npm test' }).waitFor();
  await page.getByRole('button', { name: 'Approve' }).click();
  assert.deepEqual((await waitSent('POST', /\/interactions\/q1\/answer$/)).data, { action: 'accept', content: {} });
  await page.locator('.ny-item', { hasText: 'Wake up please' }).click();
  await page.getByRole('button', { name: 'Wake it up' }).click();
  await waitSent('POST', /\/rooms\/x\/wakes\/w1$/);
});

// A picked option must look picked and stay picked, also when its label holds a comma ("Yes, ship it").
test('Needs you: picked options show as picked, with commas in their labels, single and multi, after a reload too', { skip }, async t => {
  const state = desk({ interactions: [{ id: 'q9', runId: 'r1', kind: 'question', state: 'pending', title: 'Ship it?', createdAt: at(1), request: { questions: [
    { id: 'go', question: 'Ship now?', options: [{ label: 'Yes, ship it' }, { label: 'No, wait' }] },
    { id: 'parts', question: 'Which parts?', multiSelect: true, options: [{ label: 'Cart, checkout' }, { label: 'Prices' }, { label: 'Help, guide' }] },
  ] } }] });
  const { page, waitSent } = await open(t, { state, hash: '/inbox' });
  const chip = label => page.locator('.ny-pane .sugg-chip', { hasText: label });
  const shown = async label => chip(label).evaluate(button => button.classList.contains('on') && button.getAttribute('aria-pressed') === 'true' && button.querySelector('.num').textContent === '✓');
  await chip('Yes, ship it').waitFor({ timeout: 20000 });
  await chip('Yes, ship it').click();
  assert.ok(await shown('Yes, ship it'), 'a single pick with a comma shows as picked');
  assert.ok(!await shown('No, wait'));
  await page.locator('.ny-pane .qnext').click();
  await chip('Cart, checkout').click(); await chip('Help, guide').click(); await chip('Prices').click(); await chip('Prices').click();
  assert.ok(await shown('Cart, checkout') && await shown('Help, guide') && !await shown('Prices'), 'multi picks with commas show, and a second click unpicks');
  await chip('Help, guide').click();
  assert.ok(!await shown('Help, guide'), 'a picked label with a comma can be unpicked');
  await chip('Help, guide').click();
  await page.reload();
  await chip('Cart, checkout').waitFor({ timeout: 20000 });
  assert.ok(await shown('Cart, checkout') && await shown('Help, guide'), 'the picks stay after a reload');
  await page.locator('.ny-pane .qback').click();
  assert.ok(await shown('Yes, ship it'), 'going back shows the first pick');
  await page.locator('.ny-pane .qnext').click();
  await page.locator('.ny-pane .qsend').click();
  assert.deepEqual((await waitSent('POST', /\/interactions\/q9\/answer$/)).data, { action: 'accept', content: { go: 'Yes, ship it', parts: 'Cart, checkout, Help, guide' } });
});

test('Needs you: each shared piece has its own OK, the next piece from the same agent opens, and OK all says what it covers first', { skip }, async t => {
  const piece = (id, minutes, title) => ({ id, runId: 'r1', kind: 'review', state: 'pending', parked: true, createdAt: at(minutes), title: `Is this OK? #L1 ${title}`, request: { pictures: [{ type: 'image/png', url: '/icon.svg', title }] } });
  const state = desk({ runs: [{ id: 'r1', specialistId: 'a1', state: 'idle', title: 'Builder chat' }, { id: 'r2', specialistId: 'a2', state: 'idle', title: 'Checker chat' }],
    interactions: [{ id: 'q0', runId: 'r2', kind: 'question', state: 'pending', title: 'Checker asks', createdAt: at(0.5), request: { requestedSchema: { properties: { answer: { type: 'string' } } } } }, piece('pa', 1, 'Cart total'), piece('pb', 2, 'Login button'), piece('pc', 3, 'Menu order')] });
  const { page, sent, waitSent } = await open(t, { state, hash: '/inbox', routes: { 'POST /interactions/pa/answer': route => { state.interactions.find(item => item.id === 'pa').state = 'answered'; return route.fulfill({ json: { answered: true } }); }, 'POST /interactions/ok-all': route => route.fulfill({ json: { answered: 2 } }) } });
  await page.locator('.ny-list').waitFor({ timeout: 20000 });
  assert.match(await page.locator('.stage-head').first().innerText(), /4 waiting/, 'the count is the real number of pieces');
  const pane = page.locator('.ny-pane');
  await page.locator('.ny-item', { hasText: 'Cart total' }).click();
  await pane.getByText('Cart total').first().waitFor();
  await pane.getByRole('button', { name: 'OK', exact: true }).click();
  assert.deepEqual((await waitSent('POST', /\/interactions\/pa\/answer$/)).data, { action: 'accept', content: {} });
  await pane.locator('.ny-dq', { hasText: 'Login button' }).waitFor();
  assert.equal(await page.locator('.ny-item.on').innerText().then(text => /Login button/.test(text)), true, 'the next piece from the same agent opens, not the newest question');
  sent.length = 0;
  await pane.getByRole('button', { name: 'OK all 2', exact: true }).click();
  const box = pane.locator('.ny-okall');
  await box.waitFor();
  assert.match(await box.innerText(), /OK all 2 from Builder chat\?[\s\S]*#L1 Login button[\s\S]*#L1 Menu order/);
  assert.equal(sent.filter(call => call.method === 'POST').length, 0, 'nothing is sent before the second press');
  await box.getByRole('button', { name: 'Cancel' }).click();
  await box.waitFor({ state: 'detached' });
  await pane.getByRole('button', { name: 'OK all 2', exact: true }).click();
  await box.getByRole('button', { name: 'OK all 2', exact: true }).click();
  assert.deepEqual((await waitSent('POST', /\/interactions\/ok-all$/)).data, { ids: ['pb', 'pc'] });
  // On a phone the piece opens from the list: its What to change box keeps its one-line height, never cut to 0 while the pane was hidden.
  await page.setViewportSize({ width: 400, height: 800 });
  await page.reload(); await page.locator('.ny-list').waitFor();
  await page.locator('.ny-item.on').click();
  const area = await pane.locator('.composer textarea').evaluate(area => ({ height: area.clientHeight, needs: area.scrollHeight }));
  assert.ok(area.height > 0 && area.height >= area.needs, `the box shows its placeholder whole: ${JSON.stringify(area)}`);
});

test('Needs you with nothing waiting says all clear', { skip }, async t => {
  const { page } = await open(t, { hash: '/inbox' });
  await page.getByText('All clear').waitFor({ timeout: 20000 });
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
      ask('q5', 5, { kind: 'review', title: 'OK this', request: { pictures: [{ type: 'image/png', url: '/icon.svg', title: 'Shot' }, { type: 'text/html', url: '/artifacts/r1/page.html', title: 'Page', page: true }] } }),
      ask('q6', 6, { kind: 'review', title: 'Change this', request: { pictures: [] } }),
    ],
    wakes: [{ id: 'w1', runId: 'r1', roomId: 'room1', from: 'Checker', text: 'Dismiss me', at: at(7) }],
    phones: { pending: [{ id: 'p1', name: 'Phone one', code: '123456', createdAt: at(8) }, { id: 'p2', name: 'Phone two', code: '654321', createdAt: at(9) }] },
    mcpExpired: [{ id: 'm1', name: 'tool', label: 'Tool', at: at(10) }],
    telegramInbox: [{ id: 'g1', chatName: 'Chat', text: 'Hello there', at: at(11), runId: 'r1', agentId: 'a1' }],
  });
  const { page, sent, waitSent } = await open(t, { state, hash: '/inbox', routes: { 'POST /mcp-sign-in/start': route => route.fulfill({ json: { url: 'about:blank' } }) } });
  await page.locator('.ny-list').waitFor({ timeout: 20000 });
  const pane = page.locator('.ny-pane');
  const press = async (item, button, prepare) => { await page.locator('.ny-item', { hasText: item }).click(); await pane.getByText(item).first().waitFor(); await prepare?.(); sent.length = 0; await pane.getByRole('button', { name: button, exact: true }).click(); };
  const answered = async (id, want) => assert.deepEqual((await waitSent('POST', new RegExp(`/interactions/${id}/answer$`)))?.data, want);
  await press('Deny me', 'Deny'); await answered('q1', { action: 'decline', content: {} });
  await press('Always me', 'Always allow'); await answered('q2', { action: 'accept', content: { always: true } });
  // The answer box is the chat message box (L660): words, pictures and files, sent with its Send button.
  await press('Type here', 'Send', () => pane.locator('.composer textarea').fill('My words')); await answered('q3', { action: 'accept', content: { answer: 'My words' } });
  await press('Skip me', 'Skip'); await answered('q4', { action: 'decline', content: {} });
  await press('OK this', 'Open Page');
  await page.locator('.pv iframe[src*="page.html"]').waitFor({ state: 'attached' });
  await page.locator('.pv').getByRole('button', { name: 'Close' }).click();
  await pane.locator('img.md-media').dispatchEvent('click');
  await page.locator('#img-viewer[open], dialog[open]').first().waitFor();
  await page.keyboard.press('Escape');
  await press('OK this', 'OK'); await answered('q5', { action: 'accept', content: {} });
  await press('Change this', 'Send', () => pane.locator('.composer textarea').fill('Bigger')); await answered('q6', { action: 'accept', content: { change: 'Bigger' } });
  await press('Dismiss me', 'Dismiss'); assert.ok(await waitSent('DELETE', /\/rooms\/x\/wakes\/w1$/));
  await press('Phone one', 'Deny'); assert.deepEqual((await waitSent('POST', /\/phone-relay$/)).data, { action: 'deny', device: 'p1' });
  await press('Phone two', 'Approve'); assert.deepEqual((await waitSent('POST', /\/phone-relay$/)).data, { action: 'approve', device: 'p2', code: '654321' });
  await press('sign-in expired', 'Sign in again'); assert.deepEqual((await waitSent('POST', /\/mcp-sign-in\/start$/)).data, { name: 'tool' });
  await page.getByRole('radio', { name: 'Project' }).click();
  assert.equal(await page.getByRole('radio', { name: 'Project' }).getAttribute('aria-checked'), 'true');
  await page.setViewportSize({ width: 400, height: 800 });
  await page.getByRole('button', { name: 'Back to the list' }).click();
  await page.locator('.ny:not(.open)').waitFor();
  await page.setViewportSize({ width: 1280, height: 820 });
  await press('Hello there', 'Open chat');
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
  const item = title => page.locator('.ny-item', { hasText: title });
  await item('Run the tests?').click();
  await page.locator('.ny-cmd', { hasText: 'npm test' }).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Approve' }).click();
  await waitSent('POST', /\/interactions\/q1\/answer$/);
  await item('Run the tests?').waitFor({ state: 'detached', timeout: 500 });
  release();
  await item('Push the branch?').click();
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByText('This question is no longer waiting for an answer.').waitFor({ timeout: 5000 });
  await item('Push the branch?').waitFor({ timeout: 2000 });
  assert.equal(await item('Run the tests?').count(), 0);
});
