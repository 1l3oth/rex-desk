import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { webkitTurn, still as settled } from './webkit-turn.js';

// On the phone the island updated while the person typed and an agent worked. An island update may only patch the island's own
// elements: the message box keeps its focus, caret and text, nothing outside the island is replaced or restyled, and the
// pill floats at the very top without covering a header button or the first message.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const STEPS = ['Understand', 'Plan', 'Build', 'Review'].map(name => ({ id: name.toLowerCase(), name }));

async function withApp(run) {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-island-typing-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const at = new Date().toISOString();
  app.store.put('run', 'chat', { id: 'chat', role: 'worker', title: 'Phone chat', provider: 'claude', state: 'running', createdAt: at });
  app.store.event('chat', 'human-message', { text: 'Fix the phone chat' }, true);
  app.store.event('chat', 'agent-text', { text: 'Looking at it now.' }, true);
  // What the agent is on, changed by the test; a change to the run tells the page to look again, as real work does.
  const work = { step: 'understand', verb: 'Reading', tasks: 1 };
  app.desk.progress = () => Array.from({ length: work.tasks }, (_, index) => ({ taskId: `t${index}`, number: index + 1, title: 'Fix login', agentId: 'main', runId: 'chat', stepId: work.step, round: 1, activity: { verb: work.verb, at: new Date().toISOString() }, changedAt: `${work.step}${work.verb}`, playbook: { steps: STEPS } }));
  const change = next => { Object.assign(work, next); app.store.put('run', 'chat', { ...app.store.get('run', 'chat'), activity: { verb: work.verb, at: new Date().toISOString() } }); };
  // The browser starts inside try: when it cannot start (CI once had no WebKit), the app still closes and the file exits instead of hanging.
  let browser, release;
  try { release = await webkitTurn(); browser = await webkit.launch(); await run({ app, change, browser, dir, base: `http://127.0.0.1:${app.server.address().port}` }); }
  finally {
    await browser?.close().catch(() => {}); await app.close?.(); release?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
}

async function openChat(browser, base, { width = 393, height = 852, sat = 0, standalone = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, userAgent: IPHONE, bypassCSP: true });
  if (standalone) await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  const page = await context.newPage();
  await page.goto(`${base}/#/run/chat`, { timeout: 90000 });
  // A real phone's top inset is faked through the same --sat property the page reads.
  await page.addStyleTag({ content: `:has(>.tour-card){display:none!important}html{--sat:${sat}px!important}.stage-head{margin-top:${sat}px}` });
  await page.waitForSelector('#draft', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#feed-inner')?.textContent.includes('Looking at it now.'), null, { timeout: 30000 });
  await page.waitForSelector('.isl-prog-pill', { timeout: 30000 });
  // The page asks which AI is signed in, and on a busy computer the answer comes late: it redraws the side list once (the
  // dot beside AI provider). That is not the island, so the test starts watching only after it has arrived.
  await page.waitForFunction(() => window.__rexCtx?.ui.accounts, null, { timeout: 90000 });
  await page.evaluate(() => dispatchEvent(new Event('resize')));
  await settled(page);
  return page;
}

test('typing on a phone while the island changes step and activity keeps focus, caret and text, and replaces nothing outside the island', { timeout: 600000 }, async () => {
  await withApp(async ({ app, change, browser, base, dir }) => {
    const page = await openChat(browser, base);
    await page.locator('#draft').tap();
    await page.keyboard.insertText('Start. ');
    // The page finishes its first loads before watching starts, so only what the island does is counted.
    await settled(page, { quiet: 1500 });
    await page.evaluate(() => {
      const outside = node => !(node.nodeType === 1 ? node : node.parentElement)?.closest('.island-dock');
      window.__draft = document.getElementById('draft'); window.__pill = document.querySelector('#island .isl-prog-pill');
      window.__avatar = window.__pill.querySelector('.av'); window.__blur = 0; window.__replaced = []; window.__rootStyle = 0;
      new MutationObserver(list => {
        for (const record of list) {
          if (!outside(record.target)) continue;
          if (record.type === 'attributes') { if (record.target === document.documentElement && record.attributeName === 'style') window.__rootStyle++; continue; }
          for (const node of [...record.addedNodes, ...record.removedNodes]) if (node.nodeType === 1) window.__replaced.push(`${record.target.id || record.target.className}: ${node.outerHTML.slice(0, 80)}`);
        }
      }).observe(document.documentElement, { childList: true, subtree: true, attributes: true });
      window.__draft.addEventListener('blur', () => { window.__blur++; });
    });
    const changes = [{ step: 'plan', verb: 'Editing' }, { step: 'build', verb: 'Testing' }, { verb: 'Searching' }, { step: 'review', verb: 'Reading' }, { step: 'build', verb: 'Editing' }];
    const words = 'This is a long message typed on the phone while the agent works through its steps and the island keeps changing'.split(' ');
    let typed = 'Start. ', next = 0;
    const steps = [], wanted = ['Plan', 'Build', 'Build', 'Review', 'Build'];
    for (const [index, word] of words.entries()) {
      for (const letter of `${word} `) { await page.keyboard.insertText(letter); await page.waitForTimeout(25); }
      typed += `${word} `;
      // The person pauses mid-sentence: this is when the held back update lands.
      if (index % 4 === 3 && next < changes.length) { change(changes[next++]); await page.waitForFunction(name => document.querySelector('#island .pbt-step.current .pbt-name')?.textContent === name, wanted[next - 1], { timeout: 15000 }).catch(() => {}); steps.push(await page.evaluate(() => document.querySelector('#island .pbt-step.current .pbt-name')?.textContent)); }
    }
    assert.deepEqual(steps, wanted, 'the island followed every step change');
    const seen = await page.evaluate(() => ({
      sameBox: document.getElementById('draft') === window.__draft, focused: document.activeElement === window.__draft,
      value: window.__draft.value, caret: window.__draft.selectionStart, blur: window.__blur, replaced: window.__replaced, rootStyle: window.__rootStyle,
      samePill: document.querySelector('#island .isl-prog-pill') === window.__pill, sameAvatar: window.__avatar.isConnected,
    }));
    assert.equal(seen.sameBox, true, 'the message box is the same element');
    assert.equal(seen.focused, true, 'the box keeps its focus (the phone keyboard stays open)');
    assert.equal(seen.blur, 0, 'the box never lost focus');
    assert.equal(seen.value, typed, 'every letter typed is kept');
    assert.equal(seen.caret, typed.length, 'the caret stays at the end');
    assert.deepEqual(seen.replaced, [], 'no element outside the island was added or replaced');
    assert.equal(seen.rootStyle, 0, 'the page itself is never restyled to place the island');
    assert.equal(seen.samePill, true, 'the pill is patched, not drawn again');
    assert.equal(seen.sameAvatar, true, 'parts of the pill that did not change are left alone');

    // The agent finishes (the island goes away) and starts again (it comes back), both while the person types.
    let more = typed;
    const type = async text => { for (const letter of text) { await page.keyboard.insertText(letter); await page.waitForTimeout(25); } more += text; };
    const same = () => page.evaluate(() => { const box = document.getElementById('draft'); return { same: box === window.__draft, focused: document.activeElement === box, value: box.value, caret: box.selectionStart, blur: window.__blur, replaced: window.__replaced }; });
    const still = () => ({ same: true, focused: true, value: more, caret: more.length, blur: 0, replaced: [] });
    change({ tasks: 0 });
    await type('while it finishes ');
    await page.waitForSelector('#island', { state: 'hidden', timeout: 15000 });
    await type('and is gone ');
    assert.deepEqual(await same(), still(), 'the agent finishing leaves the box alone');
    change({ tasks: 1, step: 'plan', verb: 'Reading' });
    await type('then it starts ');
    await page.waitForSelector('#island .isl-prog-pill', { timeout: 15000 });
    await type('again ');
    assert.deepEqual(await same(), still(), 'the agent starting leaves the box alone');

    // A second task, then a tap on the pill while typing: the card opens and the box keeps its focus and caret.
    change({ tasks: 2 });
    await page.waitForSelector('#island .isl-count:not(.isl-one)', { state: 'attached', timeout: 15000 });
    await type('more ');
    await page.locator('#island .isl-prog-pill').tap({ position: { x: 60, y: 4 } });
    await page.waitForSelector('#island.open', { timeout: 5000 });
    assert.equal((await same()).focused, true, 'a tap on the pill leaves the focus in the box');
    // A question arrives and the island springs open; typing carries on in the same box.
    app.store.put('interaction', 'ask1', { id: 'ask1', runId: 'chat', kind: 'approval', state: 'pending', title: 'Push the fix?', request: { requestedSchema: { properties: {} } }, createdAt: new Date().toISOString() });
    await page.waitForSelector('#island .isl-q', { timeout: 15000 });
    await type('and a question');
    const after = await same();
    assert.deepEqual({ same: after.same, focused: after.focused, value: after.value, caret: after.caret, blur: after.blur }, { same: true, focused: true, value: more, caret: more.length, blur: 0 });
    await page.screenshot({ path: path.join(process.env.TYPING_SHOT_DIR || dir, 'island-typing-still.png') });
  });
});

test('on every phone shape the pill is at the very top, takes no row and covers no header button or first message', { timeout: 600000 }, async () => {
  await withApp(async ({ browser, base }) => {
    const shapes = [
      { name: 'iPhone Pro, installed', width: 393, height: 852, sat: 59, standalone: true, top: [10, 12] },
      { name: 'iPhone with a notch', width: 390, height: 844, sat: 47, standalone: true, top: [30, 36] },
      { name: 'iPhone SE, installed', width: 375, height: 667, sat: 20, standalone: true, top: [0, 3] },
      { name: 'Android', width: 360, height: 800, sat: 0, top: [0, 0] },
    ];
    for (const shape of shapes) {
      const page = await openChat(browser, base, shape);
      const box = await page.evaluate(() => {
        const rect = element => element.getBoundingClientRect();
        const pill = rect(document.getElementById('island'));
        const over = [...document.querySelectorAll('.stage-head button, #feed-inner > *')].filter(element => { const other = rect(element); return other.width && other.left < pill.right && other.right > pill.left && other.top < pill.bottom - 0.5 && other.bottom > pill.top; }).map(element => element.className);
        const where = () => [...document.querySelectorAll('.stage-head, #feed-inner > *')].map(element => Math.round(rect(element).top));
        const shown = where(), dock = document.querySelector('.island-dock');
        dock.style.display = 'none'; const without = where(); dock.style.display = '';
        return { top: pill.top, bottom: pill.bottom, middle: (pill.left + pill.right) / 2, over, shown, without };
      });
      // The Dynamic Island pill wraps the camera, above the page's own inset; nothing sits under it.
      assert.deepEqual(box.over, [], `${shape.name}: the pill covers no button and not the first message (pill ${box.top}-${box.bottom})`);
      assert.ok(box.top >= shape.top[0] && box.top <= shape.top[1], `${shape.name}: at the top (${box.top})`);
      assert.ok(Math.abs(box.middle - shape.width / 2) <= 2, `${shape.name}: centred`);
      assert.deepEqual(box.shown, box.without, `${shape.name}: the island takes no row and pushes nothing down`);
      await page.context().close();
    }
  });
});
