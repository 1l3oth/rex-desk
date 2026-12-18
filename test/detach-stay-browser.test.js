import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

test('a chat in its own window never leaves its chat: Needs you opens in the main window on the clicked question, settings too, and the chat stays', { timeout: 150000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-detach-stay-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const repo = path.join(dir, 'projects', 'shop'); mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
  git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'start');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, catchUp: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const { store, desk } = app;
  let browser;
  try {
    store.saveConfig({ ...store.config(), tourDismissed: true });
    desk.memory.scan({ roots: [path.dirname(repo)] });
    const agent = desk.specialists.create({ name: 'Checkout Agent', projectSlug: 'shop' }), runId = `chat-${agent.id}`, stamp = new Date().toISOString();
    store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, state: 'waiting', title: 'Checkout Agent', createdAt: stamp, updatedAt: stamp });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId });
    store.event(runId, 'agent-text', { text: 'The cart fix is ready for your review.' }, true);
    store.put('interaction', 'review-1', { id: 'review-1', runId, kind: 'review', state: 'pending', title: 'Review the cart fix', createdAt: stamp });
    store.put('interaction', 'review-2', { id: 'review-2', runId, kind: 'review', state: 'pending', title: 'Review the price page', createdAt: new Date(Date.now() + 1000).toISOString() });
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', 'en'); });
    const main = await context.newPage(), errors = [];
    main.on('pageerror', error => errors.push(`main: ${error.message}`));
    await main.goto(`${app.address}/#/chat`);
    await main.locator('#stage').waitFor({ timeout: 30000 });
    const [chat] = await Promise.all([context.waitForEvent('page'), main.evaluate(id => { window.open(`/?embed=1&detached=1#/chat/${id}`, 'rex-chat-test', 'popup,width=430,height=780'); }, runId)]);
    chat.on('pageerror', error => errors.push(`chat: ${error.message}`));
    const open = chat.locator('.qcard', { hasText: 'Review the cart fix' }).getByRole('link', { name: 'Open in Needs you' });
    await open.waitFor({ timeout: 30000 });
    await open.click();
    await main.waitForFunction(() => location.hash.startsWith('#/inbox'), null, { timeout: 10000 });
    await main.locator('.ny-item.on[data-ny-pick="review-1"]').waitFor({ timeout: 15000 });
    assert.equal(await main.locator('.ny-item.on').count(), 1, 'only the clicked question is picked');
    assert.ok(await main.locator('.ny-item[data-ny-pick="review-1"]').evaluate(row => { const box = row.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; }), 'the clicked question is in view');
    assert.equal(new URL(chat.url()).hash, `#/chat/${runId}`, 'the chat window stays on its chat');
    assert.ok(await chat.getByText('The cart fix is ready for your review.').isVisible());
    await chat.evaluate(() => { location.hash = '#/settings'; });
    await main.waitForFunction(() => location.hash === '#/settings', null, { timeout: 10000 });
    await chat.waitForFunction(id => location.hash === `#/chat/${id}`, runId, { timeout: 10000 });
    assert.ok(await chat.getByText('The cart fix is ready for your review.').isVisible(), 'back on its chat, not a page with no way back');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
  }
});
