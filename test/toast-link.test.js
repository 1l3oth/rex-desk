import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { toastLink, toastXml } from '../src/notify.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (check, what) => { for (let attempt = 0; attempt < 400; attempt++) { if (await check()) return; await sleep(25); } throw new Error(`timed out waiting for ${what}`); };

test('a notification names the screen it opens, and only a safe link', () => {
  assert.equal(toastLink({ type: 'task', id: "local:ab'c(1)" }, 'rexdesk'), 'rexdesk://open/task/local%3Aab%27c%281%29');
  assert.equal(toastLink({ type: 'tasks', id: '' }, 'rexdesk'), 'rexdesk://open/tasks');
  assert.equal(toastLink({ type: 'inbox', id: '' }, 'rexdesk'), 'rexdesk://open/inbox');
  assert.equal(toastLink(null, 'rexdesk'), 'rexdesk://open', 'a click always at least brings the window forward');
  assert.equal(toastLink({ type: 'settings', id: 'x' }, 'rexdesk'), 'rexdesk://open');
  assert.equal(toastLink({ type: 'tasks' }, ''), '', 'no link where no app can take it');
  assert.equal(toastLink({ type: 'tasks' }, 'bad scheme"'), '');
});

test('what somebody wrote stays text in a notification, and a click opens the link', () => {
  const xml = toastXml('Ann & <b>\u0007 "Bo"', "it's\n</text><image/>", { link: "rexdesk://open/task/a'b" });
  assert.equal(xml, "<toast activationType='protocol' launch='rexdesk://open/task/a&apos;b'><visual><binding template='ToastGeneric'><text>Ann &amp; &lt;b&gt; &quot;Bo&quot;</text>"
    + "<text>it&apos;s &lt;/text&gt;&lt;image/&gt;</text></binding></visual><audio src='ms-winsoundevent:Notification.Default'/></toast>");
  assert.match(toastXml('កិច្ចការ 😀', '', { sound: '' }), /^<toast><visual>.*<text>កិច្ចការ 😀<\/text><text><\/text>.*<audio silent='true'\/><\/toast>$/);
  assert.match(toastXml('', '', { sound: "x'/><a" }), /<audio silent='true'\/>/, 'only sounds of the list');
});

test('the installer carries the link', () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const hooks = read('desktop/src-tauri/windows/hooks.nsh');
  assert.match(hooks, /Software\\Classes\\rexdesk\\shell\\open\\command" "" '"\$INSTDIR\\\$\{MAINBINARYNAME\}\.exe" "%1"'/);
  assert.match(hooks, /NSIS_HOOK_POSTUNINSTALL[\s\S]*DeleteRegKey HKCU "Software\\Classes\\rexdesk"/);
  assert.match(read('desktop/src-tauri/src/main.rs'), /command\.env\("REX_DESK_LINKS", link::SCHEME\)/);
  assert.match(read('desktop/src-tauri/src/link.rs'), /pub const SCHEME: &str = "rexdesk";/);
  assert.match(read('src/server.js'), /'REX_DESK_LINKS'/, 'a server that restarts itself keeps it');
});

test('one report opens its task, a grouped note opens Tasks (the Work page is gone) and a question opens Needs you, on the real page', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-toast-link-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); mkdirSync(process.env.REX_DESK_MEMORY);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const desk = app.desk, shown = [];
  desk.store.saveConfig({ ...desk.store.publicConfig(), tourDismissed: true });
  Object.assign(desk.notifier, { show: (title, body, options) => shown.push({ title, target: options.target }), enabled: () => true, focused: () => false, minGapMs: 0 });
  desk.reports.start(); desk.notifier.start();
  let browser;
  try {
    const task = await desk.localTasks.create({ title: 'Fix the coupon' });
    const note = (id, taskId) => ({ state: 'done', title: id, agentId: 'main', agent: 'Rex Agent', managerId: '', taskId, teamId: id, runId: '', line: 'It finished.' });
    desk.reports.add(note('one', task.id)); desk.reports.flush();
    desk.reports.add(note('two', task.id)); desk.reports.add(note('three', task.id)); desk.reports.flush();
    desk.store.put('interaction', 'ask-1', { id: 'ask-1', runId: '', kind: 'question', parked: true, state: 'pending', title: 'Before or after tax?', createdAt: new Date().toISOString(), request: { requestedSchema: { properties: {} } } });
    await waitFor(() => shown.length === 3, 'three notifications');
    assert.deepEqual(shown.map(item => item.target), [{ type: 'task', id: task.id }, { type: 'tasks', id: '' }, { type: 'inbox', id: 'ask-1' }]);
    const links = shown.map(item => toastLink(item.target, 'rexdesk'));
    assert.deepEqual(links, [`rexdesk://open/task/${encodeURIComponent(task.id)}`, 'rexdesk://open/tasks', 'rexdesk://open/inbox/ask-1']);
    desk.store.put('interaction', 'ask-2', { id: 'ask-2', runId: '', kind: 'question', parked: true, state: 'pending', title: 'Which coupon code?', createdAt: new Date(Date.now() + 1000).toISOString(), request: { requestedSchema: { properties: {} } } });
    await waitFor(() => desk.store.list('notice').some(item => item.key === 'inbox:ask-2'), 'a notice for the second question');

    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })).newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${app.server.address().port}/#/main`);
    await page.waitForFunction(() => document.querySelector('.chat-shell') && window.__rexOpenLink && window.__rexCtx?.ui.snap, null, { timeout: 20000 });
    const click = link => page.evaluate(([screen, id]) => window.__rexOpenLink(screen, id || ''), link.replace('rexdesk://open/', '').split('/'));
    await click(links[0]);
    await page.waitForSelector('.page.lt', { timeout: 30000 });
    assert.equal(await page.evaluate(() => decodeURIComponent(location.hash)), `#/task?id=${task.id}`);
    await click(links[1]);
    await page.waitForSelector('.page.tk', { timeout: 30000 });
    await page.evaluate(() => { const back = document.createElement('div'); back.className = 'dialog-back settings'; document.body.append(back); });
    await click(links[2]);
    await page.waitForFunction(() => location.hash === '#/inbox' && !document.querySelector('.dialog-back.settings'), null, { timeout: 30000 });
    await page.locator('.yd-say', { hasText: 'Before or after tax?' }).waitFor({ timeout: 30000 });
    await waitFor(() => desk.store.list('notice').filter(item => item.key === 'inbox:ask-1').every(item => item.read), 'the question to be marked read');
    assert.ok(desk.store.list('notice').filter(item => item.key === 'inbox:ask-2').every(item => !item.read), 'opening one question leaves the other one unread');
    desk.store.put('interaction', 'ask-1', { ...desk.store.get('interaction', 'ask-1'), state: 'answered', answer: { action: 'accept', content: { answer: 'After tax' } } });
    await page.locator('.yd-say', { hasText: 'Which coupon code?' }).waitFor({ timeout: 30000 });
    await click(links[2]);
    await page.waitForFunction(() => document.querySelector('.yd-outcome')?.textContent.includes('After tax'), null, { timeout: 30000 });
    assert.match(await page.textContent('.yd-say h2'), /Before or after tax\?/, 'an answered question still opens, with what became of it');
    await page.context().close();
    const fresh = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
    await fresh.goto(`http://127.0.0.1:${app.server.address().port}/#/work`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await fresh.waitForSelector('.page.tk', { timeout: 20000 });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
