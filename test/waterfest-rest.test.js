import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });

// The Water Festival scene drew 15 to 30 frames a second all day, so an idle desk kept a CPU core and the GPU busy.
// It now animates only while the person uses the window, then keeps its last frame and asks for no more frames.
test('the Water Festival scene stops drawing while nobody uses the window, and moves again on input', async t => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-waterfest-rest-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  // A CI machine has no GPU: software WebGL lets the scene draw there too, in a tiny window: at 800x240 it still took the whole processor and the test beside it timed out.
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await (await browser.newContext({ viewport: { width: 320, height: 120 }, serviceWorkers: 'block', reducedMotion: 'no-preference' })).newPage();
    await page.addInitScript(() => {
      localStorage.setItem('rex-desk-skin', 'waterfest');
      globalThis.rexSceneRestMs = 1500;
      Document.prototype.hasFocus = () => true; // a CI browser window may never get focus
      globalThis.frames = 0;
      const ask = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = callback => { globalThis.frames++; return ask(callback); };
    });
    await page.goto(`http://127.0.0.1:${app.server.address().port}/`);
    await page.waitForSelector('canvas.wf-canvas', { state: 'attached', timeout: 30_000 });
    // A slow CI machine mounts the scene late, so wait (up to 12 s) for a quiet 2 s; the old scene is never quiet.
    let resting = Infinity;
    for (let tries = 0; tries < 6 && resting >= 3; tries++) resting = await page.evaluate(async () => { const from = globalThis.frames; await new Promise(done => setTimeout(done, 2000)); return globalThis.frames - from; });
    assert.ok(resting < 3, `the idle scene still asked for ${resting} frames in 2 s`);
    // A slow CI machine draws only a frame or two a second: the mouse keeps moving until 5 are asked for, up to 20 s.
    const awake = await page.evaluate(async () => { const from = globalThis.frames, end = Date.now() + 20_000; do { dispatchEvent(new PointerEvent('pointermove')); await new Promise(done => setTimeout(done, 500)); } while (globalThis.frames - from < 5 && Date.now() < end); return globalThis.frames - from; });
    // A machine with no WebGL at all never draws the scene, so there is nothing to wake.
    if (!awake && !await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2')))) { t.skip('this machine cannot draw WebGL'); return; }
    const why = awake >= 5 ? '' : JSON.stringify(await page.evaluate(() => { const canvas = document.querySelector('canvas.wf-canvas'); return { onPage: Boolean(canvas?.isConnected), failed: Boolean(canvas?.hidden), size: `${canvas?.width}x${canvas?.height}`, hidden: document.hidden, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, skin: document.documentElement.dataset.skin }; }));
    assert.ok(awake >= 5, `the scene did not move again after the mouse moved (${awake} frames) ${why}`);
  } finally {
    await browser.close(); await app.close();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold the folder a moment */ }
  }
});
