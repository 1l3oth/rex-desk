import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { webkitTurn } from './webkit-turn.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

// 63c2c26b: the agent worked on long after the message, so its saved copy fell off the chat's first page and the page kept its own copy as "Not picked up yet", drawn after the reply.
test('a message the agent picked up and answered after a long run shows no "Not picked up yet", on desktop and phone', { timeout: 300000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-picked-up-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let browser, release;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    for (const [name, shape] of [['desktop', { viewport: { width: 1280, height: 860 } }], ['phone', { viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, userAgent: IPHONE }]]) {
      const runId = `chat-${name}`, at = new Date(Date.now() - 60000).toISOString();
      app.store.put('run', runId, { id: runId, role: 'worker', title: `Chat ${name}`, provider: 'claude', state: 'finished', createdAt: at });
      app.store.event(runId, 'agent-text', { text: 'Ready.' }, true);
      const context = await browser.newContext({ ...shape, bypassCSP: true });
      const page = await context.newPage();
      await page.addInitScript(() => { try { localStorage.setItem('rex-install-guide-seen', '1'); } catch {} });
      await page.goto(`${base}/#/chat/${runId}`, { timeout: 90000 });
      await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
      const box = page.locator('.composer textarea').first();
      await box.waitFor({ timeout: 60000 });
      await box.fill('find the showtime first');
      await box.press('Enter');
      await page.waitForFunction(() => document.querySelector('.feed-flow')?.textContent.includes('find the showtime first'), null, { timeout: 15000 });
      // The agent takes it and works through many steps, then answers.
      for (let index = 0; index < 70; index++) app.store.event(runId, 'agent-tool', { id: `t${index}`, tool: 'Bash', input: { command: `step ${index}` } }, true);
      app.store.event(runId, 'agent-text', { text: 'Here are the showtimes.' }, true);
      app.store.put('run', runId, { ...app.store.get('run', runId), state: 'finished' });
      await page.waitForFunction(() => document.querySelector('.feed-flow')?.textContent.includes('Here are the showtimes.'), null, { timeout: 30000 });
      // Past the 20 s after which an unmatched copy says "Not picked up yet".
      await page.waitForTimeout(22000);
      const seen = await page.evaluate(() => ({ stuck: document.querySelectorAll('.msg.mine.sending').length, text: document.querySelector('.feed-flow')?.textContent || '' }));
      if (process.env.REX_SHOTS) await page.screenshot({ path: path.join(process.env.REX_SHOTS, `picked-up-${name}.png`) });
      assert.equal(seen.stuck, 0, `${name}: the sent copy left once the agent took it`);
      assert.ok(!seen.text.includes('Not picked up yet'), `${name}: no "Not picked up yet"`);
      await context.close();
    }
  } finally {
    await browser?.close().catch(() => {}); await app.close?.(); release?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
