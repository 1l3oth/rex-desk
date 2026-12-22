import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = existsSync(path.join(root, 'public', 'app', 'index.html'));
const at = minutes => new Date(Date.now() - minutes * 60000).toISOString();
const runs = [{ id: 'r-main', role: 'coordinator', main: true, computer: 'pc', state: 'finished', provider: 'claude' }];
const state = { computer: 'pc', account: { id: 'mine' }, specialists: [{ id: 'main', kind: 'main', name: 'Main agent', runId: 'r-main' }], runs, tasks: [], interactions: [] };
const long = Array.from({ length: 2000 }, (_, index) => index % 2
  ? { kind: 'agent-text', uid: `u${index}`, text: `Reply number ${index}`, createdAt: at(2000 - index) }
  : { kind: 'human-message', text: `Question number ${index}`, createdAt: at(2000 - index), sequence: index + 1 });

async function open(t, { messages, say, phone, snap = state, hash = '#/chat', routes = {} }) {
  const app = await createApp({ dataDirectory: temporary('new-look-chat'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); });
  const page = await browser.newPage({ viewport: phone ? { width: 390, height: 800 } : { width: 1100, height: 760 } });
  await page.route('**/api/state', route => route.fulfill({ json: snap }));
  for (const [glob, handler] of Object.entries(routes)) await page.route(glob, handler);
  await page.route('**/api/runs/*/messages*', messages);
  if (say) await page.route('**/api/runs/*/resume', say);
  await page.goto(`${app.address}/${hash}`);
  return page;
}

test('a long chat opens at the newest message, with Load earlier messages above while older ones come in', { skip: !built && 'npm run build:ui first' }, async t => {
  // A computer on an older version answers with plain rows: the longer page, asked for by itself, stays on its way here.
  const page = await open(t, { messages: route => { const limit = Number(new URL(route.request().url()).searchParams.get('limit')); return limit > 60 ? undefined : route.fulfill({ json: long.slice(-limit) }); } });
  await page.getByText('Reply number 1999').waitFor({ timeout: 20000 });
  await page.locator('.load-earlier button').waitFor({ timeout: 10000 });
});

test('an old answered question waits above the gap until scrolling up brings its part of the chat in', { skip: !built && 'npm run build:ui first' }, async t => {
  const asked = (id, minutes) => ({ id, runId: 'r-main', state: 'answered', kind: 'question', title: `Asked ${id}`, createdAt: at(minutes), answeredAt: at(minutes), request: { requestedSchema: { properties: { feedback: { type: 'string', title: 'What to change' } } } }, answer: { action: 'accept', content: { feedback: `Said ${id}` } } });
  const snap = { ...state, interactions: [asked('old', 100), asked('new', 10)] };
  let late; const held = new Promise(done => { late = done; });
  const page = await open(t, { snap, messages: async route => { const limit = Number(new URL(route.request().url()).searchParams.get('limit')) || 60; if (limit > 60) await held; return route.fulfill({ json: long.slice(-limit) }); } });
  await page.getByText('Reply number 1999').waitFor({ timeout: 20000 });
  await page.getByText('Asked new').first().waitFor({ timeout: 10000 });
  assert.equal(await page.getByText('Asked old').count(), 0, 'the question from before the loaded page is not shown on top of the newest messages');
  // With the wheel, as a person does: a move by a script alone is taken back to the newest message.
  late(); await page.mouse.move(400, 300);
  for (let turn = 0; turn < 100 && !await page.getByText('Asked old').count(); turn++) { await page.mouse.wheel(0, -1500); await page.waitForTimeout(100); }
  await page.getByText('Asked old').first().waitFor({ timeout: 10000 });
});

test('a sent message shows at once; a failed send puts the text back and says why', { skip: !built && 'npm run build:ui first' }, async t => {
  let release;
  const held = new Promise(done => { release = done; });
  const page = await open(t, {
    messages: route => route.fulfill({ json: [{ kind: 'agent-text', uid: 'a', text: 'Hello', createdAt: at(1) }] }),
    say: async route => { await held; await route.fulfill({ status: 500, json: { error: 'The agent could not start.' } }); },
  });
  await page.locator('#draft').fill('Please check the shop');
  await page.keyboard.press('Enter');
  await page.locator('.msg.mine.sending').getByText('Please check the shop').waitFor({ timeout: 10000 });
  release();
  await page.locator('#toast.bad').getByText('The agent could not start.').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('#draft').inputValue(), 'Please check the shop', 'the words come back into the box');
  assert.equal(await page.locator('.msg.mine.sending').count(), 0);
});

test('a slow first load shows glass placeholder bubbles, not loading text, and a failed load shows Try again', { skip: !built && 'npm run build:ui first' }, async t => {
  let fail = true;
  const page = await open(t, { messages: async route => { await new Promise(done => setTimeout(done, 1500)); if (fail) await route.fulfill({ status: 500, json: { error: 'Could not read this chat.' } }); else await route.fulfill({ json: [{ kind: 'agent-text', uid: 'b', text: 'Back again', createdAt: at(1) }] }); } });
  await page.locator('.live-wait .glass-skel').first().waitFor({ timeout: 10000 });
  assert.equal(await page.getByText('Loading the conversation…').count(), 0, 'no centered loading text');
  await page.locator('.notice.bad').getByText('Could not read this chat.').waitFor({ timeout: 40000 });
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('Back again').waitFor({ timeout: 20000 });
});

test('on a phone the app opens on the Chats list, like the classic page, and a tap opens the chat', { skip: !built && 'npm run build:ui first' }, async t => {
  const page = await open(t, { phone: true, messages: route => route.fulfill({ json: [{ kind: 'agent-text', uid: 'a', text: 'Hello', createdAt: at(1) }] }) });
  await page.locator('.chat-shell.show-rail .m-chats').waitFor({ timeout: 20000 });
  await page.locator('.m-chats .m-row').filter({ hasText: 'Rex Agent' }).click();
  await page.getByText('Hello').waitFor({ timeout: 20000 });
  assert.equal(await page.locator('.chat-shell.show-rail').count(), 0, 'the list steps aside for the chat');
});

test('a chat opened before opens at once from the copy on this computer, then the newest messages come in', { skip: !built && 'npm run build:ui first' }, async t => {
  let slow = false, release;
  const held = new Promise(done => { release = done; });
  const page = await open(t, { messages: async route => {
    if (!slow) return route.fulfill({ json: [{ kind: 'agent-text', uid: 'a', text: 'Kept from last time', createdAt: at(2) }] });
    await held; await route.fulfill({ json: [{ kind: 'agent-text', uid: 'a', text: 'Kept from last time', createdAt: at(2) }, { kind: 'agent-text', uid: 'b', text: 'Newer reply', createdAt: at(1) }] });
  } });
  await page.getByText('Kept from last time').waitFor({ timeout: 20000 });
  const copied = () => new Promise(resolve => { const ask = indexedDB.open('rex-last-desk', 1); ask.onsuccess = () => { const got = ask.result.transaction('kept').objectStore('kept').get('chat:r-main'); got.onsuccess = () => { ask.result.close(); resolve(Boolean(got.result)); }; }; });
  for (let i = 0; i < 50 && !await page.evaluate(copied); i++) await page.waitForTimeout(200);
  slow = true;
  await page.reload();
  await page.getByText('Kept from last time').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.live-wait').count(), 0, 'no wait view while the copy shows');
  release();
  await page.getByText('Newer reply').waitFor({ timeout: 20000 });
});

test('a clone chat: shadow badge in the head, its task in the menu, live work while it loads, Hand back and Kill in the menu, Kill asks first', { skip: !built && 'npm run build:ui first' }, async t => {
  const snap = { ...state,
    specialists: [...state.specialists, { id: 'b1', name: 'Builder', runId: 'r-b1' }, { id: 'c1', name: 'Builder', runId: 'r-c1', shadowOf: 'b1', shadowTask: 't1', status: { state: 'busy' } }],
    runs: [...runs, { id: 'r-b1', computer: 'pc', state: 'finished', provider: 'claude', specialistId: 'b1' }, { id: 'r-c1', computer: 'pc', state: 'running', provider: 'claude', specialistId: 'c1' }],
    tasks: [{ id: 't1', taskNumber: 'L12', title: 'Fix the cart total', active: true }] };
  let killed = 0;
  const page = await open(t, { snap, hash: '#/chat/r-c1', messages: () => {}, routes: {
    '**/api/shadow/view*': route => route.fulfill({ json: { clones: [{ clone: 'c1', step: 'Find cause', stepOf: '1 of 7', lastAction: 'Reading the cart code', changedFiles: ['src/cart.js'] }] } }),
    '**/api/shadow/kill': route => { killed++; return route.fulfill({ json: { agent: 'Builder', task: 'L12' } }); },
  } });
  await page.locator('.chat-head .ch-shadow').waitFor({ timeout: 20000 });
  await page.locator('.live-wait').getByText('Reading the cart code').waitFor({ timeout: 10000 });
  await page.locator('.live-wait').getByText('cart.js').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.sc-strip').count(), 0, 'no clone card on top');
  await page.locator('.head-more').first().click();
  await page.locator('.ch-item[data-item=hand-back]').waitFor({ timeout: 10000 });
  await page.locator('.ch-item[data-item=task]').filter({ hasText: 'L12' }).waitFor({ timeout: 10000 });
  await page.locator('.ch-item[data-item=kill-clone]').click();
  await page.locator('.dialog.confirm').waitFor({ timeout: 10000 });
  assert.equal(killed, 0, 'nothing is killed before the yes');
  await page.locator('.dialog.confirm [data-confirm=yes]').click();
  await page.waitForFunction(() => !document.querySelector('.dialog.confirm'));
  await new Promise(done => setTimeout(done, 500));
  assert.equal(killed, 1);
});
