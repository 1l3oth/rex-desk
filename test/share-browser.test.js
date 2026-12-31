import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';
import { RUN, shareDesk } from './share-world.js';

// Share under a page an agent made (ui/src/features/share), against a server that keeps to the agreement.
const run = (work, options) => async () => {
  const { app, world } = await shareDesk(options), browser = await chromium.launch();
  try { await work({ app, world, browser }); } finally { await browser.close(); await app.close(); }
};
async function open(browser, app, more = {}) {
  const { page, errors } = await openActivity(browser, app, { tab: '', chat: RUN, size: 'normal', still: true, ...more });
  // The computer's own clipboard stays as it is.
  await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied = text; } } }); });
  await page.reload(); await page.locator('.md-page').first().waitFor({ timeout: 30000 });
  return { page, errors, button: page.locator('.md-share').first(), box: page.locator('.shp') };
}
const seats = page => page.locator('.shp-seats li.in').count();
const fresh = app => app.desk.shares.look(0, { always: true });

test('five people, a link, who came in, a knock, one more, and Stop', run(async ({ app, world, browser }) => {
  const { page, errors, button, box } = await open(browser, app);
  await becomes(() => button.innerText(), 'Share', 'the button under the page');
  await button.click(); await box.waitFor();
  assert.equal(await box.locator('.shp-seats li').count(), 5);
  await box.getByRole('button', { name: 'One less' }).click(); await box.getByRole('button', { name: 'One less' }).click(); await box.getByRole('button', { name: 'One less' }).click();
  await becomes(() => box.locator('.shp-seats li').count(), 2, 'one place for each person');
  await box.getByRole('button', { name: 'Make the link' }).click();
  await becomes(() => box.locator('h2').innerText(), 'Shared', 'the link is made');
  const [share] = world.shares; assert.equal(share.people, 2); assert.equal(share.title, 'Three days in Kampot'); assert.equal(world.shares.length, 1);
  await becomes(() => button.innerText(), 'Shared', 'the button says so');
  await becomes(() => box.locator('.shp-came b').innerText(), 'Nobody opened it yet', 'what the empty places say');
  await box.getByRole('button', { name: 'Copy' }).click(); await box.getByRole('button', { name: 'Copied' }).waitFor();
  assert.equal(await page.evaluate(() => window.copied), share.url);

  world.comes(share); world.comes(share, 'laptop', 'KR'); await fresh(app);
  await becomes(() => seats(page), 2, 'two places light up');
  await becomes(() => box.locator('.shp-came').innerText(), /^2 of 2 opened it\s+The last one: Laptop in South Korea\.$/, 'who came last');
  await page.keyboard.press('Escape'); await box.waitFor({ state: 'detached' });

  world.comes(share, 'tablet', 'FR').knock(); await fresh(app);
  await button.locator('.shp-dot').waitFor({ state: 'visible' });
  await page.locator('[data-action="nt-panel"]').first().click(); 
  const line = page.locator('.nt-pane .nt-row').first(); await becomes(() => line.innerText(), /A 3rd person wants in[^]*Tablet in France · Three days in Kampot/, 'who is at the door');
  await line.click(); await becomes(() => box.locator('.shp-door button').allInnerTexts(), ['Keep out', 'Let in'], 'Keep out first');
  await box.getByRole('button', { name: 'Let in' }).click();
  await becomes(() => box.locator('.shp-seats li').count(), 3, 'one place more'); await becomes(() => box.locator('.shp-door').count(), 0, 'nobody waits');
  world.comes(share, 'phone', 'KH').knock(); await fresh(app); await becomes(() => box.locator('.shp-door b').innerText(), 'A 4th person wants in', 'the next one');
  await box.getByRole('button', { name: 'Keep out' }).click(); await becomes(() => box.locator('.shp-door').count(), 0, 'gone'); assert.equal(await box.locator('.shp-seats li').count(), 3);
  await box.getByRole('button', { name: 'Stop sharing' }).click(); await box.waitFor({ state: 'detached' });
  await becomes(() => button.innerText(), 'Share', 'the button goes back'); assert.notEqual(world.shares[0].state, 'open'); assert.deepEqual(errors, []);
}));

test('the full view has the button too, Escape closes the small window first, and the Gallery lists every open link', run(async ({ world, browser, app }) => {
  const { page, box } = await open(browser, app);
  await page.locator('.md-page').first().click(); const inView = page.locator('.pv-bar .shp-btn');
  await inView.click(); await box.getByRole('button', { name: 'Anyone with the link' }).click();
  await becomes(() => box.locator('.shp-seats').count(), 0, 'no places when everybody may come');
  await box.getByRole('button', { name: '1 day' }).click(); await box.getByRole('button', { name: 'Make the link' }).click();
  await becomes(() => inView.innerText(), 'Shared', 'shared from the full view'); assert.equal(world.shares[0].people, null);
  await page.keyboard.press('Escape'); await box.waitFor({ state: 'detached' }); assert.equal(await page.locator('.page-view').count(), 1);
  await page.keyboard.press('Escape'); await becomes(() => page.locator('.page-view').count(), 0, 'then the page');

  world.comes(world.shares[0]); await fresh(app);
  await page.locator('[data-gallery=shared]').click(); const row = page.locator('.shp-list li');
  await becomes(() => row.locator('small').innerText(), '1 person opened it', 'how many came');
  assert.equal(await row.getByRole('button').count(), 1, 'one press, one place for the rest');
  await row.locator('.pin-open').click(); await box.getByRole('button', { name: 'Stop sharing' }).waitFor(); 
  await box.getByRole('button', { name: 'Stop sharing' }).click(); await page.getByText('No shared pages yet.').waitFor();
}));

test('on a phone it comes up from below, everything fits, and fifty places too', run(async ({ browser, app }) => {
  const { page, button } = await open(browser, app);
  await page.setViewportSize({ width: 390, height: 844 }); await page.reload(); await button.click();
  const sheet = page.locator('.ctl-sheet'); await sheet.locator('.shp').waitFor();
  const more = sheet.getByRole('button', { name: 'One more' }); for (let at = 5; at < 50; at++) await more.click();
  await becomes(() => sheet.locator('.shp-seats li').count(), 50, 'fifty at most'); assert.equal(await more.isDisabled(), true);
  assert.equal(await sheet.evaluate(node => node.scrollWidth <= node.clientWidth), true, 'nothing hangs over the side');
  const end = await sheet.getByRole('button', { name: 'Make the link' }).boundingBox(); assert.ok(end.y + end.height <= 844, `the button is in sight (${end.y})`);
}));

test('a page that cannot go out says why', run(async ({ world, browser, app }) => {
  const { button, box } = await open(browser, app); world.down = true;
  await button.click(); await box.getByRole('button', { name: 'Make the link' }).click();
  await becomes(() => box.getByRole('alert').innerText(), /reach its server/, 'one plain sentence');
}));

for (const [name, options] of [['switched off', { on: false }], ['not signed in', { sign: false }]]) {
  test(`${name}: no Share anywhere`, run(async ({ browser, app }) => {
    const { page, button } = await open(browser, app);
    assert.equal(await button.isVisible(), false); assert.equal(await page.locator('[data-gallery=shared]').count(), 0);
    await page.locator('.md-page').first().click(); await page.locator('.pv-bar').waitFor(); assert.equal(await page.locator('.shp-btn').count(), 0);
  }, options));
}
