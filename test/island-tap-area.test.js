import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { webkitTurn, still } from './webkit-turn.js';

// The small circle of the phone island may look tiny, but a finger needs at least 44 by 44 px: invisible padding around it adds
// that without changing its size, its place or the page. And a desktop pinch zoom must not move the island, while a phone
// keyboard that pans the page still does. ISLAND_SHOT_DIR saves screenshots.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const STEPS = ['Understand', 'Plan', 'Build', 'Review'].map(name => ({ id: name.toLowerCase(), name }));
const SHOTS = process.env.ISLAND_SHOT_DIR;

async function withApp(run) {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-island-tap-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const at = new Date().toISOString();
  app.store.put('run', 'chat', { id: 'chat', role: 'worker', title: 'Phone chat', provider: 'claude', state: 'running', createdAt: at });
  app.store.event('chat', 'human-message', { text: 'Fix the phone chat' }, true);
  app.store.event('chat', 'agent-text', { text: 'Looking at it now.' }, true);
  app.desk.progress = () => [0, 1].map(index => ({ taskId: `t${index}`, number: index + 1, title: index ? 'Write the guide' : 'Fix login', agentId: 'main', runId: 'chat', stepId: 'build', round: 1, activity: { verb: 'Editing', at }, changedAt: 'build', playbook: { steps: STEPS } }));
  // The browser starts inside try: when it cannot start (CI once had no WebKit), the app still closes and the file exits instead of hanging.
  let browser, release;
  try { release = await webkitTurn(); browser = await webkit.launch(); await run({ browser, base: `http://127.0.0.1:${app.server.address().port}` }); }
  finally {
    await browser?.close().catch(() => {}); await app.close?.(); release?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
}

async function open(browser, base, { width, height, sat = 0, standalone = false, agent = IPHONE, mobile = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 3 : 1, isMobile: mobile, hasTouch: mobile, userAgent: agent, bypassCSP: true });
  if (standalone) await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  const page = await context.newPage();
  await page.goto(`${base}/#/run/chat`, { timeout: 90000 });
  await page.addStyleTag({ content: `:has(>.tour-card){display:none!important}html{--sat:${sat}px!important}.stage-head{margin-top:${sat}px}` });
  await page.waitForSelector('#draft', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Looking at it now.'), null, { timeout: 30000 });
  await page.evaluate(() => dispatchEvent(new Event('resize')));
  await page.waitForSelector('#island .isl-prog-pill', { timeout: 30000 });
  await page.waitForTimeout(1200);
  return page;
}

const measure = page => page.evaluate(() => {
  const r = document.querySelector('.isl-bud').getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height, feed: Math.round(document.getElementById('feed').getBoundingClientRect().top) };
});
// Every point of a 44 by 44 square that holds the circle must land on the circle (the invisible padding counts as the circle).
const reach = (page, square) => page.evaluate(({ left, top }) => {
  const misses = [];
  for (let x = left + 1; x < left + 44; x += 4) for (let y = top + 1; y < top + 44; y += 4) {
    const hit = document.elementFromPoint(x, y);
    if (!hit?.closest('.isl-bud')) misses.push([Math.round(x), Math.round(y)]);
  }
  return misses;
}, square);

const shapes = [
  { name: 'iphone', width: 393, height: 852, sat: 59, standalone: true, slim: false },
  { name: 'android', width: 360, height: 800, sat: 0, agent: ANDROID, slim: true },
  { name: 'iphone-safari-tab', width: 393, height: 750, sat: 0, slim: true },
];

test('the small circle has a tap area of at least 44 by 44 and keeps its size, place and the page', { timeout: 600000 }, async () => {
  await withApp(async ({ browser, base }) => {
    for (const shape of shapes) {
      const page = await open(browser, base, shape);
      await page.waitForSelector('.isl-bud:not([hidden])', { timeout: 30000 });
      const box = await measure(page);
      if (shape.slim) { assert.equal(box.width, 10, `${shape.name}: the visible circle is still 10 wide`); assert.equal(box.height, 8, `${shape.name}: and 8 tall`); }
      else { assert.equal(box.width, 37, `${shape.name}: the island circle is still 37 wide`); assert.equal(box.height, 37); }
      // The padded square starts 3 px left of a slim circle (so it never covers the island) and reaches 44 px.
      const square = shape.slim ? { left: box.left - 3, top: box.top } : { left: box.left - 3.5, top: box.top - 3.5 };
      const misses = await reach(page, square);
      assert.deepEqual(misses, [], `${shape.name}: every point of the 44 by 44 square hits the circle`);
      // Well outside that square the circle is not hit, so the padding does not swallow the page.
      const outside = await page.evaluate(({ left, top }) => !document.elementFromPoint(left + 60, top + 60)?.closest('.isl-bud'), square);
      assert.equal(outside, true, `${shape.name}: the padding stops at 44`);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `tap-area-${shape.name}.png`) });
      // A real tap on the padding, far from the dot itself, opens what the circle holds.
      await page.touchscreen.tap(box.left + (shape.slim ? 8 : 18), box.top + (shape.slim ? 30 : 18));
      await page.waitForSelector('#island.open', { timeout: 10000 });
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `tap-area-${shape.name}-opened.png`) });
      await page.keyboard.press('Escape'); await page.waitForTimeout(2000);
      const after = await measure(page);
      assert.deepEqual([after.width, after.height, after.feed], [box.width, box.height, box.feed], `${shape.name}: size and page unchanged`);
      await page.context().close();
    }
  });
});

test('pinch zoom on a desktop does not move the island, while a phone keyboard still does', { timeout: 600000 }, async () => {
  await withApp(async ({ browser, base }) => {
    const pan = page => page.evaluate(() => {
      Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, get: () => 120 });
      visualViewport.dispatchEvent(new Event('scroll')); visualViewport.dispatchEvent(new Event('resize'));
      return document.querySelector('.island-dock').style.translate;
    });
    const desktop = await open(browser, base, { width: 700, height: 800, agent: DESKTOP, mobile: false });
    assert.equal(await desktop.evaluate(() => matchMedia('(pointer: coarse)').matches), false);
    assert.equal(await pan(desktop), '', 'desktop: a zoomed view does not move the dock');
    if (SHOTS) await desktop.screenshot({ path: path.join(SHOTS, 'pinch-desktop-tab.png') });
    const phone = await open(browser, base, { width: 393, height: 750 });
    assert.equal(await pan(phone), '0px 120px', 'phone: the dock follows what is seen');
    if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, 'pinch-phone.png') });
  });
});
