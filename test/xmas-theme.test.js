import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });

// The Christmas look: on by itself from Dec 1 to Jan 6, off after that, one switch in Settings turns it off for the season.
// Text and status colours never change, the snow rests when nobody uses the window, and reduced motion gets no moving snow.
test('the stylesheet sets Christmas colours but never the status colours', () => {
  const css = readFileSync('public/xmas.css', 'utf8');
  for (const name of ['--good', '--warn', '--bad']) assert.doesNotMatch(css, new RegExp(`${name}:`), `xmas.css must not change ${name}`);
  assert.match(readFileSync('ui/index.html', 'utf8'), /<link rel="stylesheet" href="\/xmas.css">/);
  assert.match(readFileSync('src/server.js', 'utf8'), /'\/xmas.css': 'xmas.css'/);
});

test('the Christmas theme is picked in Settings like any other theme, and its snow and lights rest when nobody uses the window', async () => {
  const dir = mkdtempSync(path.join(process.env.REX_TEST_TMP || process.env.TEMP || process.cwd(), 'rex-xmas-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  const open = async ({ skin = 'christmas', theme = '', reducedMotion = 'no-preference', hash = '#/chat' } = {}) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', reducedMotion });
    const page = await context.newPage();
    await page.addInitScript(value => {
      localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-desk-skin', value.skin); if (value.theme) localStorage.setItem('rex-desk-theme', value.theme);
      globalThis.rexSnowRestMs = 1500;
      Document.prototype.hasFocus = () => true; // a test browser window may never get focus
      globalThis.frames = 0;
      const ask = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = callback => { globalThis.frames++; return ask(callback); };
    }, { skin, theme });
    await page.goto(`${base}/${hash}`);
    await page.waitForSelector('.rail', { timeout: 30_000 });
    return { page, context };
  };
  const look = page => page.evaluate(() => ({ on: document.documentElement.classList.contains('xmas'), snow: Boolean(document.querySelector('canvas.xmas-snow')) }));
  const frames = (page, ms = 1000) => page.evaluate(async wait => { const from = globalThis.frames; await new Promise(done => setTimeout(done, wait)); return globalThis.frames - from; }, ms);
  const colours = page => page.evaluate(() => { const style = getComputedStyle(document.documentElement); return ['--good', '--warn', '--bad'].map(name => style.getPropertyValue(name).trim()).join(' '); });
  const accent = page => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  const lights = page => page.evaluate(() => { const box = document.querySelector('.composer:not(.composer-embedded)>.composer-inner'); return box ? ['::before', '::after'].map(part => { const style = getComputedStyle(box, part); return style.animationName === 'none' ? 'still' : style.animationPlayState; }).join(' ') : 'no composer'; });
  try {
    // Another theme: no Christmas layer at all.
    { const { page, context } = await open({ skin: 'midnight' }); assert.deepEqual(await look(page), { on: false, snow: false }); await context.close(); }
    // The Christmas theme: one snow canvas, Christmas red, and the same status colours as any other theme.
    const { page, context } = await open({ theme: 'light' });
    assert.deepEqual(await look(page), { on: true, snow: true });
    assert.equal(await accent(page), '#b3122e', 'Christmas red is the accent');
    const festive = await colours(page);
    const working = await page.evaluate(() => { const dot = document.createElement('i'); dot.className = 'dot working'; document.body.append(dot); const value = getComputedStyle(dot).getPropertyValue('--accent').trim(); dot.remove(); return value; });
    assert.equal(working, '#1d6b3e', 'working shows in evergreen, not the red of Stop');
    // Snow falls while the window is used, rests after a quiet moment with the lights, and starts again on the next touch.
    let quiet = Infinity;
    for (let tries = 0; tries < 6 && quiet >= 3; tries++) quiet = await frames(page, 2000);
    assert.ok(quiet < 3, `the resting snow still asked for ${quiet} frames in 2 s`);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('xmas-rest')), true, 'the lights rest with the snow');
    assert.equal(await lights(page), 'paused paused', 'the string lights stop twinkling while the snow rests');
    await page.evaluate(() => dispatchEvent(new PointerEvent('pointermove')));
    assert.ok(await frames(page, 800) >= 5, 'the snow moves again after the mouse moves');
    // A finished agent gets a small sparkle on its picture.
    const spark = await page.evaluate(async () => {
      const item = document.createElement('button'); item.className = 'item is-working'; item.innerHTML = '<span class="avwrap"><span class="av"></span></span>';
      document.body.append(item); await new Promise(done => setTimeout(done, 50));
      item.className = 'item is-asleep'; await new Promise(done => setTimeout(done, 100));
      const seen = Boolean(item.querySelector('.xmas-spark')); item.remove(); return seen;
    });
    assert.equal(spark, true, 'an agent that stops working sparkles');
    // Settings lists it with the other themes; picking another theme takes the whole layer away.
    await page.goto(`${base}/#/settings`);
    const christmas = page.locator('[data-st-skin=christmas]');
    await christmas.waitFor({ timeout: 15_000 });
    assert.equal(await christmas.getAttribute('aria-checked'), 'true', 'Christmas is the picked theme');
    await page.locator('[data-st-skin=midnight]').click();
    await page.waitForFunction(() => !document.documentElement.classList.contains('xmas'));
    assert.deepEqual(await look(page), { on: false, snow: false });
    assert.equal(festive, await colours(page), 'status colours are the same with and without the Christmas theme');
    assert.notEqual(await accent(page), '#b3122e', 'the other theme brings its own accent back');
    await christmas.click();
    await page.waitForFunction(() => document.documentElement.classList.contains('xmas'));
    assert.deepEqual(await look(page), { on: true, snow: true }, 'picking Christmas again turns it back on');
    await context.close();
    // Dark: Christmas Eve red.
    { const { page, context } = await open({ theme: 'dark' }); assert.equal(await accent(page), '#f25c63'); await context.close(); }
    // Reduced motion: the flakes are drawn once and never move, and the lights stay still.
    { const { page, context } = await open({ reducedMotion: 'reduce' });
      let still = Infinity;
      for (let tries = 0; tries < 6 && still >= 3; tries++) still = await frames(page, 1500); // the page itself settles first
      await page.evaluate(() => dispatchEvent(new PointerEvent('pointermove')));
      const moved = await frames(page, 1000);
      assert.ok(moved < 3, `the snow asked for ${moved} frames with reduced motion`);
      assert.equal(await page.evaluate(() => { const box = document.querySelector('.composer:not(.composer-embedded)>.composer-inner'); return box ? ['::before', '::after'].map(part => getComputedStyle(box, part).animationName).join(' ') : 'no composer'; }), 'none none', 'the lights stay still with reduced motion');
      await context.close(); }
  } finally {
    await browser.close(); await app.close();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold the folder a moment */ }
  }
});
