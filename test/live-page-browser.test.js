import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';
import { webkitTurn } from './webkit-turn.js';
import { pageProgram } from './live-page-world.js';

// A running page of this computer in its block (ui/src/side/live-page.tsx, src/live-pages.js), in real browsers.
const SHOTS = process.env.PAGE_SHOTS || '', WAIT = 20_000;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const run = (work, engine = chromium) => async () => {
  const release = engine === webkit ? await webkitTurn() : null, app = await activityDesk(), program = await pageProgram(app.address);
  const browser = await engine.launch(engine === chromium ? { args: ['--site-per-process', '--autoplay-policy=no-user-gesture-required'] } : {});
  try { await work({ app, program, browser }); } finally { await browser.close(); await program.stop(); await app.close(); release?.(); }
};
const show = (app, address, more = {}) => app.desk.livePages.show('app', { address, title: 'Video preview', ...more }).id;
const inside = (page, id) => page.frameLocator(`.b[data-block="${id}"] iframe`).frameLocator('iframe');
const blockOf = (page, id) => page.locator(`.b[data-block="${id}"]`);
// The question does not take the second half of a double click, so it waits a moment.
const answer = async (page, id, what = 'yes') => {
  const button = blockOf(page, id).locator(`[data-page-${what}]`); await button.waitFor({ timeout: WAIT }); await page.waitForTimeout(600); await button.click();
  await button.waitFor({ state: 'detached', timeout: WAIT });
};
// Presses with the mouse where it really is: the chat is drawn at nine tenths, which Playwright does not count inside of frames.
// A page that just grew knows its new size before it is on the screen, and until then the browser gives the mouse to what stood there
// before. A person presses what they see, so this waits until the button feels the pointer.
async function press(page, id, what) {
  const frame = blockOf(page, id).locator('iframe'), button = inside(page, id).locator(what);
  let step = 0;
  const feels = async () => {
    const place = await frame.evaluate(node => node.getBoundingClientRect().toJSON());
    const spot = await button.evaluate(node => { const box = node.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2, wide: innerWidth }; });
    const scale = place.width / spot.wide; step = 1 - step;
    await page.mouse.move(place.x + spot.x * scale + step, place.y + spot.y * scale);
    return button.evaluate(node => node.matches(':hover'));
  };
  await becomes(feels, true, 'the button feels the pointer'); await page.mouse.down(); await page.mouse.up();
}
const time = async (page, id) => Number.parseFloat(await inside(page, id).locator('#time').textContent());
const moves = async (page, id) => {
  const from = await time(page, id);
  for (const end = Date.now() + WAIT; Date.now() < end;) { if (await time(page, id) > from) return true; await page.waitForTimeout(100); }
  return false;
};

test('it asks, runs after Allow, moves, takes a click, grows without starting again, and comes back after a stop', run(async ({ app, program, browser }) => {
  const id = show(app, program.address), { page, errors } = await openActivity(browser, app, { tab: '' }), block = blockOf(page, id);
  await block.getByText('App Agent wants to show you a page on this computer.').waitFor({ timeout: WAIT }); await shot(page, 'ask');
  assert.doesNotMatch(await block.innerText(), /127\.0/);
  assert.equal(await block.locator('[data-page-ask] b').getAttribute('title'), program.address); assert.equal(await block.locator('iframe').count(), 0);
  await page.waitForTimeout(600); await block.locator('[data-page-yes]').evaluate(node => node.click()); await page.waitForTimeout(500);
  assert.equal(await app.desk.livePages.state(id), 'ask', 'a press by a program is no press'); assert.deepEqual((await program.asked()).seen, []);
  await answer(page, id); await inside(page, id).locator('#time').waitFor({ timeout: WAIT }); assert.ok(await moves(page, id), 'it moves');
  const plays = await inside(page, id).locator('#video').evaluate(async node => {
    const from = node.currentTime; await new Promise(done => { setTimeout(done, 1500); }); return node.currentTime > from;
  });
  assert.ok(plays, 'the video plays');
  if (SHOTS) {
    const clip = { x: 1180, y: 0, width: 356, height: 700 }; await page.waitForTimeout(500); await shot(page, 'runs');
    for (let at = 0; at < 60; at++) await page.screenshot({ clip, type: 'jpeg', quality: 92, path: path.join(SHOTS, `film-${String(at).padStart(2, '0')}.jpg`) });
  }
  await press(page, id, '#play'); await inside(page, id).getByText('Play', { exact: true }).waitFor(); assert.equal(await inside(page, id).locator('#presses').textContent(), '1');
  const stood = await time(page, id); await block.locator('[data-page-big]').click(); await page.locator('.b-page.big').waitFor();
  const wide = await block.locator('iframe').evaluate(node => node.getBoundingClientRect().width); assert.ok(wide > 1400, `over the whole window: ${wide}`);
  assert.equal(await time(page, id), stood, 'it did not start again'); await press(page, id, '#play'); await inside(page, id).getByText('Pause').waitFor(); await shot(page, 'big');
  await block.locator('[data-page-big]').focus(); await page.keyboard.press('Escape'); await page.locator('.b-page.big').waitFor({ state: 'detached' }); assert.ok(await time(page, id) >= stood);
  await program.stop(); await block.getByText('This page is not running right now. It comes back by itself.').waitFor({ timeout: WAIT }); await shot(page, 'off');
  await program.start(); await inside(page, id).locator('#time').waitFor({ timeout: WAIT }); assert.ok(await moves(page, id), 'it is back by itself');
  await block.locator('[data-page-reload]').click(); await inside(page, id).locator('#time').waitFor({ timeout: WAIT });
  await block.evaluate(node => node.classList.replace('m', 's')); await shot(page, 'small'); await block.evaluate(node => node.classList.replace('s', 'm'));
  show(app, `${program.address}other`, { id }); await block.locator('[data-page-yes]').waitFor({ timeout: WAIT }); assert.equal(await block.locator('iframe').count(), 0, 'another address asks again');
  await answer(page, id, 'no'); await block.getByText('You said no to this page.').waitFor({ timeout: WAIT }); assert.ok(!(await program.asked()).seen.some(one => one.path === '/other'));
  assert.deepEqual(errors, []);
}));

test('the page that came after Allow stays the same one when the desk tells of the yes a moment later', run(async ({ app, program, browser }) => {
  const id = show(app, program.address), { page, errors } = await openActivity(browser, app, { tab: '' }), frame = blockOf(page, id).locator('iframe');
  const isState = one => new URL(one.url()).pathname === '/api/state', isAsked = one => new URL(one.url()).pathname === `/api/pages/${id}/state`;
  let tell = null; const late = new Promise(done => { tell = done; });
  await page.route('**/api/state', async route => { await late; await route.fallback(); });
  await answer(page, id); await inside(page, id).locator('#time').waitFor({ timeout: WAIT }); await frame.evaluate(node => { node.dataset.first = 'yes'; });
  const asked = page.waitForResponse(isState).then(() => page.waitForResponse(isAsked)); tell(); await asked;
  await press(page, id, '#play'); await inside(page, id).getByText('Play', { exact: true }).waitFor();
  assert.equal(await blockOf(page, id).locator('iframe[data-first]').count(), 1, 'it was not loaded again'); assert.deepEqual(errors, []);
}));

test('a page of its own kind: storage, an event stream, full screen, the height of the panel, and it may reload itself', run(async ({ app, program, browser }) => {
  const id = show(app, program.address, { size: 'l' }), { page, errors } = await openActivity(browser, app, { tab: '', width: 1600, height: 1000 }), block = blockOf(page, id);
  await answer(page, id); await inside(page, id).getByText('1 yes').waitFor({ timeout: WAIT });
  const frame = () => page.frames().find(one => one.url() === `http://localhost:${program.port}/`), heard = () => frame().waitForFunction(() => document.title === 'heard', null, { timeout: WAIT });
  await heard(); await block.scrollIntoViewIfNeeded(); await block.evaluate(node => node.scrollIntoView({ block: 'start' })); await shot(page, 'tall');
  const [high, room] = await block.evaluate(node => [node.offsetHeight, node.closest('.b-scroll').clientHeight]); assert.ok(high <= room && high > room - 60, `${high} of ${room}`);
  const fits = await frame().evaluate(() => { const end = document.querySelector('footer').getBoundingClientRect().bottom; return end <= innerHeight + 1; }); assert.ok(fits, 'nothing is cut off');
  await press(page, id, '#full'); await frame().waitForFunction(() => document.fullscreenElement?.id === 'film', null, { timeout: WAIT });
  assert.ok(await page.evaluate(() => document.fullscreenElement?.tagName === 'IFRAME')); await frame().evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement); await block.locator('iframe').evaluate(node => { node.dataset.first = 'yes'; });
  await fetch(`${program.address}change`); await inside(page, id).getByText('2 yes').waitFor({ timeout: WAIT }); await heard();
  assert.equal(await block.locator('iframe[data-first]').count(), 1, 'the block stays');
  assert.equal(await block.locator('[data-page-yes]').count(), 0, 'and does not ask again'); assert.deepEqual(errors, []);
}));

test('the yes can be taken back, and a phone or another computer says why it cannot show', run(async ({ app, program, browser }) => {
  const id = show(app, program.address), { page } = await openActivity(browser, app, { tab: '' }), block = blockOf(page, id);
  await answer(page, id); await inside(page, id).locator('#time').waitFor({ timeout: WAIT });
  await page.locator('[data-arrange]').click(); await block.locator('> header').click({ force: true }); await page.locator('.b-menu [data-look]').click();
  await page.locator('[data-take-back]').click(); await block.locator('.b-back').waitFor({ state: 'detached', timeout: WAIT });
  await block.locator('[data-page-yes]').waitFor({ timeout: WAIT }); assert.equal(await app.desk.livePages.state(id), 'ask');
  const away = await openActivity(browser, app, { tab: '', bend: snap => { snap.livePages = []; } });
  await blockOf(away.page, id).getByText('This page runs on another computer. Open Rex Desk there to see it.').waitFor({ timeout: WAIT });
  assert.equal(await blockOf(away.page, id).locator('h3').textContent(), 'Video preview');
}));

for (const [name, engine] of [['Chromium', chromium], ['the Mac\'s browser', webkit]]) {
  test(`${name}: the page never gets the sign-in, the window around it or the desk`, { timeout: 180_000 }, run(async ({ app, program, browser }) => {
    const id = show(app, `${program.address}tries`), left = show(app, `${program.address}leave`, { title: 'Leaves' }), other = show(app, `${program.address}name`, { title: 'Other name' });
    const { page, context } = await openActivity(browser, app, { tab: '', height: 1900 });
    const cookie = { name: 'rex_session', value: 'secret', path: '/', httpOnly: true, sameSite: 'Strict' };
    // Somebody can have the desk open under both names. The WebKit that Playwright brings for Windows knows no SameSite, so there only the name in use.
    const names = engine === webkit && process.platform === 'win32' ? ['127.0.0.1'] : ['127.0.0.1', 'localhost'];
    await context.addCookies(names.map(domain => ({ ...cookie, domain })));
    const desk = [], opened = []; context.on('page', one => opened.push(one.url()));
    page.on('response', async response => { const from = response.request().frame().url();
      if (from.startsWith('http://localhost')) desk.push([response.url(), response.status()]); });
    for (const one of [id, left, other]) await answer(page, one);
    const told = {};
    for (const end = Date.now() + 40_000; !told.done && Date.now() < end;) {
      for (const one of (await program.asked()).told) told[one.name] = one.got; await page.waitForTimeout(200); }
    await page.waitForTimeout(1500);
    const tries = ['look around', 'look at ours', 'take the window', 'take ours', 'new window', 'read the desk', 'order the desk'];
    for (const what of tries) assert.ok(['stopped', 'went'].includes(told[what]), `${what}: ${told[what]}`);
    for (const what of ['read the desk', 'order the desk', 'look around', 'new window']) assert.equal(told[what], 'stopped', what);
    assert.equal(told.cookie, 'none'); assert.deepEqual(opened, []); assert.match(page.url(), /#\/chat\/run-app$/, 'the window stays where it is');
    const { seen } = await program.asked(); assert.ok(seen.length >= 3);
    assert.deepEqual(seen.filter(one => one.cookie || one.referer.includes(app.address)), [], 'no sign-in of Rex Desk and no address of it');
    assert.ok(!seen.some(one => one.path === '/caught'), 'not under the name of the desk either');
    assert.deepEqual(desk.filter(([address, status]) => address.startsWith(`${app.address}/api/`) && status === 200), []);
    // A frame that was not let in holds no page: WebKit then never answers a question about it.
    const inIt = frame => Promise.race([frame.locator('.chat-shell, #root').count().catch(() => 0), page.waitForTimeout(3000).then(() => 0)]);
    for (const frame of page.frames().slice(1)) assert.equal(await inIt(frame), 0, `Rex Desk is not in ${frame.url()}`);
    // The same block with a good page. It is looked for by its address: Chromium's test line answers no more in the empty page around the one that tried to leave.
    show(app, program.address, { id }); await answer(page, id);
    const good = () => page.frames().find(frame => frame.url() === `http://localhost:${program.port}/`);
    for (const end = Date.now() + WAIT; !good() && Date.now() < end;) await page.waitForTimeout(100);
    await good().waitForFunction(() => Number.parseFloat(document.getElementById('time')?.textContent) > 1, null, { timeout: WAIT });
    await shot(page, `in-${engine.name()}`);
    assert.equal(await blockOf(page, id).count(), 1);
  }, engine));
}
