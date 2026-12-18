import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
// A page with its own light and dark colors (like the code explainer), and its text must never sit on the app's dark background instead.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Report</title><style>body{color:#222;font:16px sans-serif}@media (prefers-color-scheme:dark){body{background:#141318;color:#ecebf1}}</style></head><body>${Array.from({ length: 80 }, (_, i) => `<p>Line ${i + 1} of the report.</p>`).join('')}</body></html>`;
const luminance = rgb => { const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const rgbOf = text => (String(text).match(/[\d.]+/g) || []).slice(0, 4).map(Number);
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('a shared page opens full screen and readable in the dark theme, and the keyboard reaches Settings', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-page-keys-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const browser = await chromium.launch();
  try {
    await fetch(`${app.address}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ ...app.store.config(), tourDismissed: true, name: 'Rex' }) });
    const runId = randomUUID();
    app.store.put('run', runId, { id: runId, role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [] });
    const file = path.join(dir, 'report.html'); writeFileSync(file, PAGE);
    app.desk.shareEvidence(runId, { file, title: 'Weekly report', page: true });
    const notes = path.join(dir, 'notes.txt'); writeFileSync(notes, ['# Release notes', '', 'The file window shows this explainer.', ''].join(String.fromCharCode(10)));
    app.desk.shareEvidence(runId, { file: notes, title: 'Release notes' });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-desk-theme', 'dark'); localStorage.setItem('rex-desk-skin', 'midnight'); });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${app.server.address().port}/`);
    await page.locator('.md-page').first().click({ timeout: 30_000 });

    const view = await page.locator('.page-view').boundingBox();
    assert.ok(view && view.width >= 1270 && view.height >= 790, `the page fills the window (${JSON.stringify(view)})`);
    assert.equal((await page.locator('.pv-bar b').textContent()).trim(), 'Weekly report', 'the bar shows the page title');
    const frameBox = await page.locator('.pv-frame').boundingBox();
    assert.ok(frameBox.height > 600, `the page itself has the room (${frameBox.height}px high)`);
    const frame = await (await page.locator('.pv-frame').elementHandle()).contentFrame();
    await frame.waitForSelector('p');
    const ink = rgbOf(await frame.evaluate(() => getComputedStyle(document.body).color));
    const own = rgbOf(await frame.evaluate(() => getComputedStyle(document.body).backgroundColor));
    const paper = own.length === 4 && own[3] === 0 || own.length < 3 ? rgbOf(await page.locator('.pv-frame').evaluate(element => getComputedStyle(element).backgroundColor)) : own;
    assert.ok(contrast(ink, paper) >= 4.5, `text ${ink} on ${paper} reads at ${contrast(ink, paper).toFixed(2)}:1`);
    assert.ok(await frame.evaluate(() => document.documentElement.scrollHeight > innerHeight), 'the long page scrolls inside the viewer');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.page-view').count(), 0, 'Escape closes the page');

    // A shared text file is a plain link; in the desktop app a new browser window opened nothing, so it opens in the file window.
    await page.locator('.md-in a[href$=".txt"]').first().click();
    await page.locator('.fw-tab-name', { hasText: 'notes.txt' }).first().waitFor({ timeout: 15_000 });
    await page.locator('.fw', { hasText: 'shows this explainer' }).first().waitFor({ timeout: 15_000 });
    assert.equal(context.pages().length, 1, 'no new browser window');
    await page.keyboard.press('Escape');

    await page.keyboard.press('Control+,');
    await page.locator('.st-nav button.on').waitFor({ timeout: 15_000 });
    const first = await page.locator('.st-nav button.on').textContent();
    await page.locator('.st-nav button.on').focus();
    await page.keyboard.press('ArrowDown');
    const second = await page.locator('.st-nav button.on').textContent();
    assert.notEqual(second, first, 'the arrow key moves to the next section');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('on')), true, 'the focus moves with it');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.st-nav').count(), 0, 'Escape closes Settings');
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', 'the keyboard focus is given back, not dropped');
  } finally {
    await browser.close(); await app.close();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold the folder a moment */ }
  }
});
