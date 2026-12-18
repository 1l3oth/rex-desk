import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { now } from '../src/store.js';

const built = existsSync(new URL('../public/app/index.html', import.meta.url));
// Small on purpose: window controls follow the OS, the island is drawn to its own height, and these sit inside a bigger row target.
const SMALL_OK = ['win-btn', 'win-working', 'island', 'sec-add', 'mini', 'ch-face', 'ch-name', 'head-name', 'pick2-btn', 'state-chip'];
const measure = (page, selector, min) => page.evaluate(({ selector, min, ok }) => [...document.querySelectorAll(selector)]
  .filter(button => button.getClientRects().length && !button.closest('.win-slot') && !ok.some(name => button.classList.contains(name)))
  .map(button => ({ name: String(button.className).split(' ')[0] || button.getAttribute('aria-label'), box: button.getBoundingClientRect() }))
  .filter(({ box }) => box.width > 0 && box.height < min - 0.5)
  .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`), { selector, min, ok: SMALL_OK });

test('buttons are at least 32px on screen on a desktop and 44px on a phone, at the default text size', { skip: !built && 'npm run build:ui first', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-button-size-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const browser = await chromium.launch();
  try {
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true, name: 'Rex' });
    for (const [id, name] of [['a1', 'Shop Manager'], ['a2', 'Docs Writer']]) app.store.put('specialist', id, { id, name, projectSlug: 'shop', createdAt: now() });
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await desk.addInitScript(() => { window.__REX_SHELL = 'windows'; localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-side-off', '0'); });
    const page = await desk.newPage();
    await page.goto(`${base}/#/chat`);
    await page.locator('.rail .places .place').first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.size), 'compact');
    assert.deepEqual(await measure(page, '.rail button, .win-bar button, .chat-head button, .composer button, .side button', 32), [], 'desktop targets under 32px');

    const phone = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' });
    await phone.addInitScript(() => localStorage.setItem('rex-install-guide-seen', '1'));
    const mobile = await phone.newPage();
    await mobile.goto(`${base}/#/chat`);
    await mobile.locator('.m-row').first().waitFor({ timeout: 30_000 });
    assert.deepEqual(await measure(mobile, '.m-head button, .m-tabs button, .m-new', 44), [], 'phone targets under 44px');
  } finally {
    await browser.close(); await app.close();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold the folder a moment */ }
  }
});
