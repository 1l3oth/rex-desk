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

// With no status bar area the closed island is a thin line: its whole 8 px strip, from edge to edge, takes the tap.
test('the edge line takes a tap anywhere along it, opens the card and leaves the page as it was', { timeout: 600000 }, async () => {
  await withApp(async ({ browser, base }) => {
    for (const shape of [{ name: 'android', width: 360, height: 800, agent: ANDROID }, { name: 'iphone-safari-tab', width: 393, height: 750 }]) {
      const page = await open(browser, base, shape);
      const measure = () => page.evaluate(() => { const r = document.getElementById('island').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), Math.round(document.getElementById('feed').getBoundingClientRect().top)]; });
      const box = await measure();
      assert.deepEqual(box.slice(0, 4), [0, 0, shape.width, 8], `${shape.name}: the line`);
      const misses = await page.evaluate(width => { const missed = []; for (let x = 2; x < width; x += 12) for (const y of [1, 4, 7]) if (!document.elementFromPoint(x, y)?.closest('#island')) missed.push([x, y]); return missed; }, shape.width);
      assert.deepEqual(misses, [], `${shape.name}: every point of the strip hits it`);
      assert.equal(await page.evaluate(() => Boolean(document.elementFromPoint(60, 10)?.closest('#island'))), false, `${shape.name}: and nothing under the strip is taken`);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `tap-line-${shape.name}.png`) });
      await page.touchscreen.tap(40, 4);
      await page.waitForSelector('#island.open', { timeout: 10000 });
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `tap-line-${shape.name}-opened.png`) });
      await page.keyboard.press('Escape'); await page.waitForTimeout(2000);
      assert.deepEqual(await measure(), box, `${shape.name}: line and page unchanged`);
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
