import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE };
const SHOTS = process.env.PHONE_SIDE_SHOTS;

test('on a phone the chat side panel starts closed, opens from its button in the head, and its X closes it', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-phone-side-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  app.store.put('run', 'agent-chat', { id: 'agent-chat', role: 'specialist', computer: thisComputer(), title: 'Builder', provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [] });
  app.store.put('specialist', 'builder', { id: 'builder', name: 'Builder', projectSlug: 'demo', purpose: 'Builds the demo app.', runId: 'agent-chat' });
  for (let index = 0; index < 20; index++) {
    app.store.event('agent-chat', 'human-message', { text: `Question ${index}` }, true);
    app.store.event('agent-chat', 'agent-text', { text: `Answer ${index}, a longer reply so the chat is taller than the phone screen.` }, true);
  }
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ ...PHONE, serviceWorkers: 'block' });
    // A side panel left open on the desktop must not open over the chat on a phone.
    await context.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-side-off', ''); });
    const page = await context.newPage();
    await page.goto(`${base}/#/run/agent-chat`);
    await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Answer 19'), null, { timeout: 20000 });
    const side = page.locator('.stage > .side');
    await page.waitForTimeout(300);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, '1-open-chat.png') });
    assert.equal(await side.isVisible(), false, 'the side panel covers the chat when it opens');
    { await page.locator('.head-more').click(); await page.locator('.ch-item[data-item="side"]').click(); }
    await side.locator('.side-x').waitFor({ state: 'visible' });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, '2-side-open.png') });
    { const box = await side.boundingBox(); assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 390, 844], 'it covers the whole screen'); }
    await side.locator('.side-x').tap();
    await page.waitForTimeout(300);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, '3-after-x.png') });
    assert.equal(await side.isVisible(), false, 'the X did not close the side panel');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Answer 19'), null, { timeout: 20000 });
    // A busy test machine can still be laying the page out after a reload; wait until the head button sits on the screen.
    await page.waitForFunction(() => { const box = document.querySelector('.chat-head .head-more')?.getBoundingClientRect(); return box && box.width > 0 && box.left >= 0 && box.right <= innerWidth && box.top >= 0; }, null, { timeout: 20000 }).catch(async error => { throw new Error(`${error.message} ${JSON.stringify(await page.evaluate(() => { const box = document.querySelector('.chat-head .head-more')?.getBoundingClientRect(); const stage = document.querySelector('.stage')?.getBoundingClientRect(); return { box: box && [box.left, box.top, box.right], vw: innerWidth, dw: document.documentElement.scrollWidth, sx: scrollX, sy: scrollY, stage: stage && [stage.left, stage.width], side: document.querySelector('.stage > .side')?.getBoundingClientRect().width, cls: document.querySelector('.stage')?.className, scrolled: [...document.querySelectorAll('*')].filter(node => node.scrollTop > 0).map(node => `${node.tagName.toLowerCase()}.${String(node.className).replace(/ +/g, '.')}=${node.scrollTop}/${node.scrollHeight}/${node.clientHeight}/${getComputedStyle(node).overflowY}`), focus: `${document.activeElement?.tagName}.${document.activeElement?.className}`, store: Object.keys(localStorage).filter(key => /side|pane/.test(key)).map(key => `${key}=${localStorage.getItem(key)}`) }; }))}`); });
    { await page.locator('.head-more').click(); await page.locator('.ch-item[data-item="side"]').click(); }
    await side.locator('.side-x').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert.equal(await side.isVisible(), false, 'Escape did not close the side panel');
    await context.close();
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
