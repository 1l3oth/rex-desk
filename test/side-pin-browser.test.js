import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes, stands } from './becomes.js';
import { pageProgram } from './live-page-world.js';

// Moving a block without Arrange, pinning one, and two windows at one board (ui/src/side), in a real browser.
const SHOTS = process.env.PIN_SHOTS || '', WAIT = 20_000;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const run = work => async () => {
  const app = await activityDesk(), browser = await chromium.launch({ args: ['--site-per-process', '--autoplay-policy=no-user-gesture-required'] }); app.work(); app.now();
  // A notice that pops up in a low window lies over the title that is pressed here.
  app.desk.notifier.setPrefs({ inapp: false });
  try { await work(app, browser); } finally { await browser.close(); await app.close(); }
};
const open = async (app, browser, more = {}) => {
  const seen = await openActivity(browser, app, { tab: '', ...more }); await seen.page.locator('.b.t-about').waitFor(); return seen;
};
const order = page => page.locator('.b').evaluateAll(list => list.sort((one, two) => one.dataset.at - two.dataset.at).map(node => node.dataset.block).join(' '));
const kept = (app, id = 'app') => (app.store.get('specialist', id).board || []).map(block => `${block.id}${block.pinned ? '*' : ''}`).join(' ');
const title = async (page, id) => { const box = await stands(page.locator(`.b[data-block="${id}"] > header h3`)); return [box.x + 20, box.y + box.height / 2]; };
/** Takes a block by its title and carries it onto another one. */
async function carry(page, id, onto, { ends = true } = {}) {
  // Where it is taken is read last: after a reload the blocks above still grow while their content comes.
  const to = await title(page, onto), from = await title(page, id);
  await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0] + 8, from[1] + 6);
  await becomes(() => page.locator('.b.held').getAttribute('data-block'), id, 'the right one is held'); await page.mouse.move(to[0], to[1] + 22, { steps: 14 });
  if (ends) await page.mouse.up();
}
const top = (page, id) => page.locator(`.b[data-block="${id}"]`).evaluate(node => Math.round(node.getBoundingClientRect().top));
const live = (app, program) => {
  const { id } = app.desk.livePages.show('app', { address: program.address, title: 'Preview' });
  app.desk.livePages.allow(id, { yes: true, address: program.address }); return id;
};

test('a block is taken by its title at any time, is kept, and Undo puts it back; a live page goes on', { timeout: 180_000 }, run(async (app, browser) => {
  const program = await pageProgram(app.address);
  try {
    const id = live(app, program), { page, errors } = await open(app, browser, { height: 1600 }), first = `now ${id} messages gallery files terminal about`;
    const inside = page.frameLocator(`.b[data-block="${id}"] iframe`).frameLocator('iframe'), time = async () => Number.parseFloat(await inside.locator('#time').textContent());
    const loads = async () => (await program.asked()).seen.filter(one => one.path === '/').length;
    await inside.locator('#time').waitFor({ timeout: WAIT }); await becomes(() => order(page), first);
    const before = await loads(), stood = await time(); await page.evaluate(() => { document.querySelector('.b.t-page iframe').mark = 'same'; });
    await carry(page, id, 'about', { ends: false }); await page.locator('.b.held').waitFor(); await shot(page, 'carried');
    await becomes(() => order(page), `now messages gallery files terminal about ${id}`, 'the others make room while it is held'); assert.equal(kept(app), first, 'nothing is saved yet');
    await page.mouse.up(); await becomes(() => kept(app), `now messages gallery files terminal about ${id}`, 'saved when it is let go');
    await carry(page, 'files', 'now'); await becomes(() => kept(app), `files now messages gallery terminal about ${id}`);
    await carry(page, id, 'files'); await becomes(() => kept(app), `${id} files now messages gallery terminal about`);
    await becomes(async () => await time() > stood + 1, true, 'its clock ran on'); await becomes(loads, before, 'the page was never loaded again');
    await becomes(() => page.evaluate(() => document.querySelector('.b.t-page iframe').mark), 'same', 'the same frame');
    await page.locator('[data-undo]').click(); await becomes(() => kept(app), `files now messages gallery terminal about ${id}`, 'Undo');
    await page.reload(); await page.locator('.b.t-about').waitFor(); await becomes(() => order(page), `files now messages gallery terminal about ${id}`, 'kept over a reload');
    await page.locator('#draft').focus(); await carry(page, 'files', 'about', { ends: false }); await page.keyboard.press('Escape'); await page.mouse.up();
    await becomes(() => order(page), `files now messages gallery terminal about ${id}`, 'Escape puts it back'); assert.equal(await page.locator('.b-scroll.arr').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await program.stop(); }
}));

test('a press, a button and marked words are never taken for a move', run(async (app, browser) => {
  const { page } = await open(app, browser, { height: 1200 }), before = await order(page), line = page.getByText('This side is yours. Press Edit.');
  await page.mouse.click(...await title(page, 'messages')); await line.waitFor({ state: 'detached' });
  const [x, y] = await title(page, 'messages'); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 3, y + 2); await page.mouse.up();
  const about = page.locator('.b.t-about'), words = await about.locator('.b-body').boundingBox();
  await page.mouse.move(words.x + 6, words.y + 8); await page.mouse.down(); await page.mouse.move(words.x + words.width - 6, words.y + words.height - 6, { steps: 8 });
  await becomes(() => page.evaluate(() => getSelection().toString().length > 5), true, 'words are marked'); await page.mouse.up();
  const button = await about.locator('[data-block-open]').boundingBox();
  await page.mouse.move(button.x + 5, button.y + 8); await page.mouse.down(); await page.mouse.move(button.x - 60, button.y - 200, { steps: 8 });
  await page.waitForTimeout(300); await becomes(() => page.locator('.b.held').count(), 0); await page.mouse.up(); await page.waitForTimeout(400);
  await becomes(() => order(page), before); assert.equal(kept(app), '');
  await about.locator('[data-block-open]').click(); await page.locator('#side-page[data-side-page=about]').waitFor();
}));

test('a pinned block stands on top and stays in sight, also beside others; too many of them scroll along', run(async (app, browser) => {
  const { page, errors } = await open(app, browser, { height: 560, still: true });
  const scroll = by => page.locator('.b-scroll').evaluate((node, to) => { node.scrollTop = to; }, by);
  const arrange = () => page.locator('[data-arrange]').click(), pin = async id => {
    const node = page.locator(`.b[data-block="${id}"]`); await node.evaluate(one => one.scrollIntoView({ block: 'center' })); await node.locator('> header').click({ button: 'right' });
    await page.locator('.b-menu [data-pin]').click();
  };
  await arrange(); await pin('files'); await becomes(() => kept(app), 'files* now messages gallery terminal about'); 
  await arrange(); await page.locator('.b.t-files .b-pin').waitFor(); const at = await top(page, 'files');
  await scroll(200); await becomes(() => page.locator('.b-scroll').evaluate(node => node.scrollTop > 100), true); await becomes(() => top(page, 'files'), at, 'it stays'); await shot(page, 'pinned');
  const above = () => { const box = document.querySelector('.b.t-files').getBoundingClientRect(); return document.elementFromPoint(box.x + 40, box.y + 20).closest('.b').dataset.block; };
  await becomes(() => page.evaluate(above), 'files', 'nothing lies over it');
  await page.reload(); await page.locator('.b.t-about').waitFor(); await becomes(() => order(page), 'files now messages gallery terminal about', 'pinned after a reload');
  await scroll(0); await carry(page, 'messages', 'files'); await becomes(() => kept(app), 'files* messages now gallery terminal about', 'a loose one never stands above it');
  // Two small ones share a row; then more than fits.
  await arrange(); await pin('terminal'); await becomes(() => kept(app), 'files* terminal* messages now gallery about'); await arrange();
  await becomes(async () => await top(page, 'files') === await top(page, 'terminal'), true, 'side by side'); await becomes(() => page.locator('.b-board[data-loose]').count(), 0);
  await arrange(); await pin('now'); await pin('messages'); await becomes(() => kept(app), 'files* terminal* now* messages* gallery about'); await arrange();
  await page.locator('.b-board[data-loose]').waitFor({ state: 'attached' }); await scroll(300); await becomes(async () => await top(page, 'files') < at - 100, true, 'they scroll along');
  await arrange(); await pin('files'); await becomes(() => kept(app), 'terminal* now* messages* files gallery about'); await page.locator('[data-undo]').click();
  await becomes(() => kept(app), 'files* terminal* now* messages* gallery about', 'Undo'); assert.deepEqual(errors, []);
}));

test('two windows change one board at the same moment, and both changes stay', run(async (app, browser) => {
  const { page } = await open(app, browser, { height: 1200 }), { page: other } = await open(app, browser, { height: 1200 });
  // Neither window hears of the other one: that is how it is in the seconds before the next look at the desk.
  const state = await page.evaluate(async () => (await fetch('/api/state')).text());
  for (const one of [page, other]) await one.route('**/api/state', route => route.fulfill({ contentType: 'application/json', body: state }));
  await carry(page, 'about', 'now'); await becomes(() => kept(app), 'about now messages gallery files terminal');
  await carry(other, 'messages', 'gallery'); await becomes(() => kept(app), 'about now gallery messages files terminal');
  await other.unroute('**/api/state'); app.store.emit('change', { kind: 'specialist', id: 'app' }); await becomes(() => order(other), 'about now gallery messages files terminal');
  await other.locator('[data-undo]').click(); await becomes(() => kept(app), 'about now messages gallery files terminal', 'Undo takes back only its own');
  for (const one of [page, other]) {
    await one.unroute('**/api/state'); await one.reload(); await one.locator('.b.t-about').waitFor(); await becomes(() => order(one), 'about now messages gallery files terminal');
  }
}));

test('a notice that comes after a move leaves Undo free', run(async (app, browser) => {
  for (const width of [1536, 1024]) {
    app.desk.specialists.update('app', { board: null }); app.store.emit('change', { kind: 'specialist', id: 'app' });
    const { page, context } = await open(app, browser, { width, height: 1200 }); await carry(page, 'files', 'now'); await page.locator('[data-undo]').waitFor();
    await page.evaluate(() => { const notice = Object.assign(document.createElement('div'), { className: 'nt-stack' }); notice.style.height = '90px'; document.body.append(notice); });
    const over = () => page.evaluate(() => document.querySelector('.nt-stack:last-child').getBoundingClientRect().right > document.querySelector('#side').getBoundingClientRect().left);
    await becomes(over, false, `${width}: beside the panel`); await page.locator('[data-undo]').click({ timeout: 5000 }); await becomes(() => kept(app), '', 'Undo'); await context.close();
  }
}));
