import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';
import { DEVICES, needsPage, quietRunner, testFolder } from './test-desk.js';

// Rex 12-23, "Rex Desk is not answering. Reconnecting…" floating over the chat: "why is this ui is homeless?"
// It and the hidden files have one place each window, and that place never lies over the chat, the message box or another button.
const SHOTS = process.env.BAR_NOTES_SHOTS || '';
const PHONE = DEVICES.find(item => item.name === 'phone').device;
const STEPS = ['Understand', 'Plan', 'Build', 'Review'].map(name => ({ id: name.toLowerCase(), name }));

async function bench(run) {
  const { dir, remove } = testFolder('bar-notes'), at = new Date().toISOString();
  let app, browser;
  try {
    app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
    app.store.put('run', 'agent-chat', { id: 'agent-chat', role: 'specialist', specialistId: 'builder', computer: thisComputer(), title: 'Shop page builder', provider: 'claude', state: 'running', createdAt: at, taskIds: [] });
    app.store.put('specialist', 'builder', { id: 'builder', name: 'Shop page builder', projectSlug: 'demo', purpose: 'Builds the shop page.', runId: 'agent-chat' });
    for (let i = 0; i < 12; i++) { app.store.event('agent-chat', 'human-message', { text: `How far is part ${i + 1} of the cart page?` }, true); app.store.event('agent-chat', 'agent-text', { text: `Part ${i + 1} is done. The price keeps its place while it loads.` }, true); }
    app.desk.progress = () => [{ taskId: 't1', number: 1, title: 'Fix the cart page', agentId: 'main', runId: 'agent-chat', stepId: 'build', round: 1, activity: { verb: 'Editing', at }, changedAt: 'build', playbook: { steps: STEPS } }];
    const file = path.join(dir, 'notes.md'); writeFileSync(file, '# Notes\n\nSome text.\n');
    browser = await chromium.launch();
    await run({ app, browser, file, base: `http://127.0.0.1:${app.server.address().port}` });
  } finally { await browser?.close(); await app?.close?.(); remove(); }
}

// A window with one hidden file. `state.silent`: the desk takes the watcher's question and never answers, as when it hangs.
async function open({ app, browser, file, base }, { shell = '', address = '#/run/agent-chat', lang = 'en', dark = true, files = true, ...device }) {
  const context = await browser.newContext({ locale: 'en-US', colorScheme: dark ? 'dark' : 'light', serviceWorkers: 'block', ...(SHOTS ? { deviceScaleFactor: 2 } : {}), ...device }), state = { silent: false };
  await context.addInitScript(([kind, words]) => {
    localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', words); localStorage.setItem('rex-side-off', '1');
    if (kind) window.__REX_SHELL = kind;
    const wait = AbortSignal.timeout.bind(AbortSignal); AbortSignal.timeout = ms => wait(ms === 5000 ? 3000 : ms);
  }, [shell, lang]);
  // Where the note stands is tested here; that it waits 15 s is tested in boot-watch.test.js.
  await context.route('**/boot-watch.js', async route => { const file = await route.fetch(); await route.fulfill({ response: file, body: (await file.text()).replace('STOPPED_AFTER_MS = 15000', 'STOPPED_AFTER_MS = 1000') }); });
  await context.route('**/api/auth', route => (state.silent ? undefined : route.continue()));
  const page = await context.newPage(); page.on('pageerror', error => assert.fail(error.message));
  await page.goto(`${base}/${address}`);
  await page.waitForFunction(() => document.body.textContent.includes('Part 12 is done.'), null, { timeout: 60000 });
  if (files) {
    app.desk.showFile('agent-chat', { file }); await page.locator('section.fw:not(.hidden)').waitFor({ timeout: 20000 });
    app.desk.fileWindowOrder('agent-chat', { action: 'hide' }); await page.locator('section.fw').waitFor({ state: 'hidden' });
  }
  const shot = async name => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(500); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
  return { context, page, shot, silent: async () => { state.silent = true; await page.locator('.offline.reconnecting').waitFor({ timeout: 20000 }); }, answers: async () => { state.silent = false; await page.locator('.offline').waitFor({ state: 'detached', timeout: 20000 }); } };
}

const boxes = page => page.evaluate(() => {
  const box = selector => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden' ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null; };
  const names = { logo: '.win-brand img', name: '.win-brand b', files: '.fw-pill', away: '.offline', pill: '.island', working: '.win-working', bell: '.win-bell', solid: '.solid-box', close: '.win-btn.close', small: '.win-bar .win-btn', stage: '#stage', message: '#composer' };
  return { width: innerWidth, height: innerHeight, ...Object.fromEntries(Object.entries(names).map(([key, selector]) => [key, box(selector)])) };
});
const words = page => page.evaluate(() => {
  const q = selector => document.querySelector(selector), wide = selector => q(selector)?.getBoundingClientRect().width || 0;
  const text = q('.of-text'), said = { cut: text.scrollWidth > text.clientWidth, dot: !text.getClientRects().length, number: wide('.fw-pill-w') <= 1, pill: wide('.island') };
  q('.win-notes').style.display = 'none'; said.pillAlone = wide('.island'); q('.win-notes').style.display = '';
  return said;
});
const meet = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
const apart = (at, label) => { for (const mine of ['files', 'away']) for (const [other, box] of Object.entries(at)) if (at[mine] && box?.right && other !== mine) assert.ok(!meet(at[mine], box), `${label}: ${mine} ${JSON.stringify(at[mine])} lies over ${other} ${JSON.stringify(box)}`); };

test('in the desktop window Files and Reconnecting sit left in the bar, after the name, and never meet anything else', { skip: needsPage, timeout: 600000 }, () => bench(async desk => {
  for (const shell of ['windows', 'macos']) for (const lang of ['en', 'km', 'ko']) {
    const label = `${shell} ${lang}`, view = await open(desk, { shell, lang, viewport: { width: 1280, height: 800 } }), { page } = view;
    const quiet = await boxes(page); assert.equal(quiet.away, null); assert.ok(quiet.files, `${label}: the way back to the hidden file`);
    await view.silent(); await page.waitForTimeout(300);
    const at = await boxes(page);
    assert.ok(at.name.right <= at.files.left && at.files.right <= at.away.left && at.away.right < at.width / 2, `${label}: name, Files, Reconnecting from the left`);
    for (const key of ['working', 'bell', 'solid', 'close', 'stage', 'message']) assert.deepEqual(at[key], quiet[key], `${label}: ${key} stays where it is`);
    assert.match(await page.locator('.offline').getAttribute('title'), /Rex Desk/, `${label}: the whole sentence is the tooltip`);
    if (lang === 'en') { assert.match(await page.locator('.offline[role="status"] .of-full').textContent(), /not answering\. Reconnecting/); await view.shot(`${shell}-bar`); }
    for (const width of [1500, 1280, 1100, 1001, 1000, 900, 761, 760, 640, 560, 480, 431]) {
      await page.setViewportSize({ width, height: 800 }); await page.waitForTimeout(250);
      const now = await boxes(page); assert.ok(now.files && now.away, `${label} ${width}: both are there`); apart(now, `${label} ${width}`);
      const said = await words(page); assert.ok(!said.cut, `${label} ${width}: Reconnecting is a whole word or only its dot`);
      if (said.dot) assert.ok(said.number, `${label} ${width}: Files goes down to its number before Reconnecting goes down to its dot`);
      if (width >= 1000) assert.ok(!said.dot, `${label} ${width}: there is room for the word`);
      if (width === 640) assert.ok(said.number, `${label} ${width}: Files is only its number`);
      assert.match(await page.locator('.fw-pill').textContent(), /\D+ 1$/, 'a screen reader still hears the word');
      assert.deepEqual(said.pill, said.pillAlone, `${label} ${width}: the pill in the middle is as wide as without these two`);
      if (width === 431) {
        assert.ok(said.dot, `${label}: only the dot`);
        await page.locator('.offline').click(); const full = await page.locator('.of-full').boundingBox();
        assert.ok(full.width > 150 && full.x >= 0 && full.x + full.width <= width, `${label}: a click opens the whole sentence, ${JSON.stringify(full)}`);
        if (lang === 'km') { await view.shot(`${shell}-km-431-open`); await page.emulateMedia({ colorScheme: 'light' }); await view.shot(`${shell}-km-431-open-light`); await page.emulateMedia({ colorScheme: 'dark' }); }
        if (lang === 'ko') await view.shot(`${shell}-ko-431-open`);
        await page.evaluate(() => document.activeElement.blur()); assert.ok((await page.locator('.of-full').boundingBox()).width <= 1, 'and it closes again');
      }
      if (lang === 'km' && [1000, 640, 431].includes(width)) await view.shot(`${shell}-km-${width}`);
    }
    await view.answers(); await page.locator('.fw-pill').focus(); await page.keyboard.press('Enter');
    await page.locator('section.fw:not(.hidden)').waitFor(); assert.equal(await page.locator('.fw-pill').count(), 0, `${label}: nothing to show, nothing in the bar`);
    await view.context.close();
  }
}));

test('on a phone Reconnecting stands under the name, a page with no chat makes room for it, and hidden files are in "..."', { skip: needsPage, timeout: 600000 }, () => bench(async desk => {
  for (const dark of [true, false]) {
    const view = await open(desk, { ...PHONE, dark }), { page } = view, tone = dark ? 'dark' : 'light';
    const before = await boxes(page); assert.equal(before.files, null, 'no Files button over the chat');
    await view.silent();
    const head = await page.evaluate(() => { const seen = selector => { const el = document.querySelector(selector); return Boolean(el && el.getClientRects().length); }; const name = document.querySelector('.ch-name').getBoundingClientRect(), away = document.querySelector('.ch-away').getBoundingClientRect(), pill = document.querySelector('.ch-left').getBoundingClientRect(); return { under: away.top >= name.bottom - 1 && away.bottom <= pill.bottom, status: seen('.ch-prog'), row: document.querySelector('.note-bar').getBoundingClientRect().height }; });
    assert.deepEqual(head, { under: true, status: false, row: 0 });
    assert.deepEqual((await boxes(page)).message, before.message, 'the message box does not move');
    await view.shot(`phone-chat-${tone}`);
    // Reading up hides the head; not while it carries this.
    await page.locator('#feed').hover(); await page.mouse.wheel(0, -300); await page.waitForTimeout(500);
    assert.ok(await page.evaluate(() => document.querySelector('.ch-away').getBoundingClientRect().top >= 0), 'still on screen while reading up');

    const room = async label => {
      const at = await page.evaluate(() => { const r = selector => { const el = [...document.querySelectorAll(selector)].find(item => item.getClientRects().length); return el?.getBoundingClientRect().toJSON(); }; return { row: r('.note-bar'), away: r('.offline'), pill: r('.island'), under: r('.settings-pop') || r('.chat-shell.show-rail .rail') || r('#stage'), height: innerHeight }; });
      assert.ok(at.away.height > 20 && at.row.height >= 34, `${label}: a row for it`);
      assert.ok(at.under.top >= at.row.bottom - 1 && at.under.bottom <= at.height + 1, `${label}: the page starts under it and ends on screen, ${JSON.stringify(at)}`);
      if (at.pill) assert.ok(!meet(at.away, at.pill), `${label}: clear of the pill at the top`);
    };
    await page.locator('.chat-head .m-menu').click(); await page.waitForTimeout(500); await room('list'); await view.shot(`phone-list-${tone}`);
    await page.evaluate(() => { location.hash = '#/tasks'; }); await page.waitForTimeout(1500); await room('tasks'); assert.equal(await page.locator('.note-bar').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', 'the row shows the page\'s own background'); await view.shot(`phone-tasks-${tone}`);
    await page.evaluate(() => { location.hash = '#/settings'; }); await page.locator('.settings-pop').waitFor(); await page.waitForTimeout(500); await room('settings'); await view.shot(`phone-settings-${tone}`);
    await view.answers(); assert.equal(await page.locator('.note-bar').evaluate(el => el.getBoundingClientRect().height), 0, 'the row is gone again');

    await page.goto(`${desk.base}/#/run/agent-chat`); await page.reload(); await page.locator('.head-more .ch-mark').waitFor({ timeout: 30000 });
    await page.locator('.head-more').tap(); await view.shot(`phone-files-${tone}`);
    await page.locator('[data-item="files"]').tap(); await page.locator('section.fw:not(.hidden)').waitFor();
    await view.context.close();
  }
}));

test('in a browser on the computer they get a row of their own at the top, and the page moves down for it', { skip: needsPage, timeout: 300000 }, () => bench(async desk => {
  for (const dark of [true, false]) {
    const view = await open(desk, { viewport: { width: 1280, height: 800 }, dark }), { page } = view;
    for (const width of [1280, 900, 761]) {
      await page.setViewportSize({ width, height: 800 }); if (width === 1280) await view.silent(); await page.waitForTimeout(400);
      const at = await boxes(page); assert.ok(at.files && at.away, 'both in the row'); apart(at, `browser ${width}`);
      assert.ok(at.message.bottom <= 800, 'the message box is whole');
      assert.equal(await page.locator('.ch-away').isVisible(), false, 'said once');
    }
    await page.setViewportSize({ width: 1280, height: 800 }); await view.shot(`browser-${dark ? 'dark' : 'light'}`);
    await view.answers(); await page.locator('.fw-pill').click(); await page.locator('section.fw:not(.hidden)').waitFor();
    assert.equal(await page.locator('.note-bar').evaluate(el => el.getBoundingClientRect().height), 0, 'nothing to show, no row');
    await view.context.close();
  }
  // A chat in its own window has no bar: the line is under the name there too.
  const own = await open(desk, { shell: 'windows', address: '?embed=1&detached=1#/chat/agent-chat', viewport: { width: 431, height: 752 } });
  await own.silent(); assert.equal(await own.page.locator('.ch-away').isVisible(), true); assert.equal(await own.page.locator('.note-bar').evaluate(el => el.getBoundingClientRect().height), 0, 'said once');
  await own.shot('own-window'); await own.context.close();
}));

// Each button of the file window that a finger or the mouse really reaches, and whether the line lies clear of the file.
const enlarged = page => page.evaluate(() => {
  const box = el => el.getBoundingClientRect(), at = el => { const r = box(el); return document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2); };
  const file = document.querySelector('section.fw.big'), line = document.querySelector('.offline');
  return { buttons: [...file.querySelectorAll('.fw-wins button')].filter(el => el.getClientRects().length).map(el => el.contains(at(el))), seen: line.contains(at(line)), clear: box(line).bottom <= box(file).top && box(line).top >= 0, whole: box(file).bottom <= innerHeight };
});
async function enlarge(desk, view) {
  desk.app.desk.fileWindowOrder('agent-chat', { action: 'show' }); await view.page.locator('section.fw:not(.hidden)').waitFor();
  await view.page.locator('[data-fw="big"]').click(); await view.page.locator('section.fw.big').waitFor();
}
const reached = (at, label) => { assert.ok(at.buttons.length >= 3 && at.buttons.every(Boolean), `${label}: Hide, Close and size are in reach, ${JSON.stringify(at)}`); assert.ok(at.seen && at.clear && at.whole, `${label}: Reconnecting is seen above the file, ${JSON.stringify(at)}`); };

test('an enlarged file on a phone and in a chat window of its own starts under Reconnecting, and can be hidden while the desk is silent', { skip: needsPage, timeout: 300000 }, () => bench(async desk => {
  for (const [name, options] of [['phone-file-big-dark', PHONE], ['phone-file-big-light', { ...PHONE, dark: false }], ['own-window-file-big', { shell: 'windows', address: '?embed=1&detached=1#/chat/agent-chat', viewport: { width: 431, height: 752 } }]]) {
    const view = await open(desk, options), { page } = view;
    await enlarge(desk, view); const top = (await page.locator('section.fw').boundingBox()).y;
    await view.silent(); await page.waitForTimeout(300); reached(await enlarged(page), name); await view.shot(name);
    await page.locator('[data-fw="hide"]').click({ timeout: 5000 }); await page.locator('section.fw').waitFor({ state: 'hidden' });
    await view.answers(); desk.app.desk.fileWindowOrder('agent-chat', { action: 'show' }); await page.locator('section.fw:not(.hidden)').waitFor();
    assert.equal((await page.locator('section.fw').boundingBox()).y, top, `${name}: back in its place once the desk answers`);
    await view.context.close();
  }
}));

test('in a browser an enlarged file leaves Reconnecting in sight', { skip: needsPage, timeout: 300000 }, () => bench(async desk => {
  const view = await open(desk, { viewport: { width: 1280, height: 800 } });
  await enlarge(desk, view); await view.silent(); await view.page.waitForTimeout(300);
  reached(await enlarged(view.page), 'browser'); await view.shot('browser-file-big'); await view.context.close();
}));

test('a browser window made narrow while the desk is silent has Files in "..." at once', { skip: needsPage, timeout: 300000 }, () => bench(async desk => {
  const view = await open(desk, { viewport: { width: 1280, height: 800 } }), { page } = view;
  await view.silent(); assert.equal(await page.locator('.ch-mark').count(), 0, 'in the row while there is room');
  await page.setViewportSize({ width: 700, height: 800 }); await page.locator('.ch-mark').waitFor({ timeout: 1000 });
  await page.locator('.head-more').click(); await page.locator('[data-item="files"]').click(); await page.locator('section.fw:not(.hidden)').waitFor();
  await view.context.close();
}));

test('a phone too narrow for the name beside the Babysit pill and Stop has Reconnecting in the row at the top', { skip: needsPage, timeout: 300000 }, () => bench(async desk => {
  const { store } = desk.app, at = new Date().toISOString();
  store.put('specialist', 'builder', { ...store.get('specialist', 'builder'), manager: true });
  for (const [id, name] of [['shop', 'Shop Agent'], ['docs', 'Docs Agent']]) store.put('specialist', id, { id, name, projectSlug: 'demo', purpose: 'Helps the shop.' });
  store.put('babysit', 'builder', { id: 'builder', on: true, tipSeen: true, agents: ['shop', 'docs'], projects: [], open: [], learning: [], runId: 'agent-chat', since: at, updatedAt: at });
  const look = page => page.evaluate(() => {
    const seen = node => { const box = node?.getBoundingClientRect(); return Boolean(box && box.width > 20 && box.height > 8); }, box = selector => document.querySelector(selector).getBoundingClientRect(), line = document.querySelector('.offline'), away = document.querySelector('.ch-away');
    return { stop: seen(document.querySelector('.ch-stop')), row: seen(line) && line.getBoundingClientRect().top >= 0, under: seen(away) && away.closest('.ch-meta').offsetWidth > 1, clear: box('.offline').bottom <= box('.chat-head .ch-left').top, whole: box('#composer').bottom <= innerHeight };
  });
  for (const dark of [true, false]) {
    const view = await open(desk, { ...PHONE, viewport: { width: 360, height: 780 }, dark, files: false }), { page } = view;
    await page.locator('.bby-pill').waitFor({ timeout: 20000 }); await view.silent(); await page.waitForTimeout(400);
    assert.deepEqual(await look(page), { stop: true, row: true, under: false, clear: true, whole: true }, 'said once, in the row');
    await view.shot(`phone-360-babysit-${dark ? 'dark' : 'light'}`);
    await page.setViewportSize({ width: 430, height: 780 }); await page.waitForTimeout(400);
    const wide = await look(page); assert.deepEqual([wide.row, wide.under], [false, true], 'room for the name again: under the name, as before');
    await page.setViewportSize({ width: 360, height: 780 }); await page.waitForTimeout(400); assert.equal((await look(page)).row, true);
    await view.answers(); assert.equal(await page.locator('.note-bar').evaluate(el => el.getBoundingClientRect().height), 0, 'no row once the desk answers');
    await view.context.close();
  }
}));
