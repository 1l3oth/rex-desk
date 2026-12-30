import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';

// The widgets that come with Rex Desk (public/widget/ready/) and what moves in a widget (public/widget/frame.js):
// they run in "Add widget", one press puts them on the board, and Calm is their flat form.
const SHOTS = process.env.BOARD_SHOTS || '', WAIT = 30_000;
const READINGS = { battery_status: { hasBattery: true, percent: 78, pluggedIn: true, minutesLeft: null }, radios: { wifi: true, bluetooth: false } };
const counted = tokens => ({ tokens, dollars: 1 });
function pretend(desk) {
  desk.computer.run = async id => ({ action: id, result: { ...READINGS[id] } });
  const days = Array.from({ length: 12 }, (_, at) => ({ day: new Date(Date.now() - at * 86400000).toISOString().slice(0, 10), ...counted(400000 + at % 5 * 260000) }));
  desk.usage.sums = async () => ({ ranges: { today: { total: counted(1285782), agents: [] }, 7: { total: counted(6200000), agents: [] }, 30: { total: counted(9800000), agents: [], days } } });
}
const frameOf = (page, place) => page.frameLocator(`${place} iframe`).frameLocator('iframe');

test('the ready widgets run in the sheet, come onto the board with one press, and are flat in Calm', { timeout: 300_000 }, async () => {
  const app = await activityDesk(), browser = await chromium.launch(); app.work(); app.now(); pretend(app.desk);
  try {
    const { page, errors } = await openActivity(browser, app, { tab: '', height: 1300 }), kept = () => app.store.list('widget').map(one => one.ready).sort().join(' ');
    await page.locator('.b.t-about').waitFor(); await page.locator('[data-arrange]').click(); await page.locator('.b-add').click(); await page.locator('.b-sheet [data-chip=pc]').click();
    await page.locator('[data-add=w-00000001] .b-fill').waitFor({ timeout: WAIT }); await frameOf(page, '[data-add=w-00000002]').getByText('25:00').waitFor({ timeout: WAIT });
    const switches = frameOf(page, '[data-add=w-00000003]'); await switches.locator('#wifi').waitFor({ timeout: WAIT });
    assert.ok(await switches.locator('html').evaluate(node => node.scrollWidth <= node.clientWidth), 'the switches are not cut off');
    if (SHOTS) await page.locator('#side').screenshot({ path: path.join(SHOTS, 'ready-sheet.png') });
    await page.locator('.b-sheet [data-chip=all]').click();
    for (const [at, id] of ['w-00000004', 'w-00000003', 'w-00000002', 'w-00000005', 'w-00000001'].entries()) {
      await page.locator(`[data-add=${id}]`).click(); await becomes(() => page.locator('.b-board > .t-made').count(), at + 1);
    }
    assert.equal(kept(), 'battery focus radios tasks tokens');
    await page.locator('[data-add=w-00000001]').click(); await page.waitForTimeout(300);
    assert.equal(kept(), 'battery focus radios tasks tokens', 'one that is there is only shown');
    await page.locator('[data-shut]').click(); await page.locator('[data-arrange]').click();
    const block = name => `.b-board > .b[data-block="${app.store.list('widget').find(one => one.ready === name).id}"]`, tokens = frameOf(page, block('tokens'));
    await tokens.locator('.odo').waitFor({ timeout: WAIT }); assert.equal(await tokens.locator('#today').getAttribute('aria-label'), '1,285,782');
    const inked = node => node.getContext('2d').getImageData(0, 0, node.width, node.height).data.some(value => value > 0);
    await becomes(() => tokens.locator('.flow canvas').evaluate(inked), true, 'the line is drawn');
    await page.locator(`${block('battery')} .b-fill.going.cap`).waitFor();
    assert.notEqual(await page.locator(`${block('battery')} .b-fill`).evaluate(node => getComputedStyle(node).borderRadius), '0px', 'it keeps to the round corners');
    await frameOf(page, block('focus')).locator('.ring path.on').first().waitFor({ state: 'attached' });
    const colour = () => tokens.locator('.flow').evaluate(node => getComputedStyle(node).color);
    if (SHOTS) await page.locator('#side').screenshot({ path: path.join(SHOTS, 'ready-lively.png') });
    const first = await colour(); await page.evaluate(() => { window.rexSkin.set('tonle'); window.rexCalm.set(true); });
    await tokens.locator('.flow.quiet .bars i').first().waitFor({ timeout: WAIT }); await becomes(() => tokens.locator('.odo').count(), 0, 'a plain number');
    assert.notEqual(await colour(), first, 'the colour of the new look');
    const letters = () => tokens.locator('body').evaluate(node => {
      const family = getComputedStyle(node).fontFamily.split(',')[0].replaceAll('"', ''); return `${family} ${[...document.fonts].some(face => face.status === 'loaded')}`;
    });
    await becomes(letters, 'Kantumruy Pro true', 'the letters of the new look');
    const files = () => tokens.locator('body').evaluate(() => document.fonts.size), many = await files();
    for (const [skin, family] of [['cyberpunk', 'Bahnschrift true'], ['tonle', 'Kantumruy Pro true']]) {
      await page.evaluate(name => window.rexSkin.set(name), skin); await becomes(letters, family, `the letters of ${skin}`);
    }
    await page.waitForTimeout(1000); assert.equal(await files(), many, 'a look that comes again brings no second copy of its letters');
    const ink = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i')); probe.style.color = 'var(--accent-ink)'; const is = getComputedStyle(probe).color; probe.remove(); return is;
    });
    assert.equal(await frameOf(page, block('focus')).locator('button.main').evaluate(node => getComputedStyle(node).color), ink, 'words on the accent colour can be read');
    if (SHOTS) await page.locator('#side').screenshot({ path: path.join(SHOTS, 'ready-calm.png') });
    assert.deepEqual(app.store.list('widget').flatMap(one => app.desk.widgets.went(one.id).wentWrong), []); assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.close(); }
});
