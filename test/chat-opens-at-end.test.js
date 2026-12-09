import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const SIZES = { phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE }, desktop: { viewport: { width: 1280, height: 800 } } };
const SHOTS = process.env.CHAT_END_SHOTS;

// How far the feed is from its end, in pixels (0 = the newest message is in view at the bottom).
const gap = page => page.evaluate(() => { const box = document.querySelector('#feed'); return box ? Math.round(box.scrollHeight - box.scrollTop - box.clientHeight) : -1; });
const settle = async (page, last) => {
  await page.waitForFunction(text => document.querySelector('#feed-inner')?.textContent.includes(text), last, { timeout: 20000 });
  await page.waitForTimeout(600);
};

test('a chat opens at its newest message on phone and desktop: first open, switching chats, reload, new messages', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-chat-end-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  for (const [id, name] of [['chat-a', 'Builder'], ['chat-b', 'Tester']]) {
    app.store.put('run', id, { id, role: 'specialist', computer: thisComputer(), title: name, provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [] });
    app.store.put('specialist', name.toLowerCase(), { id: name.toLowerCase(), name, projectSlug: 'demo', purpose: `${name} for the demo app.`, runId: id });
    for (let index = 0; index < 40; index++) {
      app.store.event(id, 'human-message', { text: `${name} question ${index}` }, true);
      app.store.event(id, 'agent-text', { text: `${name} answer ${index}.\n\nA longer reply with a few lines so the chat is much taller than the screen.\n\n- one\n- two\n- three` }, true);
    }
  }
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    for (const [size, options] of Object.entries(SIZES)) {
      const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
      await context.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); });
      const page = await context.newPage();
      await page.goto(`${base}/#/run/chat-a`);
      await settle(page, 'Builder answer 39');
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${size}-1-open.png`) });
      assert.ok(await gap(page) < 80, `${size}: first open is ${await gap(page)}px above the newest message`);
      await page.evaluate(() => { location.hash = '#/run/chat-b'; });
      await settle(page, 'Tester answer 39');
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${size}-2-switch.png`) });
      assert.ok(await gap(page) < 80, `${size}: after switching chats it is ${await gap(page)}px above the newest message`);
      await page.reload();
      await settle(page, 'Tester answer 39');
      assert.ok(await gap(page) < 80, `${size}: after reload it is ${await gap(page)}px above the newest message`);
      app.store.event('chat-b', 'agent-text', { text: 'Tester news 1, a new message.\n\nWith a second paragraph.' }, true);
      await settle(page, 'Tester news 1');
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${size}-3-new.png`) });
      assert.ok(await gap(page) < 80, `${size}: a new message at the end left it ${await gap(page)}px above the newest`);
      // New rows land right after a jump to the end, and the browser's scroll event for that jump arrives after them:
      // that is not the person scrolling up, so the feed keeps following.
      await page.evaluate(async () => {
        const box = document.querySelector('#feed'), inner = document.querySelector('#feed-inner');
        box.scrollTop = box.scrollHeight; await new Promise(done => requestAnimationFrame(() => setTimeout(done, 50)));
        const tall = document.createElement('div'); tall.style.height = '900px'; inner.append(tall);
        box.dispatchEvent(new Event('scroll'));
      });
      await page.waitForTimeout(400);
      assert.ok(await gap(page) < 80, `${size}: rows that grew the feed right after a jump stopped it following, ${await gap(page)}px above the newest`);
      await context.close();
    }
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
