import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes, stands } from './becomes.js';

// "Who has it" on the right side of a chat (ui/src/side/who.tsx): one agent, a desk, a group chat or everyone, by a press or by hand.
const SHOTS = process.env.BOARD_SHOTS || '', PAGE = '<p id="n" class="well">Open 9 to 5</p><script>rex.on(() => {})</script>';
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const run = work => async () => {
  const app = await activityDesk(), browser = await chromium.launch(); app.work(); app.now();
  const widget = app.desk.widgets.make('app', { title: 'Hours', page: PAGE }).id;
  app.store.put('room', 'plans', { id: 'plans', name: 'Plans', members: ['app', 'new'], createdAt: new Date().toISOString() });
  try { await work(app, browser, widget); } finally { await browser.close(); await app.close(); }
};
const who = app => app.store.list('sidegift')[0]?.who;
const openWho = async (page, id) => { await page.locator(`.b[data-block="${id}"] > header`).click({ button: 'right' }); await page.locator('.b-menu [data-who-has]').click();
await page.locator('.whos').waitFor(); };

test('a press on a face, a desk, a group chat or everyone gives it, and Undo takes it back', run(async (app, browser, id) => {
  const { page, errors } = await openActivity(browser, app, { tab: '', skin: 'angkor' }), side = page.locator('#side'), faces = page.locator(`.b[data-block="${id}"] .b-has .hs > :not(i)`);
  await page.locator('#rail .desk').first().waitFor(); await openWho(page, id); await side.getByText('Only App Agent has it now.').waitFor(); await page.waitForTimeout(500); await shot(page, 'who');
  await page.locator('.whorail [data-drag-id=new]').click(); await side.getByText('Writer has Hours now').waitFor(); assert.deepEqual([who(app).kind, who(app).id], ['agent', 'new']);
  await becomes(() => faces.count(), 1);
  await page.locator('[data-undo]').click(); await becomes(() => app.store.list('sidegift').length, 0); await becomes(() => faces.count(), 0);
  await openWho(page, id); await page.locator('.whorail .plate').first().click(); await side.getByText('The Notes team has Hours now').waitFor(); assert.equal(who(app).id, 'notes');
  await becomes(() => faces.count(), 4); await shot(page, 'who-team');
  await openWho(page, id); await side.getByText('The Notes team has it now.').waitFor(); await page.keyboard.press('Escape'); await page.locator('.whos').waitFor({ state: 'detached' });
  await openWho(page, id); await page.locator('.whos [data-every]').click(); await side.getByText('Everyone has Hours now').waitFor(); assert.equal(who(app).kind, 'all');
  await openWho(page, id); await page.locator('.whorail [data-drag-id=app]').click(); await side.getByText('Only App Agent has Hours').waitFor(); assert.equal(who(app), undefined);
  await openWho(page, id); await page.locator('.whos [data-room=plans]').click(); await side.getByText('Plans has Hours now').waitFor();
  await page.evaluate(() => { location.hash = '#/room/plans'; }); const given = page.locator('#side .b-room .b'); await given.waitFor(); await given.locator('iframe').waitFor();
  await given.scrollIntoViewIfNeeded(); await shot(page, 'who-room');
  await page.locator('[data-room-off]').click(); await page.getByText('Hours is off this group chat').waitFor(); assert.equal(who(app), undefined);
  await page.locator('.b-room-off button').click(); await given.waitFor(); assert.equal(who(app).kind, 'room'); assert.deepEqual(errors, []);
}));

test('dragged onto a desk of the left side the whole desk has it, and the other agent shows it', run(async (app, browser, id) => {
  const { page, errors } = await openActivity(browser, app, { tab: '', skin: 'angkor' }), carry = page.locator('.b-carry');
  const overDesk = async () => {
    const to = await stands(page.locator('#rail .desk').first()), from = await stands(page.locator(`.b[data-block="${id}"] > header`)), x = from.x + 60, y = from.y + from.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 12, y); await becomes(() => page.locator('.b.held').getAttribute('data-block'), id);
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 });
  };
  await overDesk();
  await carry.getByText('Give it to The Notes team').waitFor(); assert.equal(await page.locator('#rail .desk.give').count(), 1); await shot(page, 'who-drag');
  await page.keyboard.press('Escape'); await becomes(() => carry.count(), 0); await page.mouse.up(); assert.equal(who(app), undefined, 'Escape gives nothing');
  await overDesk(); await carry.getByText('Give it to The Notes team').waitFor(); await page.mouse.up();
  await page.getByText('The Notes team has Hours now').waitFor(); assert.equal(await page.locator('#rail .desk.give').count(), 0);
  await page.locator('#rail .seat[data-drag-id=new]').click(); const there = page.locator('#side .b.t-made'); await there.locator('iframe').waitFor(); await there.locator('.b-has').waitFor();
  await there.locator('> header').click({ button: 'right' }); await page.locator('.b-menu [data-remove-it]').click(); await becomes(() => there.count(), 0);
  await becomes(() => app.store.get('specialist', 'new').boardOff?.length, 1); assert.equal(who(app).id, 'notes', 'only this one board'); await page.locator('[data-undo]').click();
  await there.waitFor(); assert.deepEqual(errors, []);
}));
