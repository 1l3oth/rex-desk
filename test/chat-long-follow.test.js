import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const gap = page => page.evaluate(() => { const box = document.querySelector('#feed'); return Math.round(box.scrollHeight - box.scrollTop - box.clientHeight); });
// The message the reader is looking at (the one in the middle of the feed) and how far it is from the feed's top edge.
const inView = page => page.evaluate(() => {
  const box = document.querySelector('#feed').getBoundingClientRect();
  const row = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('.msg');
  return row ? { text: row.textContent.match(/Reply \d+\./)?.[0], top: Math.round(row.getBoundingClientRect().top - box.top) } : null;
});
const where = (page, text) => page.evaluate(text => {
  const box = document.querySelector('#feed').getBoundingClientRect();
  const row = [...document.querySelectorAll('#feed .msg')].find(item => item.textContent.includes(text));
  return row ? Math.round(row.getBoundingClientRect().top - box.top) : null;
}, text);
const reply = index => `Reply ${index}.\n\nA reply long enough to wrap over a few lines, so a chat of many of them is far taller than the screen.\n\n- one\n- two`;

test('a long chat opens and stays at its newest message while new replies push the oldest out of the loaded window, and leaves a reader where they are', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-chat-long-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  app.store.put('run', 'long', { id: 'long', role: 'specialist', computer: thisComputer(), title: 'Builder', provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [] });
  app.store.put('specialist', 'builder', { id: 'builder', name: 'Builder', projectSlug: 'demo', purpose: 'Builder for the demo app.', runId: 'long' });
  for (let index = 0; index < 200; index++) app.store.event('long', 'agent-text', { text: reply(index) }, true);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${app.server.address().port}/#/run/long`);
    await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Reply 199.'), null, { timeout: 20000 });
    await page.waitForTimeout(600);
    assert.ok(await gap(page) < 80, `opens ${await gap(page)}px above the newest`);
    for (let index = 200; index < 206; index++) {
      app.store.event('long', 'agent-text', { text: reply(index) }, true);
      await page.waitForFunction(text => document.querySelector('#feed-inner')?.textContent.includes(text), `Reply ${index}.`, { timeout: 20000 });
      await page.waitForTimeout(400);
      assert.ok(await gap(page) < 80, `reply ${index} left the chat ${await gap(page)}px above the newest`);
    }
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Reply 205.'), null, { timeout: 20000 });
    await page.waitForTimeout(600);
    assert.ok(await gap(page) < 80, `after reload it is ${await gap(page)}px above the newest`);
    // The person scrolls up to read: new replies keep them where they are.
    await page.mouse.move(640, 400);
    for (let step = 0; step < 4; step++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(150); }
    await page.waitForTimeout(400);
    const reading = await inView(page);
    assert.ok(reading?.text, 'no message in the middle of the feed');
    assert.ok(await gap(page) > 500, `scrolling up did not leave the end (${await gap(page)}px)`);
    for (let index = 206; index < 209; index++) {
      app.store.event('long', 'agent-text', { text: reply(index) }, true);
      await page.waitForFunction(text => document.querySelector('#feed-inner')?.textContent.includes(text), `Reply ${index}.`, { timeout: 20000 });
      await page.waitForTimeout(400);
    }
    assert.ok(await gap(page) > 500, `a new reply pulled the reader down to ${await gap(page)}px from the newest`);
    const now = await where(page, reading.text);
    assert.ok(now !== null && Math.abs(now - reading.top) < 40, `the message being read moved from ${reading.top}px to ${now}px`);
    assert.equal(await page.locator('#to-end').isHidden(), false, 'no way back to the newest while reading above');
    await context.close();
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
