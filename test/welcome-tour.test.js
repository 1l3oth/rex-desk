// The end of the welcome in a real browser: the logo becomes the desk, then the tour of five stops on the real places.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

const STOPS = [['rex', 'This is me'], ['say', 'Write, or just talk'], ['inbox', 'When I need you'], ['add', 'Your own team'], ['phone', 'Your desk on your phone']];
// The hole in the dimmed page against the place it is for (nextstepjs leaves 10 px around, half on each side).
const atPlace = spot => {
  const hole = document.querySelector('[data-name=nextstep-pointer]')?.getBoundingClientRect(), place = document.querySelector(spot === 'say' ? '[data-spot=say] .box2' : `[data-spot=${spot}]`)?.getBoundingClientRect();
  return Boolean(hole && place && Math.abs(hole.left + 5 - place.left) < 3 && Math.abs(hole.top + 5 - place.top) < 3 && Math.abs(hole.width - 10 - place.width) < 3);
};
const card = page => page.locator('.wlc-tc'), left = page => page.evaluate(() => document.querySelectorAll('.wlc, .wlc-part, .wlc-tc, [data-name^=nextstep-]:not([data-name=nextstep-wrapper]):not([data-name=nextstep-site])').length);

test('the logo opens into a desk that shows, the five stops stand at their places, and Escape leaves nothing of the tour', { timeout: 300000 }, async t => {
  const app = await createApp({ dataDirectory: temporary('welcome-tour'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const chrome = await chromium.launch();
  t.after(async () => { await chrome.close(); await app.close(); });
  const page = await chrome.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: 'no-preference' }), errors = []; page.setDefaultTimeout(60000); page.on('pageerror', error => errors.push(error.message));
  // Motion is on here, so the look without a moving scene: a test browser has no graphics card.
  await page.addInitScript(() => localStorage.setItem('rex-desk-skin', 'midnight'));
  // The opening is short and a slow computer can miss it, so the page itself notes the parts that flew.
  await page.addInitScript(() => { window.flew = new Set(); new MutationObserver(() => document.querySelectorAll('.wlc-part').forEach(part => window.flew.add(part.className))).observe(document, { childList: true, subtree: true }); });
  await page.goto(app.address);
  await page.locator('.wlc').getByRole('button', { name: 'Look around first' }).click();
  await card(page).waitFor(); await page.locator('.wlc').first().waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => { const desk = getComputedStyle(document.querySelector('.chat-shell')); return [desk.visibility, desk.opacity, document.documentElement.classList.contains('wlc-on'), document.querySelectorAll('.wlc, .wlc-part').length]; }), ['visible', '1', false, 0], 'the opening ends on a desk that shows');
  assert.ok((await page.evaluate(() => [...window.flew])).length >= 3, `the logo flew apart to the places of the desk: ${await page.evaluate(() => [...window.flew])}`);

  for (const [at, [spot, title]] of STOPS.entries()) {
    await card(page).getByText(title, { exact: true }).waitFor();
    await page.waitForFunction(atPlace, spot);
    const box = await card(page).boundingBox(); assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1280 && box.y + box.height <= 720, `the card of "${title}" is whole in the window`);
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.wlc-tc'))), true, 'the keyboard is in the card');
    if (at < STOPS.length - 1) await page.keyboard.press('Enter');
  }
  await card(page).getByRole('button', { name: 'Done' }).click(); await card(page).waitFor({ state: 'detached' }); assert.equal(await left(page), 0);

  // From the account menu, on another page.
  await page.evaluate(() => { location.hash = '#/tasks'; }); await page.locator('.page-view, .tk').first().waitFor();
  await page.locator('.pf-trigger').click(); await page.getByRole('menuitem', { name: 'Take the tour' }).click();
  await card(page).getByText(STOPS[0][1], { exact: true }).waitFor(); await page.waitForFunction(atPlace, 'rex'); assert.equal(await page.evaluate(() => location.hash), '#/chat');
  // A new meeting room pushes "+" down: the tour follows it.
  for (let at = 0; at < 3; at++) await page.keyboard.press('ArrowRight');
  await card(page).getByText(STOPS[3][1], { exact: true }).waitFor(); await page.waitForFunction(atPlace, 'add');
  await page.evaluate(() => { document.querySelector('[data-spot=add]').style.marginTop = '40px'; }); await page.waitForFunction(atPlace, 'add');
  await page.keyboard.press('Escape'); await card(page).waitFor({ state: 'detached' }); assert.equal(await left(page), 0, 'nothing of the tour stays');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'pf-trigger', 'the keyboard is back where it was');
  assert.deepEqual(errors, []);
});
