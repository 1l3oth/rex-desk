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
    let text = '';
    for (const word of ['The', 'live', 'reply', 'streams', 'in', 'word', 'by', 'word.']) {
      text = `${text} ${word}`.trim();
      app.desk.store.emit('partial', { runId: 'chat-a', text: word.endsWith('.') ? `${text}\n\n${'More of the reply. '.repeat(20)}` : text });
      await page.waitForTimeout(60);
    }
    await showing('chat-a', 'The live reply streams in word by word.');
    await page.waitForTimeout(400);
    assert.ok(await below() <= 2, `follows the streaming reply (${await below()}px below)`);

    await page.evaluate(() => { document.getElementById('feed').scrollTop = 0; });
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

    await page.evaluate(() => { document.getElementById('feed').scrollTop = 0; });
    await page.waitForTimeout(300);
    await page.reload();
    await showing('chat-a', 'Answer 30 in chat-a');
    await page.waitForTimeout(1200);
    assert.ok(await below() <= 2, `reopening the app opens at the newest message (${await below()}px below)`);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { }
  }
});
