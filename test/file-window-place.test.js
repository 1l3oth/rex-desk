import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = existsSync(path.join(root, 'public', 'app', 'index.html'));
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const near = (a, b) => Math.abs(a - b) <= 2;

test('the file window sits where it is told at the default text size, resizes with the pointer, and its buttons work', { skip: !built && 'npm run build:ui first' }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-fw-place-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  app.store.put('run', 'agent-chat', { id: 'agent-chat', role: 'specialist', computer: thisComputer(), title: 'Builder', provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [] });
  app.store.put('specialist', 'builder', { id: 'builder', name: 'Builder', projectSlug: 'demo', purpose: 'Builds the demo app.', runId: 'agent-chat' });
  app.store.event('agent-chat', 'agent-text', { text: 'Here is the file.' }, true);
  const file = path.join(dir, 'notes.md'); writeFileSync(file, '# Notes\n\nSome text.\n');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US', serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); window.__REX_SHELL = 'windows'; });
    const page = await context.newPage();
    await page.goto(`${base}/#/run/agent-chat`);
    await page.waitForFunction(() => document.body.textContent.includes('Here is the file.'), null, { timeout: 20000 });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.size), 'compact');
    await page.waitForTimeout(500);
    app.desk.showFile('agent-chat', { file, place: 'side' });
    const box = page.locator('section.fw');
    await page.waitForFunction(() => document.querySelector('section.fw:not(.hidden)')?.style.left, null, { timeout: 20000 });
    const placed = await page.evaluate(() => ({ fw: document.querySelector('section.fw').getBoundingClientRect().toJSON(), side: document.querySelector('#side.on').getBoundingClientRect().toJSON() }));
    assert.ok(near(placed.fw.left, placed.side.left), `told to cover the side panel at x=${placed.side.left}, it is drawn at x=${placed.fw.left}`);
    assert.ok(placed.fw.height > 600, `the window is ${placed.fw.height}px tall, not the window height`);

    const edge = await page.locator('.fw-rs-w').boundingBox();
    const grab = { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 };
    await page.mouse.move(grab.x, grab.y); await page.mouse.down();
    await page.mouse.move(grab.x - 200, grab.y, { steps: 5 }); await page.mouse.up();
    const moved = await box.boundingBox();
    assert.ok(near(moved.x, placed.fw.left - 200) && near(moved.width, placed.fw.width + 200), `left edge dragged 200px from x=${placed.fw.left}, w=${placed.fw.width}: now x=${moved.x}, w=${moved.width}`);

    await page.locator('.fw [data-fw="big"]').click();
    assert.match(await box.getAttribute('class'), /\bbig\b/);
    const big = await box.boundingBox();
    assert.ok(big.width > 1200 && big.y >= 40, `big window is ${big.width} wide at y=${big.y}`);
    await page.locator('.fw [data-fw="big"]').click();
    assert.doesNotMatch(await box.getAttribute('class'), /\bbig\b/);
    await page.locator('.fw [data-fw="hide"]').click();
    await box.waitFor({ state: 'hidden' });
    await page.locator('.fw-pill').click();
    await box.waitFor({ state: 'visible' });

    // Over the narrow side panel, then big and back: it comes back whole on screen, so its own buttons stay in reach.
    // Hidden first: typing in the chat may have put it over the panel already, and only the new order opens it again.
    await page.locator('.fw [data-fw="hide"]').click();
    await box.waitFor({ state: 'hidden' });
    app.desk.showFile('agent-chat', { file, place: 'side' });
    await box.waitFor({ state: 'visible' });
    await page.waitForFunction(x => Math.abs(document.querySelector('section.fw').getBoundingClientRect().left - x) <= 2, placed.side.left, { timeout: 20000 });
    await page.locator('.fw [data-fw="big"]').click();
    await page.locator('.fw [data-fw="big"]').click();
    const back = await box.boundingBox();
    assert.ok(back.x >= 0 && back.x + back.width <= 1281, `after big and back the window spans x=${back.x} to ${back.x + back.width} on a 1280 wide screen`);
    await page.locator('.fw [data-fw="hide"]').click({ timeout: 5000 });
    await box.waitFor({ state: 'hidden' });
    await page.locator('.fw-pill').click();
    await box.waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Close all files' }).click();
    await page.waitForFunction(() => !document.querySelector('section.fw') && !document.querySelector('.fw-pill'));
    await context.close();
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a browser may still hold a file */ }
  }
});

// The bug: "I click open a file and it does not open". The click left the focus on nothing, the app put the cursor back in the message box,
// and the file window took that for typing and hid itself.
test('a file opens once, for the chat it belongs to, and stays open while the person types', { skip: !built && 'npm run build:ui first' }, async () => {
  // The long name of the folder: GitHub's temp folder comes as RUNNER~1, and a path with ~ is not a file link in the chat.
  const dir = realpathSync.native(mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-fw-own-')));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  for (const [id, name] of [['chat-a', 'Builder'], ['chat-b', 'Writer']]) {
    app.store.put('run', id, { id, role: 'specialist', specialistId: name.toLowerCase(), computer: thisComputer(), title: name, provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [] });
    app.store.put('specialist', name.toLowerCase(), { id: name.toLowerCase(), name, projectSlug: 'demo', purpose: `${name} for the demo app.`, runId: id });
    app.store.event(id, 'agent-text', { text: `${name} is here.` }, true);
  }
  const file = path.join(dir, 'notes.md'); writeFileSync(file, '# Notes\n\nSome text.\n');
  const code = path.join(dir, 'cart.js'); writeFileSync(code, 'export const cart = [];\n');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US', serviceWorkers: 'block' });
    await context.addInitScript(() => {
      localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); if (!localStorage.getItem('rex-side-off')) localStorage.setItem('rex-side-off', '1'); window.__REX_SHELL = 'windows';
      // The desktop shell answers these; here only what was asked is kept.
      window.asked = []; const open = window.open.bind(window);
      window.open = (url, ...rest) => (String(url).startsWith('https://rexdesk.window/') ? (window.asked.push(String(url).slice(23)), null) : open(url, ...rest));
    });
    const chat = async (address, words, size) => {
      const page = await context.newPage(); if (size) await page.setViewportSize(size);
      await page.goto(`${base}/${address}`);
      await page.waitForFunction(text => document.body.textContent.includes(text) && document.activeElement?.id === 'draft', words, { timeout: 60000 });
      return page;
    };
    const small = { width: 431, height: 752 };
    const main = await chat('#/chat/chat-b', 'Writer is here.');
    const a = await chat('?embed=1&detached=1#/chat/chat-a', 'Builder is here.', small), b = await chat('?embed=1&detached=1#/chat/chat-b', 'Writer is here.', small);
    await main.evaluate(() => window.__rexDetached(['run:chat-a']));
    await main.waitForTimeout(500);
    const open = page => page.evaluate(() => Boolean(document.querySelector('section.fw:not(.hidden)')));
    const seen = page => page.waitForFunction(() => document.querySelector('section.fw:not(.hidden)'), null, { timeout: 10000 });
    const clear = page => page.evaluate(() => { const file = document.querySelector('section.fw:not(.hidden)').getBoundingClientRect(), box = document.querySelector('#composer').getBoundingClientRect(); return { top: file.top, bottom: file.bottom, box: box.top, height: file.height }; });

    // Only the window of the agent's own chat opens it; a chat with no window of its own opens it in the main window.
    app.desk.showFile('chat-a', { file, place: 'side' });
    await seen(a); await main.waitForTimeout(800);
    assert.deepEqual([await open(main), await open(a), await open(b)], [false, true, false]);
    const over = await clear(a);
    assert.ok(over.bottom <= over.box && over.height > 300, `the file ends at ${over.bottom}, the message box starts at ${over.box}`);
    assert.ok(over.top >= 44, `the file starts at ${over.top}, over the window's own buttons`);
    await a.getByRole('heading', { name: 'Notes' }).waitFor({ timeout: 5000 }); // the file itself shows, not an empty box
    // Nothing was opened in the other windows, so after a reload they still show no Files button.
    await b.reload(); await b.waitForFunction(() => document.activeElement?.id === 'draft', null, { timeout: 20000 }); await b.waitForTimeout(800);
    assert.equal(await b.locator('.fw-pill').count(), 0, 'a Files button in a window where nothing was opened');
    app.desk.fileWindowOrder('chat-a', { action: 'hide' });
    await a.locator('.fw-pill').waitFor({ timeout: 10000 });

    await main.evaluate(() => window.__rexDetached([]));
    app.desk.showFile('chat-b', { file });
    await seen(main);
    // A code file an agent opens while the person writes: the cursor stays in the message box, not in the file.
    await main.locator('#draft').focus();
    app.desk.showFile('chat-b', { file: code, line: 1 });
    await main.locator('.fw .CodeMirror').first().waitFor(); await main.waitForTimeout(400);
    assert.equal(await main.evaluate(() => document.activeElement?.id), 'draft');
    await main.locator('.fw [data-fw="hide"]').click();
    // The same after a click on a file in the chat: the next words go to the message box and the file stays as it was.
    app.store.event('chat-b', 'agent-text', { text: `The code is in \`${code.replaceAll('\\', '/')}:1\`.` }, true);
    await main.locator('#feed .md-file').click();
    await main.locator('.fw .CodeMirror').first().waitFor(); await main.waitForTimeout(400);
    await main.keyboard.type('yes');
    assert.equal(await main.locator('#draft').inputValue(), 'yes');
    assert.equal(await main.locator('.fw .fw-dot').count(), 0, 'nothing was typed into the file');
    await main.locator('#draft').fill('');
    await main.locator('.fw [data-fw="hide"]').click();

    // The Files button, then typing, in the small window and in the main one.
    for (const page of [a, main]) {
      await page.locator('#draft').focus();
      await page.locator('.fw-pill').click();
      await page.waitForTimeout(700);
      assert.equal(await open(page), true, 'the Files button opened the file and it is still open');
      // The cursor is back in the message box by itself, as after every click, so the person just types.
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'draft');
      await page.keyboard.type('a longer answer');
      await page.waitForTimeout(400);
      assert.equal(await open(page), true, 'still open while typing');
      const now = await clear(page);
      assert.equal(await page.locator('#draft').inputValue(), 'a longer answer');
      // The whole message box is free, from its first letter to the Send button at its end.
      const free = await page.evaluate(() => { const box = document.querySelector('#draft').getBoundingClientRect(), at = x => document.elementFromPoint(x, box.top + box.height / 2)?.closest('#composer')?.id; return [at(box.left + 20), at(box.right - 5)]; });
      assert.deepEqual(free, ['composer', 'composer'], `the file (to ${now.bottom}) covers the message box (from ${now.box})`);
      // A long message pushes the box up: the file makes room for it, and takes the room back when the message is gone.
      for (let line = 2; line <= 8; line++) { await page.keyboard.press('Shift+Enter'); await page.keyboard.type(`line ${line}`); }
      await page.waitForTimeout(400);
      const long = await clear(page), top = await page.evaluate(() => document.querySelector('#draft').getBoundingClientRect().top);
      assert.ok(long.box < now.box - 40 && long.bottom <= top, `the file ends at ${long.bottom}, the first line of the message is at ${top}`);
      await page.locator('#draft').fill(''); await page.waitForTimeout(400);
      assert.ok((await clear(page)).bottom > long.bottom + 40, 'the file has its room back');
      // The lists of the message box (/, @ and #) open over the file, and their rows can be clicked.
      await page.locator('#draft').focus(); await page.keyboard.type('/');
      const rows = page.locator('#menu .menu button'); await rows.first().waitFor();
      const hit = await page.evaluate(() => { const list = document.querySelector('#menu .menu').getBoundingClientRect(), box = document.querySelector('.box2').getBoundingClientRect(); return { on: Boolean(document.elementFromPoint(list.left + 30, list.top + 20)?.closest('#menu .menu')), above: list.bottom <= box.top + 1 && list.top >= 0, left: Math.abs(list.left - box.left) < 3 }; });
      assert.deepEqual(hit, { on: true, above: true, left: true }, 'the command list is over the file, right above the message box');
      await page.locator('#draft').fill(''); await rows.first().waitFor({ state: 'detached' });
      // Moved aside, its own buttons still take the first press, and the Files button brings it back.
      await page.locator('.fw [data-fw="hide"]').click(); await page.locator('.fw-pill').click();
      await page.waitForTimeout(400); assert.equal(await open(page), true);
    }

    // With the side panel open, as it starts in the main window, the file goes beside the chat: the box and its lists stay free there too.
    await main.evaluate(() => localStorage.setItem('rex-side-off', '0'));
    const wide = await chat('#/chat/chat-b', 'Writer is here.');
    app.desk.showFile('chat-b', { file, place: 'top' }); await seen(wide);
    for (let line = 1; line <= 8; line++) { await wide.keyboard.type(`line ${line}`); await wide.keyboard.press('Shift+Enter'); }
    await wide.waitForTimeout(400);
    const beside = await wide.evaluate(() => { const file = document.querySelector('section.fw:not(.hidden)').getBoundingClientRect(), box = document.querySelector('#composer').getBoundingClientRect(); return { file: file.left, box: box.right }; });
    assert.ok(beside.file >= beside.box - 1, `the file starts at ${beside.file}, the message box ends at ${beside.box}`);
    await wide.locator('#draft').fill(''); await wide.keyboard.type('/');
    const row = wide.locator('#menu .menu button').first(); await row.click({ trial: true });

    // With the files in a window of their own, a click asks the desktop app to bring that window to the front.
    const alone = await context.newPage(); await alone.goto(`${base}/files#${encodeURIComponent(JSON.stringify({ paths: [file] }))}`);
    await alone.locator('section.fw').waitFor(); await a.waitForTimeout(2500);
    await a.evaluate(() => { window.asked.length = 0; const link = document.createElement('button'); link.dataset.fileOpen = 'x'; document.querySelector('#feed').append(link); });
    await a.evaluate(name => { document.querySelector('#feed [data-file-open="x"]').dataset.fileOpen = name; }, file);
    await a.locator('#feed button[data-file-open]').last().evaluate(node => node.click());
    await a.waitForFunction(() => window.asked.includes('files'), null, { timeout: 5000 });
    await context.close();
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a browser may still hold a file */ }
  }
});
