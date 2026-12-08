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

async function open(t, { state = desk(), hash = '/tasks', routes = {} } = {}) {
  const app = await createApp({ dataDirectory: temporary('new-look-tasks'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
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
  await page.goto(`${app.address}/next#${hash}`);
  const posted = (method, pattern) => sent.find(call => call.method === method && pattern.test(call.path));
  const waitSent = async (method, pattern) => { for (let i = 0; i < 100 && !posted(method, pattern); i++) await page.waitForTimeout(50); return posted(method, pattern); };
  return { page, sent, waitSent };
}

test('List: search, filters, sources, sync, add and connectors, in the classic markup', { skip }, async t => {
  const { page, waitSent } = await open(t);
  const list = page.locator('.tk-list');
  await list.getByText('Fix the cart').waitFor({ timeout: 20000 });
  for (const heading of ['In progress', 'To do', 'Team tracker']) assert.equal(await list.locator('.tk-group', { hasText: heading }).count(), 1, heading);
  assert.equal(await list.getByText('Old report').count(), 0);
  await page.getByRole('searchbox', { name: 'Search tasks' }).fill('#L3');
  await page.waitForFunction(() => document.querySelectorAll('.tk-row').length === 1);
  await page.getByRole('searchbox', { name: 'Search tasks' }).fill('');
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await page.getByRole('option', { name: 'No agent' }).click();
  await list.getByText('Tracker bug').waitFor();
  assert.equal(await list.getByText('Fix the cart').count(), 0);
  await page.getByRole('button', { name: 'Status', exact: true }).click();
  await page.getByRole('option', { name: 'Done tasks' }).click();
  await list.getByText('Old report').waitFor();
  await page.getByRole('button', { name: 'Priority', exact: true }).click();
  await page.getByRole('option', { name: 'Urgent' }).click();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await list.getByText('Fix the cart').waitFor();
  await page.locator('.tk-source', { hasText: 'Team tracker' }).click();
  assert.equal(await page.locator('.tadd').count(), 0, 'no quick add on a tracker source');
  await page.locator('.tk-source', { hasText: 'All tasks' }).click();
  await page.getByRole('button', { name: 'Sync Team tracker' }).click();
  assert.deepEqual((await waitSent('POST', /^\/sync$/)).data, { sourceId: 's1' });
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('option', { name: 'shop' }).click();
  await page.getByRole('textbox', { name: 'New task title' }).fill('Paint the sign');
  await page.keyboard.press('Enter');
  assert.deepEqual((await waitSent('POST', /^\/local-tasks$/)).data, { title: 'Paint the sign', project: 'shop' });
  await page.getByRole('button', { name: 'Manage connectors' }).click();
  await page.waitForURL(/settings/);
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
  await page.locator('.tv-chip', { hasText: 'In progress' }).click();
  assert.equal(await page.locator('.tv-card.dim').count() > 0, true);
  await page.locator('.tv-chip', { hasText: 'All' }).click();
  await page.locator('.tv-chip', { hasText: 'Backlog' }).click();
  await page.getByRole('tab', { name: 'Tree' }).click();
  await page.locator('.tv-row', { hasText: 'Cart button piece' }).waitFor();
  await page.getByRole('button', { name: 'Fold' }).first().click();
  assert.equal(await page.locator('.tv-row', { hasText: 'Cart button piece' }).count(), 0);
  await page.getByRole('button', { name: 'Unfold' }).first().click();
  await page.locator('.tv-row .tv-name', { hasText: 'Write the shop guide' }).click();
  await page.locator('.tv-card.focus', { hasText: 'Write the shop guide' }).waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Lanes' }).getAttribute('aria-selected'), 'true');
});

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
  await page.getByRole('textbox', { name: 'Write a comment' }).fill('Looks good');
  await page.keyboard.press('Enter');
  assert.deepEqual((await waitSent('POST', /\/local-tasks\/t1\/comments$/)).data, { text: 'Looks good' });
  sent.length = 0;
  await page.getByRole('button', { name: 'Add a task it waits for' }).click();
  await page.getByRole('option', { name: /L3 Check the prices/ }).click();
  assert.deepEqual((await waitSent('PUT', /\/local-tasks\/t1$/)).data, { blockedBy: ['t3'] });
  await page.getByRole('button', { name: 'Unlink this piece' }).click();
  assert.deepEqual((await waitSent('PUT', /\/local-tasks\/t5$/)).data, { parentTaskId: '' });
  await page.getByRole('button', { name: 'Delete task' }).click();
  await page.locator('.confirm [data-confirm="yes"]').click();
  await waitSent('DELETE', /\/local-tasks\/t1$/);
  await page.locator('.tk-list').waitFor();
});

test('A tracker task assigns to an agent and a room', { skip }, async t => {
  const { page, waitSent } = await open(t, { hash: '/task?id=x1' });
  await page.locator('.page.tp').waitFor({ timeout: 20000 });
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

test('Needs you with nothing waiting says all clear', { skip }, async t => {
  const { page } = await open(t, { hash: '/inbox' });
  await page.getByText('All clear').waitFor({ timeout: 20000 });
});
