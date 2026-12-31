import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

test('a reply streams into the open chat after a refused first stream, and chats open and stay at the newest message', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-live-reply-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); mkdirSync(process.env.REX_DESK_MEMORY);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const store = app.desk.store, at = new Date().toISOString();
  store.saveConfig({ ...store.publicConfig(), tourDismissed: true });
  for (const id of ['chat-a', 'chat-b']) {
    store.put('run', id, { id, role: 'worker', title: `Chat ${id}`, provider: 'claude', state: 'running', sessionId: 's1', createdAt: at, taskIds: [] });
    for (let i = 1; i <= 30; i++) { store.event(id, 'human-message', { text: `Question ${i} in ${id}.` }, true); store.event(id, 'agent-text', { text: `Answer ${i} in ${id}, with a few lines of text so the chat is taller than the window.` }, true); }
  }
  let browser;
  try {
    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })).newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    let refused = 0;
    // The desk is still opening: the first stream is refused, which a browser never retries by itself.
    await page.route('**/api/events', route => { if (refused++ === 0) return route.fulfill({ status: 503, body: 'starting' }); return route.continue(); });
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const below = () => page.evaluate(() => { const feed = document.getElementById('feed'); return Math.round(feed.scrollHeight - feed.scrollTop - feed.clientHeight); });
    const showing = (id, text) => page.waitForFunction(([want]) => document.querySelector('#feed-inner')?.textContent.includes(want), [text], { timeout: 30000 }).then(() => id);

    await page.goto(`${base}/#/chat/chat-a`);
    await showing('chat-a', 'Answer 30 in chat-a');
    await page.waitForTimeout(800);
    assert.ok(await below() <= 2, `opens at the newest message (${await below()}px below)`);

    await page.waitForFunction(() => performance.getEntriesByType('resource').filter(entry => entry.name.endsWith('/api/events')).length >= 1, null, { timeout: 15000 });
    await page.waitForTimeout(2500);
    assert.ok(refused >= 2, 'the refused stream is opened again');
    // React writes a field's name again each time it draws the message box, also when nothing in it is new.
    await page.evaluate(() => {
      window.__drawn = 0;
      const watch = new MutationObserver(list => { window.__drawn += list.length; });
      watch.observe(document.querySelector('.composer'), { attributes: true, childList: true, subtree: true });
    });
    let text = '';
    for (const word of ['The', 'live', 'reply', 'streams', 'in', 'word', 'by', 'word.']) {
      text = `${text} ${word}`.trim();
      app.desk.store.emit('partial', { runId: 'chat-a', text: word.endsWith('.') ? `${text}\n\n${'More of the reply. '.repeat(20)}` : text });
      await page.waitForTimeout(60);
      // The page itself is drawn once, when the reply begins.
      if (word === 'The') { await showing('chat-a', 'The'); await page.evaluate(() => { window.__drawn = 0; }); }
    }
    await showing('chat-a', 'The live reply streams in word by word.');
    assert.equal(await page.evaluate(() => window.__drawn), 0, 'a written word draws its own bubble, not the message box too');
    await page.waitForTimeout(400);
    assert.ok(await below() <= 2, `follows the streaming reply (${await below()}px below)`);

    // Scrolled up the way a person does (the wheel): the app no longer counts a scroll made by code as the person leaving the end.
    const feed = await page.locator('#feed').boundingBox(); await page.mouse.move(feed.x + feed.width / 2, feed.y + feed.height / 2);
    for (let step = 0; step < 6; step++) { await page.mouse.wheel(0, -400); await page.waitForTimeout(80); }
    await page.waitForTimeout(300);
    app.desk.store.emit('partial', { runId: 'chat-a', text: `${text} And more.` });
    await showing('chat-a', 'And more.');
    assert.ok(await below() > 200, 'a person who scrolled up is not pulled down');

    await page.evaluate(() => { location.hash = '#/chat/chat-b'; });
    await showing('chat-b', 'Answer 30 in chat-b');
    await page.waitForTimeout(800);
    assert.ok(await below() <= 2, `the next chat opens at the newest message, not the old chat's place (${await below()}px below)`);

    await page.evaluate(() => { location.hash = '#/chat/chat-a'; });
    await showing('chat-a', 'Answer 30 in chat-a');
    await page.waitForTimeout(800);
    assert.ok(await below() <= 2, `coming back opens at the newest message (${await below()}px below)`);

    await page.evaluate(() => { const feed = document.getElementById('feed'); feed.dispatchEvent(new WheelEvent('wheel', { deltaY: -3000 })); feed.scrollTop = 0; });
    // The place is saved 300 ms after the last scroll: reload only once it is kept.
    await page.waitForFunction(() => (JSON.parse(localStorage.getItem('rex-last-chat-v1') || '{}').fromEnd || 0) > 200);
    await page.reload();
    await showing('chat-a', 'Answer 30 in chat-a');
    await page.waitForTimeout(1200);
    assert.ok(await below() > 200, `a reload goes back to the place being read, not the newest message (${await below()}px below)`);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { }
  }
});

test('Clear conversation asks in a small dialog, Escape cancels, and clearing leaves the side panel open', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-clear-ui-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); mkdirSync(process.env.REX_DESK_MEMORY);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const store = app.desk.store, at = new Date().toISOString(), shots = process.env.L550_SHOTS;
  store.saveConfig({ ...store.publicConfig(), tourDismissed: true });
  store.put('specialist', 'a1', { id: 'a1', name: 'Ann', projectSlug: 'demo', runId: 'run-a1' });
  store.put('run', 'run-a1', { id: 'run-a1', specialistId: 'a1', role: 'specialist', title: 'Ann', provider: 'claude', state: 'finished', sessionId: 's1', createdAt: at, taskIds: [] });
  for (let i = 1; i <= 6; i++) { store.event('run-a1', 'human-message', { text: `Question ${i}.` }, true); store.event('run-a1', 'agent-text', { text: `Answer ${i}.` }, true); }
  let browser;
  try {
    browser = await chromium.launch();
    for (const device of [{ viewport: { width: 1280, height: 800 } }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]) {
      const width = device.viewport.width;
      const page = await (await browser.newContext({ ...device, serviceWorkers: 'block' })).newPage();
      const errors = [], fresh = []; page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/runs/run-a1/fresh')) fresh.push(1); });
      await page.goto(`http://127.0.0.1:${app.server.address().port}/#/chat/run-a1`);
      await page.waitForFunction(() => /Answer 6\.|Show earlier messages/.test(document.querySelector('#feed-inner')?.textContent || ''), null, { timeout: 30000 });
      if (width < 700) { await page.locator('.head-more').click(); await page.locator('.ch-item[data-item="side"]').click(); }
      await page.locator('#side.on').waitFor({ state: 'visible', timeout: 10000 });
      const ask = async () => { await page.fill('#draft', '/clear'); await page.press('#draft', 'Enter'); await page.waitForSelector('.confirm-back .dialog.confirm', { timeout: 10000 }); };
      await ask();
      assert.equal((await page.textContent('.confirm-back .confirm-text')).trim(), 'Clear conversation?', `${width}: short title`);
      if (shots) await page.screenshot({ path: path.join(shots, `after-clear-dialog-${width}.png`) });
      await page.keyboard.press('Escape');
      await page.waitForSelector('.confirm-back', { state: 'detached', timeout: 5000 });
      assert.equal(fresh.length, 0, `${width}: Escape cancels`);
      await ask();
      await page.click('.confirm-back [data-confirm="yes"]');
      await page.waitForFunction(() => document.body.textContent.includes('Your next message starts a fresh session'), null, { timeout: 10000 });
      await page.waitForTimeout(600);
      assert.equal(fresh.length, 1, `${width}: Clear clears once`);
      assert.ok(await page.isVisible('#side.on'), `${width}: the side panel stays open`);
      if (shots) await page.screenshot({ path: path.join(shots, `after-cleared-${width}.png`) });
      assert.deepEqual(errors, []);
      await page.context().close();
    }
  } finally {
    await browser?.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { }
  }
});
