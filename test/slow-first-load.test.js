import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const HOLD_MS = 6000;

// After an update the server can take a while to open the desk: until it answers, the start screen stays, never an empty desk or an error.
test('a slow first desk answer keeps the start screen, with no error and no empty desk', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-slow-first-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const at = new Date().toISOString();
  app.store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
  app.store.put('specialist', 'sp-1', { id: 'sp-1', name: 'Helper One', createdAt: at });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const started = Date.now();
    await page.route('**/api/state*', async route => { const wait = started + HOLD_MS - Date.now(); if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait)); await route.continue().catch(() => {}); });
    await page.goto(`${base}/`);
    await page.waitForTimeout(HOLD_MS - 2500);
    const during = await page.evaluate(() => ({
      boot: Boolean(document.querySelector('#root > .boot:not(.boot-msg)')),
      shell: Boolean(document.querySelector('.chat-shell')),
      alert: [...document.querySelectorAll('[role=alert], .boot-msg')].map(item => item.textContent.trim()).join(' | '),
    }));
    assert.deepEqual(during, { boot: true, shell: false, alert: '' }, 'while the desk is opening only the start screen shows');
    await page.waitForFunction(() => document.querySelector('.chat-shell') && document.querySelector('#rail .desk .seat[aria-label^="Helper One"]')?.checkVisibility(), null, { timeout: 15000 });
    assert.equal(await page.locator('#root > .boot').count(), 0, 'the start screen goes once the desk is there');
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser.close();
    await app.close();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
