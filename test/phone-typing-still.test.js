import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

// On a phone the chat redrew itself from nothing while the person typed: each live update fetched the chat's messages and
// drew the whole stage again (0.0.146), so the message box was replaced, the keyboard closed and the caret jumped. Typing
// while an agent replies must leave the box and the messages on screen alone; only new messages are added.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

test('typing on a phone while an agent replies keeps the message box and the messages still', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-phone-typing-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const at = new Date().toISOString();
  app.store.put('run', 'chat', { id: 'chat', role: 'worker', title: 'Phone chat', provider: 'claude', state: 'running', createdAt: at });
  app.store.event('chat', 'human-message', { text: 'Fix the phone chat' }, true);
  app.store.event('chat', 'agent-text', { text: 'Looking at it now.' }, true);
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  let ticker;
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE, bypassCSP: true });
    const page = await context.newPage();
    await page.goto(`${base}/#/run/chat`);
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await page.waitForSelector('#draft', { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Looking at it now.'), null, { timeout: 15000 });
    // The relay is slow: a chat's messages take a moment to come back, as they do through api.rexdesk.dev.
    await page.route('**/api/runs/chat/messages*', async route => { await new Promise(resolve => setTimeout(resolve, 700)); await route.continue(); });
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      window.__draft = document.getElementById('draft'); window.__first = document.querySelector('#feed-inner > *');
      window.__removed = 0; window.__blur = 0;
      new MutationObserver(list => { for (const record of list) window.__removed += record.removedNodes.length; }).observe(document.getElementById('stage'), { childList: true, subtree: true });
      window.__draft.addEventListener('blur', () => { window.__blur++; });
    });
    await page.locator('#draft').tap();
    // The agent keeps replying while the person types: a new message every 400 ms.
    let count = 0;
    ticker = setInterval(() => { app.store.event('chat', 'agent-text', { text: `Step ${++count} done.` }, true); }, 400);
    const text = 'This is a long message typed on the phone while the agent replies';
    // Typed in bursts with short pauses, the way a person types, so live updates land between and during the bursts.
    // Letters go in the way a phone's on-screen keyboard sends them (text input, no hardware key presses).
    for (const word of text.split(' ')) { for (const letter of `${word} `) { await page.keyboard.insertText(letter); await page.waitForTimeout(40); } await page.waitForTimeout(word.length > 4 ? 1400 : 200); }
    clearInterval(ticker); ticker = null;
    await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Step 3 done.'), null, { timeout: 15000 });
    const seen = await page.evaluate(() => ({
      sameBox: document.getElementById('draft') === window.__draft, focused: document.activeElement === window.__draft,
      value: window.__draft.value, caret: window.__draft.selectionStart, blur: window.__blur,
      sameFirst: document.querySelector('#feed-inner > *') === window.__first,
    }));
    await page.screenshot({ path: path.join(process.env.TYPING_SHOT_DIR || dir, 'phone-typing-still.png') });
    assert.ok(count >= 5, 'messages kept arriving while typing');
    assert.equal(seen.sameBox, true, 'the message box is the same element: it was never drawn again');
    assert.equal(seen.focused, true, 'the box keeps its focus (the phone keyboard stays open)');
    assert.equal(seen.blur, 0, 'the box never lost focus while typing');
    assert.equal(seen.value, `${text} `, 'every letter typed is kept');
    assert.equal(seen.caret, seen.value.length, 'the caret stays at the end of what was typed');
    assert.equal(seen.sameFirst, true, 'messages already on screen are not drawn again');
  } finally {
    if (ticker) clearInterval(ticker);
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
