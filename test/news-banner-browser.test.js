import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';
import { newsServer } from './news-world.js';
import { onIphone } from './test-browser.js';

// A banner of Rex Desk itself pops up in the app (ui/src/features/news), in a real browser.
const SHOTS = process.env.NEWS_SHOTS || '', WAIT = 20_000;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const UP = '.bn:not(.waits):not(.fresh):not(.leaves)';
const run = work => async t => {
  const world = await newsServer(t), app = await activityDesk({ options: { accountApi: world.address, flagsEveryMs: 200 } }), browser = await chromium.launch({ args: ['--site-per-process'] });
  // What the page opens in the person's browser is only written down.
  const open = async (more = {}) => {
    const shown = await openActivity(browser, app, { tab: '', ...more }), { context, page } = shown;
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => { window.opened = []; window.open = address => { window.opened.push(address); return null; }; });
    return { ...shown, up: page.locator(UP), inside: page.frameLocator('.bn-page:not(.waits) iframe'), opened: () => page.evaluate(() => window.opened) };
  };
  try { await work({ world, app, open }); } finally { await browser.close(); await app.close(); }
};
const HELLO = '<style>.a{padding:40px;background:#123;color:#fff}</style><section class="a"><h1>We are on Product Hunt</h1><p>Come by.</p><img src="PIC" alt="The app"><p><a href="https://www.producthunt.com/products/rex-desk">Visit us</a></p><button data-copy="FULLPOWER">Copy the code</button> <button data-code="FULLPOWER">Use it now</button></section>';
const hello = world => HELLO.replace('PIC', world.pic('test-picture-1.png'));
const moves = page => page.locator('.bn').evaluate(node => getComputedStyle(node).animationName);
const focused = page => page.evaluate(() => document.activeElement.className || document.activeElement.tagName);

test('it waits until nobody types, only the X closes it, and it is there again until then', run(async ({ world, open }) => {
  world.put({ id: 'n1', title: 'Product Hunt', html: hello(world) });
  const { page, errors, up, inside, opened } = await open(), box = page.locator('#composer textarea').first();
  await box.waitFor(); await box.focus();
  for (const end = Date.now() + 6000; Date.now() < end;) { await page.keyboard.type('a'); await page.waitForTimeout(300); }
  assert.equal(await up.count(), 0, 'somebody types'); assert.equal(await page.locator('.bn.waits').count(), 1, 'it is ready already');
  await up.waitFor({ timeout: WAIT }); await shot(page, 'middle');
  assert.equal(await inside.locator('img').evaluate(node => node.naturalWidth), 640); assert.match(await focused(page), /^bn /, 'the keyboard is on the banner itself');
  for (const key of ['Enter', ' ', 'Escape', 'x']) await page.keyboard.press(key === ' ' ? 'Space' : key);
  await page.waitForTimeout(300); const behind = await box.inputValue(); assert.equal(behind.replaceAll('a', ''), '', 'nothing is typed behind it');
  await page.mouse.click(20, 400); await page.locator('.bn-ring').waitFor({ state: 'attached' }); await page.waitForTimeout(250); await shot(page, 'beside');
  await inside.getByRole('link', { name: 'Visit us' }).click(); await becomes(opened, ['https://www.producthunt.com/products/rex-desk']);
  await inside.getByRole('button', { name: 'Copy the code' }).click(); await inside.getByRole('button', { name: 'Copied' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'FULLPOWER');
  await page.waitForTimeout(400); assert.equal(await up.count(), 1, 'none of that closes it');
  await page.reload(); await up.waitFor({ timeout: WAIT });
  await page.keyboard.press('Tab'); await becomes(() => focused(page), /^bn-x/, 'Tab reaches the X'); await page.keyboard.press('Enter');
  await up.waitFor({ state: 'detached' }); await becomes(() => page.locator('.bn').count(), 0, 'it is gone');
  await page.reload(); await page.locator('#side-page').waitFor({ timeout: WAIT }); await page.waitForTimeout(5000); assert.equal(await page.locator('.bn').count(), 0, 'closed stays closed');
  await page.evaluate(() => window.rexCalm.set(true));
  world.put({ id: 'n1', html: hello(world), again: 1 }); await up.waitFor({ timeout: WAIT }); assert.equal(await moves(page), 'none', 'in Calm it is simply there'); assert.deepEqual(errors, []);
}));

test('a planned one opens on its minute, changes while it stands there, outlives its end and goes when it is taken back', run(async ({ world, open }) => {
  const { page, errors, up, inside } = await open(), title = inside.getByRole('heading'), words = text => `<h1 style="padding:40px">${text}</h1>`;
  const at = Date.now() + 25_000, soon = { from: new Date(at).toISOString(), until: new Date(at + 12_000).toISOString() };
  world.put({ id: 'n1', title: 'Planned', html: words('First words'), ...soon });
  await page.waitForTimeout(3500); assert.equal(await page.locator('.bn').count(), 0, 'not even made yet');
  await up.waitFor({ timeout: 40_000 }); const late = Date.now() - at; assert.ok(late >= 0 && late < 3500, `on the minute, ${late} ms after`);
  assert.equal(await title.textContent(), 'First words'); await page.evaluate(() => { document.querySelector('.bn').marked = true; });
  world.put({ id: 'n1', html: `${words('Other words')}<p style="height:200px">More</p>` }); await becomes(() => title.first().textContent(), 'Other words');
  assert.equal(await page.evaluate(() => document.querySelector('.bn').marked), true, 'the same banner, with other words'); await becomes(() => page.locator('.bn iframe').count(), 1);
  await becomes(async () => (await page.locator('.bn').boundingBox()).height > 250, true, 'it grows with its words');
  await page.waitForTimeout(Math.max(0, at + 12_500 - Date.now())); world.back('n1');
  await becomes(() => world.asked.at(-1), '', 'the desk knows that it is over'); await page.waitForTimeout(2000);
  assert.equal(await up.count(), 1, 'its end passed: it stays until the X'); await page.locator('.bn-x').click(); await becomes(() => page.locator('.bn').count(), 0, 'it is gone');
  world.put({ id: 'n2', title: 'Taken back', html: words('Oh no') }); await up.waitFor({ timeout: WAIT });
  world.back('n2'); await becomes(() => page.locator('.bn').count(), 0, 'it is gone'); assert.deepEqual(errors, []);
}));

test('in the corner the app stays usable, and a code opens the plan page over the banner', run(async ({ world, open }) => {
  world.put({ id: 'n1', title: 'Promo', html: hello(world), size: 's', place: 'corner', kind: 'offer' });
  const { page, errors, up, inside } = await open(), box = page.locator('#composer textarea').first(); await up.waitFor({ timeout: WAIT });
  assert.equal(await page.locator('.bn-back').count(), 0); assert.equal(await up.getAttribute('role'), 'region'); assert.equal(await moves(page), 'bn-in-corner'); await shot(page, 'corner');
  await box.click(); await page.keyboard.type('hello'); await becomes(() => box.inputValue(), 'hello', 'the app stays usable'); await box.fill('');
  await inside.getByRole('button', { name: 'Use it now' }).click(); await page.locator('.dialog-back.settings').waitFor();
  await page.getByText('FULLPOWER is copied. Paste it on the payment page.').waitFor(); await shot(page, 'code');
  const isOnTop = await page.evaluate(() => {
    const { right, bottom } = document.querySelector('.settings-pop').getBoundingClientRect();
    return document.elementFromPoint(right - 40, bottom - 40)?.closest('.settings-pop') !== null;
  });
  assert.ok(isOnTop, 'the plan page lies over the banner'); await page.keyboard.press('Escape');
  await page.locator('.dialog-back.settings').waitFor({ state: 'detached' }); assert.equal(await up.count(), 1); assert.deepEqual(errors, []);
}));

test('a script, a form, a strange picture and a strange link are not there, whatever comes, and an empty banner never opens', run(async ({ world, open }) => {
  const bad = ['<h1 style="padding:30px">Hi</h1><script>top.postMessage({ rex: 1, kind: "use", code: "EVIL" }, "*")</script>', '<img src="https://example.com/spy.png" onerror="alert(1)">',
    '<form action="https://example.com"><input name="key"></form>', '<a id="far" href="https://example.com/">Far</a><a id="run" href="javascript:alert(1)">Run</a>', '<iframe src="https://example.com"></iframe>'].join('');
  world.put({ id: 'n1', title: 'Bad', html: bad });
  const { page, errors, up, inside, context } = await open(), asked = []; context.on('request', request => asked.push(request.url())); await up.waitFor({ timeout: WAIT });
  assert.equal(await inside.locator('body script, form, input, img, iframe, a').count(), 0, 'cleaned by our server'); await shot(page, 'bad');
  world.put({ id: 'n1', html: `${bad}<b>raw</b>`, raw: true }); await inside.getByText('raw').waitFor({ timeout: WAIT });
  assert.equal(await inside.locator('body script, form, input, img, iframe, #run[href]').count(), 0, 'cleaned by the app too'); assert.deepEqual(asked.filter(url => url.includes('example.com')), []);
  await page.locator('.bn-x').click(); await becomes(() => page.locator('.bn').count(), 0, 'it is gone');
  world.put({ id: 'n2', title: 'Only a picture', html: `<img src="${world.pic('gone-picture-1.png')}" alt="">` });
  await page.locator('.bn.waits').waitFor({ state: 'attached', timeout: WAIT }); await page.waitForTimeout(6000);
  assert.equal(await up.count(), 0, 'its picture did not come'); world.pictures.set('gone-picture-1.png', world.pictures.get('test-picture-1.png'));
  await page.evaluate(() => dispatchEvent(new Event('online'))); await up.waitFor({ timeout: WAIT }); assert.deepEqual(errors, []);
}));

test('on an iPhone it fills the width, its link and its codes work, and the X closes it', async t => {
  const world = await newsServer(t), app = await activityDesk({ options: { accountApi: world.address, flagsEveryMs: 200 } }); t.after(() => app.close());
  world.put({ id: 'n1', title: 'Product Hunt', html: hello(world), size: 'l' });
  await onIphone(app, async ({ page, errors, address }) => {
    await page.goto(address); const up = page.locator(UP), inside = page.frameLocator('.bn-page:not(.waits) iframe'); await up.waitFor({ timeout: 40_000 });
    await page.evaluate(() => { window.opened = []; window.open = to => { window.opened.push(to); return null; }; }); await shot(page, 'iphone');
    const { x, width } = await up.boundingBox(); assert.deepEqual([x, width], [12, 366]);
    assert.equal(await inside.locator('img').evaluate(node => node.naturalWidth), 640);
    await inside.getByRole('link', { name: 'Visit us' }).tap();
    await becomes(() => page.evaluate(() => window.opened), ['https://www.producthunt.com/products/rex-desk'], 'the link opens');
    // This engine writes to the clipboard of the computer itself, so only where nobody works at it.
    if (process.env.CI) { await inside.getByRole('button', { name: 'Copy the code' }).tap(); await inside.getByRole('button', { name: 'Copied' }).waitFor(); }
    await inside.getByRole('button', { name: 'Use it now' }).tap(); await page.locator('.dialog-back.settings').waitFor(); await page.goBack();
    await page.locator('.dialog-back.settings').waitFor({ state: 'detached' }); await page.locator('.bn-x').tap();
    await becomes(() => page.locator('.bn').count(), 0, 'it is gone'); assert.deepEqual(errors, []);
  });
});

test('on a phone a banner in the corner leaves the menu and the message box free', async t => {
  const world = await newsServer(t), app = await activityDesk({ options: { accountApi: world.address, flagsEveryMs: 200 } }); t.after(() => app.close());
  world.put({ id: 'n1', title: 'A code', html: hello(world), size: 's', place: 'corner' });
  await onIphone(app, async ({ page, errors, address }) => {
    const up = page.locator(UP), gap = async (place, name) => {
      await up.waitFor({ timeout: 40_000 }); await shot(page, `iphone-corner-${name}`);
      const { y, height } = await up.boundingBox(), free = (await page.locator(place).boundingBox()).y - y - height;
      assert.ok(free >= 4 && free <= 40, `${name}: ${free} px between the banner and what stands below it`); assert.ok(y >= 8, `${name}: the X is on the screen, the banner begins at ${y}`);
    };
    await page.goto(address); await gap('.m-tabs', 'list'); await page.goto(`${address}/#/chat/run-app`); await page.locator('.composer').waitFor(); await gap('.composer', 'chat');
    await page.locator('.composer textarea').tap(); await page.keyboard.type('Hello');
    await becomes(() => page.locator('.composer textarea').inputValue(), 'Hello', 'the message box can be used');
    assert.deepEqual(errors, []);
  });
});
