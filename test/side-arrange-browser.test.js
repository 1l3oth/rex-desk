import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes, stands } from './becomes.js';

// Arranging the board on the right side of a chat (ui/src/side): by hand, with the keyboard, for one agent and for all.
const SHOTS = process.env.BOARD_SHOTS || '';
const run = work => async () => {
  const app = await activityDesk(), browser = await chromium.launch(); app.work(); app.now();
  try { await work(app, browser); } finally { await browser.close(); await app.close(); }
};
const start = async (browser, app, more = {}) => {
  const seen = await openActivity(browser, app, { tab: '', still: true, ...more });
  await seen.page.locator('.b.t-about').waitFor(); await seen.page.locator('[data-arrange]').click(); await seen.page.locator('.b-scroll.arr').waitFor();
  return seen;
};
const order = page => page.locator('.b-board > .b').evaluateAll(list => list.sort((one, two) => one.dataset.at - two.dataset.at).map(node => node.dataset.block).join(' '));
const kept = (app, id = 'app') => app.store.get('specialist', id).board;
const until = async (what, look) => { for (let i = 0; i < 60; i++) { if (await look()) return; await new Promise(done => setTimeout(done, 100)); } assert.fail(`waited for: ${what}`); };
const middle = async (page, spot) => { const box = await stands(page.locator(spot)); return [box.x + box.width / 2, box.y + Math.min(box.height / 2, 60)]; };
const otherBoard = app => {
  const block = { id: 'x', type: 'about', size: 'm', view: 'more', look: 'solid', colour: 'blue' }, { board } = app.desk.specialists.update('review', { board: [block] });
  app.store.emit('change', { kind: 'specialist', id: 'review' }); return board;
};
/** The menu of one widget while the board is edited. */
const menuOf = async (page, type) => { const [x, y] = await middle(page, `.b.t-${type} > header`); await page.mouse.click(x, y); await page.locator('.b-menu').waitFor(); };
const addSheet = async (page, chip = 'all') => { if (!await page.locator('.b-sheet').count()) await page.locator('.b-add').click(); await page.locator(`.b-sheet [data-chip=${chip}]`).click(); };
const drag = async (page, from, to, ends = true) => {
  const [x, y] = await middle(page, from), goal = await middle(page, to);
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 8, y + 8); await page.mouse.move(goal[0], goal[1], { steps: 12 });
  if (ends) await page.mouse.up();
};
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

test('a block follows the hand and stays where it is put, at every text size', run(async (app, browser) => {
  for (const size of ['compact', 'normal', 'large']) {
    app.desk.specialists.update('app', { board: null }); app.store.emit('change', { kind: 'specialist', id: 'app' });
    const { page, errors, context } = await start(browser, app, { size, height: 1200 });
    await drag(page, '.b.t-files header', '.b.t-messages', false); await page.locator('.b.held').waitFor();
    const [x, y] = await page.evaluate(() => { const box = document.querySelector('.b.held').getBoundingClientRect(); return [box.x + box.width / 2, box.y]; });
    const [wantX, wantY] = await middle(page, '.b.t-messages'); assert.ok(Math.abs(y - wantY) < 300 && Math.abs(x - wantX) < 260, `${size}: it is at the hand`);
    if (size === 'compact') await shot(page, 'arrange-dragging');
    await page.mouse.up(); await becomes(() => order(page), 'now files messages gallery terminal about', size);
    await until('the desk has it', () => kept(app)?.map(block => block.id).join(' ') === 'now files messages gallery terminal about');
    await page.waitForTimeout(400); assert.equal(await order(page), 'now files messages gallery terminal about');
    await becomes(() => page.locator('.b[style*=translate]').count(), 0, 'nothing is left hanging'); assert.deepEqual(errors, []); await context.close();
  }
  assert.equal(kept(app, 'review'), undefined, 'the other agent keeps the default');
}));

test('the held block is under the pointer all the way, also after the list changed', run(async (app, browser) => {
  const { page } = await start(browser, app), node = page.locator('.b.t-messages'), box = await stands(node), grab = [60, 14];
  await page.mouse.move(box.x + grab[0], box.y + grab[1]); await page.mouse.down();
  for (const [dx, dy] of [[4, 6], [10, 60], [0, 160], [-20, -120], [0, 40]]) {
    const at = [box.x + grab[0] + dx, box.y + grab[1] + dy]; await page.mouse.move(at[0], at[1], { steps: 4 }); await page.waitForTimeout(60);
    const now = await node.boundingBox(); if (dx === 4) continue;
    assert.ok(Math.abs(now.x + grab[0] - at[0]) < 2 && Math.abs(now.y + grab[1] - at[1]) < 2, `at ${dx} ${dy}: ${now.x + grab[0] - at[0]} ${now.y + grab[1] - at[1]}`);
  }
  await page.keyboard.press('Escape'); await page.mouse.up(); await becomes(() => order(page), 'now messages gallery files terminal about', 'Escape puts it back');
  await becomes(() => page.locator('.b-scroll.arr').count(), 1, 'and editing goes on'); assert.equal(kept(app), undefined);
}));

test('the corner makes a block smaller and larger', run(async (app, browser) => {
  const { page } = await start(browser, app, { height: 1300 }), size = () => page.locator('.b.t-files').getAttribute('class');
  const pull = async (dx, dy) => {
    const box = await stands(page.locator('.b.t-files .b-corner')), x = box.x + 14, y = box.y + 14;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 6 }); await page.mouse.up();
  };
  await pull(70, 0); await becomes(() => size(), /^b m/); await pull(0, 90); await becomes(() => size(), /^b l/); await pull(-120, 0); await becomes(() => size(), /^b s/);
  await until('it is kept', () => kept(app)?.find(block => block.id === 'files').size === 's');
}));

test('the menu has the three sizes, the widget turns around for its look, and Escape goes one step back', run(async (app, browser) => {
  for (const [width, height] of [[1536, 864], [1024, 640]]) {
    app.desk.specialists.update('app', { board: null }); app.store.emit('change', { kind: 'specialist', id: 'app' });
    const { page, context } = await start(browser, app, { width, height }), menu = page.locator('.b-menu'), terminal = page.locator('.b.t-terminal'), back = terminal.locator('.b-back');
    assert.equal(await page.locator('.b-help').evaluate(node => getComputedStyle(node).pointerEvents), 'none', 'a widget under the hint can be taken');
    await terminal.scrollIntoViewIfNeeded(); await menuOf(page, 'terminal');
    const box = await menu.boundingBox(), side = await page.locator('#side').boundingBox();
    assert.ok(box.x >= side.x && box.x + box.width <= side.x + side.width && box.y + box.height <= height, 'in the panel'); await shot(page, `edit-menu-${width}`);
    await menu.locator('[data-look]').click(); await back.waitFor(); await becomes(() => terminal.getAttribute('class'), /^b m.* flip/, 'a small one has room for its back');
    assert.equal(await terminal.locator('[data-turn]').textContent(), 'Close');
    assert.equal(await page.locator('#side').getByText('Done', { exact: true }).count(), 1, 'one Done, for the whole board');
    for (const pick of ['view:commands', 'look:solid', 'colour:green']) {
      await back.locator(`[data-pick="${pick}"]`).click(); await becomes(() => back.locator(`[data-pick="${pick}"]`).getAttribute('aria-pressed'), 'true');
    }
    await becomes(() => terminal.getAttribute('class'), /look-solid c-green/); await shot(page, `edit-back-${width}`);
    await until('it is kept', () => kept(app)?.find(one => one.id === 'terminal').colour === 'green');
    await page.locator('[data-undo]').click(); await becomes(() => terminal.getAttribute('class'), /c-grey/, 'every step has its way back');
    await page.keyboard.press('Escape'); await becomes(() => back.count(), 0); await becomes(() => terminal.getAttribute('class'), /^b s/);
    await menuOf(page, 'terminal'); await menu.locator('[data-pick="size:l"]').click(); await becomes(() => terminal.getAttribute('class'), /^b l/); await becomes(() => menu.count(), 0);
    await page.keyboard.press('Escape'); await becomes(() => page.locator('.b-scroll.arr').count(), 0, 'editing ended');
    await becomes(() => page.evaluate(() => 'arrange' in document.activeElement.dataset), true); await context.close();
  }
}));

test('a right click opens the menu without editing, and Done says for whom it is saved', run(async (app, browser) => {
  const { page } = await openActivity(browser, app, { tab: '', still: true }), menu = page.locator('.b-menu'); await page.locator('.b.t-about').waitFor();
  await page.locator('.b.t-about .b-body').click({ button: 'right' }); await menu.waitFor(); await menu.locator('[data-pin]').click();
  await becomes(() => order(page), 'about now messages gallery files terminal'); await page.locator('.b.t-about .b-pin').waitFor(); assert.equal(await page.locator('.b-scroll.arr').count(), 0);
  await page.locator('.b.t-about .b-body').click({ button: 'right' }); await page.keyboard.press('Escape'); await becomes(() => menu.count(), 0);
  await page.locator('.b.t-about .b-body').click({ button: 'right' }); await menu.locator('[data-edit-all]').click(); await page.locator('.b-scroll.arr').waitFor();
  assert.equal(await page.locator('.wk-bar button').count(), 2, 'only Add widget and Done'); await page.locator('[data-arrange]').click();
  await page.getByText('Saved for App Agent').waitFor(); await page.locator('[data-more]').click(); await page.getByText('Every agent has this board now').waitFor();
  await until('all have it', () => app.store.get('sideboard', 'all')?.board[0].id === 'about');
}));

test('the person asks the agent for a new widget, and its place is held until it is here', run(async (app, browser) => {
  const { page } = await start(browser, app), sent = [];
  await page.route('**/api/runs/run-app/*', route => { if (route.request().method() !== 'POST') return route.fallback();
  sent.push(route.request().postDataJSON()); return route.fulfill({ json: {} }); });
  await page.locator('.b-add').click(); await page.locator('.b-askfor input').fill('days until our trip'); await page.keyboard.press('Enter');
  await page.locator('.b.t-coming').waitFor(); assert.match(sent[0].text || sent[0].prompt, /days until our trip/); await shot(page, 'edit-coming');
  const { id } = app.desk.widgets.make('app', { title: 'Our trip', page: '<p>12 days</p>', wish: 'days until our trip' }); app.store.emit('change', { kind: 'widget', id });
  await page.locator(`.b[data-block="${id}"]`).waitFor(); await becomes(() => page.locator('.b.t-coming').count(), 0);
}));

test('everything goes with the keyboard alone', run(async (app, browser) => {
  const { page } = await start(browser, app), on = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'));
  const keys = async (...list) => { for (const key of list) await page.keyboard.press(key); };
  await page.locator('.b.t-messages').focus(); await becomes(() => on(), 'Messages, 2 of 6');
  await keys('ArrowDown', 'ArrowDown'); await becomes(() => on(), 'Messages, 4 of 6'); await becomes(() => order(page), 'now gallery files messages terminal about');
  await becomes(() => page.locator('.b-foot [aria-live]').innerText(), 'Messages, 4 of 6');
  await keys('+'); await becomes(() => page.locator('.b.t-messages').getAttribute('class'), /^b l/);
  await keys('-', '-'); await becomes(() => page.locator('.b.t-messages').getAttribute('class'), /^b s/);
  await keys('ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp'); await becomes(() => on(), 'Messages, 1 of 6', 'it stops at the top');
  await keys('Enter'); await page.locator('.b-menu').waitFor(); await keys(...Array(8).fill('Tab'));
  await becomes(() => page.evaluate(() => Boolean(document.activeElement.closest('.b-menu'))), true, 'Tab stays in the menu');
  await keys('Escape'); await becomes(() => on(), 'Messages, 1 of 6', 'the keyboard is back on the widget'); await keys('Delete');
  await becomes(() => order(page), 'now gallery files terminal about'); await becomes(() => on(), 'Now, 1 of 5'); await page.getByText('Messages is off your board').first().waitFor();
  assert.equal(await page.locator('#draft').inputValue(), '', 'no key went to the message box');
  await page.locator('[data-undo]').press('Enter'); await becomes(() => order(page), 'messages now gallery files terminal about');
  await until('it is kept', () => kept(app)?.length === 6);
}));

test('ready-made boards, adding, and an empty board; the default is not kept as a copy', run(async (app, browser) => {
  const { page } = await start(browser, app); await addSheet(page, 'boards'); await shot(page, 'edit-boards');
  await becomes(() => page.locator('[data-ready=default]').getAttribute('aria-pressed'), 'true');
  await page.locator('[data-ready=builder]').click(); await becomes(() => order(page), 'now terminal files');
  await page.getByText('The board "Builder" is on').waitFor(); await page.locator('[data-shut]').click();
  await page.locator('[data-undo]').click(); await becomes(() => order(page), 'now messages gallery files terminal about'); await until('no copy is left', () => !kept(app));
  await addSheet(page, 'boards'); await page.locator('[data-ready=essentials]').click(); await addSheet(page); await shot(page, 'edit-add');
  await becomes(async () => await page.locator('.b-tile .pv.t-files li').count() > 1, true, 'the widget itself stands in the sheet');
  await page.locator('[data-add=files]').click(); await becomes(() => order(page), 'now files messages');
  await page.locator('[data-add=files]').click(); await becomes(() => page.locator('.b-board > .b').count(), 3, 'one that is there is only shown'); await page.locator('[data-shut]').click();
  for (const type of ['files', 'messages', 'now']) await page.locator(`.b-board > .b.t-${type} [data-remove]`).click();
  await page.getByText('This board is empty.').waitFor(); await becomes(() => page.evaluate(() => document.activeElement.classList.contains('b-add')), true);
  await until('empty is kept', () => kept(app)?.length === 0);
  await addSheet(page, 'boards'); await page.locator('[data-ready=default]').click(); await until('the default is no copy', () => !kept(app));
  await becomes(() => page.locator('.b-board > .b').count(), 6);
}));

test('one board for all agents asks first when others have their own, and Undo gives those back', run(async (app, browser) => {
  const own = otherBoard(app);
  const { page } = await start(browser, app); await addSheet(page, 'boards'); await page.locator('[data-ready=builder]').click(); await until('it is kept', () => kept(app)?.length === 3);
  await page.locator('[data-all]').click(); await page.locator('[data-every]').click(); await page.getByText('This replaces the board of 1 agent.').waitFor();
  await page.locator('[data-confirm=no]').click();
  assert.deepEqual(kept(app, 'review'), own);
  await addSheet(page, 'boards'); await page.locator('[data-all]').click(); await page.locator('[data-every]').click(); await page.locator('[data-confirm=yes]').click();
  await page.getByText('Every agent has this board now').waitFor();
  await until('all have it', () => !kept(app) && !kept(app, 'review')); assert.equal(app.store.get('sideboard', 'all').board.length, 3);
  await page.locator('[data-undo]').click(); await until('it is back', () => kept(app, 'review')?.length === 1); assert.deepEqual(kept(app, 'review'), own);
}));

test('after "For all agents" the next change is one of this agent again', run(async (app, browser) => {
  otherBoard(app); const { page } = await start(browser, app); await addSheet(page, 'boards'); await page.locator('[data-all]').click(); await page.locator('[data-every]').click();
  await page.locator('[data-confirm=yes]').click();
  await until('all have it', () => app.store.get('sideboard', 'all')?.board.length === 6);
  await page.locator('.b-board > .b.t-files [data-remove]').click(); await until('it is of this agent', () => kept(app)?.length === 5); assert.equal(app.store.get('sideboard', 'all').board.length, 6);
}));

test('"For all agents" that could not be saved leaves the others alone', run(async (app, browser) => {
  const own = otherBoard(app), { page } = await start(browser, app); await addSheet(page, 'boards');
  await page.route('**/api/side-board', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }));
  await page.locator('[data-all]').click(); await page.locator('[data-every]').click(); await page.locator('[data-confirm=yes]').click(); await page.getByText('The disk is full.').first().waitFor();
  await page.unroute('**/api/side-board'); await page.locator('.b-board > .b.t-files [data-remove]').click();
  await until('it is kept', () => kept(app)?.length === 5);
  assert.deepEqual(kept(app, 'review'), own); assert.equal(app.store.get('sideboard', 'all'), undefined);
}));

test('two windows arrange the same board; a change made while a block is held is not lost', run(async (app, browser) => {
  const { page } = await start(browser, app), { page: other } = await start(browser, app);
  await drag(page, '.b.t-files header', '.b.t-messages', false);
  await other.locator('.b.t-about [data-remove]').click(); await until('the other window removed it', () => kept(app)?.length === 5);
  // The page reads the desk up to three seconds after a change. The new name comes with the same reading, and it shows.
  app.desk.specialists.rename('app', 'Finder Agent'); app.store.emit('change', { kind: 'specialist', id: 'app' });
  await page.locator('.rail').getByText('Finder', { exact: true }).waitFor();
  await page.mouse.up(); await until('both changes are there', () => kept(app)?.map(block => block.id).join(' ') === 'now files messages gallery terminal');
  await until('the other window shows it', async () => await order(other) === 'now files messages gallery terminal');
}));

test('a change the desk refuses goes back and says so; another agent ends Arrange', run(async (app, browser) => {
  const { page } = await start(browser, app); await page.route('**/api/specialists/app', route => route.fulfill({ status: 500, json: { error: 'No room left.' } }));
  await page.locator('.b.t-about [data-remove]').click(); await page.getByText('No room left.').waitFor(); await until('it is back', async () => await page.locator('.b').count() === 6);
  await page.goto(`${app.address}/#/chat/run-review`); await page.locator('.wk-name h2', { hasText: 'Code Reviewer' }).waitFor(); await becomes(() => page.locator('.b-scroll.arr').count(), 0);
}));

test('the line of the first visit goes with the first press and does not come back', run(async (app, browser) => {
  const { page } = await openActivity(browser, app, { tab: '' }), line = page.getByText('This side is yours. Press Edit.'); await line.waitFor(); await shot(page, 'first-visit');
  await page.locator('[data-block-open=about]').click(); await page.locator('#side-page[data-side-page=about]').waitFor({ timeout: 3000 });
  await page.locator('[data-side-back]').click(); await becomes(() => line.count(), 0); await page.reload(); await page.locator('.b.t-now').waitFor(); assert.equal(await line.count(), 0);
}));

test('a menu that slides under a still mouse stays closed, and opens when the mouse moves', run(async (app, browser) => {
  const { page } = await openActivity(browser, app, { tab: '' }), menu = page.locator('.ch-more .ch-menu');
  const x = await page.locator('#side .side-x').boundingBox(); await page.mouse.move(x.x + 8, x.y + 8); await page.mouse.down(); await page.mouse.up();
  await page.waitForFunction(() => !document.querySelector('#side-page')); await page.waitForTimeout(700); assert.equal(await menu.count(), 0);
  const more = await page.locator('.head-more').boundingBox(); await page.mouse.move(more.x + 6, more.y + 6); await page.mouse.move(more.x + 12, more.y + 12); await menu.waitFor();
}));

test('a notice stands beside the panel while the board is arranged', run(async (app, browser) => {
  const { page } = await start(browser, app);
  const over = spot => page.evaluate(place => {
    const notice = Object.assign(document.createElement('div'), { className: 'nt-stack' }); notice.style.height = '90px'; document.body.append(notice);
    const right = notice.getBoundingClientRect().right, left = document.querySelector(place).getBoundingClientRect().left; notice.remove();
    return right - left;
  }, spot);
  for (const size of ['compact', 'normal', 'large']) for (const width of [1536, 1024]) {
    await page.setViewportSize({ width, height: 864 }); await page.evaluate(value => { document.documentElement.dataset.size = value; }, size);
    assert.ok(await over('#side') <= 0, `${size} ${width}: over the panel`);
  }
}));

test('editing fits in every look, language and width', { timeout: 900000 }, run(async (app, browser) => {
  const cut = [], small = { width: 1024, height: 640 }, bar = '.wk-bar button, .b-scroll, .b-help';
  const parts = { menu: '.b-menu button', back: '.b-back button', sheet: '.b-sheet button, .b-tile .nm, .b-shelf' };
  const views = { light: { look: 'light' }, lacquer: { skin: 'lacquer' }, km: { lang: 'km' }, ko: { lang: 'ko' }, large: { size: 'large' }, small, 'small-km': { ...small, lang: 'km' } };
  for (const [name, more] of Object.entries(views)) {
    const { page, context } = await start(browser, app, more);
    const look = async step => {
      const wide = await page.locator(`${bar}, ${parts[step]}`).evaluateAll(list => list.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.textContent.slice(0, 30)));
      if (wide.length) cut.push(`${name} ${step}: ${wide.join(' | ')}`);
      await shot(page, `edit-${name}-${step}`);
    };
    await menuOf(page, 'messages'); await look('menu'); await page.locator('.b-menu [data-look]').click(); await page.locator('.b-back').waitFor(); await look('back');
    await page.locator('.b-add').click(); await look('sheet'); await page.locator('[data-chip=boards]').click(); await look('sheet'); await context.close();
  }
  assert.deepEqual(cut, []);
}));

test('a phone arranges its board as before', run(async (app, browser) => {
  const { page } = await openActivity(browser, app, { tab: '', still: true }); await page.setViewportSize({ width: 390, height: 844 });
  if (!await page.locator('.b.t-about').isVisible()) await page.keyboard.press('Control+.');
  await page.locator('[data-arrange]').click(); await page.locator('.b-tray').waitFor(); await shot(page, 'phone-arrange');
  await page.locator('.b.t-now [data-pop=size]').click(); await page.locator('.b-pop [data-pick="size:l"]').click(); await until('it is kept', () => kept(app)?.[0].size === 'l');
  await page.locator('.b-pop .b-open').click(); await page.locator('[data-ready=essentials]').click(); await until('it is on', () => kept(app)?.length === 2);
}));
