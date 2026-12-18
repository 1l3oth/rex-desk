// The sidebar's icon buttons: one tooltip style (name and shortcut) that never covers the button or leaves the window,
// the list toggle at the end of the top row and in the chat head while the list is hidden, New group in the Agents header,
// and the tools in two groups.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { now } from '../src/store.js';
import { placeTip } from '../ui/src/lib/tips.ts';

const clear = (spot, size, at) => spot.top >= at.bottom || spot.top + size.height <= at.top || spot.left >= at.right || spot.left + size.width <= at.left;
const rect = (left, top, width = 30, height = 30) => ({ left, top, width, height, right: left + width, bottom: top + height });

test('a tooltip sits under its button, flips above near the bottom, and stays inside the window, never over the button', () => {
  const view = { width: 1280, height: 800 }, tip = { width: 140, height: 28 };
  assert.deepEqual(placeTip(rect(100, 100), tip, view), { left: 45, top: 138, side: 'bottom' });
  assert.equal(placeTip(rect(100, 760), tip, view).side, 'top', 'no room below: above');
  assert.equal(placeTip(rect(1260, 100, 20), tip, view).left, 1280 - 8 - 140, 'at the right edge it moves in');
  assert.equal(placeTip(rect(0, 100), tip, view).left, 8, 'at the left edge too');
  assert.equal(placeTip(rect(1200, 100), tip, view, 'right').side, 'left', 'a right tip without room goes left');
  for (let x = 0; x <= 1250; x += 50) for (let y = 0; y <= 770; y += 35) {
    const at = rect(x, y), spot = placeTip(at, tip, view);
    assert.ok(clear(spot, tip, at), `covers the button at ${x},${y}`);
    assert.ok(spot.left >= 8 && spot.left + tip.width <= view.width - 8 && spot.top >= 8 && spot.top + tip.height <= view.height - 8, `inside the window at ${x},${y}`);
  }
});

test('the desktop sidebar: the list toggle hides and brings back the list, every icon has the one tooltip, tools in two groups', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-sidebar-tips-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const browser = await chromium.launch();
  try {
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true, name: 'Rex' });
    for (const [id, name] of [['a1', 'Shop Manager'], ['a2', 'Docs Writer']]) app.store.put('specialist', id, { id, name, projectSlug: 'shop', createdAt: now() });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.addInitScript(() => { window.__REX_SHELL = 'windows'; localStorage.setItem('rex-install-guide-seen', '1'); });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${app.server.address().port}/#/chat`);
    const toggle = page.locator('.rail .places .pane-toggle');
    await toggle.waitFor({ timeout: 30_000 });

    const icons = await page.evaluate(() => [...document.querySelectorAll('.rail button')].filter(button => button.getClientRects().length && !button.textContent.trim().replace(/\d+|\+/g, '')).map(button => ({ tip: button.dataset.tip || '', title: button.getAttribute('title') || '', label: button.getAttribute('aria-label') || '' })));
    assert.ok(icons.length >= 10, `icons found: ${icons.length}`);
    for (const icon of icons) { assert.ok(icon.tip, `${icon.label} has a tooltip name`); assert.equal(icon.title, '', `${icon.label} has no second, native tooltip`); }

    assert.deepEqual(await page.locator('.rail-tools').evaluate(bar => [...bar.children].map(child => child.getAttribute('aria-label') || (child.classList.contains('tools-line') ? '|' : ''))), ['Playbooks', 'Market', '|', 'Devices', 'Memory', 'Experimental']);
    assert.equal(await page.locator('.sec[data-sec="agents"], .cl-stopall:visible, .sec-tool.group-new').count(), 0, 'no global row of agent buttons above the list');
    const team = page.locator('.sec[data-sec="team-shop"] .sec-head');
    assert.equal(await team.locator('.sec-acts').evaluate(node => getComputedStyle(node).opacity), '0', 'a team header is quiet until hovered');
    await team.hover();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.sec[data-sec="team-shop"] .sec-acts')).opacity === '1');
    assert.equal(await team.locator('.sec-add').getAttribute('data-tip'), 'New agent in Shop');
    await team.locator('.sec-acts .sec-tool').click();
    assert.deepEqual(await page.locator('.group-menu [role=menuitem] .m-sheet-text > span').allTextContents(), ['New agent in Shop', 'New group', 'Filter agents or projects', 'Show agents']);
    await page.locator('.group-menu [role=menuitem]', { hasText: 'Filter agents or projects' }).click();
    await page.locator('.rail-find .rail-filter input').fill('docs');
    await page.waitForFunction(() => [...document.querySelectorAll('.rail .drag-row[data-drag-kind="agents"]')].filter(row => !row.hidden).length === 1);
    await page.locator('.rail-find-x').click();
    assert.equal(await page.locator('.rail-find').count(), 0, 'the filter closes and every agent shows again');
    const row = await page.locator('.rail .sec .item').first().boundingBox(), list = await page.locator('.rail .rail-scroll').boundingBox();
    assert.ok(Math.abs(row.x - list.x) < 1 && Math.abs(list.x + list.width - (row.x + row.width)) < 1, 'rows fill the width edge to edge');

    const search = page.locator('.places [data-palette-open]');
    await search.hover(); await page.locator('.tip-pop:not([hidden])').waitFor({ timeout: 5000 });
    assert.equal(await page.locator('.tip-pop span').textContent(), 'Search');
    assert.equal(await page.locator('.tip-pop kbd').textContent(), 'Ctrl K', 'the shortcut is in the tooltip');
    const tip = await page.locator('.tip-pop').boundingBox(), at = await search.boundingBox();
    assert.ok(tip.y >= at.y + at.height, 'the tooltip is under the button, not over it');
    await page.mouse.move(640, 400);
    await page.locator('.tip-pop[hidden]').waitFor({ state: 'attached', timeout: 5000 });

    assert.equal(await page.locator('.rail-show').isVisible(), false, 'with the list shown, the page head has no second list button');
    await toggle.click();
    await page.waitForFunction(() => document.documentElement.classList.contains('rail-off'));
    await page.locator('.rail-show').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await page.locator('.rail-show').getAttribute('data-tip'), 'Show the list');
    await page.locator('.rail-show').click();
    await page.waitForFunction(() => !document.documentElement.classList.contains('rail-off'));
    assert.equal(await page.locator('.rail-show').isVisible(), false);
    await page.keyboard.press('Control+b');
    await page.waitForFunction(() => document.documentElement.classList.contains('rail-off'));
    await page.keyboard.press('Control+b');
    await page.waitForFunction(() => !document.documentElement.classList.contains('rail-off'));
  } finally {
    await browser.close(); await app.close();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold the folder a moment */ }
  }
});
