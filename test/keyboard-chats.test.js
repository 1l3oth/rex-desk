import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';
import { quietRunner, testFolder } from './test-desk.js';


// Someone who lives in the desk all day switches chats and types without the mouse, as in Slack and Discord.
test('the keyboard alone switches chats, types into the message box, walks lists and comes back after Escape', async () => {
  const { dir, remove } = testFolder('keys');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  const browser = await chromium.launch();
  try {
    await fetch(`${app.address}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ ...app.store.config(), tourDismissed: true, name: 'Rex' }) });
    const at = new Date().toISOString();
    const mainId = randomUUID();
    app.store.put('run', mainId, { id: mainId, role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
    for (const name of ['Ann', 'Bo', 'Cy']) {
      const id = `run-${name.toLowerCase()}`;
      app.store.put('run', id, { id, role: 'specialist', computer: thisComputer(), title: name, provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
      app.store.put('specialist', name.toLowerCase(), { id: name.toLowerCase(), name, projectSlug: 'demo', purpose: `${name} for the demo app.`, runId: id });
    }
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto(`${app.address}/#/chat`);
    const rows = page.locator('#rail :is(.item, .seat)');
    await rows.nth(3).waitFor({ timeout: 30_000 });
    const names = await rows.evaluateAll(list => list.map(row => row.querySelector('.name')?.firstChild?.textContent?.trim() || row.getAttribute('aria-label').split(',')[0]));
    const where = () => page.evaluate(() => location.hash);
    const inBox = () => page.evaluate(() => document.activeElement?.matches('#composer textarea') || false);
    const waitBox = async what => { for (let i = 0; i < 50 && !(await inBox()); i++) await page.waitForTimeout(100); assert.ok(await inBox(), `${what}: the cursor is in the message box`); };

    // Opening a chat by a click puts the cursor in its message box.
    await rows.nth(1).click();
    await page.waitForFunction(() => /#\/chat\/./.test(location.hash));
    await waitBox('a click');
    const second = await where();

    // Ctrl+3 jumps to the third chat in the list, even from inside the message box.
    await page.keyboard.press('Control+3');
    await page.waitForFunction(was => location.hash !== was, second);
    const third = await where();
    assert.ok((await rows.nth(2).getAttribute('class')).includes('active'), `Ctrl+3 opens ${names[2]}`);
    await waitBox('Ctrl+3');

    // Alt+Up goes to the chat above, Alt+Down back down.
    await page.keyboard.press('Alt+ArrowUp');
    await page.waitForFunction(was => location.hash === was, second);
    await page.keyboard.press('Alt+ArrowDown');
    await page.waitForFunction(was => location.hash === was, third);

    // Ctrl+[ goes back to the chat before, and once more returns.
    await page.keyboard.press('Control+BracketLeft');
    await page.waitForFunction(was => location.hash === was, second);
    await waitBox('Ctrl+[');

    // A letter typed while the focus is elsewhere lands in the message box.
    await page.locator('#rail .place').first().focus();
    await page.keyboard.type('hi');
    await waitBox('typing outside a box');
    assert.equal(await page.locator('#composer textarea').inputValue(), 'hi');
    await page.locator('#composer textarea').fill('');

    // A click on the messages leaves no box focused, so the cursor goes back to the message box: typing goes straight in,
    // and a Korean input method is already on for the first key (with nothing editable focused the browser turns it off).
    await page.evaluate(() => document.activeElement.blur());
    const feed = await page.locator('#feed').boundingBox();
    await page.mouse.click(feed.x + feed.width / 2, feed.y + feed.height - 40);
    await waitBox('a click on the messages');
    // Selecting text to copy keeps the selection: the cursor stays out of the box.
    await page.evaluate(() => {
      const note = document.createElement('p'); note.id = 'pick-me'; note.textContent = 'some words to copy'; document.querySelector('#feed').prepend(note);
      document.activeElement.blur();
    });
    const words = await page.locator('#pick-me').boundingBox();
    await page.mouse.move(words.x + 2, words.y + words.height / 2); await page.mouse.down();
    await page.mouse.move(words.x + words.width - 2, words.y + words.height / 2, { steps: 5 }); await page.mouse.up();
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => getSelection().toString().length > 5 && !document.activeElement.matches('#composer textarea')), 'selected text stays selected');
    await page.evaluate(() => { getSelection().removeAllRanges(); document.querySelector('#pick-me').remove(); });
    // A button in the messages (copy, read aloud) clicked with the mouse hands the cursor back too; pressed by the keyboard it keeps it.
    await page.evaluate(() => { const button = document.createElement('button'); button.id = 'press-me'; button.textContent = 'Copy'; document.querySelector('#feed').append(button); button.scrollIntoView(); });
    await page.locator('#press-me').click();
    await waitBox('a mouse click on a button in the messages');
    await page.locator('#press-me').focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'press-me', 'Enter on a button keeps the keyboard there');
    await page.evaluate(() => document.querySelector('#press-me').remove());

    await page.locator('#rail .item').first().focus();
    // Up and Down walk the chat list with a visible focus ring.
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#rail .item, #rail .place')].indexOf(document.activeElement)), 1, 'Down moves to the next row');
    const ring = await page.evaluate(() => { const style = getComputedStyle(document.activeElement); return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0; });
    assert.ok(ring, 'the focused row shows a focus ring');
    const focused = await page.evaluate(() => { window.__spot = document.activeElement; return true; });
    assert.ok(focused);

    // Escape from Ctrl+K puts the focus back on the row it came from.
    await page.keyboard.press('Control+k');
    await page.locator('.cp input').waitFor();
    await page.keyboard.type('zz');
    assert.equal(await page.locator('.cp input').inputValue(), 'zz', 'letters typed in the search box stay there');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.cp'));
    for (let i = 0; i < 20 && !(await page.evaluate(() => document.activeElement === window.__spot)); i++) await page.waitForTimeout(50);
    assert.ok(await page.evaluate(() => document.activeElement === window.__spot), 'Escape returns the focus where it was');

    // Ctrl+K to a chat also puts the cursor in its message box.
    await page.keyboard.press('Control+k');
    await page.locator('.cp input').fill(names[3]);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.cp'));
    await waitBox('Ctrl+K');

    // Rex's own picks: Ctrl+Shift+Down and Up walk the chat list from an empty message box too.
    const before = await where();
    const on = await rows.evaluateAll(list => list.findIndex(row => row.classList.contains('active')));
    await page.keyboard.press('Control+Shift+ArrowUp');
    await page.waitForFunction(was => location.hash !== was, before);
    assert.ok((await rows.nth(on - 1).getAttribute('class')).includes('active'), 'Ctrl+Shift+Up opens the chat above');
    await waitBox('Ctrl+Shift+Up');
    await page.keyboard.press('Control+Shift+ArrowDown');
    await page.waitForFunction(was => location.hash === was, before);

    // Ctrl+Alt+Space puts the cursor in the message box from anywhere: the list, or the Tasks page.
    await page.locator('#rail .place').first().focus();
    await page.keyboard.press('Control+Alt+Space');
    await waitBox('Ctrl+Alt+Space in the list');
    await page.evaluate(() => { location.hash = '#/tasks'; });
    await page.waitForFunction(() => location.hash.startsWith('#/tasks'));
    await page.locator('#rail .place').first().focus();
    await page.keyboard.press('Control+Alt+Space');
    await waitBox('Ctrl+Alt+Space on Tasks');

    // Every shortcut is in one list: Ctrl+/ opens it, Escape closes it, and the account menu opens it too.
    await page.keyboard.press('Control+/');
    const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await help.waitFor();
    const listed = await help.locator('kbd').allTextContents();
    for (const combo of ['Start typing', 'Ctrl+Alt+Space', 'Ctrl+Shift+↑ / ↓', 'Alt+↑ / ↓', 'Ctrl+1 … 9', 'Ctrl+[', 'Ctrl+K', 'Ctrl+,', 'Ctrl+/']) assert.ok(listed.includes(combo), `the list shows ${combo}`);
    await page.keyboard.press('Escape');
    await help.waitFor({ state: 'detached' });
    await page.locator('.pf-trigger').click();
    await page.getByRole('menuitem', { name: /Keyboard shortcuts/ }).click();
    await help.waitFor();
    await page.keyboard.press('Escape');
    await help.waitFor({ state: 'detached' });

    // On a Mac the box key is Cmd+Shift+Space (macOS keeps Cmd+Option+Space for Finder search), and the list says so.
    const mac = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await mac.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }));
    const macPage = await mac.newPage();
    await macPage.goto(`${app.address}/#/chat`);
    await macPage.locator('#rail .place').first().waitFor({ timeout: 30_000 });
    await macPage.locator('#composer textarea').first().waitFor({ timeout: 30_000 });
    await macPage.locator('#rail .place').first().focus();
    await macPage.keyboard.press('Meta+Shift+Space');
    for (let i = 0; i < 50 && !(await macPage.evaluate(() => document.activeElement?.matches('#composer textarea'))); i++) await macPage.waitForTimeout(100);
    assert.ok(await macPage.evaluate(() => document.activeElement?.matches('#composer textarea')), 'Cmd+Shift+Space puts the cursor in the box on a Mac');
    await macPage.keyboard.press('Meta+/');
    const macHelp = macPage.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await macHelp.waitFor();
    assert.ok((await macHelp.locator('kbd').allTextContents()).includes('⌘⇧Space'), 'the Mac list shows Cmd+Shift+Space');
    await mac.close();
  } finally {
    await browser.close();
    await app.close?.();
    remove();
  }
});

// A desk with two agents; the message box of a chat stays shut until window.openBox() is called, like a chat that loads slowly.
async function withSlowBox(run) {
  const { dir, remove } = testFolder('keys');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  const browser = await chromium.launch();
  try {
    await fetch(`${app.address}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ ...app.store.config(), tourDismissed: true, name: 'Rex' }) });
    const at = new Date().toISOString();
    for (const name of ['Ann', 'Bo']) {
      app.store.put('run', `run-${name}`, { id: `run-${name}`, role: 'specialist', computer: thisComputer(), title: name, provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
      app.store.put('specialist', name, { id: name, name, projectSlug: 'demo', purpose: `${name} for the demo app.`, runId: `run-${name}` });
    }
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await context.newPage(), asked = [];
    page.on('request', request => asked.push({ at: Date.now(), url: request.url() }));
    await page.addInitScript(() => {
      let shut = false;
      const hold = () => { if (!shut) return; for (const box of document.querySelectorAll('#composer textarea')) box.disabled = true; requestAnimationFrame(hold); };
      window.shutBox = () => { shut = true; hold(); };
      window.openBox = () => { shut = false; for (const box of document.querySelectorAll('#composer textarea')) box.disabled = false; };
    });
    await page.goto(`${app.address}/#/chat/run-Ann`);
    await run(page, asked);
  } finally { await browser.close(); await app.close?.(); remove(); }
}
const boxFocused = page => page.evaluate(() => document.activeElement?.matches('#composer textarea') || false);

test('a chat that takes longer than three seconds still gets the cursor, unless the person pressed somewhere else meanwhile', () => withSlowBox(async page => {
  const open = async name => { await page.evaluate(() => window.shutBox()); await page.locator(`#rail .seat[aria-label^="${name}"]`).click(); await page.waitForFunction(id => location.hash.includes(id), `run-${name}`); };
  await page.locator('#composer textarea').waitFor({ timeout: 30_000 });
  await open('Bo');
  await page.waitForTimeout(4500);
  assert.equal(await boxFocused(page), false, 'the box is still shut');
  await page.evaluate(() => window.openBox());
  for (let i = 0; i < 30 && !(await boxFocused(page)); i++) await page.waitForTimeout(100);
  assert.ok(await boxFocused(page), 'the cursor goes in once the box is there');

  await open('Ann');
  await page.waitForTimeout(3500);
  const feed = await page.locator('#feed').boundingBox();
  await page.mouse.click(feed.x + feed.width / 2, feed.y + feed.height - 40);
  await page.waitForTimeout(500);
  await page.evaluate(() => window.openBox());
  await page.waitForTimeout(1500);
  assert.equal(await boxFocused(page), false, 'a press elsewhere ended the wait');
}));

test('the other pages load in the background one by one, and wait while the person types', () => withSlowBox(async (page, asked) => {
  const others = () => asked.filter(item => /\/(settings|pages)-[^/]+\.js$/.test(item.url));
  await page.locator('#composer textarea').waitFor({ timeout: 30_000 });
  for (let i = 0; i < 16; i++) { await page.keyboard.press('Shift'); await page.waitForTimeout(400); }
  assert.deepEqual(others(), [], 'nothing loads while keys are pressed');
  for (let i = 0; i < 200 && others().length < 2; i++) await page.waitForTimeout(100);
  assert.equal(others().length, 2, 'they load once it is quiet');
}));

// A desk with Ann's chat open in its own window; page is the main window, popup the chat's.
async function withOwnWindow(run) {
  const { dir, remove } = testFolder('keys');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  const browser = await chromium.launch();
  try {
    await fetch(`${app.address}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ ...app.store.config(), tourDismissed: true, name: 'Rex' }) });
    const at = new Date().toISOString();
    app.store.put('run', 'run-ann', { id: 'run-ann', role: 'specialist', computer: thisComputer(), title: 'Ann', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
    app.store.put('specialist', 'ann', { id: 'ann', name: 'Ann', projectSlug: 'demo', purpose: 'Ann for the demo app.', runId: 'run-ann' });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto(`${app.address}/#/chat/run-ann`);
    await page.locator('#composer textarea').waitFor({ timeout: 30_000 });
    // The chat's menu opens it in its own window; the main window then shows only a note.
    await page.locator('.head-more').first().click();
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('menuitem', { name: 'Open in its own window' }).click()]);
    await popup.locator('#composer textarea').waitFor({ timeout: 30_000 });
    await run(page, popup);
  } finally {
    await browser.close();
    await app.close?.();
    remove();
  }
}

// Rex keeps a chat in its own window and works in the main one: Ctrl+Alt+Space from the list or Tasks must land in that window's box.
test('Ctrl+Alt+Space puts the cursor in the box of a chat that is open in its own window', () => withOwnWindow(async (page, popup) => {
  await page.waitForFunction(() => !document.querySelector('#composer textarea'));
  // Tasks loads late, as on a slow computer: the chat's own box must not come back here meanwhile and take the cursor.
  await page.route('**/app/assets/*.js', async route => { await new Promise(resolve => setTimeout(resolve, 1500)); await route.continue().catch(() => {}); });
  const inPopupBox = () => popup.evaluate(() => document.activeElement?.matches('#composer textarea') || false);
  const waitPopupBox = async what => { for (let i = 0; i < 50 && !(await inPopupBox()); i++) await page.waitForTimeout(100); assert.ok(await inPopupBox(), `${what}: the cursor is in the box of the chat's own window`); };
  for (const [what, go] of [['from the list', null], ['from Tasks', '#/tasks']]) {
    await popup.locator('button:visible').first().focus();
    assert.equal(await inPopupBox(), false);
    if (go) { await page.evaluate(hash => { location.hash = hash; }, go); await page.waitForFunction(hash => location.hash.startsWith(hash), go); }
    await page.locator('#rail .place').first().focus();
    await page.keyboard.press('Control+Alt+Space');
    await waitPopupBox(what);
    if (go) assert.ok((await page.evaluate(() => location.hash)).startsWith(go), 'the main window stays where it was');
  }
}));

// A narrow main window shows only the note for a chat in its own window; like Slack, the list must stay one tap away.
test('with a chat in its own window, the main window still reaches the list at any width', () => withOwnWindow(async page => {
  const note = page.locator('.dt-note'), rail = page.locator('#rail');
  await note.waitFor();
  // Narrow: only the note shows, and its back button opens the list.
  await page.setViewportSize({ width: 700, height: 800 });
  await page.waitForFunction(() => !document.querySelector('#rail')?.checkVisibility());
  const back = page.locator('.dt-lead').getByRole('button', { name: 'Back to the list' });
  assert.ok(await back.isVisible(), 'a narrow main window shows a way back to the list');
  await back.click();
  await rail.waitFor({ state: 'visible' });
  assert.ok(await page.locator('#rail').getByText('Ann').filter({ visible: true }).count(), 'the list shows the chats');
  // Wide with the list hidden: the list button on the note brings it back.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.keyboard.press('Control+b');
  await page.waitForFunction(() => document.documentElement.classList.contains('rail-off'));
  await page.locator('.dt-lead .pane-toggle').click();
  await page.waitForFunction(() => !document.documentElement.classList.contains('rail-off'));
}));
