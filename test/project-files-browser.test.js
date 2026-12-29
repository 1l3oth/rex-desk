import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';
import { needsPage, quietRunner, testFolder } from './test-desk.js';

const SHOTS = process.env.SHOTS_DIR || '';
const CODE = '// The six colours a note can have.\nexport const COLORS = {\n  yellow: \'#ffd86b\',\n  green: \'#8fd6a8\',\n  blue: \'#8ec5ff\',\n};\n\nexport const DEFAULT = \'yellow\';\n';

async function desk(name) {
  const { dir, remove } = testFolder(name), shop = path.join(dir, 'notes-app'), other = path.join(dir, 'videos');
  for (const folder of ['docs', 'drafts', 'src/editor', 'src/sync', 'node_modules/x', '.git']) mkdirSync(path.join(shop, folder), { recursive: true });
  mkdirSync(other, { recursive: true });
  for (const [file, text] of Object.entries({ 'README.md': '# Notes App\n\nShort notes in six colours.\n', 'package.json': '{ "name": "notes-app" }\n', '.env': 'KEY=x', 'src/colors.js': CODE, 'src/main.js': 'import "./colors.js";\n', 'src/editor/index.js': '// editor\n', 'src/sync/index.js': '// sync\n', 'docs/how-it-works.md': '# How\n', 'docs/when-two-computers-change-one-note.md': '# When\n' })) writeFileSync(path.join(shop, file), text);
  writeFileSync(path.join(other, 'ideas.md'), '# Ideas\n');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true, repositories: [{ id: 'r1', name: 'Notes App', path: shop }, { id: 'r2', name: 'Videos', path: other }] });
  app.store.put('run', 'agent-chat', { id: 'agent-chat', role: 'specialist', computer: thisComputer(), title: 'Notes App', provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [], repositoryId: 'r1' });
  app.store.put('specialist', 'notes', { id: 'notes', name: 'Notes App', projectSlug: 'notes-app', projectPath: shop, repositoryId: 'r1', purpose: 'Builds the notes app.', runId: 'agent-chat' });
  app.store.event('agent-chat', 'agent-text', { text: 'The colours are ready.' }, true);
  const sent = []; app.desk.resume = async (id, input) => { sent.push(String(input?.prompt ?? input)); app.store.event('agent-chat', 'human-message', { text: String(input?.prompt ?? input) }, true); return { id }; };
  return { app, shop, other, sent, base: `http://127.0.0.1:${app.server.address().port}`, close: async () => { await app.close?.(); await remove?.(); } };
}
async function open(browser, base, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US', serviceWorkers: 'block', ...options });
  await context.addInitScript(phone => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); if (!phone) window.__REX_SHELL = 'windows'; }, Boolean(options.isMobile));
  const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(30000); page.setDefaultNavigationTimeout(90000);
  await page.goto(`${base}/#/run/agent-chat`); await page.waitForFunction(() => document.body.textContent.includes('The colours are ready.'), null, { timeout: 90000 }); await page.waitForTimeout(500);
  return { page, errors, shot: name => SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null };
}
const row = (page, rel) => page.locator(`.fl-row[data-rel="${rel}"]`);
const chips = page => page.locator('.box2 > #attach-chips .attach');
async function drag(page, rel, to, stop) {
  const from = await row(page, rel).boundingBox(); await page.mouse.move(from.x + 60, from.y + 12); await page.mouse.down(); await page.mouse.move(from.x + 80, from.y + 30, { steps: 4 });
  const at = typeof to === 'function' ? await to() : to; await page.mouse.move(at.x, at.y, { steps: 6 });
  assert.ok(await page.locator('.fl-ghost').evaluate((node, [x, y]) => { const box = node.getBoundingClientRect(); return node.parentElement === document.body && Math.abs(box.left - x - 12) < 3 && Math.abs(box.top - y - 8) < 3; }, [at.x, at.y]), 'the chip follows the pointer, also outside the window'); await stop?.(); await page.mouse.up();
}
const middle = page => async () => { const box = await page.locator('#composer .box2').boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };

test('the project list opens from the chat, shows files, and files and folders go in the message as references', { skip: needsPage }, async () => {
  const { app, shop, sent, base, close } = await desk('project-files'), browser = await chromium.launch();
  try {
    const { page, errors, shot } = await open(browser, base);
    await page.locator('.chat-head .head-more').click(); await page.locator('.ch-menu [data-item="project-files"]').click();
    await row(page, 'src').waitFor(); await shot('list');
    assert.deepEqual(await page.locator('.fl-row').evaluateAll(list => list.map(item => item.dataset.rel)), ['docs', 'drafts', 'src', 'package.json', 'README.md']);
    assert.match(await page.locator('.fl-project').textContent(), /Notes App/);
    const fw = await page.locator('section.fw').boundingBox(), box = await page.locator('#composer .box2').boundingBox();
    assert.ok(fw.y + fw.height <= box.y, 'the first time it opens above the message box');
    await row(page, 'drafts').click(); await page.locator('.fl-note', { hasText: 'This folder is empty' }).waitFor(); await row(page, 'drafts').click();
    await row(page, 'src').click(); await row(page, 'src/colors.js').click(); await page.locator('.fw .CodeMirror-line').first().waitFor();
    assert.equal(await page.locator('.fw-path').textContent(), 'src/colors.js');

    assert.ok(await page.locator('.fw-bar').evaluate(bar => [...bar.querySelectorAll('button, summary')].filter(node => node.offsetWidth && !node.closest('.fw-menu')).every(node => node.getBoundingClientRect().right <= bar.getBoundingClientRect().right + 1)), 'every button of the file is in sight beside the list');
    assert.ok(await page.locator('.fw-bar').evaluate(bar => bar.offsetHeight < 60), 'the buttons stand on one row beside the list');
    await drag(page, 'src/colors.js', middle(page), () => shot('drag'));
    await chips(page).first().waitFor(); assert.equal(await page.locator('.fw-tab').count(), 1);
    await drag(page, 'src/editor', middle(page)); assert.equal(await chips(page).count(), 2); assert.equal(await row(page, 'src/editor/index.js').count(), 0, 'a dragged folder stays closed');
    await drag(page, 'src/main.js', { x: 900, y: 300 }); assert.equal(await chips(page).count(), 2, 'dropped elsewhere: nothing');
    await row(page, 'src/main.js').hover(); await row(page, 'src/main.js').locator('.fl-add').click(); assert.equal(await chips(page).count(), 3);
    await row(page, 'src/main.js').locator('.fl-add').click(); assert.equal(await chips(page).count(), 2, 'the tick takes it out');
    await page.locator('#file-input').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
    await page.waitForFunction(() => document.querySelectorAll('.box2 > #attach-chips .attach').length === 3 && !document.querySelector('#attach-chips .sp')); await shot('references');

    await page.locator('.fw .CodeMirror-line').first().click(); await page.keyboard.press('Home'); await page.keyboard.type('//');
    await page.locator('.ref-warn', { hasText: 'Not saved' }).waitFor(); await page.locator('.ref-save').click(); await page.locator('.ref-warn').waitFor({ state: 'detached' });

    await page.reload(); await chips(page).nth(1).waitFor();
    assert.equal(await chips(page).count(), 2, 'references stay with the unsent message');
    await page.locator('#draft').fill('Use these.'); await page.locator('[data-action=send]').click();
    await page.locator('.att-card').nth(1).waitFor(); await shot('sent');
    assert.equal(sent.length, 1); assert.match(sent[0], /^Use these\.\n\nAttached files \(read them from these paths\):\n- /);
    assert.deepEqual(sent[0].split('\n').filter(line => line.startsWith('- ')), [`- ${path.join(shop, 'src', 'colors.js')}`, `- ${path.join(shop, 'src', 'editor')}/`]);
    assert.equal(await chips(page).count(), 0); assert.match(await page.locator('.att-card').nth(1).textContent(), /editorFolder/);
    await page.locator('.att-card').nth(1).click(); await row(page, 'src/editor/index.js').waitFor();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await close(app); }
});

test('same names, another project, a file that is gone, keys, a small window and closing', { skip: needsPage }, async () => {
  const { app, shop, sent, base, close } = await desk('project-files-more'), browser = await chromium.launch();
  try {
    const { page, errors, shot } = await open(browser, base);
    await page.locator('[data-action=plus]').click(); await page.locator('#menu button', { hasText: 'Attach from the project' }).click();
    await row(page, 'src').click(); await row(page, 'src/editor').click(); await row(page, 'src/sync').click();
    for (const rel of ['src/editor/index.js', 'src/sync/index.js']) { await row(page, rel).hover(); await row(page, rel).locator('.fl-add').click(); }
    assert.deepEqual(await page.locator('.ref-tag').allTextContents(), ['src/editor', 'src/sync']);
    await page.locator('.fl-project').click(); await page.locator('.fl-menu [role=option]', { hasText: 'Videos' }).click();
    await row(page, 'ideas.md').hover(); await row(page, 'ideas.md').locator('.fl-add').click(); assert.match(await chips(page).nth(2).textContent(), /ideas\.mdin project Videos/);
    await page.locator('.fl-project').click(); await page.locator('.fl-menu [role=option]', { hasText: 'Notes App' }).click();

    rmSync(path.join(shop, 'src/sync/index.js')); await page.locator('#draft').fill('Look'); await page.locator('[data-action=send]').click();
    await page.locator('.ref-gone').waitFor(); assert.equal(await page.locator('.attach.bad').count(), 1); assert.equal(sent.length, 0, 'not sent with a file that is gone'); assert.equal(await page.locator('#draft').inputValue(), 'Look'); await shot('gone');
    await page.locator('.attach.bad [aria-label^=Remove]').click();

    const LONG = 'docs/when-two-computers-change-one-note.md';
    await row(page, 'docs').click(); await row(page, LONG).waitFor();
    const name = await row(page, LONG).locator('.fl-name').evaluate(node => ({ text: node.textContent, lines: Math.round(node.clientHeight / parseFloat(getComputedStyle(node).lineHeight)), cut: node.scrollHeight > node.clientHeight + 1 }));

    assert.deepEqual(name, { text: 'when-two-computers-change-one-note.md', lines: 2, cut: false }, 'a long name stands whole on two lines'); assert.match(await row(page, LONG).getAttribute('title'), /when-two-computers-change-one-note\.md/);
    await row(page, LONG).click(); await page.locator('.fw-tab.on').waitFor(); await shot('long-name');
    const tab = await page.locator('.fw-tab.on .fw-tab-text').evaluate(node => ({ text: node.textContent, end: getComputedStyle(node).textOverflow, cut: node.scrollWidth > node.clientWidth, title: node.parentElement.title }));
    assert.ok(await page.locator('.fw-bar').evaluate(bar => bar.offsetHeight < 60), 'one row for a Markdown file too'); assert.equal(tab.text, 'when-two-computers-change-one-note.md'); assert.equal(tab.end, 'ellipsis'); assert.ok(tab.cut); assert.match(tab.title, /when-two-computers-change-one-note\.md$/);
    await page.locator('.fw-tab.on .fw-tab-x').click(); await row(page, 'docs').click();

    await row(page, 'docs').focus(); await page.keyboard.press('ArrowRight'); await row(page, 'docs/how-it-works.md').waitFor(); await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => document.activeElement.dataset.rel === 'docs/how-it-works.md');
    await page.keyboard.press('Enter'); await page.locator('.fw-tab.on').waitFor(); await page.keyboard.press('+'); assert.equal(await chips(page).count(), 3);

    const edge = await page.locator('.fw-rs-e').boundingBox(); await page.mouse.move(edge.x + 1, edge.y + 100); await page.mouse.down(); await page.mouse.move(edge.x - 700, edge.y + 100, { steps: 6 }); await page.mouse.up();
    await page.locator('.fw.narrow').waitFor(); assert.equal(await page.locator('.fw-wins .fw-ic').count(), 5); assert.ok(await page.locator('.fw-wins .fw-ic').last().isVisible());
    if (!await page.locator('.fl').count()) await page.locator('.fl-toggle').click(); await shot('narrow');
    await row(page, 'README.md').click(); await page.locator('.fl').waitFor({ state: 'detached' }); await shot('narrow-file');
    assert.ok(await page.locator('.fw-tab.on').evaluate(tab => { const box = tab.getBoundingClientRect(), bar = tab.parentElement.getBoundingClientRect(); return box.left >= bar.left - 1 && box.left + 60 < bar.right; }), 'the open tab is in sight');
    while (await page.locator('.fw-tab-x').count()) await page.locator('.fw-tab-x').first().click();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await close(app); }
});

test('on a phone the list fills the screen, + adds, and a bar leads back to the chat', { skip: needsPage }, async () => {
  const { app, base, close } = await desk('project-files-phone'), browser = await chromium.launch();
  try {
    const { page, errors, shot } = await open(browser, base, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.locator('.chat-head .head-more').tap(); await page.locator('.ch-menu [data-item="project-files"]').tap();
    await row(page, 'src').locator('.fl-add').tap(); await row(page, 'README.md').locator('.fl-add').tap();
    assert.match(await page.locator('.fl-back').textContent(), /2 in your message/); assert.ok(await page.locator('#toast').evaluate(node => Number(getComputedStyle(node).zIndex) > 55)); await shot('phone-list');
    assert.ok((await row(page, 'src').boundingBox()).height >= 44);
    await row(page, 'README.md').tap(); await page.locator('.fw-md').waitFor(); await shot('phone-file');
    await page.locator('.fl-back button').tap(); await chips(page).nth(1).waitFor(); assert.ok(await chips(page).first().isVisible()); assert.equal(await page.locator('#toast.on').count(), 0, 'no note over the references'); await shot('phone-chat');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await close(app); }
});

test('for an agent on another computer a file goes along as a copy and a folder is refused; a room keeps its own references', { skip: needsPage }, async () => {
  const { app, base, close } = await desk('project-files-away'), browser = await chromium.launch();
  try {
    app.store.put('room', 'team', { id: 'team', name: 'Notes team', members: ['notes'], createdAt: new Date().toISOString(), seq: 1 });
    const { page, errors } = await open(browser, base);
    await page.goto(`${base}/#/room/team`); await page.locator('[data-action=plus]').click(); await page.locator('#menu button', { hasText: 'Attach from the project' }).click();
    await drag(page, 'src', middle(page)); await chips(page).first().waitFor(); assert.equal(await chips(page).count(), 1);

    await page.route('**/api/state*', async route => {
      const headers = { ...route.request().headers() }; delete headers['if-none-match'];
      const response = await route.fetch({ headers }), state = await response.json();
      await route.fulfill({ response, json: { ...state, specialists: state.specialists?.map(agent => ({ ...agent, remote: true, device: 'Laptop' })) } });
    });
    await page.goto(`${base}/#/run/agent-chat`); await page.reload(); await page.locator('#composer .box2').waitFor();
    if (!await page.locator('.fl').count()) { await page.locator('.chat-head .head-more').click(); await page.locator('.ch-menu [data-item="project-files"]').click(); }
    await row(page, 'src').waitFor(); assert.equal(await chips(page).count(), 0, 'the room keeps its own references');
    await drag(page, 'src', middle(page)); await page.locator('#toast', { hasText: 'a folder cannot be added' }).waitFor(); assert.equal(await chips(page).count(), 0);
    await drag(page, 'README.md', middle(page)); await chips(page).first().waitFor();
    assert.equal(await page.locator('.box2 > #attach-chips .ref-tag').count(), 0); assert.match(await chips(page).first().textContent(), /README\.md/);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await close(app); }
});

test('a folder outside the projects goes in as its path: in the chat, a room and the small chat window, not on a phone or another computer', { skip: needsPage }, async () => {
  const { app, sent, base, close } = await desk('attach-folder'), browser = await chromium.launch(), PICKED = 'D:\\Trips\\Angkor photos';
  const plus = page => page.locator('[data-action=plus]').click(), entry = page => page.locator('#menu button', { hasText: 'Attach a folder' });
  try {
    app.store.put('room', 'team', { id: 'team', name: 'Notes team', members: ['notes'], createdAt: new Date().toISOString(), seq: 1 });
    const { page, errors, shot } = await open(browser, base); let picked = PICKED, asked = 0;
    await page.route('**/api/files/pick-folder', route => { asked++; return route.fulfill({ json: { path: picked } }); });
    const attach = async () => { await plus(page); await entry(page).click(); };
    await plus(page); await entry(page).waitFor(); await shot('folder-menu'); await entry(page).click(); await chips(page).first().waitFor();
    assert.match(await chips(page).first().textContent(), /^Angkor photos/); assert.equal(await chips(page).first().getAttribute('title'), PICKED); await shot('folder-chip');
    picked = ''; await attach(); while (asked < 2) await page.waitForTimeout(50); await page.waitForTimeout(200); assert.equal(await chips(page).count(), 1, 'closing the folder window adds nothing');
    await page.locator('#draft').fill('Look here.'); await page.locator('[data-action=send]').click(); await page.locator('.att-card').first().waitFor();
    assert.deepEqual(sent[0].split('\n').filter(line => line.startsWith('- ')), [`- ${PICKED}/`]); assert.equal(await chips(page).count(), 0);

    picked = PICKED;
    for (const place of ['/#/room/team', '/?embed=1&detached=1#/chat/agent-chat']) {
      await page.goto(base + place); await page.reload(); await page.locator('#composer .box2').waitFor(); await attach(); await chips(page).first().waitFor();
      assert.equal(await chips(page).first().getAttribute('title'), PICKED, place); await page.locator('.box2 > #attach-chips [aria-label^=Remove]').click();
    }
    assert.deepEqual(errors, []);

    await page.route('**/api/state*', async route => { const headers = { ...route.request().headers() }; delete headers['if-none-match']; const response = await route.fetch({ headers }); await route.fulfill({ response, json: { ...await response.json(), elsewhere: true } }); });
    await page.goto(`${base}/#/run/agent-chat`); await page.reload(); await page.locator('#composer .box2').waitFor(); await plus(page);
    await page.locator('#menu button', { hasText: 'Attach from the project' }).waitFor(); assert.equal(await entry(page).count(), 0, 'not in a window of another computer');

    const small = await open(browser, base, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await small.page.locator('[data-action=plus]').tap(); await small.page.locator('#menu button', { hasText: 'Attach from the project' }).waitFor(); assert.equal(await entry(small.page).count(), 0, 'not on a phone');
  } finally { await browser.close(); await close(app); }
});

test('words typed right after Send are kept on a slow line, a file that is gone puts everything back, and no answer sends it as it is', { skip: needsPage }, async () => {
  const { shop, sent, base, close } = await desk('project-files-slow'), browser = await chromium.launch();
  try {
    const { page, errors } = await open(browser, base); let answer = 'late';
    await page.route('**/api/files/there', async route => { if (answer === 'none') return; await new Promise(done => setTimeout(done, 1500)); await route.continue().catch(() => {}); });
    await page.locator('.chat-head .head-more').click(); await page.locator('.ch-menu [data-item="project-files"]').click(); await row(page, 'src').click(); await row(page, 'src/main.js').waitFor();
    const put = async rel => { await row(page, rel).hover(); await row(page, rel).locator('.fl-add').click(); }, draft = page.locator('#draft');
    const send = async (words, next) => { await draft.fill(words); await draft.press('Enter'); await draft.pressSequentially(next); };

    await put('README.md'); await send('First', 'and then'); assert.equal(await draft.inputValue(), 'and then', 'the box was empty at once');
    while (!sent.length) await page.waitForTimeout(50);
    assert.match(sent[0], /^First\n/); assert.match(sent[0], /README\.md/); assert.equal(await draft.inputValue(), 'and then'); assert.equal(await chips(page).count(), 0);

    await put('src/main.js'); await put('README.md'); rmSync(path.join(shop, 'src/main.js')); await send('Second', 'more'); await put('package.json');
    await page.locator('.ref-gone').waitFor(); assert.equal(await draft.inputValue(), 'Second\nmore'); assert.equal(sent.length, 1);
    assert.deepEqual(await chips(page).evaluateAll(list => list.map(item => item.title.split(/[\\/]/).pop())), ['main.js', 'README.md', 'package.json']);
    await page.locator('.attach.bad [aria-label^=Remove]').click();

    answer = 'none'; await draft.press('Enter'); await page.waitForTimeout(300); const from = Date.now();
    while (sent.length < 2 && Date.now() - from < 20000) await page.waitForTimeout(100);
    assert.equal(sent.length, 2, 'a line that never answers holds nothing back'); assert.match(sent[1], /^Second\nmore\n/); assert.equal(await draft.inputValue(), '');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await close(); }
});

test('from the popped-out window: a file of dist goes in and out with the message, and an agent on another computer gets a copy', { skip: needsPage }, async () => {
  const { shop, sent, base, close } = await desk('project-files-popped'), browser = await chromium.launch(), made = path.join(shop, 'dist', 'out.txt');
  mkdirSync(path.dirname(made)); writeFileSync(made, 'built\n'); writeFileSync(path.join(shop, 'prod.env'), 'KEY=x');
  try {
    const { page, errors } = await open(browser, base), alone = await page.context().newPage(); alone.setDefaultTimeout(30000);
    const show = async file => { await alone.goto('about:blank'); await alone.goto(base + '/files#' + encodeURIComponent(JSON.stringify({ paths: [file], active: file })), { timeout: 90000 }); await alone.locator('.fw-tab.on').waitFor(); };
    await show(made); await alone.locator('.fl-put').click(); await alone.locator('#toast', { hasText: 'out.txt is in your message.' }).waitFor(); if (SHOTS) { await alone.waitForTimeout(400); await alone.screenshot({ path: path.join(SHOTS, 'popped-note.png') }); } await chips(page).first().waitFor();
    await page.bringToFront(); await page.locator('#draft').fill('Read it.'); await page.locator('[data-action=send]').click(); await page.locator('.att-card').first().waitFor();
    assert.equal(await page.locator('.ref-gone').count(), 0); assert.ok(sent[0].includes(made));

    await page.route('**/api/state*', async route => { const headers = { ...route.request().headers() }; delete headers['if-none-match']; const response = await route.fetch({ headers }), state = await response.json(); await route.fulfill({ response, json: { ...state, specialists: state.specialists?.map(agent => ({ ...agent, remote: true, device: 'Laptop' })) } }); });
    await page.reload(); await page.locator('#composer .box2').waitFor(); await page.waitForTimeout(1000);
    await alone.bringToFront(); await alone.locator('.fl-put').click(); await chips(page).first().waitFor();
    assert.equal(await page.evaluate(() => sessionStorage.getItem('rex-refs') || '{}'), '{}', 'a copy, not a path that computer does not have'); assert.match(await chips(page).first().textContent(), /out\.txt/);

    await show(path.join(shop, 'prod.env')); await alone.waitForTimeout(1500); assert.equal(await alone.locator('.fl-put').count(), 0, 'no way in for a key file');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await close(); }
});

test('a message comes back to its box when the send fails, the page loads again, or its chat was left and opened again', { skip: needsPage }, async () => {
  const { app, shop, sent, base, close } = await desk('project-files-back'), browser = await chromium.launch();
  try {
    app.store.put('run', 'other-chat', { ...app.store.get('run', 'agent-chat'), id: 'other-chat', title: 'Videos', repositoryId: 'r2' }); app.store.event('other-chat', 'agent-text', { text: 'The second chat.' }, true);
    const { page, errors } = await open(browser, base), draft = page.locator('#draft'); let wait = 0, fail = true;
    const names = () => chips(page).evaluateAll(list => list.map(item => item.title.split(/[\\/]/).pop())), box = async (words, files) => { await page.waitForFunction(value => document.querySelector('#draft')?.value === value, words); assert.deepEqual(await names(), files); };
    await page.route('**/api/files/there', async route => { await new Promise(done => setTimeout(done, wait)); await route.continue().catch(() => {}); });
    await page.route('**/api/runs/*/resume', async route => { if (!fail) return route.continue(); await new Promise(done => setTimeout(done, 1500)); await route.abort(); });
    await page.locator('.chat-head .head-more').click(); await page.locator('.ch-menu [data-item="project-files"]').click(); await row(page, 'README.md').waitFor();
    await row(page, 'README.md').hover(); await row(page, 'README.md').locator('.fl-add').click();

    await draft.fill('First'); await draft.press('Enter'); await draft.pressSequentially('more'); assert.equal(await draft.inputValue(), 'more');
    await box('First\nmore', ['README.md']); assert.equal(sent.length, 0);

    wait = 3000; await draft.press('Enter'); await page.waitForFunction(() => !document.querySelector('#draft').value); await draft.pressSequentially('and'); await page.reload(); await box('First\nmore\nand', ['README.md']); assert.equal(sent.length, 0);

    rmSync(path.join(shop, 'README.md')); await draft.press('Enter'); await page.waitForFunction(() => !document.querySelector('#draft').value);
    const go = (id, words) => page.evaluate(hash => { location.hash = hash; }, `#/run/${id}`).then(() => page.locator('#feed', { hasText: words }).waitFor());
    await go('other-chat', 'The second chat.'); await go('agent-chat', 'The colours are ready.'); await page.locator('.ref-gone').waitFor(); await box('First\nmore\nand', ['README.md']);

    await page.locator('.attach.bad [aria-label^=Remove]').click(); fail = false;
    // A page that loads again before the answer is there cannot know that the message arrived: its words stay in the box.
    const answered = page.waitForResponse('**/api/runs/*/resume'); await draft.press('Enter'); await answered; await page.waitForTimeout(300);
    assert.equal(sent[0], 'First\nmore\nand'); await page.reload(); await page.locator('#composer .box2').waitFor(); await page.waitForTimeout(500); assert.equal(await draft.inputValue(), '', 'a sent message does not come back'); assert.equal(await chips(page).count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await close(); }
});

test('a file with Windows line ends opens unchanged, closes without a question and keeps its line ends', { skip: needsPage }, async () => {
  const { shop, base, close } = await desk('project-files-lines'), browser = await chromium.launch(), file = path.join(shop, 'src/colors.js');
  try {
    writeFileSync(file, CODE.replaceAll('\n', '\r\n'));
    const { page, errors } = await open(browser, base);
    const look = async () => {
      await row(page, 'src/colors.js').click();
      await page.locator('.fw .CodeMirror-line').first().waitFor();
    };
    await page.locator('.chat-head .head-more').click();
    await page.locator('.ch-menu [data-item="project-files"]').click();
    await row(page, 'src').click();
    await look();
    await page.locator('.fw-bar button', { hasText: 'Saved' }).waitFor();
    assert.equal(await page.locator('.fw-dot').count(), 0, 'nobody changed it');
    await page.locator('.fw-tab-x').click();
    await page.locator('.fw-tab').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.confirm').count(), 0, 'and nobody is asked to save it');

    await look();
    await page.locator('.fw .CodeMirror-line').first().click();
    await page.keyboard.press('Home');
    await page.keyboard.type('//');
    await page.locator('.fw-dot').waitFor();
    await page.keyboard.press('Control+S');
    await page.locator('.fw-dot').waitFor({ state: 'detached' });
    assert.equal(readFileSync(file, 'utf8'), `//${CODE}`.replaceAll('\n', '\r\n'));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await close(); }
});
