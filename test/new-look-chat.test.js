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
const state = { computer: 'pc', specialists: [{ id: 'main', kind: 'main', name: 'Main agent', runId: 'r-main' }], runs, tasks: [], interactions: [] };
const long = Array.from({ length: 2000 }, (_, index) => index % 2
  ? { kind: 'agent-text', uid: `u${index}`, text: `Reply number ${index}`, createdAt: at(2000 - index) }
  : { kind: 'human-message', text: `Question number ${index}`, createdAt: at(2000 - index), sequence: index + 1 });

async function open(t, { messages, say, phone }) {
  const app = await createApp({ dataDirectory: temporary('new-look-chat'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); });
  const page = await browser.newPage({ viewport: phone ? { width: 390, height: 800 } : { width: 1100, height: 760 } });
  await page.route('**/api/state', route => route.fulfill({ json: state }));
  await page.route('**/api/runs/*/messages*', messages);
  if (say) await page.route('**/api/runs/*/resume', say);
  await page.goto(`${app.address}/next#/chat`);
  return page;
}

test('a long chat stays virtual: 2,000 messages draw only a few rows, at the newest', { skip: !built && 'npm run build:ui first' }, async t => {
  const page = await open(t, { messages: route => route.fulfill({ json: long }) });
  await page.getByText('Reply number 1999').waitFor({ timeout: 20000 });
  const rows = await page.locator('.feed-row').count();
  assert.ok(rows > 0 && rows < 100, `only the rows on screen are drawn (${rows})`);
  assert.equal(await page.getByText('Question number 0', { exact: true }).count(), 0, 'the oldest message is not in the page');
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
  await page.locator('.toast.bad').getByText('The agent could not start.').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('#draft').inputValue(), 'Please check the shop', 'the words come back into the box');
  assert.equal(await page.locator('.msg.mine.sending').count(), 0);
});

test('loading shows message outlines, and a failed load shows Try again', { skip: !built && 'npm run build:ui first' }, async t => {
  let fail = true;
  const page = await open(t, { messages: async route => { await new Promise(done => setTimeout(done, 1500)); if (fail) await route.fulfill({ status: 500, json: { error: 'Could not read this chat.' } }); else await route.fulfill({ json: [{ kind: 'agent-text', uid: 'b', text: 'Back again', createdAt: at(1) }] }); } });
  await page.locator('.skel-bubble').first().waitFor({ timeout: 10000 });
  await page.locator('.notice.bad').getByText('Could not read this chat.').waitFor({ timeout: 40000 });
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('Back again').waitFor({ timeout: 20000 });
});

test('on a phone the details sheet closes with a tap outside it or Escape', { skip: !built && 'npm run build:ui first' }, async t => {
  const page = await open(t, { phone: true, messages: route => route.fulfill({ json: [{ kind: 'agent-text', uid: 'a', text: 'Hello', createdAt: at(1) }] }) });
  await page.getByText('Hello').waitFor({ timeout: 20000 });
  assert.equal(await page.locator('.chat-side').count(), 0, 'closed by default on a phone');
  await page.getByRole('button', { name: 'Chat options' }).click(); await page.getByRole('menuitemcheckbox', { name: /Details/ }).click();
  await page.locator('.chat-side').waitFor();
  await page.mouse.click(30, 70);
  await page.locator('.chat-side').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Chat options' }).click(); await page.getByRole('menuitemcheckbox', { name: /Details/ }).click();
  await page.locator('.chat-side').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.chat-side').waitFor({ state: 'detached' });
});
