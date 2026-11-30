import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

// 0.0.146 looked up Rex Agent's chat before the first /state had arrived, so the very first refresh threw and the app showed
// "Rex Desk is unavailable" forever: on the first open on desktop and phone, and on reopening the phone app with Rex Agent's
// chat last open. A fresh page must reach the main screen, ask for /api/state and show Rex Agent's messages.
// REX_TEST_PUBLIC points at another public/ folder (an older commit's) to run the same check against it.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE };
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const CASES = [
  { name: 'desktop first open', device: DESKTOP },
  { name: 'phone first open', device: PHONE },
  { name: 'phone reopen, Rex Agent chat last open, no saved messages', device: PHONE, reopen: true },
  { name: 'phone reopen, Rex Agent chat last open, saved messages', device: PHONE, reopen: true, cache: true },
  { name: 'desktop reopen, Rex Agent chat last open, saved messages', device: DESKTOP, reopen: true, cache: true },
];

test('a fresh page reaches the main screen and shows Rex Agent\'s chat', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-first-open-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const at = new Date().toISOString();
  app.store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
  app.store.event('main-chat', 'human-message', { text: 'Hello Rex Agent' }, true);
  app.store.event('main-chat', 'agent-text', { text: 'Main chat reply is here.' }, true);
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const saved = await (await fetch(`${base}/api/runs/main-chat/messages?limit=60`, { headers: { 'x-rex-desk': '1' } })).json();
  const other = process.env.REX_TEST_PUBLIC;
  const browser = await chromium.launch();
  const failed = [];
  try {
    for (const item of CASES) {
      const context = await browser.newContext({ ...item.device, bypassCSP: true, serviceWorkers: 'block' });
      if (other) await context.route('**/*', async route => {
        const file = path.join(other, new URL(route.request().url()).pathname.slice(1));
        if (/\.(?:js|css|json|html)$/.test(file) && existsSync(file) && !file.includes(`${path.sep}api${path.sep}`)) {
          const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'text/html';
          return route.fulfill({ status: 200, contentType: `${type}; charset=utf-8`, body: readFileSync(file) });
        }
        return route.continue();
      });
      await context.addInitScript(({ reopen, cache, saved }) => {
        if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1');
        localStorage.clear();
        if (reopen) { localStorage.setItem('rex-desk-view', JSON.stringify({ type: 'main', id: '' })); localStorage.setItem('rex-last-chat', JSON.stringify({ type: 'main', id: '' })); }
        if (cache) localStorage.setItem('rex-msg-cache', JSON.stringify({ 'main-chat': { at: Date.now(), events: saved } }));
      }, { reopen: !!item.reopen, cache: !!item.cache, saved });
      const page = await context.newPage();
      let asked = 0; page.on('request', request => { if (new URL(request.url()).pathname === '/api/state') asked++; });
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.goto(`${base}/`);
      const opened = await page.waitForFunction(() => document.querySelector('.chat-shell') && document.querySelector('#feed-inner')?.textContent.includes('Main chat reply is here.'), null, { timeout: 15000 }).then(() => true, () => false);
      const seen = await page.evaluate(() => ({ unavailable: !!document.querySelector('.boot-failed'), text: document.body.innerText.slice(0, 200) }));
      if (item.name === 'desktop first open' && process.env.FIRST_OPEN_SHOT) await page.screenshot({ path: process.env.FIRST_OPEN_SHOT });
      if (!opened || seen.unavailable || !asked) failed.push(`${item.name}: opened=${opened} unavailable=${seen.unavailable} stateAsked=${asked} errors=${errors.join(' | ')} text=${JSON.stringify(seen.text)}`);
      await context.close();
    }
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
  assert.deepEqual(failed, []);
});
