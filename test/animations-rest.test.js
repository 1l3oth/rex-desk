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
async function withPage(run) {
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
    await run(page);
  } finally {
    await browser.close(); await app.close();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold the folder a moment */ }
  }
}

test('endless animations hold still at rest and when the window is not in front, and run again on input', () => withPage(async page => {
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
}));

// Rex could not tell at a glance who was working once he used another app: every ring froze on blur.
test('motion that means an agent is working goes on with the window not in front and after no input, and stops when hidden', () => withPage(async page => {
  await page.evaluate(() => {
    const box = document.createElement('div'); box.style.cssText = 'position:fixed;top:0;left:0;z-index:9999';
    box.innerHTML = '<div class="item is-working" id="t-row"><span class="avwrap"><span class="av">A</span></span><span class="sub">Working</span></div><button class="win-working"><i></i></button><span class="ch-badge think"><svg></svg></span>'
      + '<span class="bubble typing"><span class="dots"><i></i></span></span><i class="mini on"></i><i class="spin" id="t-spin"></i>';
    document.body.append(box);
    // How far each endless animation got in 900 ms.
    globalThis.moved = async () => {
      const list = box.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations === Infinity), before = list.map(a => Number(a.currentTime));
      await new Promise(done => setTimeout(done, 900));
      const out = {};
      list.forEach((a, i) => { const el = a.effect.target; out[(el.id || el.getAttribute('class') || el.parentElement.className) + (a.effect.pseudoElement || '')] = Number(a.currentTime) - before[i] > 100; });
      return out;
    };
    globalThis.seen = 'visible';
    Object.defineProperty(document, 'visibilityState', { get: () => globalThis.seen });
    globalThis.show = value => { globalThis.seen = value; document.dispatchEvent(new Event('visibilitychange')); };
    globalThis.front = value => { globalThis.focused = value; dispatchEvent(new Event(value ? 'focus' : 'blur')); };
  });
  const moved = () => page.evaluate(() => globalThis.moved());
  const atRest = () => page.waitForFunction(() => document.documentElement.classList.contains('at-rest'), null, { timeout: 3000 });
  const all = value => ({ 'avwrap::before': value, 'avwrap::after': value, sub: value, 'win-working': value, 'ch-badge think': value, dots: value, 'mini on::before': value });
  await page.evaluate(() => dispatchEvent(new PointerEvent('pointermove')));
  assert.deepEqual(await moved(), { ...all(true), 't-spin': true }, 'all of it runs while the person uses the window');
  await atRest();
  assert.deepEqual(await moved(), { ...all(true), 't-spin': false }, 'with no input the working motion goes on and the rest holds still');
  await page.evaluate(() => { globalThis.front(true); globalThis.front(false); });
  await atRest();
  assert.deepEqual(await moved(), { ...all(true), 't-spin': false }, 'the same with another app in front');
  assert.equal(await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running' && a.effect.getTiming().iterations === Infinity).length), 0, 'in steps: nothing asks for every frame');
  // Rex 12-22: 15 frames a second at normal speed, right from the moment the window goes behind another.
  const pace = await page.evaluate(async () => {
    globalThis.front(true); globalThis.front(false); await new Promise(done => setTimeout(done, 50));
    const ring = document.querySelector('#t-row .avwrap').getAnimations({ subtree: true })[0], from = Number(ring.currentTime), began = performance.now(), seen = new Set([from]);
    while (performance.now() - began < 2000) { await new Promise(done => requestAnimationFrame(done)); seen.add(Number(ring.currentTime)); }
    return { speed: (Number(ring.currentTime) - from) / (performance.now() - began), frames: (seen.size - 1) / 2 };
  });
  assert.ok(pace.speed > 0.85 && pace.speed < 1.15, `normal speed (${pace.speed})`);
  assert.ok(pace.frames >= 10 && pace.frames <= 17, `about 15 frames a second (${pace.frames})`);
  assert.deepEqual(await page.evaluate(async () => { const timer = setInterval(() => dispatchEvent(new PointerEvent('pointermove')), 40); try { return await globalThis.moved(); } finally { clearInterval(timer); } }),
    { ...all(true), 't-spin': false }, 'the mouse moving over a window that is not in front does not hold it back');
  // A minimized desktop window, or one closed to the tray, still calls itself visible: the shell tells the page.
  const sight = out => page.evaluate(out => { globalThis.__rexOutOfSight = out; dispatchEvent(new Event('rex-sight')); }, out);
  await sight(true);
  assert.deepEqual(await moved(), { ...all(false), 't-spin': false }, 'out of sight by word of the shell, all of it stops');
  await sight(false);
  assert.deepEqual(await moved(), { ...all(true), 't-spin': false }, 'back in sight, the working motion goes on');
  await page.evaluate(() => globalThis.show('hidden'));
  assert.deepEqual(await moved(), { ...all(false), 't-spin': false }, 'hidden or minimized, all of it stops');
  await page.evaluate(() => globalThis.show('visible'));
  assert.deepEqual(await moved(), { ...all(true), 't-spin': false }, 'seen again but still not in front, the working motion goes on');
  await page.evaluate(() => { document.getElementById('t-row').className = 'item is-asleep'; });
  assert.equal((await moved())['avwrap::before'], undefined, 'an agent that stopped working has no ring');
  await page.evaluate(() => { document.getElementById('t-row').className = 'item is-working'; });
  await page.waitForTimeout(1700); // the sweep that takes up new motion comes every second and a half
  assert.equal((await moved())['avwrap::before'], true, 'one that starts while at rest moves too');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(1700);
  assert.ok(!Object.values(await moved()).includes(true), 'with reduced motion nothing moves');
}));
