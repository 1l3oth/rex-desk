import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });

// Endless rings, pings and shines repainted the page every frame for hours, which kept the page and the drawing process
// busy at rest (over one core each) and went with the window turning black. They now hold still when nobody uses the
// window, at once when it is not in front, and run again on the next move. One-shot animations always finish.
test('endless animations hold still at rest and when the window is not in front, and run again on input', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-anim-rest-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', reducedMotion: 'no-preference' })).newPage();
    await page.addInitScript(() => {
      localStorage.setItem('rex-desk-skin', 'midnight');
      globalThis.rexRestMs = 800;
      globalThis.focused = true;
      Document.prototype.hasFocus = () => globalThis.focused; // a CI browser window may never get focus
    });
    await page.goto(`http://127.0.0.1:${app.server.address().port}/`);
    await page.waitForFunction(() => document.documentElement.dataset.skin && globalThis.__rexRest, null, { timeout: 30_000 });
    const states = () => page.evaluate(() => {
      const of = id => document.getElementById(id).getAnimations()[0]?.playState;
      return { ring: of('t-ring'), once: of('t-once'), asleep: of('t-asleep'), rest: document.documentElement.classList.contains('at-rest') };
    });
    await page.evaluate(() => {
      // The page's content policy refuses an inline <style>; a constructed sheet is allowed.
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('@keyframes t-spin{to{transform:rotate(360deg)}} #t-ring{animation:t-spin 1s linear infinite} #t-once{animation:t-spin 30s linear 1} #t-asleep{animation:t-spin 1s linear infinite} #t-ring.asleep,#t-asleep.asleep{animation-play-state:paused}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      for (const id of ['t-ring', 't-once', 't-asleep']) { const el = document.createElement('div'); el.id = id; if (id === 't-asleep') el.className = 'asleep'; el.style.cssText = 'width:20px;height:20px;position:fixed;top:0;left:0'; document.body.append(el); }
      dispatchEvent(new PointerEvent('pointermove'));
    });
    assert.equal((await states()).ring, 'running', 'an endless ring runs while the person uses the window');
    await page.waitForTimeout(2600);
    assert.deepEqual(await states(), { ring: 'paused', once: 'running', asleep: 'paused', rest: true }, 'at rest the ring holds still and a one-shot animation still finishes');
    await page.evaluate(() => dispatchEvent(new PointerEvent('pointermove')));
    assert.deepEqual(await states(), { ring: 'running', once: 'running', asleep: 'paused', rest: false }, 'the next move runs it again, and a ring the page keeps still (a sleeping agent) stays still');
    await page.evaluate(() => document.getElementById('t-ring').classList.add('asleep'));
    assert.equal((await states()).ring, 'paused', 'after a rest the page styles still decide: a ring that falls asleep stops');
    await page.evaluate(() => document.getElementById('t-ring').classList.remove('asleep'));
    await page.evaluate(() => { globalThis.focused = false; dispatchEvent(new Event('blur')); });
    await page.waitForFunction(() => document.documentElement.classList.contains('at-rest'), null, { timeout: 2000 });
    assert.equal((await states()).ring, 'paused', 'it holds still at once when the window is not in front');
    await page.evaluate(() => { globalThis.focused = true; dispatchEvent(new Event('focus')); });
    assert.equal((await states()).ring, 'running');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => dispatchEvent(new PointerEvent('pointermove')));
    // The media change can start the ring over once; the sweep holds it still again within a second and a half.
    await page.waitForFunction(() => document.getElementById('t-ring').getAnimations()[0]?.playState === 'paused', null, { timeout: 3000 }).catch(() => {});
    assert.equal((await states()).ring, 'paused', 'with reduced motion it never runs');
  } finally {
    await browser.close(); await app.close();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold the folder a moment */ }
  }
});
