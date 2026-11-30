import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { webkitTurn, still } from './webkit-turn.js';

// The phone island: on an iPhone with a Dynamic Island it is one shape with the camera, compact (more things add a count
// inside it, never a second shape) and expanded (a tap or a long press grows the card out of the camera's shape). A phone
// with no status bar area to draw in gets a thin line that looks like no island. None of it may take the focus from the
// message box. ISLAND_SHOT_DIR saves screenshots with a drawn clock, battery and camera.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const STEPS = ['Understand', 'Plan', 'Build', 'Review'].map(name => ({ id: name.toLowerCase(), name }));
const SHOTS = process.env.ISLAND_SHOT_DIR;

async function withApp(run) {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-island-modes-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const at = new Date().toISOString();
  app.store.put('run', 'chat', { id: 'chat', role: 'worker', title: 'Phone chat', provider: 'claude', state: 'running', createdAt: at });
  app.store.event('chat', 'human-message', { text: 'Fix the phone chat' }, true);
  app.store.event('chat', 'agent-text', { text: 'Looking at it now.' }, true);
  const work = { tasks: 1 };
  app.desk.progress = () => Array.from({ length: work.tasks }, (_, index) => ({ taskId: `t${index}`, number: index + 1, title: index ? 'Write the guide' : 'Fix login', agentId: 'main', runId: 'chat', stepId: 'build', round: 1, activity: { verb: 'Editing', at }, changedAt: 'build', playbook: { steps: STEPS } }));
  const touch = () => app.store.put('run', 'chat', { ...app.store.get('run', 'chat'), activity: { verb: `Editing ${Math.random()}`, at: new Date().toISOString() } });
  const tasks = count => { work.tasks = count; touch(); };
  const ask = state => { app.store.put('interaction', 'ask1', { id: 'ask1', runId: 'chat', kind: 'approval', state, title: 'Push the fix?', request: { requestedSchema: { properties: {} } }, createdAt: at }); touch(); };
  // The browser starts inside try: when it cannot start (CI once had no WebKit), the app still closes and the file exits instead of hanging.
  let browser, release;
  try { release = await webkitTurn(); browser = await webkit.launch(); await run({ tasks, ask, browser, base: `http://127.0.0.1:${app.server.address().port}` }); }
  finally {
    await browser?.close().catch(() => {}); await app.close?.(); release?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
}

async function open(browser, base, { width = 393, height = 852, sat = 59, standalone = true, agent = IPHONE, motion = 'no-preference' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 3 : 1, isMobile: true, hasTouch: true, userAgent: agent, bypassCSP: true, reducedMotion: motion });
  if (standalone) await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  const page = await context.newPage();
  await page.goto(`${base}/#/run/chat`, { timeout: 90000 });
  // A real phone's top inset is faked through the same --sat property the page reads.
  await page.addStyleTag({ content: `:has(>.tour-card){display:none!important}html{--sat:${sat}px!important}.stage-head{margin-top:${sat}px}` });
  await page.waitForSelector('#draft', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Looking at it now.'), null, { timeout: 30000 });
  await page.evaluate(() => dispatchEvent(new Event('resize')));
  await page.waitForTimeout(1000);
  return page;
}

// For screenshots only: the parts the phone draws itself, painted over the page. They are not part of Rex Desk.
async function shot(page, name, { camera = 'island' } = {}) {
  if (!SHOTS) return;
  await page.evaluate(kind => {
    document.getElementById('fake-sb')?.remove();
    const width = innerWidth, bar = document.createElement('div'); bar.id = 'fake-sb';
    bar.style.cssText = 'position:fixed;inset:0 0 auto 0;height:0;z-index:2147483647;pointer-events:none;font:600 15px -apple-system,Segoe UI,sans-serif';
    const dark = Boolean(document.querySelector('#island.open')) && kind === 'island';
    const part = css => { const el = document.createElement('i'); el.style.cssText = `position:absolute;${css}`; bar.append(el); return el; };
    if (kind !== 'none') {
      const top = kind === 'island' ? 20 : kind === 'notch' ? 13 : 3;
      const ink = dark ? '#fff' : '#111';
      part(`left:${kind === 'android' ? 16 : 40}px;top:${kind === 'android' ? 6 : top}px;color:${ink};font-style:normal`).textContent = '9:41';
      part(`right:${kind === 'android' ? 16 : 34}px;top:${(kind === 'android' ? 6 : top) + 4}px;width:22px;height:11px;border-radius:3px;background:${ink}`);
      part(`right:${kind === 'android' ? 44 : 62}px;top:${(kind === 'android' ? 6 : top) + 4}px;width:15px;height:11px;background:${ink};clip-path:polygon(100% 0,100% 100%,0 100%)`);
    }
    if (kind === 'island') part(`left:${(width - 126) / 2}px;top:11px;width:126px;height:37px;border-radius:19px;background:#000`);
    if (kind === 'notch') part(`left:${(width - 160) / 2}px;top:0;width:160px;height:32px;border-radius:0 0 20px 20px;background:#000`);
    if (kind === 'android') part(`left:${width / 2 - 6}px;top:10px;width:12px;height:12px;border-radius:6px;background:#000`);
    document.body.append(bar);
  }, camera);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  await page.evaluate(() => document.getElementById('fake-sb')?.remove());
}

const look = page => page.evaluate(() => {
  const box = element => { if (!element || !element.getClientRects().length) return null; const r = element.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; };
  const island = document.getElementById('island');
  const count = island.querySelector('.isl-count:not(.isl-one), .isl-count.isl-one');
  return { island: box(island), shapes: [...document.querySelector('.island-dock').children].filter(child => child.getClientRects().length).length, radius: getComputedStyle(island).borderTopLeftRadius,
    count: box(count) && { ...box(count), text: count.textContent }, classes: island.className, text: island.textContent.replace(/\s+/g, ' ').trim(),
    focus: document.activeElement?.id || '', draft: document.getElementById('draft')?.value, feed: Math.round(document.getElementById('feed').getBoundingClientRect().top) };
});
const near = (actual, expected, label) => { for (const [key, value] of Object.entries(expected)) assert.ok(Math.abs(actual?.[key] - value) <= 1, `${label}: ${key} is ${actual?.[key]}, wanted ${value} (${JSON.stringify(actual)})`); };
// Waits for the island to finish moving instead of a fixed time, which a busy computer overruns.
const settle = page => still(page);
const press = async (page, selector, hold) => { const r = await page.locator(selector).boundingBox(); await page.mouse.move(r.x + 12, r.y + r.height / 2); await page.mouse.down(); await page.waitForTimeout(hold); };

test('an iPhone with a Dynamic Island: compact and expanded grow from the camera and never take the focus', { timeout: 600000 }, async () => {
  await withApp(async ({ tasks, ask, browser, base }) => {
    tasks(0);
    const page = await open(browser, base);
    const rest = await look(page);
    assert.equal(rest.island, null, 'at rest nothing is drawn: only the phone own camera shape is there');
    await shot(page, 'iphone-0-rest');

    // It appears by growing out of the camera's 126 by 37.
    await page.evaluate(() => {
      window.__runs = [];
      const island = document.getElementById("island");
      island.addEventListener("transitionrun", event => { if (event.target === island && event.propertyName === "width") for (const animation of island.getAnimations()) if (animation.transitionProperty === "width") window.__runs.push(animation.effect.getKeyframes().map(frame => frame.width)); });
    });
    tasks(1);
    await page.waitForSelector("#island .isl-prog-pill", { timeout: 30000 }); await settle(page);
    const runs = await page.evaluate(() => window.__runs);
    assert.deepEqual(runs[0], ["126px", "198px"], 'it grows out of the camera width');
    const compact = await look(page);
    near(compact.island, { left: 98, top: 11, width: 198, height: 37 }, 'compact wraps the camera');
    assert.deepEqual([compact.shapes, compact.radius], [1, '18.5px'], 'one shape, with the camera own round ends');
    assert.equal(compact.feed, rest.feed, 'the page is not pushed down');
    await shot(page, 'iphone-1-compact');

    await page.locator('#draft').tap(); await page.keyboard.insertText('typing ');
    tasks(2);
    await page.waitForSelector('#island .isl-prog-pill .isl-count', { timeout: 30000 }); await settle(page);
    const more = await look(page);
    near(more.island, { left: 98, top: 11, width: 198, height: 37 }, 'two things: still the same one shape, still centred');
    assert.deepEqual([more.shapes, more.count.text], [1, '+1'], 'the count is inside it, with no second blob beside it');
    assert.ok(more.count.left >= (393 + 126) / 2 - 1, `the count is clear of the camera (${JSON.stringify(more.count)})`);
    assert.deepEqual([more.focus, more.draft], ['draft', 'typing ']);
    await shot(page, 'iphone-2-two-things');

    // A long press grows the card; lifting the finger keeps it open and the focus in the box.
    await press(page, '#island .isl-prog-pill', 700);
    assert.match((await look(page)).classes, /\bopen\b/, 'open while still pressed');
    await page.mouse.up(); await settle(page);
    const expanded = await look(page);
    near(expanded.island, { left: 11, top: 11, width: 371 }, 'expanded keeps the camera top edge');
    assert.ok(expanded.island.height > 84, 'a larger card');
    assert.deepEqual([expanded.shapes, expanded.radius], [1, '38px']);
    assert.deepEqual([expanded.focus, expanded.draft, expanded.feed], ['draft', 'typing ', rest.feed]);
    const first = await page.evaluate(() => Math.round(document.querySelector('#island .isl-prog-row').getBoundingClientRect().top));
    assert.ok(first >= 48, `nothing sits behind the camera (first row at ${first})`);
    await shot(page, 'iphone-3-expanded');

    // A tap outside returns to the small shapes.
    await page.locator('#feed').tap({ position: { x: 200, y: 400 } }); await settle(page);
    near((await look(page)).island, { width: 198, height: 37 }, 'a tap outside returns');

    // A short tap opens it too, without taking the focus.
    await page.locator('#draft').tap();
    await page.locator('#island .isl-prog-pill').tap({ position: { x: 14, y: 18 } }); await settle(page);
    const tapped = await look(page);
    assert.match(tapped.classes, /\bopen\b/); assert.equal(tapped.focus, 'draft');
    await page.keyboard.press('Escape'); await settle(page);

    // A question springs open; folded, it leads in the same one shape.
    tasks(1); await page.waitForTimeout(2500);
    ask('pending');
    await page.waitForSelector('#island.open .isl-q', { timeout: 30000 }); await settle(page);
    assert.equal((await look(page)).focus, 'draft', 'a card that springs open leaves the focus alone');
    await shot(page, 'iphone-4-question');
    await page.keyboard.press('Escape'); await settle(page);
    const folded = await look(page);
    near(folded.island, { left: 98, top: 11, width: 198, height: 37 }, 'a folded question');
    assert.deepEqual([folded.shapes, folded.count.text], [1, '1']);
    await shot(page, 'iphone-5-question-folded');
    await page.locator('#island .isl-pill').tap({ position: { x: 14, y: 18 } }); await settle(page);
    assert.match((await look(page)).text, /Push the fix/, 'a tap on the island opens the question');
    await page.keyboard.press('Escape'); await settle(page);

    // It shrinks back into the camera shape before it goes.
    ask('answered'); await page.waitForTimeout(2500);
    await page.evaluate(() => {
      window.__gone = []; const island = document.getElementById('island');
      new MutationObserver(() => { if (island.classList.contains('leaving')) window.__gone.push(island.style.width); }).observe(island, { attributes: true });
    });
    tasks(0);
    await page.waitForSelector('#island', { state: 'hidden', timeout: 30000 });
    assert.ok((await page.evaluate(() => window.__gone)).includes('126px'), 'it shrinks to the camera width');

    // When the keyboard pans what is seen, only the dock is moved back to the top.
    const pinned = await page.evaluate(() => {
      const before = document.documentElement.getAttribute("style");
      Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, get: () => 120 });
      visualViewport.dispatchEvent(new Event('scroll'));
      return [document.querySelector('.island-dock').style.translate, document.documentElement.getAttribute("style") === before];
    });
    assert.deepEqual(pinned, ["0px 120px", true]);

    // Keyboard open: there is no real keyboard here, so the screen is only made shorter by its height.
    await page.evaluate(() => { delete visualViewport.offsetTop; visualViewport.dispatchEvent(new Event('scroll')); });
    tasks(1); await page.waitForSelector('#island .isl-prog-pill', { timeout: 30000 });
    await page.setViewportSize({ width: 393, height: 516 }); await page.locator('#draft').tap(); await settle(page);
    near((await look(page)).island, { top: 11, width: 198 }, 'typing in a shorter screen');
    assert.equal((await look(page)).focus, 'draft');
    await shot(page, 'iphone-6-typing-short-screen');
  });
});

test('reduced motion: no growing or shrinking', { timeout: 600000 }, async () => {
  await withApp(async ({ tasks, browser, base }) => {
    const page = await open(browser, base, { motion: 'reduce' });
    await page.waitForSelector('#island .isl-prog-pill', { timeout: 30000 });
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('island')).transitionDuration.split(',').every(part => parseFloat(part) === 0)), true);
    await page.evaluate(() => { window.__left = 0; const island = document.getElementById('island'); new MutationObserver(() => { if (island.classList.contains('leaving')) window.__left++; }).observe(island, { attributes: true }); });
    tasks(0);
    await page.waitForSelector('#island', { state: 'hidden', timeout: 30000 });
    assert.equal(await page.evaluate(() => window.__left), 0, 'it just goes');
  });
});

test('the closed island sits on the camera of each size of Dynamic Island iPhone', { timeout: 600000 }, async () => {
  await withApp(async ({ browser, base }) => {
    // Width, height and top inset as iOS gives them; the camera shape starts at the inset less 48 and is centred.
    for (const phone of [{ name: '15 Pro', width: 393, height: 852, sat: 59, top: 11 }, { name: '16 Pro', width: 402, height: 874, sat: 62, top: 14 }, { name: '16 Pro Max', width: 440, height: 956, sat: 62, top: 14 }]) {
      const page = await open(browser, base, phone);
      await page.waitForSelector('#island .isl-prog-pill', { timeout: 30000 }); await settle(page);
      near((await look(page)).island, { left: Math.round((phone.width - 198) / 2), top: phone.top, width: 198, height: 37 }, phone.name);
      await page.context().close();
    }
  });
});

test('phones with no Dynamic Island never pretend to have one', { timeout: 600000 }, async () => {
  await withApp(async ({ tasks, browser, base }) => {
    const shapes = [
      { name: 'notch', width: 390, height: 844, sat: 47, camera: 'notch', pill: 20 },
      { name: 'android-punch-hole', width: 360, height: 800, sat: 0, standalone: false, agent: ANDROID, camera: 'none', pill: 8, line: true },
      { name: 'android-tall-inset', width: 412, height: 915, sat: 56, standalone: true, agent: ANDROID, camera: 'android', pill: 20 },
      { name: 'iphone-safari-tab', width: 393, height: 750, sat: 0, standalone: false, camera: 'none', pill: 8, line: true },
      { name: 'iphone-landscape', width: 852, height: 393, sat: 0, camera: 'none' },
    ];
    for (const shape of shapes) {
      tasks(2);
      const page = await open(browser, base, shape);
      await page.waitForSelector('#island .isl-prog-pill', { timeout: 30000 });
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('isl-island-phone')), false, `${shape.name}: not treated as a Dynamic Island`);
      const small = await look(page);
      if (shape.pill) near(small.island, { height: shape.pill }, `${shape.name}: the closed pill has its own height`);
      assert.equal(small.shapes, 1, `${shape.name}: nothing beside it`);
      if (shape.line) {
        near(small.island, { left: 0, top: 0, width: shape.width, height: 8 }, `${shape.name}: an edge to edge line, not an island`);
        const drawn = await page.evaluate(() => {
          const island = document.getElementById('island'), css = getComputedStyle(island);
          const covered = [...document.querySelectorAll('.stage-head button')].filter(button => button.getClientRects().length).filter(button => { const r = button.getBoundingClientRect(); return island.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 1)); });
          return { image: css.backgroundImage, color: css.backgroundColor, radius: css.borderTopLeftRadius, shown: [...island.querySelectorAll('.isl-prog-pill > *')].filter(part => part.getClientRects().length).length, covered: covered.length };
        });
        assert.match(drawn.image, /linear-gradient/);
        assert.deepEqual([drawn.color, drawn.radius, drawn.shown, drawn.covered], ['rgba(0, 0, 0, 0)', '0px', 0, 0], `${shape.name}: only the line, over no header button`);
      }
      await shot(page, `${shape.name}-closed`, shape);
      await page.locator('#island .isl-prog-pill').tap({ position: { x: 40, y: 4 } }); await settle(page);
      const card = await look(page);
      assert.match(card.classes, /\bopen\b/, `${shape.name}: opens`);
      assert.ok(card.island.left >= 0 && card.island.left + card.island.width <= shape.width && card.island.top + card.island.height <= shape.height, `${shape.name}: the card fits (${JSON.stringify(card.island)})`);
      await shot(page, `${shape.name}-expanded`, shape);
      await page.context().close();
    }
  });
});
