import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { quietRunner, testFolder } from './test-desk.js';


async function withPage(run, skin = 'midnight') {
  const { dir, remove } = testFolder('anim-rest');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', reducedMotion: 'no-preference' })).newPage();
    await page.addInitScript(skin => {
      localStorage.setItem('rex-desk-skin', skin);
      globalThis.focused = true;
      Document.prototype.hasFocus = () => globalThis.focused; // a CI browser window may never get focus
    }, skin);
    await page.goto(`http://127.0.0.1:${app.server.address().port}/`);
    await page.waitForFunction(() => document.documentElement.dataset.skin && document.querySelector('.rail'), null, { timeout: 30_000 });
    await run(page, app);
  } finally {
    await browser.close(); await app.close();
    remove();
  }
}

// Rex: the animations looked frozen and choppy. They were held 4 s after the last input and stepped 5 times a second behind another
// window. They run by themselves, at the screen's own rate and normal speed, for as long as the window can be seen.
const setUp = page => page.evaluate(() => {
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;top:0;left:0;z-index:9999';
  box.innerHTML = '<div class="item is-working" id="t-row"><span class="avwrap"><span class="av">A</span><i class="halo"></i></span><span class="sub">Working<i class="lit" data-t="Working"></i><i class="lit" data-t="Working"></i></span></div><div class="item is-waiting"><span class="avwrap"></span></div><button class="win-working"><i></i></button><span class="ch-badge think"><svg></svg></span>'
    + '<span class="bubble typing"><span class="dots"><i></i></span></span><i class="mini on"></i><i class="spin"></i>';
  document.body.append(box);
  // Every endless animation on the page (a sleeping agent's ring is still on purpose): does it run by itself at normal speed, and
  // does it stand somewhere new on every drawn frame?
  globalThis.motion = async (ms = 1000) => {
    // A new or resumed animation stands still until the browser has started it, a few frames on a busy computer: count from there.
    await Promise.all(document.getAnimations().filter(a => a.pending).map(a => a.ready.catch(() => {}))); await new Promise(requestAnimationFrame);
    const list = document.getAnimations().filter(a => a.effect.getTiming().iterations === Infinity && !a.effect.target.closest('.is-asleep')), last = list.map(a => Number(a.currentTime)), first = [...last], fresh = list.map(() => 0);
    let frames = 0; const from = document.timeline.currentTime;
    while (document.timeline.currentTime - from < ms) { await new Promise(requestAnimationFrame); frames++; list.forEach((a, i) => { if (Number(a.currentTime) !== last[i]) { fresh[i]++; last[i] = Number(a.currentTime); } }); }
    const passed = document.timeline.currentTime - from;
    return list.map((a, i) => ({ name: a.animationName, state: a.playState, speed: Math.round(10 * (last[i] - first[i]) / passed) / 10, everyFrame: fresh[i] >= frames * 0.9 }));
  };
  globalThis.seen = 'visible';
  Object.defineProperty(document, 'visibilityState', { get: () => globalThis.seen });
  globalThis.show = value => { globalThis.seen = value; document.dispatchEvent(new Event('visibilitychange')); };
});
const smooth = (list, when) => {
  assert.ok(list.length >= 8, `${when}: the working motion is on the page (${list.length})`);
  assert.deepEqual(list.filter(one => one.state !== 'running' || one.speed < 0.8 || one.speed > 1.2 || !one.everyFrame), [], `${when}: all of it runs at normal speed on every frame`);
};

for (const skin of ['midnight', 'cyberpunk', 'sakura', 'christmas']) {
  test(`every animation runs at normal speed at the screen's rate, idle or behind another window (${skin})`, () => withPage(async page => {
    await setUp(page);
    const motion = async () => (await page.evaluate(() => globalThis.motion())).filter(one => one.name !== 'xm-twinkle');
    await page.evaluate(() => dispatchEvent(new PointerEvent('pointermove')));
    smooth(await motion(), 'in use');
    await page.waitForTimeout(10_000);
    smooth(await motion(), 'after 10 s without input');
    await page.evaluate(() => { globalThis.focused = false; dispatchEvent(new Event('blur')); });
    await page.waitForTimeout(2500);
    smooth(await motion(), 'with another window in front');
  }, skin));
}

test('motion stops while nobody can see the window and with reduced motion, and the page styles still decide after', () => withPage(async page => {
  await setUp(page);
  const running = () => page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running' && a.effect.getTiming().iterations === Infinity).length);
  const sight = out => page.evaluate(out => { globalThis.__rexOutOfSight = out; dispatchEvent(new Event('rex-sight')); }, out);
  await page.evaluate(() => { const once = document.createElement('div'); once.id = 't-once'; document.body.append(once); once.animate([{ opacity: 0 }, { opacity: 1 }], 60_000); });
  assert.ok(await running() >= 8);
  // A minimized desktop window, or one closed to the tray, still calls itself visible: the shell tells the page.
  await sight(true);
  assert.equal(await running(), 0, 'out of sight by word of the shell, all of it stops');
  assert.equal(await page.evaluate(() => document.getElementById('t-once').getAnimations()[0].playState), 'running', 'a one-shot animation still finishes');
  await page.evaluate(() => { const ring = document.createElement('i'); ring.className = 'spin'; document.body.append(ring); });
  await page.waitForTimeout(1700); // the sweep that takes up new motion comes every second and a half
  assert.equal(await running(), 0, 'one that starts meanwhile stops too');
  await sight(false);
  smooth(await page.evaluate(() => globalThis.motion()), 'back in sight');
  await page.evaluate(() => globalThis.show('hidden'));
  assert.equal(await running(), 0, 'hidden, all of it stops');
  await page.evaluate(() => globalThis.show('visible'));
  smooth(await page.evaluate(() => globalThis.motion()), 'seen again');
  await page.evaluate(() => { document.getElementById('t-row').className = 'item is-asleep'; });
  assert.equal(await page.evaluate(() => document.querySelector('#t-row .avwrap').getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations === Infinity).length), 0, 'an agent that stopped working has no ring');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(1700);
  assert.equal(await running(), 0, 'with reduced motion nothing moves');
}));

// The lights never stop while an agent works, so each drawn frame of them must cost next to nothing: only finished pictures move or fade
// (one that draws anew, or carries a filter, costs its whole work 60 to 120 times a second), and no round of theirs wakes the page.
test('what moves all the time while agents work is only turned and faded, and no round wakes the page', () => withPage(async page => {
  await setUp(page);
  await page.evaluate(() => {
    const more = document.createElement('div'); more.innerHTML = '<section id="update-card"><span class="uc-wait"></span></section><i class="tm-dot live"></i>'; document.body.append(more);
    globalThis.rounds = 0; addEventListener('animationiteration', () => { globalThis.rounds++; }, true);
  });
  const costly = await page.evaluate(() => document.getAnimations().filter(a => a.effect.getTiming().iterations === Infinity).map(a => {
    const { target, pseudoElement } = a.effect, style = getComputedStyle(target, pseudoElement || undefined);
    const moves = [...new Set(a.effect.getKeyframes().flatMap(frame => Object.keys(frame)))].filter(key => !['offset', 'computedOffset', 'easing', 'composite', 'transform', 'opacity'].includes(key));
    return { name: a.animationName, moves, filter: style.filter, behind: style.backdropFilter };
  }).filter(one => one.moves.length || one.filter !== 'none' || one.behind !== 'none'));
  assert.deepEqual(costly, []);
  await page.waitForTimeout(3000);
  assert.equal(await page.evaluate(() => globalThis.rounds), 0);
}));

test('the small buttons at the top and the closed island are solid on a computer: a blur behind them is worked out again for every frame', () => withPage(async page => {
  const got = await page.evaluate(() => {
    const box = document.createElement('div');
    box.innerHTML = '<div class="chat-head"><div class="ch-pill ch-left"></div><button class="ch-stop"></button><button class="pane-toggle"></button></div><div class="island-dock"><div class="island" id="t-shut"></div></div><div class="island-dock"><div class="island open" id="t-open"></div></div>'; document.body.append(box);
    const look = (pick, pseudo) => { const style = getComputedStyle(box.querySelector(pick), pseudo); return { blur: style.backdropFilter !== 'none', seeThrough: /rgba\(.*, 0?\.\d+\)|\/ 0?\.\d+\)/.test(style.backgroundColor) }; };
    return { pill: look('.ch-pill', '::before'), stop: look('.ch-stop'), toggle: look('.pane-toggle'), shut: look('#t-shut'), open: look('#t-open').blur };
  });
  const solid = { blur: false, seeThrough: false };
  assert.deepEqual(got, { pill: solid, stop: solid, toggle: solid, shut: solid, open: true });
}));

test('a window nobody can see leaves the desk alone while agents work, and reads it at once when it is back', () => withPage(async (page, app) => {
  let reads = 0; page.on('request', request => { if (new URL(request.url()).pathname === '/api/state') reads++; });
  const sight = out => page.evaluate(out => { globalThis.__rexOutOfSight = out; dispatchEvent(new Event('rex-sight')); }, out);
  const work = async seconds => { reads = 0; for (let step = 0; step < seconds * 10; step++) { app.store.emit('change', { kind: 'activity', id: 'x' }); await page.waitForTimeout(100); } return reads; };
  assert.ok(await work(4) >= 1, 'in sight it follows the agents');
  await sight(true); await work(1);
  assert.equal(await work(3), 0, 'out of sight it does not');
  reads = 0; await sight(false); await page.waitForTimeout(800);
  assert.ok(reads >= 1, 'back in sight it is up to date at once');
}));
