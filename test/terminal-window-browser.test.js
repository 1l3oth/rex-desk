import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { thisComputer } from '../src/store.js';
import { accountApp } from './fake-cloud.js';
import { doorIn, pretend, programsIn } from './pretend-terminals.js';
import { needsPage, quietRunner, testFolder } from './test-desk.js';

const until = async (what, why) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise(done => setTimeout(done, 20))) { const found = await what(); if (found) return found; } throw new Error(`Never came: ${why}`); };
const SHELL = { pid: 700, ppid: 1, name: 'pwsh.exe', cmd: 'pwsh' };

// The desktop app's main window on a chat of an agent with a project. The shells are made up: they print what the test says.
async function bench(run, { shell = 'windows', lang = 'en', ...device } = {}) {
  const { dir, remove } = testFolder('terminal-window'), { hosts, make } = pretend(), below = { list: [] }, slow = { wait: null }, at = new Date().toISOString();
  let app, browser;
  try {
    const places = ['notes', 'shop'].map(name => { const folder = path.join(dir, name); mkdirSync(folder); return { id: name, name: name === 'notes' ? 'Notes App' : 'Shop', path: folder }; });
    app = await accountApp(path.join(dir, 'data'), { requireAccount: false, runnerFactory: quietRunner, door: doorIn(path.join(dir, 'keys')),
      terminals: { host: make, shells: () => [{ id: 'one', name: 'Shell One', file: '/shell/one', args: [] }], settings: async () => ({ PATH: programsIn(path.join(dir, 'bin'), 'supabase', 'save-signin') }), programs: async () => { await slow.wait; return below.list; }, lookAfter: 5, lookAgain: 20 } });
    await app.door.ready;
    const base = `http://127.0.0.1:${app.server.address().port}`, made = await fetch(`${base}/api/auth/create`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ email: 'owner@example.com', passphrase: 'correct horse battery' }) });
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true, repositories: places });
    app.store.put('run', 'notes-chat', { id: 'notes-chat', role: 'specialist', specialistId: 'notes-agent', computer: thisComputer(), title: 'Notes Agent', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
    app.store.put('specialist', 'notes-agent', { id: 'notes-agent', name: 'Notes Agent', projectSlug: 'notes', projectPath: places[0].path, repositoryId: 'notes', runId: 'notes-chat' });
    app.store.event('notes-chat', 'agent-text', { text: 'The notes have colours now.' }, true);
    // Without the 3D scene: a test browser draws it without a graphics card, and now and then the page stands still for half a minute.
    browser = await chromium.launch({ args: ['--disable-3d-apis'] });
    const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block', viewport: { width: 1280, height: 780 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'], ...device });
    await context.addCookies(made.headers.getSetCookie().map(line => { const [name, ...value] = line.split(';')[0].split('='); return { name, value: value.join('='), url: base }; }));
    await context.addInitScript(([kind, words]) => {
      for (const [key, value] of [['rex-tour-done', '1'], ['rex-install-guide-seen', '1'], ['rex-lang', words], ['rex-side-tab-chat', 'terminal']]) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
      if (kind) window.__REX_SHELL = kind;
      // The app's side of the window: it hands over the key, and opens an address in the browser.
      window.asked = []; window.open = url => { window.asked.push(String(url)); if (url === 'https://rexdesk.window/door') void window.keyOfTheApp().then(detail => dispatchEvent(new CustomEvent('rex-door', { detail }))); return null; };
    }, [shell, lang]);
    const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message)); const told = { now: null }; await page.exposeFunction('keyOfTheApp', () => told.now || { key: app.door.key.page });
    await page.goto(`${base}/#/chat/notes-chat`); await page.getByText('The notes have colours now.').waitFor({ timeout: 60000 });
    if (shell && !await page.locator('#side.on').count()) await page.keyboard.press('Control+.');
    const tw = page.locator('section.tw'), asks = tw.getByRole('alertdialog');
    const desk = {
      app, page, tw, asks, hosts, below, slow, places, told, tabs: () => tw.getByRole('tab').allInnerTexts(), rows: () => tw.locator('.xterm-rows').innerText().then(text => text.replace(/\u00a0/g, ' ')),
      typed: () => hosts[0].told.filter(item => item.do === 'type').map(item => item.text).join(''),
      inTerminal: () => page.evaluate(() => Boolean(document.activeElement?.closest('.tw-screen'))), inMessage: () => page.evaluate(() => Boolean(document.activeElement?.closest('#composer'))),
      // Presses "New terminal"; its shell says where it is. Gives back the terminal's id.
      open: async (n = 1) => {
        await page.getByRole('button', { name: 'New terminal', exact: true }).click();
        const { id } = await until(() => hosts[0]?.told.filter(item => item.do === 'open')[n - 1], `terminal ${n}`);
        hosts[0].says({ id, pid: 700 + n - 1, text: `PS ${n}> ` }); await tw.locator('.xterm-rows', { hasText: `PS ${n}>` }).waitFor(); return id;
      },
      runs: async cmd => { below.list = [SHELL, { pid: 799, ppid: 700, name: 'node.exe', cmd }]; await page.keyboard.type('go'); await page.keyboard.press('Enter'); await tw.getByRole('img', { name: 'Running' }).waitFor(); },
    };
    await run(desk); assert.deepEqual(errors, []);
  } finally { await browser?.close(); await app?.close?.(); remove(); }
}

test('"New terminal" opens one in the chat\'s project; typing goes in, its text shows, and hiding brings the message box back', { skip: needsPage }, () => bench(async ({ page, tw, hosts, places, open, tabs, rows, typed, inTerminal, inMessage }) => {
  assert.equal(await tw.count(), 0); const id = await open();
  assert.equal(hosts[0].told[0].cwd, places[0].path); assert.deepEqual(await tabs(), ['Notes App']); assert.equal(await inTerminal(), true, 'the cursor is in it');
  const chat = await page.locator('.stage-main').boundingBox(), at = await tw.boundingBox(), box = await page.locator('#composer .composer-inner').boundingBox();
  assert.ok(at.x >= chat.x && at.x + at.width <= chat.x + chat.width + 1 && at.y + at.height < box.y, 'over the chat, clear of the message box');
  await page.keyboard.type('ls -l'); await page.keyboard.press('Enter'); await until(() => typed() === 'ls -l\r', 'what was typed');
  hosts[0].says({ id, text: 'ls -l\r\n\u001b[31mred\u001b[0m សួស្តី\r\n' }); await until(async () => /red សួស្តី/.test(await rows()), 'its text');
  assert.equal(await page.locator('.ym').getByRole('status').innerText().then(text => text.trim()), '1 open');
  await tw.getByRole('button', { name: 'Hide the terminal window' }).click(); await until(inMessage, 'the cursor in the message box');
  const pill = page.getByRole('button', { name: /^Terminal 1$/ }); await pill.waitFor(); await pill.click(); await until(inTerminal, 'back in the terminal'); assert.match(await rows(), /red/, 'its text is still there');
  // One key for both, also while a program in the terminal gets every other key.
  await page.keyboard.press('Control+Backquote'); await until(inMessage, 'hidden with the key'); await page.keyboard.press('Control+Backquote'); await until(inTerminal, 'shown with the key'); assert.equal(typed(), 'ls -l\r');
  // A page that loads anew finds it again, and leaves the cursor where the chat put it.
  await page.reload(); await tw.locator('.xterm-rows', { hasText: 'red' }).waitFor({ timeout: 30000 }); assert.equal(await inTerminal(), false);
}));

test('closing asks while something runs; the safe answer has the cursor, and Escape means the same', { skip: needsPage }, () => bench(async ({ page, tw, asks, hosts, below, slow, open, runs, tabs, inTerminal }) => {
  await open(); await runs('npm run dev'); const sent = []; page.on('request', request => { if (request.url().endsWith('/api/door/close')) sent.push(request.url()); });
  // The server looks what runs, and a busy computer takes a while: the tab shows that it was heard, and a second press is none.
  slow.wait = new Promise(done => { slow.go = done; }); await tw.getByRole('button', { name: 'Close Notes App' }).click(); await tw.locator('.fw-tab.going').waitFor();
  await tw.getByRole('button', { name: 'Close Notes App' }).click(); assert.equal(sent.length, 1); slow.go(); slow.wait = null;
  await asks.getByText('Your Notes App preview is still running.').waitFor(); assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Keep it running');
  await page.keyboard.press('Escape'); await asks.waitFor({ state: 'detached' }); assert.equal(await inTerminal(), true); assert.deepEqual(await tabs(), ['Notes App']);
  await tw.getByRole('button', { name: 'Stop command' }).click(); await until(() => hosts[0].told.at(-1).text === '\u0003', 'Ctrl+C');
  // Signing out says it too, and staying is what Enter does.
  await page.locator('.pf-trigger').click(); await page.getByRole('menuitem', { name: 'Sign out' }).click(); const box = page.getByRole('alertdialog', { name: /^Sign out of Rex Desk/ });
  await box.getByText('Your Notes App preview stops too.').waitFor(); assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Stay signed in'); await page.keyboard.press('Enter'); await box.waitFor({ state: 'detached' }); assert.match(page.url(), /notes-chat/);
  await tw.getByRole('button', { name: 'Close all terminals' }).click(); await asks.getByRole('button', { name: 'Stop and close' }).click(); await tw.waitFor({ state: 'detached' });
  assert.deepEqual(hosts[0].told.at(-1).do, 'end'); below.list = [];
}));

test('several pasted lines ask first; one line goes straight in, without the signs that would act on the terminal', { skip: needsPage }, () => bench(async ({ page, asks, hosts, open, rows, typed, inTerminal }) => {
  const id = await open(), paste = async text => { await page.evaluate(words => navigator.clipboard.writeText(words), text); await page.keyboard.press('Control+v'); };
  await paste('git \u001b[31mstatus\u0003'); await until(() => typed() === 'git [31mstatus', 'one line');
  await paste('one\ntwo\n'); await asks.getByText('Paste 2 lines? Each line runs.').waitFor(); assert.equal(typed(), 'git [31mstatus');
  await asks.getByRole('button', { name: 'Don\'t paste' }).click(); await until(inTerminal, 'the cursor back'); assert.equal(typed(), 'git [31mstatus');
  await paste('one\ntwo'); await asks.getByRole('button', { name: 'Paste', exact: true }).click(); await until(() => typed() === 'git [31mstatusone\rtwo\r', 'both lines');
  await paste('\ufeffgit \u202epull\u2066 ខ្មែរ\u200bអក្សរ'); await until(() => typed().endsWith('\rgit pull ខ្មែរ\u200bអក្សរ'), 'without the signs that turn a line round, with those of Khmer');
  // A shell that knows about pasting keeps the lines until Enter, so the question does not say that they run.
  const shows = async (mode, mark) => { hosts[0].says({ id, text: `${mode}${mark}` }); await until(async () => (await rows()).includes(mark), mark); };
  await shows('\u001b[?2004h', 'keeps$'); await paste('one\ntwo'); await asks.getByText('Paste 2 lines?', { exact: true }).waitFor();
  // The program that kept them together ended while the question stood there.
  const before = typed(); await shows('\u001b[?2004l', 'ended$'); await asks.getByRole('button', { name: 'Paste', exact: true }).click(); await asks.getByText('Paste 2 lines? Each line runs.').waitFor(); assert.equal(typed(), before);
  await asks.getByRole('button', { name: 'Don\'t paste' }).click(); await until(inTerminal, 'the cursor back');
  // Stop also stops what has not been typed yet.
  let go; const held = new Promise(done => { go = done; }); await page.route('**/api/door/type', async route => { await held; await route.continue(); }); const waits = page.waitForRequest('**/api/door/type'); await paste('x'.repeat(100_000)); await waits;
  await page.keyboard.press('Control+c'); go(); await until(() => typed().endsWith('\u0003'), 'Ctrl+C'); assert.ok(typed().length - before.length < 40_000, `${typed().length - before.length}`);
}));

test('an address opens with a click, and one that other words hide is shown first; a program cannot write the clipboard', { skip: needsPage }, () => bench(async ({ page, tw, asks, hosts, open }) => {
  const id = await open(); await page.evaluate(() => navigator.clipboard.writeText('mine')); hosts[0].says({ id, text: '\r\n\u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m ready\r\n\u001b]8;;https://example.com/a\u001b\\press here\u001b]8;;\u001b\\\r\n\u001b]8;;file:///etc/hosts\u001b\\a file\u001b]8;;\u001b\\\r\n\u001b]52;c;aGFja2Vk\u0007end' });
  await tw.locator('.xterm-rows', { hasText: 'end' }).waitFor();
  const press = async words => { const at = await tw.locator('.xterm-rows > div', { hasText: words }).last().boundingBox(); await page.mouse.move(at.x + 60, at.y + 9); await page.mouse.move(at.x + 20, at.y + 9, { steps: 4 }); await page.waitForTimeout(400); await page.mouse.click(at.x + 20, at.y + 9); }, asked = () => page.evaluate(() => window.asked.filter(url => !url.startsWith('https://rexdesk.window/')));
  await press('localhost'); await until(async () => (await asked()).length === 1, 'the address'); assert.deepEqual(await asked(), ['http://localhost:5173/']);
  await press('press'); await asks.getByText('Open example.com in your browser?').waitFor(); await asks.getByText('https://example.com/a', { exact: true }).waitFor(); assert.equal((await asked()).length, 1); await asks.getByRole('button', { name: 'Open', exact: true }).click(); assert.deepEqual(await asked(), ['http://localhost:5173/', 'https://example.com/a']);
  await press('file'); await page.waitForTimeout(300); assert.equal((await asked()).length, 2); assert.equal(await asks.count(), 0); assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'mine');
}));

test('an address opens whole, also over several rows; and one that does not show where it leads asks and says it', { skip: needsPage }, () => bench(async ({ app, page, tw, asks, hosts, open }) => {
  const id = await open(); await page.waitForTimeout(300); const { cols } = hosts[0].told.findLast(item => item.cols), asked = () => page.evaluate(() => window.asked.filter(url => !/rexdesk\.window\/(?!door-again)/.test(url)));
  // Clicks a little into the row that starts with these words, on a screen of its own.
  const press = async (text, row) => {
    await page.keyboard.press('Escape'); hosts[0].says({ id, text: `\u001b[2J\u001b[H${text}\r\n--end` }); await tw.locator('.xterm-rows > div', { hasText: /^--end/ }).waitFor();
    const at = await tw.locator('.xterm-rows > div', { hasText: row }).first().boundingBox(); await page.mouse.move(at.x + 90, at.y + 60); await page.mouse.move(at.x + 30, at.y + 9, { steps: 4 }); await page.waitForTimeout(300); await page.mouse.click(at.x + 30, at.y + 9); await page.waitForTimeout(150);
  };
  const long = `https://login.example.com/?state=${'a'.repeat(cols * 2)}`;
  await press(`Go to ${long} now`, /^a+$/); assert.deepEqual(await asked(), [long], 'from its second row'); assert.equal(await asks.count(), 0);
  // The program broke it at the edge by itself: half of it is no address.
  await press(`${long.slice(0, cols)}\r\n${'a'.repeat(20)}`, /^https/); assert.equal((await asked()).length, 1); assert.equal(await asks.count(), 0);
  for (const [text, place] of [['https://github.com\u001b[8m@evil.example/x\u001b[0m', 'evil.example'], ['https://github.com\u001b[38;2;13;15;18m@evil.example/x\u001b[0m', 'evil.example'], [`https://accounts.example.com%20${'%20'.repeat(40)}@evil.example/x`, 'evil.example'], ['https://evil.example/https://github.com', 'evil.example'], ['https://example.com/a\u202egpj.b', 'example.com'], ['https://example.com/a\u200bb', 'example.com']]) {
    await press(text, /^https/); await asks.getByText(`Open ${place} in your browser?`).waitFor(); assert.equal((await asked()).length, 1, text); await asks.getByRole('button', { name: 'Don\'t open' }).click(); await asks.waitFor({ state: 'detached' });
  }
  for (const text of ['https://rexdesk.window/door-again', 'https://RexDesk.window./door-again', '\u001b]8;;https://rexdesk.window/door-again\u001b\\https here\u001b]8;;\u001b\\']) { await press(text, /^https/); assert.equal((await asked()).length, 1, text); assert.equal(await asks.count(), 0, text); }
  await tw.getByRole('button', { name: 'Hide the terminal window' }).click();
  for (const [name, opens] of [['the page', true], ['the order', false]]) {
    app.store.event('notes-chat', 'agent-text', { text: `See [${name}](${opens ? 'https://example.com/' : 'https://rexdesk.window/door-again'}) here.` }, true); const link = page.getByRole('link', { name, exact: true }); await link.waitFor();
    assert.equal(await link.evaluate(node => new Promise(done => { addEventListener('click', event => { const stopped = event.defaultPrevented; event.preventDefault(); done(stopped); }, { once: true }); node.click(); })), !opens, name);
  }
}));

test('the window goes out of the way of the message box and comes back; other folders, eight at most, one that could not start', { skip: needsPage }, () => bench(async ({ page, tw, hosts, places, open, tabs }) => {
  await open(); const head = await tw.locator('.fw-head').boundingBox(), y = async () => Math.round((await tw.boundingBox()).y), from = await y();
  await page.mouse.move(head.x + 400, head.y + 10); await page.mouse.down(); await page.mouse.move(head.x + 400, head.y + 330, { steps: 5 }); await page.mouse.up(); const moved = await y(); assert.equal(moved, from + 320);
  await page.locator('#composer textarea').click({ position: { x: 5, y: 5 }, force: true }).catch(() => {}); await page.locator('#composer textarea').focus(); await page.keyboard.type('h'); await until(async () => await y() < moved, 'out of the way');
  const box = await page.locator('#composer .composer-inner').boundingBox(), at = await tw.boundingBox(); assert.ok(at.y + at.height <= box.y, 'the message box is free');
  await tw.locator('.xterm').click(); await until(async () => await y() === moved, 'where the person had put it');
  await page.getByRole('button', { name: 'New terminal in another folder' }).click(); const menu = page.getByRole('menu', { name: 'New terminal in' }); await menu.getByRole('menuitem', { name: 'Shop' }).waitFor(); assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts().then(all => all.map(text => text.replace(/\s+/g, ' ').trim())), ['Notes App this chat', 'Shop', 'Home folder']);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await until(async () => (await tabs()).length === 2, 'the second'); assert.equal(hosts[0].told.findLast(item => item.do === 'open').cwd, places[1].path); assert.deepEqual(await tabs(), ['Notes App', 'Shop']);
  await tw.getByText('Starting Shell One…').waitFor(); hosts[0].says({ id: hosts[0].told.findLast(item => item.do === 'open').id, ended: true, failed: 'File not found.' });
  await tw.getByText('This terminal could not start.').waitFor(); await tw.getByText('File not found.').waitFor();
  for (let n = 3; n <= 8; n += 1) { await page.getByRole('button', { name: 'New terminal', exact: true }).click(); await until(async () => (await tabs()).length === n, `${n} tabs`); }
  assert.deepEqual((await tabs()).slice(-2), ['Notes App 6', 'Notes App 7']);
  await page.getByRole('button', { name: 'New terminal', exact: true }).click(); await page.locator('#toast', { hasText: '8 terminals are open. Close one first.' }).waitFor(); assert.equal((await tabs()).length, 8);
}));

test('a file nobody saved comes first: the page says which one, and the desk is loaded anew only once that is safe', { skip: needsPage }, () => bench(async ({ page, tw, told, open }) => {
  const press = () => page.getByRole('button', { name: 'New terminal', exact: true }).click(), anew = () => page.evaluate(() => window.asked.filter(url => url.endsWith('/door-again')).length);
  told.now = { key: null, again: false, unsaved: 'Notes%20of%20May.md' }; await press(); await page.locator('.ym').getByText('Save or close Notes of May.md first. Then open a terminal.').waitFor(); assert.equal(await anew(), 0);
  told.now = { key: null, again: false, unsaved: '' }; await press(); await page.locator('.ym').getByText('Save or close your open files first. Then open a terminal.').waitFor();
  told.now = { key: null, again: false, unsaved: null }; await press(); await page.locator('.ym').getByText('A terminal cannot open right now. Restart Rex Desk and try again.').waitFor(); assert.equal(await anew(), 0);
  told.now = null; await open(); assert.equal(await page.locator('.ym-no').count(), 0, 'nothing stays of it'); await tw.getByRole('button', { name: 'Close Notes App' }).click(); await tw.waitFor({ state: 'detached' });
  await page.reload(); await page.getByText('The notes have colours now.').waitFor({ timeout: 60000 }); told.now = { key: null, again: true, unsaved: null }; await press(); await until(async () => await anew() === 1, 'the app is asked to load the desk anew');
}));

test('moving the window, making it bigger or a click on its frame leaves the cursor in the terminal', { skip: needsPage }, () => bench(async ({ page, tw, open, typed, inTerminal }) => {
  await open(); const pull = async (from, by, down = 2) => { const at = await from.boundingBox(), x = at.x + at.width / 2, y = at.y + down; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + by, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(100); };
  const { height } = await tw.boundingBox(); await pull(tw.locator('.fw-rs-s'), 60); assert.equal(Math.round((await tw.boundingBox()).height - height), 60); assert.equal(await inTerminal(), true);
  const { y } = await tw.boundingBox(); await pull(tw.locator('.fw-head'), 40, 15); assert.equal(Math.round((await tw.boundingBox()).y - y), 40); assert.equal(await inTerminal(), true);
  const bar = await tw.locator('.fw-bar').boundingBox(); await page.mouse.click(bar.x + bar.width / 2, bar.y + 6); await page.waitForTimeout(100); assert.equal(await inTerminal(), true, 'after a click on the bar'); await page.keyboard.type('ls'); await until(() => typed() === 'ls', 'what was typed'); assert.equal(await page.locator('#composer textarea').inputValue(), '');
}));

test('in a narrow window the terminal takes the place of the chat, with a way back', { skip: needsPage }, () => bench(async ({ page, tw, open }) => {
  await open(); await page.setViewportSize({ width: 600, height: 760 }); const back = tw.getByRole('button', { name: 'Back to chat' }); await back.waitFor();
  const at = await tw.boundingBox(); assert.deepEqual([at.x, at.width, at.y + at.height], [0, 600, 760]); assert.equal(await tw.getByRole('button', { name: 'Bigger or smaller' }).count(), 0);
  await back.click(); await tw.waitFor({ state: 'hidden' }); await page.getByRole('button', { name: /^Terminal 1$/ }).waitFor();
}));

test('a sign-in from a card runs in the window with who asked on top; its end answers the agent and the card goes', { skip: needsPage }, () => bench(async ({ app, page, tw, hosts, places, tabs, inTerminal }) => {
  const asked = app.desk.signInTerminal('notes-chat', { command: 'supabase login', why: 'Sign in to Supabase so I can deploy' }), card = page.locator('.scard');
  await card.getByText('supabase login', { exact: true }).waitFor(); await card.getByText(`Folder: ${places[0].path}`).waitFor(); assert.equal(await tw.count(), 0, 'nothing starts by itself');
  await card.getByRole('button', { name: 'Sign in', exact: true }).click(); const { id, cwd } = await until(() => hosts[0]?.told.find(item => item.do === 'open'), 'its program'); assert.equal(cwd, places[0].path);
  await tw.getByText('Notes Agent asked you to sign in here.').waitFor(); assert.equal(await tw.getByText('Arrow keys move').count(), 0, 'only where there is a list'); assert.deepEqual(await tabs(), ['Supabase sign-in']); assert.equal(await inTerminal(), true, 'the cursor is in it');
  const row = await tw.locator('.tw-ask').boundingBox(), face = await tw.locator('.tw-ask img').boundingBox(), words = await tw.locator('.tw-ask b').boundingBox(); assert.ok(face.y >= row.y && face.y + face.height <= row.y + row.height && face.x + face.width <= words.x, 'the face of the agent stands beside the words');
  await card.getByText('Waiting for you to sign in, above').waitFor(); hosts[0].says({ id, pid: 700, text: 'Token: ' }); await tw.locator('.xterm-rows', { hasText: 'Token:' }).waitFor();
  await page.keyboard.press('Control+Backquote'); await card.getByText('Waiting for you to sign in', { exact: true }).waitFor(); await card.getByRole('button', { name: 'Show it' }).click(); await until(inTerminal, 'shown again');
  await tw.getByRole('button', { name: 'Close Supabase sign-in' }).click(); await tw.getByText('Your Supabase sign-in is still running.').waitFor(); await page.keyboard.press('Enter');
  hosts[0].says({ id, ended: true, code: 0 }); await tw.getByText('Done. Notes Agent goes on.').waitFor(); await card.waitFor({ state: 'detached' }); assert.equal((await asked).done, true); await page.getByText(/^Sign-in finished: supabase login · /).waitFor(); assert.equal(await page.locator('.msg.mine').count(), 0, 'nothing that looks as if the person wrote it');
  await tw.getByRole('button', { name: 'Close', exact: true }).click(); await tw.waitFor({ state: 'detached' });
}));

test('a stopped command leaves its card, and it can be run again', { skip: needsPage }, () => bench(async ({ app, page, tw, hosts, tabs }) => {
  const asked = app.desk.runForPerson('notes-chat', { command: 'save-signin prod', why: 'Opens Chrome: sign in with your test account' }), card = page.locator('.scard'), started = () => hosts[0]?.told.filter(item => item.do === 'open') || [];
  await card.getByRole('button', { name: 'Run', exact: true }).click(); await until(() => started().length === 1, 'its program'); await tw.getByText('Notes Agent asked you to run this.').waitFor(); assert.deepEqual(await tabs(), ['Command for Notes Agent']);
  await tw.getByRole('button', { name: 'Stop command' }).click(); await until(() => hosts[0].told.at(-1).text === '\u0003', 'Ctrl+C'); hosts[0].says({ id: started()[0].id, ended: true, code: 0 });
  await tw.getByText('Stopped. Notes Agent still waits.').waitFor(); await card.getByRole('button', { name: 'Run', exact: true }).click(); await until(() => started().length === 2, 'once more'); await until(async () => (await tabs()).length === 1, 'in the place of the old one');
  await card.getByRole('button', { name: 'Not now' }).click(); assert.equal((await asked).done, false); await tw.getByText('Notes Agent no longer waits for this.').waitFor();
}));

test('in a browser the card gives the command to copy', { skip: needsPage }, () => bench(async ({ app, page, hosts }) => {
  void app.desk.signInTerminal('notes-chat', { command: 'supabase login', why: 'Sign in to Supabase' }).catch(() => {}); const card = page.locator('.scard'); await card.getByRole('button', { name: 'Copy command' }).click();
  await until(() => page.evaluate(() => navigator.clipboard.readText()).then(text => text === 'supabase login'), 'the command'); assert.equal(await card.getByRole('button', { name: 'Sign in', exact: true }).count(), 0); assert.equal(await card.getByRole('button', { name: 'I\'m signed in' }).count(), 1); assert.equal(hosts.length, 0);
}, { shell: '' }));

test('a browser shows nothing of it, and never asks for a key', { skip: needsPage }, () => bench(async ({ page, tw, app }) => {
  await page.keyboard.press('Control+Backquote'); await page.waitForTimeout(500);
  assert.equal(await tw.count(), 0); assert.equal(await page.locator('.ym').count(), 0); assert.equal(await page.getByText('New terminal').count(), 0); assert.deepEqual(await page.evaluate(() => window.asked.filter(url => url.endsWith('/door'))), []); assert.equal(app.desk.terminals.running, 0);
}, { shell: '' }));
