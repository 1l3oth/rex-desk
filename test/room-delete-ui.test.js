import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

// Deleting a group chat from the sidebar (L403): right-click on a computer, long press on a phone, a confirm that names what
// goes and warns about a chat in use, Cancel keeps it, Delete removes it. ROOM_SHOTS=<folder> saves screenshots.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' };
const shots = process.env.ROOM_SHOTS || '';
const shot = (page, name) => shots ? page.screenshot({ path: path.join(shots, `${name}.png`) }) : null;

test('a group chat is deleted from its sidebar menu after a confirm; Cancel keeps it', async () => {
  const dir = mkdtempSync(path.join(process.env.REX_TEST_TMP || process.env.TEMP || process.cwd(), 'rex-room-delete-'));
  if (shots) mkdirSync(shots, { recursive: true });
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const browser = await chromium.launch();
  try {
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
    for (const [id, name] of [['ana', 'Ana'], ['ben', 'Ben']]) app.store.put('specialist', id, { id, name, purpose: 'Test agent', createdAt: new Date().toISOString() });
    const desk = app.desk, old = new Date(Date.now() - 3 * 24 * 3600e3).toISOString();
    const quiet = desk.rooms.create('Old launch', ['ana', 'ben']), busy = desk.rooms.create('Team room', ['ana']);
    for (const [room, at, text] of [[quiet, old, 'Launch is done.'], [quiet, old, 'Thanks all.'], [busy, new Date().toISOString(), 'Starting the review now.']]) {
      const id = `m-${Math.random().toString(36).slice(2)}`; app.store.put('roommsg', id, { id, roomId: room.id, text, from: { type: 'you' }, to: [], at });
    }
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); });
    const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/`);
    const row = id => page.locator(`.drag-row[data-drag-kind="rooms"][data-drag-id="${id}"]`);
    await row(quiet.id).waitFor({ timeout: 30000 });

    // Right-click: the menu has Delete group chat.
    await row(quiet.id).click({ button: 'right' });
    const item = page.locator('.group-menu .m-sheet-item', { hasText: 'Delete group chat' });
    await item.waitFor(); await shot(page, 'room-menu');
    await item.click();
    const confirm = page.locator('.dialog.confirm'); await confirm.waitFor();
    const words = await confirm.innerText();
    assert.match(words, /Delete the group chat Old launch\?/);
    assert.match(words, /Its 2 messages go for good, on all your devices\. The agents in it stay\./);
    assert.doesNotMatch(words, /last day|answering/, 'a quiet chat gets no in-use warning');
    await shot(page, 'room-confirm');
    // Cancel keeps it.
    await confirm.locator('[data-confirm="no"]').click(); await confirm.waitFor({ state: 'detached' });
    assert.ok(app.store.get('room', quiet.id), 'Cancel keeps the chat');

    // A chat used today warns.
    await row(busy.id).click({ button: 'right' }); await item.click(); await confirm.waitFor();
    { const busyWords = await confirm.innerText(); assert.match(busyWords, /Its 1 message goes for good/, 'one message reads as one'); assert.match(busyWords, /It was used in the last day\./); }
    await shot(page, 'room-confirm-in-use');
    await confirm.locator('[data-confirm="no"]').click(); await confirm.waitFor({ state: 'detached' });

    // Delete: gone from the store and the sidebar; the agents stay.
    await row(quiet.id).click({ button: 'right' }); await item.click(); await confirm.waitFor();
    await confirm.locator('[data-confirm="yes"]').click();
    await row(quiet.id).waitFor({ state: 'detached', timeout: 15000 });
    assert.ok(!app.store.get('room', quiet.id));
    assert.ok(app.store.get('specialist', 'ana') && app.store.get('specialist', 'ben'));
    await shot(page, 'room-deleted');

    // Phone: long press on the chat opens the same menu as a sheet.
    const phone = await browser.newContext({ ...PHONE, serviceWorkers: 'block' });
    await phone.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); });
    const mobile = await phone.newPage(); mobile.on('pageerror', error => errors.push(error.message));
    await mobile.goto(`${base}/`);
    const phoneRow = mobile.locator(`.m-row[data-open="room"][data-id="${busy.id}"]`);
    await phoneRow.waitFor({ timeout: 30000 });
    const box = await phoneRow.boundingBox();
    await mobile.dispatchEvent(`.m-row[data-open="room"][data-id="${busy.id}"]`, 'pointerdown', { pointerType: 'touch', clientX: box.x + 40, clientY: box.y + box.height / 2, bubbles: true });
    await mobile.locator('.group-menu .m-sheet-item', { hasText: 'Delete group chat' }).waitFor({ timeout: 5000 });
    await shot(mobile, 'room-menu-phone');
    await mobile.locator('.group-menu .m-sheet-item', { hasText: 'Delete group chat' }).click();
    await mobile.locator('.dialog.confirm').waitFor(); await shot(mobile, 'room-confirm-phone');
    await mobile.locator('.dialog.confirm [data-confirm="no"]').click();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
