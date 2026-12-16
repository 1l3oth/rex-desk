import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { webkitTurn } from './webkit-turn.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';

// What a real iOS 26+ home-screen app reports (WebKit 301994): screen 874, innerHeight = 100dvh = visualViewport = 812,
// insets 62 top and 34 bottom; iOS paints its own strip over the last 62 px, so nothing the page draws below 812 is seen.
const DEVICE = { screen: 874, view: 812, top: 62, bottom: 34, keyboard: 336 };

test('in the installed iPhone app the whole message box sits just above the bottom edge, keyboard down and up', { timeout: 240000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-iphone-app-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let browser, release;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    const at = new Date().toISOString();
    app.store.put('run', 'chat-app', { id: 'chat-app', role: 'worker', title: 'Chat', provider: 'claude', state: 'finished', createdAt: at });
    app.store.event('chat-app', 'agent-text', { text: 'Ready.' }, true);
    const context = await browser.newContext({ viewport: { width: 402, height: DEVICE.view }, isMobile: true, hasTouch: true, userAgent: IPHONE, bypassCSP: true, serviceWorkers: 'block' });
    await context.route(/\.css(\?|$)/, async route => {
      const answer = await route.fetch();
      const css = (await answer.text()).replace(/env\(safe-area-inset-top(,[^)]*)?\)/g, `${DEVICE.top}px`).replace(/env\(safe-area-inset-bottom(,[^)]*)?\)/g, `${DEVICE.bottom}px`);
      await route.fulfill({ response: answer, body: css });
    });
    const page = await context.newPage();
    await page.addInitScript(device => {
      try { localStorage.setItem('rex-install-guide-seen', '1'); } catch { /* storage off */ }
      Object.defineProperty(Screen.prototype, 'height', { get: () => device.screen });
      Object.defineProperty(Screen.prototype, 'width', { get: () => 402 });
      Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true });
      const media = window.matchMedia.bind(window);
      window.matchMedia = query => query.includes('display-mode: standalone') ? { matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : media(query);
      const real = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height');
      window.__keyboard = 0;
      Object.defineProperty(VisualViewport.prototype, 'height', { get() { return real.get.call(this) - window.__keyboard; } });
    }, DEVICE);
    await page.goto(`${base}/#/chat/chat-app`, { timeout: 90000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await page.locator('.composer textarea').first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(800);
    const measure = () => page.evaluate(() => {
      const box = document.querySelector('.composer .box2') || document.querySelector('.composer');
      const parts = [...document.querySelectorAll('.composer button, .composer textarea')].filter(node => node.getBoundingClientRect().height > 0);
      return { inner: innerHeight, box: Math.round(box.getBoundingClientRect().bottom), lowest: Math.round(Math.max(...parts.map(node => node.getBoundingClientRect().bottom))), kb: document.documentElement.classList.contains('kb-open') };
    });
    const shot = async name => { if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `iphone-app-${name}.png`) }); };
    const idle = await measure();
    await shot('idle');
    assert.ok(idle.lowest <= idle.inner && idle.box <= idle.inner, `keyboard down: the + button, model chip, mic and send are all on screen (${JSON.stringify(idle)})`);
    assert.ok(idle.inner - idle.box <= 16, `keyboard down: no empty band under the message box (${idle.inner - idle.box}px)`);
    await page.evaluate(keyboard => { window.__keyboard = keyboard; }, DEVICE.keyboard);
    await page.locator('.composer textarea').first().focus();
    await page.evaluate(() => window.visualViewport?.dispatchEvent(new Event('resize')));
    await page.waitForTimeout(400);
    const typing = await measure();
    await shot('typing');
    assert.ok(typing.kb, 'the keyboard is seen as up');
    assert.ok(typing.lowest <= typing.inner && typing.box <= typing.inner, `keyboard up: the whole message box is on screen (${JSON.stringify(typing)})`);
    assert.ok(typing.inner - typing.box <= 16, `keyboard up: a small gap only (${typing.inner - typing.box}px)`);
    await context.close();
  } finally {
    await browser?.close().catch(() => {}); await app.close?.(); release?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
