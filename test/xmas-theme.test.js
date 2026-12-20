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

test('the Christmas look comes and goes with the season, the Settings switch and reduced motion', async () => {
  const dir = mkdtempSync(path.join(process.env.REX_TEST_TMP || process.env.TEMP || process.cwd(), 'rex-xmas-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  const open = async (day, { saved = '', reducedMotion = 'no-preference', hash = '#/chat', skin = 'midnight', theme = '' } = {}) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', reducedMotion });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(day));
    await page.addInitScript(value => {
      localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-desk-skin', value.skin); if (value.theme) localStorage.setItem('rex-desk-theme', value.theme);
      if (value.saved) localStorage.setItem('rex-desk-xmas', value.saved); else localStorage.removeItem('rex-desk-xmas');
      globalThis.rexSnowRestMs = 1500;
      Document.prototype.hasFocus = () => true; // a test browser window may never get focus
      globalThis.frames = 0;
      const ask = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = callback => { globalThis.frames++; return ask(callback); };
    }, { saved, skin, theme });
    await page.goto(`${base}/${hash}`);
    await page.waitForSelector('.rail', { timeout: 30_000 });
    return { page, context };
  };
  const look = page => page.evaluate(() => ({ on: document.documentElement.classList.contains('xmas'), snow: Boolean(document.querySelector('canvas.xmas-snow')), saved: localStorage.getItem('rex-desk-xmas') }));
  const frames = (page, ms = 1000) => page.evaluate(async wait => { const from = globalThis.frames; await new Promise(done => setTimeout(done, wait)); return globalThis.frames - from; }, ms);
  const colours = page => page.evaluate(() => { const style = getComputedStyle(document.documentElement); return ['--good', '--warn', '--bad'].map(name => style.getPropertyValue(name).trim()).join(' '); });
  const accent = page => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  try {
    // December: on by itself, with one snow canvas, and the same text and status colours as without it.
    const { page, context } = await open('2026-12-20T10:00:00');
    assert.deepEqual(await look(page), { on: true, snow: true, saved: null });
    const festive = await colours(page), red = await accent(page);
    assert.ok(['#b3122e', '#f25c63'].includes(red), `Christmas red is the accent in December, not ${red}`);
    // Snow falls while the window is used, rests after a quiet moment, and starts again on the next touch.
    let quiet = Infinity;
    for (let tries = 0; tries < 6 && quiet >= 3; tries++) quiet = await frames(page, 2000);
    assert.ok(quiet < 3, `the resting snow still asked for ${quiet} frames in 2 s`);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('xmas-rest')), true, 'the lights rest with the snow');
    const lights = page => page.evaluate(() => { const box = document.querySelector('.composer:not(.composer-embedded)>.composer-inner'); return box ? ['::before', '::after'].map(part => { const style = getComputedStyle(box, part); return style.animationName === 'none' ? 'still' : style.animationPlayState; }).join(' ') : 'no composer'; });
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
    // The Settings switch turns it off for this season.
    await page.goto(`${base}/#/settings`);
    const box = page.locator('.st-check:has([data-xmas])');
    await box.waitFor({ timeout: 15_000 });
    assert.equal(await box.locator('input').isChecked(), true);
    await box.click();
    assert.deepEqual(await look(page), { on: false, snow: false, saved: 'off:2026' });
    const plain = await colours(page);
    assert.equal(festive, plain, 'status colours are the same with and without the Christmas look');
    assert.notEqual(await accent(page), red, 'the usual accent comes back when it is off');
    await context.close();

    // Turned off this season: still off on Jan 3, back by itself next December.
    { const { page, context } = await open('2027-01-03T10:00:00', { saved: 'off:2026' }); assert.equal((await look(page)).on, false); await context.close(); }
    { const { page, context } = await open('2027-12-01T09:00:00', { saved: 'off:2026' }); assert.equal((await look(page)).on, true); await context.close(); }
    // After Jan 6 it is off by itself and Settings has no switch.
    { const { page, context } = await open('2027-01-07T09:00:00', { hash: '#/settings' });
      assert.deepEqual(await look(page), { on: false, snow: false, saved: null });
      await page.waitForSelector('select[name=theme]', { timeout: 15_000 });
      assert.equal(await page.locator('[data-xmas]').count(), 0, 'no Christmas switch out of season');
      await context.close(); }
    // The Khmer skins load their own colours too: in light mode they still give way to Christmas red, and working shows in evergreen.
    for (const skin of ['lacquer', 'tonle', 'waterfest']) {
      const { page, context } = await open('2026-12-20T10:00:00', { skin, theme: 'light' });
      const seen = await page.evaluate(() => { const dot = document.createElement('i'); dot.className = 'dot working'; document.body.append(dot);
        const out = { theme: document.documentElement.dataset.theme, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), working: getComputedStyle(dot).getPropertyValue('--accent').trim() }; dot.remove(); return out; });
      assert.deepEqual(seen, { theme: 'light', accent: '#b3122e', working: '#1d6b3e' }, `${skin} in light mode`);
      await context.close();
    }
    // Reduced motion: the flakes are drawn once and never move.
    { const { page, context } = await open('2026-12-24T20:00:00', { reducedMotion: 'reduce' });
      assert.deepEqual(await look(page), { on: true, snow: true, saved: null });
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
