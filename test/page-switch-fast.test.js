import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

// On the phone, every page but a chat stayed on the old page until the whole /state (and then the page's own data) had
// come over the relay: Tasks and Market took a second or more per tap. Each page now shows at once from what the page
// already holds and fills in when the answers land. Here the desk's answers are held back, and the page must still switch.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

test('Tasks and Market show at once on a phone while the desk is slow to answer', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-page-switch-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.publicConfig(), tourDismissed: true });
  app.store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [] });
  app.store.event('main-chat', 'agent-text', { text: 'Main chat reply is here.' }, true);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ ...PHONE, bypassCSP: true, serviceWorkers: 'block' });
    const page = await context.newPage();
    let slow = false;
    await page.route('**/api/**', async route => { if (slow && !route.request().url().includes('/api/events')) await new Promise(resolve => setTimeout(resolve, 4000)); return route.continue().catch(() => {}); });
    await page.goto(`http://127.0.0.1:${app.server.address().port}/#/main`);
    await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Main chat reply is here.'), null, { timeout: 30000 });
    slow = true;
    for (const [type, title, ready] of [['tasks', 'Tasks', ''], ['market', 'Market', '.page.mk']]) {
      const took = await page.evaluate(async ({ type, title, ready }) => {
        const t0 = performance.now(); window.__rexCtx.open(type);
        return await new Promise(resolve => { const tick = () => {
          const shown = [...document.querySelectorAll('#stage h1')].some(el => el.textContent.trim() === title) && (!ready || document.querySelector(ready));
          if (shown || performance.now() - t0 > 3000) return resolve(shown ? Math.round(performance.now() - t0) : -1);
          requestAnimationFrame(tick); }; tick(); });
      }, { type, title, ready });
      assert.ok(took >= 0 && took < 1500, `${title} should show before the desk answers (took ${took} ms)`);
    }
    await context.close();
  } finally {
    await browser.close(); app.server.close(); await app.desk?.shutdown?.().catch(() => {});
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* the store file can still be held for a moment on Windows */ }
  }
});

// A :has() rule whose subject is every child (like .boot:has(h2)>*) made the browser restyle the whole page each time a
// heading came or went anywhere, about 0.3 s per redraw on a phone. The loading screen uses a class instead.
test('no stylesheet has a :has(h2) rule', () => {
  const folder = new URL('../public/', import.meta.url);
  for (const name of readdirSync(folder).filter(file => file.endsWith('.css'))) assert.ok(!/:has\(\s*h2\s*\)/.test(readFileSync(new URL(name, folder), 'utf8')), name);
});
