import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { thisComputer } from '../src/store.js';
import { activityDesk, ago, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';

// The Gallery on the right side of a chat (ui/src/side/blocks/gallery.tsx): its pictures, files, links and pins.
const SHOTS = process.env.GALLERY_SHOTS || '', DOCS = path.join(import.meta.dirname, '../docs/feature-map');
const PICTURES = ['rail', 'tasks', 'net', 'agent-page', 'net-talk', 'settings', 'monitor', 'task', 'palette', 'chat'].map(name => `${name}-desktop.png`);
const FILES = [
  ['search-plan.md', 'text/markdown', '# Search\n\n1. Read every note\n2. Best match first\n'],
  ['test-results.txt', 'text/plain', '148 passed\n'],
  ['notes-found-by-the-new-search-in-december.csv', 'text/csv', 'note,place\nLunch,1\n'],
];
const LINKS = [
  'https://www.sqlite.org/fts5.html', 'https://github.com/notes-app/notes/pull/85',
  'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter',
];

const run = work => async () => {
  const app = await activityDesk(), browser = await chromium.launch();
  try { await work(app, browser); } finally { await browser.close(); await app.close(); }
};
const drawn = page => page.locator('.b.t-gallery .sh-cell img').evaluateAll(list => list.slice(0, 6).every(image => image.complete && image.naturalWidth > 1));
const shot = async (page, name) => {
  if (!SHOTS) return;
  await becomes(() => drawn(page), true, `${name}: the pictures show`);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

function fill(app, id = 'app', pictures = PICTURES) {
  const chat = `run-${id}`, folder = path.join(app.store.media('artifacts'), chat);
  mkdirSync(folder, { recursive: true });
  const share = (file, type, minutes) => {
    const key = `${chat}-${file}`;
    app.store.put('artifact', key, { id: key, runId: chat, file, type, title: file, createdAt: ago(minutes) });
  };
  for (const [at, name] of pictures.entries()) { copyFileSync(path.join(DOCS, name), path.join(folder, name)); share(name, 'image/png', 3 + at * 7); }
  for (const [at, [name, type, text]] of FILES.entries()) { writeFileSync(path.join(folder, name), text); share(name, type, 5 + at * 9); }
  app.event(id, 12, 'agent-text', { text: `I read these: ${LINKS.join(' ')}` });
}
async function open(browser, app, { side = 312, ...more } = {}) {
  const { page, ...seen } = await openActivity(browser, app, { tab: '', still: true, size: 'normal', ...more });
  await page.evaluate(width => localStorage.setItem('rex-side-width', String(width)), side);
  // The chats of this desk have made-up ids, which the server does not serve files for.
  await page.route(url => url.pathname.startsWith('/artifacts/run-'), route => {
    const [chat, file] = new URL(route.request().url()).pathname.split('/').slice(2);
    return route.fulfill({ path: path.join(app.store.media('artifacts'), chat, decodeURIComponent(file)) });
  });
  await page.reload();
  await page.locator('#side-page').waitFor({ timeout: 30000 });
  return { ...seen, page, block: page.locator('.b.t-gallery') };
}
const tabs = page => page.locator('.b-gal-tabs button').evaluateAll(list => list.map(node => (
  [node.firstChild.textContent, node.querySelector('.tcount')?.textContent].filter(Boolean).join(' '))));
const pressed = page => page.locator('.b-gal-tabs [aria-pressed=true]').getAttribute('data-gallery');
/** How many pictures stand in the first row, how many are whole in sight, and how wide one is. */
const shape = block => block.evaluate(node => {
  const box = node.querySelector('.b-gal-in, .sh-grid').getBoundingClientRect();
  const all = [...node.querySelectorAll('.sh-cell')].map(cell => cell.getBoundingClientRect()).filter(cell => cell.right <= box.right + 1);
  return [all.filter(cell => Math.abs(cell.top - all[0].top) < 2).length, all.filter(cell => cell.bottom <= box.bottom + 1).length, Math.round(all[0].width)];
});
const rows = async block => (await shape(block)).slice(0, 2);
const board = (app, blocks) => { app.desk.specialists.update('app', { board: blocks }); app.store.emit('change', { kind: 'specialist', id: 'app' }); };
const block = (type, size, view = '') => ({ id: type, type, size, view, look: 'glass', colour: 'grey' });

test('four tabs with counts, two whole rows of pictures, and the tab is remembered', run(async (app, browser) => {
  fill(app); app.work(); app.now();
  const { page, block: gallery, errors } = await open(browser, app), pick = tab => gallery.locator(`[data-gallery=${tab}]`).click();
  await becomes(() => tabs(page), ['Media 10', 'Files 3', 'Links 3', 'Pinned']);
  await becomes(() => pressed(page), 'media');
  await becomes(() => rows(gallery), [3, 6], 'three in a row, two rows whole');
  await becomes(() => drawn(page), true, 'the pictures show');
  await shot(page, 'side-m');

  const big = page.locator('.iv-stage img'), source = () => big.getAttribute('src');
  await gallery.locator('.sh-thumb').nth(1).click(); await becomes(source, /tasks-desktop\.png/);
  await shot(page, 'big-picture');
  await page.locator('.iv-nav.next').click(); await becomes(source, /net-desktop\.png/);
  await page.locator('.iv-nav.prev').click(); await becomes(source, /tasks-desktop\.png/);
  await page.keyboard.press('Escape'); await becomes(() => big.count(), 0);

  await pick('links');
  await becomes(() => gallery.locator('.sh-list b').allInnerTexts(), ['sqlite.org/fts5.html', 'github.com/…/pull/85', 'developer.mozilla.org/…/Intl/Segmenter']);
  assert.equal(await gallery.locator('.sh-list a').nth(1).getAttribute('title'), LINKS[1], 'the whole address is the tooltip');
  await shot(page, 'side-m-links');
  await pick('files');
  const first = gallery.locator('.sh-list li').first();
  await becomes(() => first.innerText(), /search-plan\.md\s+App Agent\s+· \w+ \d+ \d+:\d+/);
  await shot(page, 'side-m-files');
  assert.ok((await first.locator('.pin-open').boundingBox()).height >= 44, 'a row is easy to hit');
  await first.locator('.pin-open').click({ position: { x: 90, y: 40 } });
  await page.locator('.fw').getByText('search-plan.md').first().waitFor({ timeout: 15000 });

  await page.reload(); await becomes(() => pressed(page), 'files', 'the tab is remembered');
  await page.locator('[data-block-open=gallery]').click();
  await page.locator('#side-page[data-side-page=gallery] [data-gallery=media]').click();
  await becomes(() => page.locator('.b-gal-page .sh-cell').count(), 10);
  await shot(page, 'side-open');
  assert.deepEqual(errors, []);
}));

test('small is one row, large is tall, and a wider side puts more pictures in a row', run(async (app, browser) => {
  fill(app); app.work(); app.now();
  board(app, [block('gallery', 's'), block('files', 's', 'names'), block('about', 'm', 'short')]);
  const { page, block: gallery } = await open(browser, app);
  await gallery.locator('.sh-cell').first().waitFor();
  await becomes(() => rows(gallery), [2, 2], 'one row of the newest');
  await becomes(() => page.locator('.b-gal-tabs').count(), 0);
  await shot(page, 'side-s');
  await gallery.locator('.sh-thumb').first().click();
  await becomes(() => page.locator('.iv-stage img').getAttribute('src'), /rail-desktop/);
  await page.keyboard.press('Escape');

  board(app, [block('now', 'm', 'line'), block('gallery', 'l'), block('about', 'm', 'short')]);
  await page.locator('.b.l.t-gallery').waitFor();
  await becomes(() => rows(gallery), [3, 10]);
  await shot(page, 'side-l');

  board(app, null);
  const { page: wide, block: other } = await open(browser, app, { side: 560, width: 1920, height: 1080 });
  await becomes(async () => (await shape(other))[0] >= 5, true);
  await shot(wide, 'side-wide');
  const [inRow, whole, size] = await shape(other);
  assert.ok(size <= 110 && whole === Math.min(10, inRow * 2), `${size} px, ${whole} whole`);
}));

test('a pin lands in the Gallery, opens big from there, and without the Gallery on the board it says where it is', run(async (app, browser) => {
  fill(app);
  const { page, block: gallery } = await open(browser, app), said = words => page.getByText(words).first().waitFor({ timeout: 15000 });
  for (const at of [0, 1]) {
    const cell = gallery.locator('.sh-cell').nth(at);
    await cell.hover(); await cell.locator('.cpin').click();
    await becomes(async () => (await tabs(page))[3], `Pinned ${at + 1}`);
  }
  assert.equal(await page.getByText('Pinned. ').count(), 0, 'it is seen landing, so nothing is said');
  await gallery.locator('[data-gallery=pinned]').click();
  await becomes(() => gallery.locator('.pin-row b').allInnerTexts(), ['tasks-desktop.png', 'rail-desktop.png']);
  await shot(page, 'side-m-pinned');
  const source = () => page.locator('.iv-stage img').getAttribute('src');
  await gallery.locator('.pin-open').first().click(); await becomes(source, /tasks-desktop/);
  await page.locator('.iv-nav.next').click(); await becomes(source, /rail-desktop/);
  await page.keyboard.press('Escape');

  const pinLink = async part => { await page.locator(`#feed a[href*="${part}"]`).first().hover(); await page.locator('.pin-float').click(); };
  await page.locator('[data-block-open=files]').click();
  await page.locator('#side-page[data-side-page=files]').waitFor();
  await pinLink('fts5'); await said('Pinned. Find it in the Gallery on the right side.');
  await page.locator('[data-side-back]').click();
  board(app, [block('now', 'm', 'line')]); await becomes(() => gallery.count(), 0);
  await pinLink('pull/85'); await said('Pinned. The Gallery is not on your board. You can add it on the right side.');
  await shot(page, 'pin-without-gallery');
}));

test('while the agent works the links are read only when there is a new message', run(async (app, browser) => {
  fill(app); app.work(); app.now();
  const { page, reads } = await open(browser, app), asked = () => reads.filter(at => at.endsWith('/links')).length;
  await becomes(async () => (await tabs(page))[2], 'Links 3');
  // The report of the finished handoff comes some seconds after the start. Between two steps it would fold the first ones away.
  await becomes(() => app.store.events('run-app').some(event => event.kind === 'task-report'), true, 'the report is in the chat');
  await page.waitForTimeout(1500);
  reads.length = 0;
  for (const word of ['one', 'two', 'three']) {
    app.step('app', 0, 'Bash', { command: `echo ${word}`, description: `Looks at part ${word}` }, { out: word });
    await page.locator('#feed').getByText(`Looks at part ${word}`).first().waitFor({ timeout: 15000, state: 'attached' });
  }
  await page.waitForTimeout(1000);
  assert.equal(asked(), 0);
  app.event('app', 0, 'agent-text', { text: 'One more: https://www.sqlite.org/lang.html' });
  await becomes(async () => (await tabs(page))[2], 'Links 4');
  await page.waitForTimeout(1000);
  assert.ok(asked() <= 1, `${asked()} reads`);
}));

test('Rex Agent, a clone and a new agent have it too', run(async (app, browser) => {
  const { store } = app, chat = { role: 'coordinator', main: true, title: 'Rex Agent', provider: 'claude', state: 'finished', taskIds: [] };
  store.put('run', 'run-main', { id: 'run-main', computer: thisComputer(), createdAt: ago(50), ...chat });
  store.put('run', 'run-copy', { ...store.get('run', 'run-app'), id: 'run-copy', specialistId: 'copy' });
  store.put('specialist', 'copy', { ...store.get('specialist', 'app'), id: 'copy', slug: 'copy', runId: 'run-copy', shadowOf: 'app', shadowTask: 'copy-task' });
  store.put('task', 'copy-task', { id: 'copy-task', title: 'Search finds every note', status: 'in_progress', source: 'local', active: true, createdAt: ago(50) });
  fill(app, 'main', PICTURES.slice(0, 2)); fill(app, 'copy', PICTURES.slice(0, 4));
  for (const [id, count] of [['run-main', 'Media 2'], ['run-copy', 'Media 4']]) {
    const { page, context } = await open(browser, app, { chat: id });
    await becomes(async () => (await tabs(page))[0], count, id);
    await shot(page, id); await context.close();
  }
  const { page, block: gallery } = await open(browser, app, { chat: 'run-new' });
  for (const [tab, words] of [['files', 'No files yet.'], ['links', 'No links yet.'], ['pinned', /^Nothing pinned yet/], ['media', /^No pictures or videos yet/]]) {
    await gallery.locator(`[data-gallery=${tab}]`).click(); await becomes(() => gallery.locator('.b-gal-in').innerText(), words);
  }
  await shot(page, 'nothing-yet');
}));

test('it fits in every language, look and text size, also with a hundred of each', { timeout: 600000 }, run(async (app, browser) => {
  app.store.put('specialist', 'app', { ...app.store.get('specialist', 'app'), name: 'Notes_Search_And_List_Agent' });
  fill(app); app.work();
  const more = Array.from({ length: 120 }, (_, at) => at), parts = '.b-gal, .b-gal-tabs, .b-gal-tabs button, .b-gal-in, .sh-list, .who-when', cut = [];
  app.event('app', 2, 'agent-text', { text: more.map(at => `https://notes.example/page/${at}`).join(' ') });
  for (const at of more) app.store.put('artifact', `more-${at}`, { id: `more-${at}`, runId: 'run-app', file: `result-${at}.txt`, type: 'text/plain', title: 'x', createdAt: ago(60 + at) });
  for (const at of more.slice(0, 12)) app.desk.pins.add({ chat: 'agent:app', kind: 'link', url: `https://notes.example/page/${at}` });
  const views = { en: {}, light: { look: 'light' }, lacquer: { skin: 'lacquer' }, km: { lang: 'km' }, ko: { lang: 'ko' }, large: { size: 'large' }, small: { width: 1024, height: 640 } };
  for (const [name, view] of Object.entries(views)) for (const tab of ['media', 'files', 'pinned']) {
    const { page, block: gallery, context } = await open(browser, app, view);
    await gallery.locator(`[data-gallery=${tab}]`).click(); await becomes(() => pressed(page), tab);
    await gallery.locator('.sh-cell, .sh-list li').first().waitFor();
    const wide = await gallery.locator(parts).evaluateAll(list => list.filter(node => node.scrollWidth > node.clientWidth + 1)
      .map(node => `${node.className || node.dataset.gallery} ${node.scrollWidth - node.clientWidth}`));
    if (wide.length) cut.push(`${name} ${tab}: ${wide.join(', ')}`);
    await shot(page, `fits-${name}-${tab}`); await context.close();
  }
  assert.deepEqual(cut, []);
}));

/** Small pictures that hold far more than their place can show: "120x90 holds 1600x900". */
const tooBig = page => page.locator('.sh-thumb img, .att-thumb img, .attach .thumb, .pin-thumb, .sg-thumb').evaluateAll(list => list.filter(image => image.naturalWidth > 1).flatMap(image => {
  const { width, height } = image.getBoundingClientRect(), sharp = Math.max(1, devicePixelRatio) * 1.5;
  const most = Math.max(width, height * 16 / 9) * sharp + 32;
  return width && image.naturalWidth > most && image.naturalHeight > height * sharp ? [`${Math.round(width)}x${Math.round(height)} holds ${image.naturalWidth}x${image.naturalHeight}`] : [];
}));
// It reports and holds nothing back ("todo"): a full file in a small place costs the whole window its speed (12-31: a third of it).
test('a small picture never holds the full file, and a film stands still until the mouse is on it', { todo: 'only reports' }, run(async (app, browser) => {
  fill(app); app.work(); app.now();
  // A moving picture of two frames, red and blue.
  const film = Buffer.from('R0lGODlhQAAwAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAQAAwAAAIWgABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTql'
    + 'zJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtGnRgAAh+QQBCgABACwAAAAAQAAwAIEAAP8AAAAAAAAAAAAIWgABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBD'
    + 'ihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtGnRgAA7', 'base64');
  writeFileSync(path.join(app.store.media('artifacts'), 'run-app', 'film.gif'), film);
  app.store.put('artifact', 'film', { id: 'film', runId: 'run-app', file: 'film.gif', type: 'image/gif', title: 'film.gif', createdAt: ago(1) });
  const { page, block: gallery, reads } = await open(browser, app), first = gallery.locator('.sh-thumb').first(), source = () => first.locator('img').getAttribute('src');
  await becomes(() => drawn(page), true, 'the pictures show');
  assert.deepEqual(await tooBig(page), []);
  await becomes(source, /^blob:/, 'a still picture');
  await first.hover(); await becomes(source, /film\.gif$/, 'it plays under the mouse');
  await page.mouse.move(5, 5); await becomes(source, /^blob:/, 'and stands still again');
  const pictures = () => reads.filter(name => name.startsWith('/artifacts/run-app/')).length, before = pictures();
  await gallery.locator('[data-gallery=files]').click(); await gallery.locator('[data-gallery=media]').click();
  await becomes(() => drawn(page), true); assert.equal(pictures(), before, 'each small picture is made once');
}));
