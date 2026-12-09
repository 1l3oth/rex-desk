import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

test('the see-through sliders in the window bar and Settings set the Windows window, share one value, and Ctrl+Shift+0, the tray and a restart keep it right', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-see-through-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); mkdirSync(process.env.REX_DESK_MEMORY);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  app.desk.store.saveConfig({ ...app.desk.store.publicConfig(), tourDismissed: true });
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.addInitScript(() => { window.__REX_SHELL = 'windows'; window.__asked = []; window.open = url => { window.__asked.push(String(url)); return null; }; });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const bar = '.win-bar [data-solid-box] input[type=range]', asked = () => page.evaluate(() => window.__asked.filter(url => url.includes('/solid?')).at(-1) || '');
    const drag = async (selector, value) => { await page.$eval(selector, (input, v) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, String(v)); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); }, value); };

    await page.goto(`${base}/`);
    await page.locator(bar).waitFor({ timeout: 30000 });
    await drag(bar, 55);
    await page.waitForFunction(() => window.__asked.some(url => url.endsWith('/solid?v=55')), null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('rex-solid')), '55', 'the bar slider saves its value');

    await page.goto(`${base}/#/settings?tab=general`);
    const settings = '.st-solid input[type=range]';
    await page.locator(settings).waitFor({ timeout: 30000 });
    assert.equal(await page.inputValue(settings), '55', 'Settings shows the saved value');
    await drag(settings, 40);
    await page.waitForFunction(() => window.__asked.some(url => url.endsWith('/solid?v=40')), null, { timeout: 5000 });
    assert.equal(await page.inputValue(bar), '40', 'the bar slider follows Settings');
    assert.equal((await page.textContent('.st-solid output')).trim(), '40%');

    await page.keyboard.press('Control+Shift+0');
    await page.waitForFunction(() => document.querySelector('.st-solid input').value === '100' && window.__asked.at(-1).endsWith('v=100'), null, { timeout: 5000 });
    assert.ok((await asked()).endsWith('v=100'), 'Ctrl+Shift+0 makes the window solid');
    assert.equal((await page.textContent('.st-solid output')).trim(), 'Solid');

    await drag(settings, 30);
    await page.evaluate(() => window.__rexSolid(100));
    await page.waitForFunction(() => document.querySelector('.win-bar [data-solid-box] input').value === '100', null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('rex-solid')), '100', 'the tray make-solid is saved');

    await drag(bar, 35);
    await page.evaluate(() => { window.__asked.length = 0; });
    await page.reload();
    await page.waitForFunction(() => window.__asked.some(url => url.endsWith('/solid?v=35')), null, { timeout: 30000 });
    assert.equal(await page.inputValue(bar), '35', 'the saved value comes back after a restart');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
  }
});
