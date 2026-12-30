import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { STATES, activityDesk, ago, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';

// The board on the right side of a chat (ui/src/side).
const SHOTS = process.env.BOARD_SHOTS || '';
const run = work => async () => { const app = await activityDesk(), browser = await chromium.launch(); try { await work(app, browser); } finally { await browser.close(); await app.close(); } };
const open = (browser, app, more = {}) => openActivity(browser, app, { tab: '', ...more });
const names = page => page.locator('.b h3').allTextContents();
const pageOf = page => page.locator('#side-page').getAttribute('data-side-page');
const block = (type, size, view, more = {}) => ({ id: type, type, size, view, look: 'glass', colour: 'grey', ...more });
const over = page => page.evaluate(() => {
  const box = document.querySelector('.b-scroll'), out = box.scrollWidth - box.clientWidth;
  const wide = [...document.querySelectorAll('.b')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.dataset.block);
  return out > 1 || wide.length ? `${out} ${wide.join()}` : '';
});

test('the board shows six blocks with what the agent does, and says nothing twice', run(async (app, browser) => {
  await app.card(); app.work(); app.now();
  const { page, errors } = await open(browser, app), now = page.locator('.b.t-now');
  await now.getByText('Step 3 of 5').waitFor({ timeout: 20000 });
  await becomes(() => names(page), ['Now', 'Messages', 'Gallery', 'Files', 'Terminal', 'About']);
  const says = ['Search finds every note', '41:', 'Putting notes with the word in the title first', 'Step 3 of 5'];
  await becomes(() => now.innerText(), new RegExp(says.join('[\\s\\S]*')));
  await becomes(() => page.locator('.b.t-messages').innerText(), /Code Reviewer[\s\S]*It is good\. One small thing/);
  const files = await page.locator('.b.t-files').innerText(); assert.ok(files.indexOf('score.ts') < files.indexOf('list.ts'), `the newest change first: ${files}`);
  await becomes(() => page.locator('.b.t-terminal').innerText(), /Runs all tests[\s\S]*148 passed/);
  await becomes(() => page.locator('.b.t-about').innerText(), /Claude[\s\S]*Home PC/);
  await becomes(() => page.locator('[data-side-now]').count(), 0, 'the block Now says it already');
  const [left, right] = await Promise.all(['files', 'terminal'].map(type => page.locator(`.b.t-${type}`).boundingBox()));
  assert.ok(Math.abs(left.y - right.y) < 2 && right.x > left.x, 'two small blocks stand side by side');
  assert.deepEqual(errors, []);
}));

test('Open shows a block over the whole panel, Back and Escape lead to the board, and it is kept', run(async (app, browser) => {
  app.work(); app.now();
  const { page } = await open(browser, app);
  for (const [type, want] of [['now', 'activity'], ['messages', 'messages'], ['gallery', 'gallery'], ['files', 'files'], ['terminal', 'terminal'], ['about', 'about']]) {
    await page.locator(`[data-block-open=${type}]`).click(); await becomes(() => pageOf(page), want);
    await becomes(() => page.locator('[data-side-now]').count(), want === 'activity' ? 0 : 1, `${want}: what it does now stays in sight`);
    // The page moves the focus with its next picture, not within the press.
    await page.waitForFunction(() => document.activeElement?.id === 'side-page', null, { timeout: 10000 }).catch(() => { /* the check below says where the focus is instead */ });
    await becomes(() => page.evaluate(() => document.activeElement.id), 'side-page', 'the keyboard goes along');
    if (type === 'files') await page.keyboard.press('Escape'); else await page.locator('[data-side-back]').click();
    await becomes(() => pageOf(page), 'board');
  }
  await page.locator('[data-block-open=files]').click(); await page.reload(); await page.locator('#side-page').waitFor(); await becomes(() => pageOf(page), 'files');
  await page.locator('[data-side-now]').click(); await becomes(() => pageOf(page), 'activity');
  await page.goto(`${app.address}/#/chat/run-review`);
  await page.locator('.wk-name h2', { hasText: 'Code Reviewer' }).waitFor(); await becomes(() => pageOf(page), 'board', 'another agent shows its board');
}));

test('old tab names lead to the same pages, and a person who had a tab open sees the board first', run(async (app, browser) => {
  const old = [['profile', 'about'], ['connectors', 'about'], ['team', 'messages'], ['worktrees', 'files'], ['subagents', 'activity'], ['nonsense', 'board'], ['', 'board']];
  for (const [name, now] of old) {
    const { page, context } = await open(browser, app, { tab: name }); await becomes(() => pageOf(page), now, name); await context.close();
  }
  const { page } = await open(browser, app); await page.evaluate(() => { localStorage.setItem('rex-side-tab-chat', 'profile'); });
  await page.reload(); await page.locator('#side-page').waitFor(); await becomes(() => pageOf(page), 'board');
}));

test('every agent has its own board; one from a newer Rex Desk keeps its place and says so', run(async (app, browser) => {
  app.desk.specialists.update('app', { board: [block('weather', 'm', 'rain'), block('about', 's', 'short'), block('files', 'l', 'changes', { colour: 'green', look: 'solid' })] });
  app.work();
  const { page } = await open(browser, app); await page.getByText('This one comes with a newer Rex Desk.').waitFor();
  await becomes(() => names(page), ['New block', 'About', 'Files']);
  await becomes(() => page.locator('.b.t-about.wide').count(), 1, 'a small block alone takes the whole width');
  // Each digit is a strip that rolls, so the number is read from its name.
  const counts = page.locator('.b.t-files li').filter({ hasText: 'score.ts' }).locator('[aria-label]');
  await becomes(() => counts.evaluateAll(list => list.map(one => one.getAttribute('aria-label')).join(' ')), /10.* −?1/);
  await becomes(() => page.locator('[data-side-now]').count(), 1, 'a board without Now keeps the bar at the bottom');
  await page.goto(`${app.address}/#/chat/run-review`); await page.locator('.b.t-now').waitFor(); await becomes(async () => (await names(page)).length, 6, 'the other agent has the default');
  app.desk.specialists.update('review', { board: [] }); app.store.emit('change', { kind: 'specialist', id: 'review' }); await page.getByText('This board is empty.').waitFor();
}));

test('a block draws again only when its own data changed, and one out of sight waits', run(async (app, browser) => {
  app.work(); app.now();
  app.desk.specialists.update('app', { board: [block('about', 'm', 'more'), block('now', 'l', 'line'), block('messages', 'l', 'talks'), block('terminal', 'l', 'last')] });
  const { page, reads } = await open(browser, app, { height: 640 }); await page.locator('.b.t-now .nd-step').waitFor({ timeout: 20000 }); await page.waitForTimeout(1500);
  await page.evaluate(() => { window.drawn = {}; 
    for (const node of document.querySelectorAll('.b')) {
      const kind = node.dataset.block, count = () => { window.drawn[kind] = (window.drawn[kind] || 0) + 1; };
      new MutationObserver(count).observe(node.querySelector('.b-body'), { childList: true, subtree: true, characterData: true });
    }
  });
  const [far, box] = await Promise.all(['.b.t-terminal', '.b-scroll'].map(spot => page.locator(spot).boundingBox()));
  assert.ok(far.y > box.y + box.height + 130, 'the terminal is below the window');
  reads.length = 0; app.step('app', 0, 'Bash', { command: 'npm run try', description: 'Tries it once more' }, { out: 'tried it' });
  await page.locator('#feed').getByText('Tries it once more').first().waitFor({ timeout: 15000, state: 'attached' }); await page.waitForTimeout(800);
  const drawn = await page.evaluate(() => window.drawn);
  assert.equal(drawn.about, undefined, `About did not change: ${JSON.stringify(drawn)}`); assert.equal(drawn.terminal, undefined, 'nobody sees the terminal');
  assert.ok(reads.filter(at => at.endsWith('/doing')).length <= 3, `one change is one read: ${reads.filter(at => at.endsWith('/doing')).length}`);
  await page.locator('.b.t-terminal').scrollIntoViewIfNeeded(); await page.locator('.b.t-terminal').getByText('tried it').waitFor({ timeout: 5000 });
}));

test('the board fits in every look, language, width and state', { timeout: 900000 }, run(async (app, browser) => {
  const cut = [], views = { now: ['line', 'only', 'big'], messages: ['talks', 'lines'], gallery: ['tabs'], files: ['names', 'changes'], terminal: ['last', 'commands'], about: ['short', 'more'] };
  const look = async (name, { side = 0, ...options } = {}) => {
    const { page, context } = await open(browser, app, { still: true, ...options });
    if (side) { await page.evaluate(width => localStorage.setItem('rex-side-width', String(width)), side); await page.reload(); }
    await page.locator('#side-page').waitFor(); await page.waitForTimeout(700); const wide = await over(page); if (wide) cut.push(`${name}: ${wide}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    await context.close();
  };
  await look('nothing-yet', { chat: 'run-new' });
  await app.card(); app.work(); app.now();
  const skins = [['midnight', 'dark', 'en'], ['midnight', 'light', 'en'], ['lacquer', 'dark', 'en'], ['midnight', 'dark', 'km'], ['midnight', 'dark', 'ko']];
  for (const [skin, theme, lang] of skins) {
    for (const [width, height] of [[1536, 864], [1024, 640]]) await look(`works-${skin}-${theme}-${lang}-${width}`, { width, height, look: theme, skin, lang });
  }
  await look('works-312', { side: 312 }); await look('works-560', { side: 560, width: 1920, height: 1080 });
  await look('off', { bend: STATES.off }); await look('meeting', { bend: STATES.meeting });
  app.store.put('specialist', 'app', { ...app.store.get('specialist', 'app'), name: 'TemplateTiktok_ReelHomeA' });
  for (const size of ['s', 'm', 'l']) {
    const colours = ['green', 'amber', 'violet'], looks = ['solid', 'none', 'glass'];
    const board = Object.entries(views).flatMap(([type, list]) => list.map((view, at) => block(type, size, view, { id: `${type}-${view}`, colour: colours[at], look: looks[at] })));
    app.desk.specialists.update('app', { board });
    await look(`all-${size}`, { height: 1600 }); await look(`all-${size}-light-312`, { height: 1600, side: 312, look: 'light' }); await look(`all-${size}-km`, { height: 1600, side: 312, lang: 'km' });
  }
  app.desk.specialists.update('app', { board: null });
  app.asks(); await look('asks'); app.store.put('interaction', 'ask-1', { ...app.store.get('interaction', 'ask-1'), state: 'answered' });
  app.ends(); app.plan(6); await look('asleep'); assert.ok(ago(1));
  assert.deepEqual(cut, []);
}));
