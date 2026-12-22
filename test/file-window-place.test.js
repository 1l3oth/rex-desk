import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = existsSync(path.join(root, 'public', 'app', 'index.html'));
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const near = (a, b) => Math.abs(a - b) <= 2;

test('the file window sits where it is told at the default text size, resizes with the pointer, and its buttons work', { skip: !built && 'npm run build:ui first' }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-fw-place-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  app.store.put('run', 'agent-chat', { id: 'agent-chat', role: 'specialist', computer: thisComputer(), title: 'Builder', provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [] });
  app.store.put('specialist', 'builder', { id: 'builder', name: 'Builder', projectSlug: 'demo', purpose: 'Builds the demo app.', runId: 'agent-chat' });
  app.store.event('agent-chat', 'agent-text', { text: 'Here is the file.' }, true);
  const file = path.join(dir, 'notes.md'); writeFileSync(file, '# Notes\n\nSome text.\n');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-side-off', '0'); window.__REX_SHELL = 'windows'; });
    const page = await context.newPage();
    await page.goto(`${base}/#/run/agent-chat`);
    await page.waitForFunction(() => document.body.textContent.includes('Here is the file.'), null, { timeout: 20000 });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.size), 'compact');
    await page.waitForTimeout(500);
    app.desk.showFile('agent-chat', { file, place: 'side' });
    const box = page.locator('section.fw');
    await page.waitForFunction(() => document.querySelector('section.fw:not(.hidden)')?.style.left, null, { timeout: 20000 });
    const placed = await page.evaluate(() => ({ fw: document.querySelector('section.fw').getBoundingClientRect().toJSON(), side: document.querySelector('#side.on').getBoundingClientRect().toJSON() }));
    assert.ok(near(placed.fw.left, placed.side.left), `told to cover the side panel at x=${placed.side.left}, it is drawn at x=${placed.fw.left}`);
    assert.ok(placed.fw.height > 600, `the window is ${placed.fw.height}px tall, not the window height`);

    const edge = await page.locator('.fw-rs-w').boundingBox();
    const grab = { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 };
    await page.mouse.move(grab.x, grab.y); await page.mouse.down();
    await page.mouse.move(grab.x - 200, grab.y, { steps: 5 }); await page.mouse.up();
    const moved = await box.boundingBox();
    assert.ok(near(moved.x, placed.fw.left - 200) && near(moved.width, placed.fw.width + 200), `left edge dragged 200px from x=${placed.fw.left}, w=${placed.fw.width}: now x=${moved.x}, w=${moved.width}`);

    await page.locator('.fw [data-fw="big"]').click();
    assert.match(await box.getAttribute('class'), /\bbig\b/);
    const big = await box.boundingBox();
    assert.ok(big.width > 1200 && big.y >= 40, `big window is ${big.width} wide at y=${big.y}`);
    await page.locator('.fw [data-fw="big"]').click();
    assert.doesNotMatch(await box.getAttribute('class'), /\bbig\b/);
    await page.locator('.fw [data-fw="hide"]').click();
    await box.waitFor({ state: 'hidden' });
    await page.locator('.fw-pill').click();
    await box.waitFor({ state: 'visible' });

    // Over the narrow side panel, then big and back: it comes back whole on screen, so its own buttons stay in reach.
    // Hidden first: typing in the chat may have put it over the panel already, and only the new order opens it again.
    await page.locator('.fw [data-fw="hide"]').click();
    await box.waitFor({ state: 'hidden' });
    app.desk.showFile('agent-chat', { file, place: 'side' });
    await box.waitFor({ state: 'visible' });
    await page.waitForFunction(x => Math.abs(document.querySelector('section.fw').getBoundingClientRect().left - x) <= 2, placed.side.left, { timeout: 20000 });
    await page.locator('.fw [data-fw="big"]').click();
    await page.locator('.fw [data-fw="big"]').click();
    const back = await box.boundingBox();
    assert.ok(back.x >= 0 && back.x + back.width <= 1281, `after big and back the window spans x=${back.x} to ${back.x + back.width} on a 1280 wide screen`);
    await page.locator('.fw [data-fw="hide"]').click({ timeout: 5000 });
    await box.waitFor({ state: 'hidden' });
    await page.locator('.fw-pill').click();
    await box.waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Close all files' }).click();
    await page.waitForFunction(() => !document.querySelector('section.fw') && !document.querySelector('.fw-pill'));
    await context.close();
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a browser may still hold a file */ }
  }
});
