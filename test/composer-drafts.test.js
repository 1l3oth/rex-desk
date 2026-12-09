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
const skip = !built && 'npm run build:ui first';
const state = { computer: 'pc', specialists: [{ id: 'main', kind: 'main', name: 'Main agent', runId: 'r-main' }], runs: [{ id: 'r-main', role: 'coordinator', main: true, computer: 'pc', state: 'finished', provider: 'claude' }], tasks: [], interactions: [] };

async function open(t, say) {
  const app = await createApp({ dataDirectory: temporary('composer-drafts'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); });
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  await page.route('**/api/state', route => route.fulfill({ json: state }));
  await page.route('**/api/runs/*/messages*', route => route.fulfill({ json: [{ kind: 'agent-text', uid: 'a', text: 'Hello', createdAt: new Date().toISOString() }] }));
  if (say) await page.route('**/api/runs/*/resume', say);
  await page.goto(`${app.address}/#/chat`);
  await page.getByText('Hello').waitFor({ timeout: 20000 });
  return page;
}

test('words typed while a message is still sending start a new message instead of joining it', { skip }, async t => {
  const sent = [];
  let release;
  const held = new Promise(done => { release = done; });
  const page = await open(t, async route => { sent.push(route.request().postDataJSON()); await held; await route.fulfill({ json: { ok: true } }); });
  await page.locator('#draft').fill('first message');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#draft')?.value === '', null, { timeout: 5000 });
  await page.locator('#draft').pressSequentially('second', { delay: 10 });
  release();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#draft').inputValue(), 'second', 'the new words stay, alone, in the box');
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), /first message/);
  assert.doesNotMatch(JSON.stringify(sent[0]), /second/);
});

test('an unsent draft comes back after the page reloads', { skip }, async t => {
  const page = await open(t);
  await page.locator('#draft').fill('half a thought');
  await page.waitForTimeout(600);
  await page.reload();
  await page.getByText('Hello').waitFor({ timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#draft')?.value === 'half a thought', null, { timeout: 10000 });
});
