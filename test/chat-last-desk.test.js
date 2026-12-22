import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

// Rex 12-22, a desk that took 6 minutes to open: "it should load the chat". A window that starts while the desk still opens
// shows the messages it already had, under one quiet line, and fills in when the desk answers. Only for the same account.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DEVICES = [
  { name: 'desktop', device: { viewport: { width: 1280, height: 800 } } },
  { name: 'phone', device: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE } },
];
// The page's own line, or the watcher's (public/boot-watch.js) that takes its place: never both.
const LINE = /Cannot reach your computer\. Showing the last desk|Rex Desk is not answering\. Reconnecting/;
const shots = process.env.LAST_DESK_SHOTS || '';

// Stands before the desk. While `held`, only the page files and /api/boot answer, as the real server does while a desk opens.
function gate(target) {
  const state = { held: false, waiting: [] };
  const pass = (request, response) => {
    const upstream = http.request({ host: '127.0.0.1', port: target, method: request.method, path: request.url, headers: request.headers }, reply => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response); });
    upstream.on('error', () => response.destroy()); request.pipe(upstream); response.on('close', () => upstream.destroy());
  };
  const server = http.createServer((request, response) => { if (state.held && request.url.startsWith('/api/') && request.url !== '/api/boot') state.waiting.push([request, response]); else pass(request, response); });
  state.open = () => { state.held = false; for (const [request, response] of state.waiting.splice(0)) if (!response.destroyed) pass(request, response); };
  return new Promise(resolve => { server.listen(0, '127.0.0.1', () => resolve({ state, address: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } })); });
}

function fill(store, word = '') {
  const at = minutes => new Date(Date.now() - minutes * 60000).toISOString(), chat = (id, more) => store.put('run', id, { id, computer: thisComputer(), provider: 'claude', state: 'completed', createdAt: at(200), taskIds: [], ...more });
  store.saveConfig({ ...store.config(), tourDismissed: true });
  chat('main-chat', { role: 'coordinator', main: true, title: 'Rex Agent' }); chat('shop-chat', { title: 'Shop page' }); chat('new-chat', { title: 'Never opened' });
  store.event('main-chat', 'agent-text', { text: 'Morning. Two things need you today.' }, true);
  store.event('new-chat', 'agent-text', { text: 'Nobody read this yet.' }, true);
  store.event('shop-chat', 'human-message', { text: 'Can you check why the checkout button jumps on small screens?' }, true);
  store.event('shop-chat', 'agent-text', { text: `Found it${word}. The price line wraps to two rows under 380 px, so the button moves down when the total loads.` }, true);
  store.event('shop-chat', 'human-message', { text: 'Fix it, but keep the font size.' }, true);
  store.event('shop-chat', 'agent-text', { text: `Done${word}. The price now keeps its place while it loads, and the button stays put. I checked it at 320, 360 and 390 px.` }, true);
  store.put('room', 'team', { id: 'team', name: 'Shop team', members: ['main'], createdAt: at(300), seq: 2 });
  const say = (seq, from, text) => store.put('roommsg', `m${seq}`, { id: `m${seq}`, roomId: 'team', seq, threadId: '', replyTo: '', from, text, to: [], tasks: [], hops: 0, paused: false, at: at(60 - seq) });
  say(1, { type: 'human', id: 'you', label: 'You' }, 'When does the winter sale banner go live?'); say(2, { type: 'agent', id: 'main', label: 'Rex Agent' }, `Friday at 09:00${word}. The banner and the email are both ready.`);
}

async function bench(options, body) {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-last-desk-')), saved = { REX_DESK_MEMORY: process.env.REX_DESK_MEMORY, REX_DATA_DIR: process.env.REX_DATA_DIR };
  process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); process.env.REX_DATA_DIR = path.join(dir, 'data');
  let app, proxy, browser;
  try {
    app = await createApp({ port: 0, requireAccount: false, runnerFactory, ...(options.single ? { dataDirectory: path.join(dir, 'data') } : {}) });
    proxy = await gate(app.server.address().port); browser = await chromium.launch();
    const context = await browser.newContext({ ...options.device, serviceWorkers: 'block', ...(shots ? { colorScheme: 'dark' } : {}) });
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', 'en'); });
    await body({ app, proxy, context });
  } finally {
    await browser?.close(); proxy?.close(); await app?.close?.();
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
  }
}
const says = (page, text, timeout = 30000) => page.locator('#feed-inner, .feed-flow').getByText(text).first().waitFor({ timeout });
const oneLine = async page => { const line = page.locator('.offline:visible'); await line.filter({ hasText: LINE }).first().waitFor({ timeout: 5000 }); assert.equal(await line.count(), 1, 'one quiet line'); };
// What this browser keeps, as text.
const kept = page => page.evaluate(() => new Promise(resolve => { const ask = indexedDB.open('rex-last-desk', 1); ask.onupgradeneeded = () => ask.result.createObjectStore('kept'); ask.onsuccess = () => { const all = ask.result.transaction('kept').objectStore('kept').getAll(); all.onsuccess = () => { ask.result.close(); resolve(JSON.stringify(all.result)); }; }; }));
const until = async (check, what) => { for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise(done => { setTimeout(done, 200); }); } assert.fail(what); };

for (const { name, device } of DEVICES) {
  test(`a window started again while the desk opens shows the chat's and the room's last messages on the ${name}`, { timeout: 300000 }, () => bench({ single: true, device }, async ({ app, proxy, context }) => {
    fill(app.store);
    const shot = async (page, label) => { if (!shots) return; mkdirSync(shots, { recursive: true }); await page.waitForTimeout(800); await page.screenshot({ path: path.join(shots, `${label}-${name}.png`) }); };
    let page = await context.newPage();
    await page.goto(`${proxy.address}/#/room/team`); await says(page, 'Friday at 09:00');
    await page.goto(`${proxy.address}/#/chat/shop-chat`); await says(page, 'the button stays put');
    if (!process.env.LAST_DESK_BEFORE) await until(async () => { const text = await kept(page); return text.includes('the button stays put') && text.includes('Friday at 09:00'); }, 'the chat and the desk are kept'); else await page.waitForTimeout(5000);
    await page.close();

    proxy.state.held = true;
    page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${proxy.address}/`);
    if (process.env.LAST_DESK_BEFORE) { await page.waitForTimeout(12000); await shot(page, 'before-chat'); }
    await says(page, 'the button stays put', 15000); await oneLine(page); assert.equal(await page.locator('.glass-skel').count(), 0, 'no grey shapes');
    await shot(page, 'chat-held');
    await page.evaluate(() => { location.hash = '#/room/team'; }); await says(page, 'Friday at 09:00', 15000);
    await oneLine(page); await shot(page, 'room-held');
    await page.evaluate(() => { location.hash = '#/chat/new-chat'; }); await page.locator('.glass-skel').first().waitFor({ timeout: 15000 });
    await page.evaluate(() => { location.hash = '#/chat/shop-chat'; }); await says(page, 'the button stays put', 15000);
    // Past the first tries of every read (15 and 20 s each): the messages stay.
    await page.waitForTimeout(45000); await says(page, 'the button stays put', 1000);
    assert.ok(!(await page.evaluate(() => document.body.innerText)).includes('This page did not open'));

    app.store.event('shop-chat', 'agent-text', { text: 'New since then: the fix is live.' }, true);
    proxy.state.open(); await says(page, 'New since then: the fix is live.');
    await page.waitForFunction(() => !document.querySelector('.offline'), null, { timeout: 15000 }); await shot(page, 'chat-answered');
    assert.deepEqual(errors, [], 'no page error while the last desk showed');
  }));
}

test('another account on this computer never sees the kept messages, and signing out clears them', { timeout: 300000 }, () => bench({ device: DEVICES[0].device }, async ({ app, proxy, context }) => {
  const signUp = async email => {
    const made = await fetch(`${app.address}/api/auth/create`, { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ email, passphrase: 'correct horse battery' }) });
    assert.equal(made.status, 200); await context.addCookies([{ name: 'rex_session', value: /rex_session=([^;]+)/.exec(made.headers.get('set-cookie'))[1], url: proxy.address }]);
  };
  await signUp('first@example.com'); fill(app.store, ' for the first account');
  let page = await context.newPage();
  await page.goto(`${proxy.address}/#/chat/shop-chat`); await says(page, 'for the first account');
  await until(async () => { const text = await kept(page); return text.includes('Done for the first account') && text.includes('09:00 for the first account'); }, 'kept for the first account');
  await page.close();

  await signUp('second@example.com');
  proxy.state.held = true;
  page = await context.newPage();
  // Every word this window ever draws, not only the last ones.
  await page.addInitScript(() => { const look = () => { if (document.documentElement?.innerText?.includes('first account')) window.leaked = true; }; addEventListener('DOMContentLoaded', () => { look(); new MutationObserver(look).observe(document.documentElement, { childList: true, subtree: true, characterData: true }); }); });
  await page.goto(`${proxy.address}/#/chat/shop-chat`); await page.waitForTimeout(8000);
  assert.equal(await page.evaluate(() => Boolean(window.leaked)), false, 'nothing of the first account while the desk opens');
  proxy.state.open(); await page.locator('.rail').waitFor({ timeout: 30000 });
  await until(async () => !(await kept(page)).includes('first account'), 'the first account is wiped once the second one opens');
  assert.equal(await page.evaluate(() => Boolean(window.leaked)), false, 'nor after it');

  fill(app.store, ' for the second account'); await page.goto(`${proxy.address}/#/chat/shop-chat`); await says(page, 'for the second account');
  await until(async () => (await kept(page)).includes('Done for the second account'), 'kept for the second account');
  await fetch(`${app.address}/api/auth/logout`, { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json', Cookie: (await context.cookies(proxy.address)).map(item => `${item.name}=${item.value}`).join('; ') }, body: '{}' });
  await page.reload(); await page.locator('#signin').waitFor({ timeout: 30000 });
  await until(async () => await kept(page) === '[]', 'signing out leaves nothing');
}));

// The kept desk is cut short: texts at 300 or 2000 letters, no test sign-ins, connections by name only. Nothing may be saved from it.
test('nothing is saved from the kept desk, and settings and agent pages open with the real one', { timeout: 300000 }, () => bench({ single: true, device: DEVICES[0].device }, async ({ app, proxy, context }) => {
  fill(app.store);
  const rules = `Keep every price in one row. ${'Check each width before you say done. '.repeat(20)}Last rule.`;
  app.store.put('specialist', 'shop-agent', { id: 'shop-agent', name: 'Shop agent', handle: 'shop', project: 'shop', repository: 'shop', provider: 'claude', rules, unsure: [], createdAt: new Date().toISOString() });
  app.store.saveConfig({ ...app.store.config(), testAccounts: [{ site: 'localhost', username: 'qa@example.com', password: 'x' }], sources: [{ id: 'conn1', type: 'morningmate', name: 'MM test', baseUrl: 'https://mm.example.test', projectIds: [], userId: '' }] });
  const saved = () => JSON.stringify([app.store.publicConfig?.() ?? app.store.config(), app.store.get('specialist', 'shop-agent').rules]), before = saved();
  let page = await context.newPage();
  await page.goto(`${proxy.address}/#/chat/shop-chat`); await says(page, 'the button stays put');
  await until(async () => (await kept(page)).includes('the button stays put') && (await kept(page)).includes('Keep every price in one row'), 'the desk is kept');
  await page.close();

  proxy.state.held = true;
  page = await context.newPage(); const changes = [];
  page.on('request', request => { const { pathname } = new URL(request.url()); if (request.method() !== 'GET' && /^\/api\/(config|specialists|runs|rooms)/.test(pathname)) changes.push(`${request.method()} ${pathname}`); });
  await page.goto(`${proxy.address}/#/chat/shop-chat`); await says(page, 'the button stays put', 15000);
  // Any change goes through the same place: a message is refused, told, and stays in the box.
  const box = page.locator('.composer textarea').first(); await box.fill('Is it live yet?'); await box.press('Enter');
  await page.locator('#toast.on').filter({ hasText: 'still opening' }).waitFor({ timeout: 5000 }); assert.equal(await box.inputValue(), 'Is it live yet?', 'the message is not lost');
  await page.evaluate(() => { location.hash = '#/specialist?id=shop-agent'; }); await page.waitForTimeout(2500);
  assert.equal(await page.locator('#sp-rules').count(), 0, 'no form with cut rules');
  await page.evaluate(() => { location.hash = '#/settings?tab=projects'; }); await page.waitForTimeout(2500);
  assert.equal(await page.locator('.settings-pop').count(), 0, 'no settings form from the kept desk');
  assert.deepEqual(changes, [], 'no change was sent');

  proxy.state.open(); await page.locator('.settings-pop').waitFor({ timeout: 30000 });
  await page.evaluate(() => document.querySelector('[data-st-section="projects"]').click());
  await page.locator('[name="ta.0.username"]').waitFor({ state: 'attached', timeout: 15000 });
  assert.equal(await page.locator('[name="ta.0.username"]').inputValue(), 'qa@example.com', 'the page that waited has the real sign-ins');
  assert.equal(saved(), before, 'the settings, sign-ins, connections and rules are as they were');
}));

// The page is loaded on first use. Drawn again by a desk change, it swapped its loading version for the loaded one and started over.
test('Settings opened from a chat stays on its tab, with what was typed, when the desk changes', { timeout: 120000 }, () => bench({ single: true, device: DEVICES[0].device }, async ({ app, proxy, context }) => {
  fill(app.store);
  const page = await context.newPage();
  await page.goto(`${proxy.address}/#/chat/shop-chat`); await says(page, 'the button stays put');
  await page.evaluate(() => { location.hash = '#/settings'; }); await page.locator('.settings-pop [data-st-section="projects"]').click();
  const box = page.locator('.settings-pop [data-st-repo-path]'); await box.fill('D:/work/shop');
  await page.evaluate(() => { document.querySelector('.settings-pop').dataset.same = 'yes'; });
  for (const text of ['One more thing.', 'And another.']) {
    const read = page.waitForResponse(response => response.url().endsWith('/api/state') && response.status() === 200, { timeout: 15000 });
    const run = app.store.get('run', 'new-chat'); app.store.put('run', 'new-chat', { ...run, title: text }); app.store.event('new-chat', 'agent-text', { text }, true);
    await read; await page.waitForTimeout(800);
  }
  assert.equal(await page.locator('.settings-pop[data-same="yes"]').count(), 1, 'the same window, not a new one');
  assert.equal(await box.inputValue(), 'D:/work/shop', 'still on Projects with the typed folder');
}));
