import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });

// Closing the right side panel gives its whole place back: the chat reaches the window edge at every width.
test('with the side panel closed, the chat uses the full width to the edge, at any window width', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-side-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const browser = await chromium.launch();
  try {
    await fetch(`${app.address}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ ...app.store.config(), tourDismissed: true, name: 'Rex' }) });
    const at = new Date().toISOString();
    app.store.put('run', 'run-ann', { id: 'run-ann', role: 'specialist', computer: thisComputer(), title: 'Ann', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
    app.store.put('specialist', 'ann', { id: 'ann', name: 'Ann', projectSlug: 'demo', purpose: 'Ann for the demo app.', runId: 'run-ann' });
    const page = await (await browser.newContext({ viewport: { width: 1536, height: 860 }, serviceWorkers: 'block' })).newPage();
    await page.goto(`${app.address}/#/chat/run-ann`);
    await page.locator('#draft').waitFor({ timeout: 30_000 });
    const edges = () => page.evaluate(() => ({ off: document.documentElement.classList.contains('side-off'), main: document.querySelector('.stage-main').getBoundingClientRect().right, stage: document.querySelector('#stage').getBoundingClientRect().right, side: getComputedStyle(document.querySelector('.side.on') || document.body).width }));
    const toggle = async open => {
      if ((await edges()).off === !open) return;
      await page.locator('#draft').focus(); await page.keyboard.press('Control+.');
      await page.waitForFunction(want => document.documentElement.classList.contains('side-off') === want, !open);
      await page.waitForTimeout(500);
    };
    // 1536 gives the info panel 380 px, 1100 gives 300 px: neither is the 360 px the close used to assume.
    for (const width of [1536, 1100, 1280]) {
      await page.setViewportSize({ width, height: 860 });
      for (let round = 0; round < 2; round++) {
        await toggle(true);
        const open = await edges();
        assert.ok(open.main < open.stage - 250, `${width}: the open panel takes its place (${JSON.stringify(open)})`);
        await toggle(false);
        const closed = await edges();
        assert.ok(Math.abs(closed.stage - closed.main) <= 1, `${width}: with the panel closed the chat reaches the edge, no gap is left (${JSON.stringify(closed)})`);
      }
    }
  } finally {
    await browser.close();
    await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold a file a moment */ }
  }
});
