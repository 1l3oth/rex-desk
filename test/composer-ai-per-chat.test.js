import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

// Sends are caught in the browser, so no AI runs.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });

for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  test(`each chat keeps its own AI under the message box (${label})`, async () => {
    const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-ai-pick-'));
    const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
    const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
    const at = new Date().toISOString();
    app.store.put('run', 'chat-a', { id: 'chat-a', role: 'worker', title: 'Chat A', provider: 'claude', state: 'finished', createdAt: at });
    app.store.put('run', 'chat-b', { id: 'chat-b', role: 'worker', title: 'Chat B', provider: 'codex', state: 'finished', createdAt: at });
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext({ viewport, bypassCSP: true })).newPage();
      const sent = [];
      await page.route('**/api/runs/*/resume', route => { sent.push({ run: route.request().url().split('/runs/')[1].split('/')[0], ...route.request().postDataJSON() }); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
      const provider = () => page.locator('#opt-provider').inputValue();
      const open = async id => { await page.goto(`${base}/#/run/${id}`, { waitUntil: "domcontentloaded", timeout: 60000 }); await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' }); await page.waitForSelector('#opt-provider', { state: 'attached', timeout: 30000 }); };

      await open('chat-a');
      assert.equal(await provider(), 'claude');
      await page.locator('.composer [data-pick="opt-provider"] .pick2-btn').click();
      await page.locator('.pop .pop-item', { hasText: 'Gemini' }).click();
      assert.equal(await provider(), 'gemini');

      await page.evaluate(() => { location.hash = '#/run/chat-b'; });
      await page.waitForFunction(() => document.getElementById('opt-provider')?.value === 'codex', null, { timeout: 15000 }).catch(() => {});
      assert.equal(await provider(), 'codex', 'chat B shows its own AI, not the one picked in chat A');
      await page.locator('#draft').fill('Hello B');
      await page.locator('[data-action="send"]').click();
      for (let i = 0; i < 50 && !sent.length; i++) await page.waitForTimeout(100);
      assert.equal(sent[0]?.run, 'chat-b'); assert.equal(sent[0]?.provider, 'codex', 'chat B\'s message goes out on its own AI');

      await page.evaluate(() => { location.hash = '#/run/chat-a'; });
      await page.waitForFunction(() => document.getElementById('opt-provider')?.value === 'gemini', null, { timeout: 15000 }).catch(() => {});
      assert.equal(await provider(), 'gemini', 'chat A keeps what was picked in it');
      await page.locator('#draft').fill('Hello A');
      await page.locator('[data-action="send"]').click();
      for (let i = 0; i < 50 && sent.length < 2; i++) await page.waitForTimeout(100);
      assert.equal(sent[1]?.run, 'chat-a'); assert.equal(sent[1]?.provider, 'gemini');
      await page.screenshot({ path: path.join(process.env.REX_SHOT_DIR || dir, `ai-pick-${label}.png`) });
    } finally {
      await browser.close(); await app.close?.();
      if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
    }
  });
}

for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  test(`mode is per chat and a canceled AI switch keeps the old AI (${label})`, async () => {
    const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-ai-pick2-'));
    const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
    const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
    const at = new Date().toISOString();
    app.store.put('run', 'chat-a', { id: 'chat-a', role: 'worker', title: 'Chat A', provider: 'claude', sessionId: 'sess-a', state: 'finished', createdAt: at });
    app.store.put('run', 'chat-b', { id: 'chat-b', role: 'worker', title: 'Chat B', provider: 'claude', state: 'finished', createdAt: at });
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext({ viewport, bypassCSP: true })).newPage();
      const sent = [];
      await page.route('**/api/runs/*/resume', route => { sent.push({ run: route.request().url().split('/runs/')[1].split('/')[0], ...route.request().postDataJSON() }); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
      const value = id => page.locator(`#${id}`).inputValue();
      const open = async id => { await page.goto(`${base}/#/run/${id}`); await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' }); await page.waitForSelector('#opt-mode', { state: 'attached', timeout: 15000 }); };
      const go = async id => { await page.evaluate(h => { location.hash = h; }, `#/run/${id}`); await page.waitForFunction(title => document.querySelector('.stage-head .head-title h1')?.textContent === title, id === 'chat-a' ? 'Chat A' : 'Chat B', { timeout: 15000 }); await page.waitForTimeout(600); };
      // A slow runner can redraw the composer right after the click and close the menu, so the picker is opened again, at most twice more.
      const choose = async (pick, text) => { for (let tries = 0; ; tries++) { await page.locator(`.composer [data-pick="${pick}"] .pick2-btn`).click(); const item = page.locator('.pop .pop-item', { hasText: text }); try { await item.waitFor({ timeout: 5000 }); await item.click(); return; } catch (error) { if (tries >= 2) throw error; } } };
      const sendOn = async (text, count) => { await page.locator('#draft').fill(text); await page.locator('[data-action="send"]').click(); for (let i = 0; i < 50 && sent.length < count; i++) await page.waitForTimeout(100); return sent[count - 1]; };

      await open('chat-b');
      const defaultMode = await value('opt-mode');
      assert.notEqual(defaultMode, 'bypassPermissions');
      await go('chat-a');
      await choose('opt-mode', 'Dangerous');
      assert.equal(await value('opt-mode'), 'bypassPermissions');
      await go('chat-b');
      assert.equal(await value('opt-mode'), defaultMode, 'chat B does not get chat A\'s Dangerous mode');
      assert.notEqual((await sendOn('Hello B', 1))?.permissionMode, 'bypassPermissions');
      await page.reload(); await page.addStyleTag({ content: '.tour-back{display:none!important}' }); await page.waitForSelector('#opt-mode', { state: 'attached', timeout: 15000 });
      assert.notEqual(await value('opt-mode'), 'bypassPermissions', 'a reload does not carry it over either');

      await go('chat-a');
      assert.equal(await value('opt-provider'), 'claude');
      await choose('opt-provider', 'Codex');
      await page.locator('[data-confirm="no"]').click();
      await page.waitForTimeout(300);
      assert.equal(await value('opt-provider'), 'claude', 'a canceled switch puts the old AI back');
      assert.equal((await sendOn('Hello A', 2))?.provider, 'claude', 'the message still goes out on the old AI');
    } finally {
      await browser.close(); await app.close?.();
      if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
    }
  });
}

test('a confirmed AI switch uses the new AI\'s defaults and lands on the chat it was picked in', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-ai-pick3-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const at = new Date().toISOString();
  app.store.put('run', 'chat-a', { id: 'chat-a', role: 'worker', title: 'Chat A', provider: 'claude', sessionId: 'sess-a', permissionMode: 'bypassPermissions', effort: 'max', state: 'finished', createdAt: at });
  app.store.put('run', 'chat-c', { id: 'chat-c', role: 'worker', title: 'Chat C', provider: 'claude', sessionId: 'sess-c', state: 'finished', createdAt: at });
  app.store.put('run', 'chat-d', { id: 'chat-d', role: 'worker', title: 'Chat D', provider: 'claude', state: 'finished', createdAt: at });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true })).newPage();
    const sent = [];
    await page.route('**/api/runs/*/resume', route => { sent.push({ run: route.request().url().split('/runs/')[1].split('/')[0], ...route.request().postDataJSON() }); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
    const value = id => page.locator(`#${id}`).inputValue();
    const go = async id => { await page.evaluate(h => { location.hash = h; }, `#/run/${id}`); await page.waitForTimeout(600); };
    const sendOn = async (text, count) => { await page.locator('#draft').fill(text); await page.locator('[data-action="send"]').click(); for (let i = 0; i < 200 && sent.length < count; i++) await page.waitForTimeout(100); return sent[count - 1]; };
    const pickCodex = async () => { await page.locator('.composer [data-pick="opt-provider"] .pick2-btn').click(); await page.locator('.pop .pop-item', { hasText: 'Codex' }).click(); await page.locator('[data-confirm="yes"]').waitFor({ timeout: 5000 }); };
    await page.goto(`${base}/#/run/chat-a`); await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' }); await page.waitForSelector('#opt-mode', { state: 'attached', timeout: 15000 });

    assert.equal(await value('opt-mode'), 'bypassPermissions');
    await pickCodex(); await page.locator('[data-confirm="yes"]').click(); await page.waitForTimeout(300);
    assert.equal(await value('opt-provider'), 'codex');
    assert.notEqual(await value('opt-mode'), 'bypassPermissions', 'Dangerous does not carry from Claude to Codex');
    const first = await sendOn('Hello A', 1);
    assert.equal(first?.provider, 'codex'); assert.notEqual(first?.permissionMode, 'bypassPermissions'); assert.notEqual(first?.effort, 'max');

    // The switch question sits under the message box of the chat it was asked in: leaving that chat drops it, so it never switches another chat.
    await go('chat-c'); await pickCodex();
    await go('chat-d'); await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-confirm="yes"]').count(), 0, 'the question does not follow to chat D');
    assert.equal(await value('opt-provider'), 'claude', 'the open chat D is not switched');
    assert.equal((await sendOn('Hello D', 2))?.provider, 'claude');
    await go('chat-c');
    assert.equal(await value('opt-provider'), 'claude', 'chat C is not switched without a yes');
    await pickCodex(); await page.locator('[data-confirm="yes"]').click(); await page.waitForTimeout(300);
    assert.equal(await value('opt-provider'), 'codex', 'chat C, where it was picked, is switched');
    const third = await sendOn('Hello C', 3);
    assert.equal(third?.run, 'chat-c'); assert.equal(third?.provider, 'codex');
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
