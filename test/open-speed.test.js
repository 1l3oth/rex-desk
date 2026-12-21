import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = existsSync(path.join(root, 'public', 'app', 'index.html'));
const skip = !built && 'npm run build:ui first';
const at = new Date().toISOString();
const state = {
  computer: 'pc', config: { provider: 'claude' },
  specialists: [{ id: 'main', kind: 'main', name: 'Main agent', runId: 'r-main' }, { id: 'helper', name: 'Helper', runId: 'r-two' }],
  runs: [{ id: 'r-main', role: 'coordinator', main: true, computer: 'pc', state: 'finished', provider: 'claude' }, { id: 'r-two', role: 'specialist', specialistId: 'helper', computer: 'pc', state: 'finished', provider: 'claude', title: 'Helper' }],
  tasks: [], interactions: [], rooms: [],
};
const accounts = { claude: { selected: '', profiles: [{ profile: '', label: 'Default', loggedIn: true, installed: true, account: 'someone@example.com', method: 'Claude account' }] }, codex: { profiles: [] }, gemini: { profiles: [] }, openrouter: { profiles: [] } };
const words = (run, n) => Array.from({ length: n }, (_, i) => ({ kind: i % 2 ? 'agent-text' : 'human-message', uid: `${run}-${i}`, sequence: i + 1, text: `Line ${i} of ${run}. `.repeat(8), createdAt: at }));

async function desk(t, { holdCheck = false } = {}) {
  const app = await createApp({ dataDirectory: temporary('open-speed'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', 'en'); });
  await context.route('**/api/state', route => route.fulfill({ json: state }));
  await context.route('**/api/runs/*/messages*', route => { const run = /runs\/([^/]+)\/messages/.exec(route.request().url())[1]; return route.fulfill({ json: words(run, run === 'r-two' ? 80 : 4) }); });
  // The sign-in check runs one command line per account and takes seconds; here it never answers.
  await context.route('**/api/agents?refresh=1', route => holdCheck ? undefined : route.fulfill({ json: accounts }));
  await context.route('**/api/agents', route => route.fulfill({ json: accounts }));
  // The accounts window reads this first; left to the real server, a computer with no signed-in account answers "Checking".
  await context.route('**/api/agents?quick=1', route => route.fulfill({ json: accounts }));
  await context.route('**/api/local-ai', route => route.fulfill({ json: { servers: [{ id: 'ollama', kind: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434', running: false, models: [] }], pulls: [] } }));
  return { app, page: await context.newPage() };
}

test('Settings > AI and the accounts window show the accounts at once while the sign-in check still runs', { skip }, async t => {
  const { app, page } = await desk(t, { holdCheck: true });
  const loaded = page.waitForRequest(request => /\/api\/agents$/.test(request.url()));
  await page.goto(`${app.address}/#/chat`);
  await loaded; await page.waitForTimeout(300);
  await page.evaluate(() => { location.hash = '#/settings?tab=ai'; });
  await page.locator('.tai-row').first().waitFor({ timeout: 3000 });
  assert.match(await page.locator('.tai-list').innerText(), /Signed in as someone@example\.com/);
  await page.getByRole('button', { name: 'Manage accounts' }).click();
  await page.getByText('someone@example.com').last().waitFor({ timeout: 3000 });
  assert.equal(await page.getByText('Checking your AI accounts').count(), 0);
});

test('Settings > AI asks the desk about Local AI once', { skip }, async t => {
  const { app, page } = await desk(t);
  let asked = 0; page.on('request', request => { if (/\/api\/local-ai$/.test(request.url())) asked++; });
  await page.goto(`${app.address}/#/settings?tab=ai`);
  await page.locator('.tai-row').first().waitFor({ timeout: 10000 });
  await page.waitForTimeout(800);
  assert.equal(asked, 1);
});

test('the desk address with no chat in it reopens the last chat, at the place it was read', { skip }, async t => {
  const { app, page } = await desk(t);
  await page.goto(`${app.address}/#/chat/r-two`);
  await page.getByText('Line 79 of r-two.').first().waitFor({ timeout: 20000 });
  const feed = page.locator('.feed').first();
  await page.waitForTimeout(500);
  const fromEnd = () => feed.evaluate(box => box.scrollHeight - box.scrollTop - box.clientHeight);
  // Scrolled up the way a person does (the wheel); a scroll made by code does not count as leaving the end.
  await feed.evaluate(box => { box.dispatchEvent(new WheelEvent('wheel', { deltaY: -1500 })); box.scrollTop = box.scrollHeight - box.clientHeight - 1500; });
  await page.waitForTimeout(600);
  const before = await fromEnd();
  assert.ok(before > 1000, `scrolled up: ${before}`);

  await page.goto(`${app.address}/`);
  await page.waitForFunction(() => location.hash === '#/chat/r-two', null, { timeout: 15000 });
  await page.getByText('Line 70 of r-two.').first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  assert.ok(Math.abs(await fromEnd() - before) < 200, `back at its place: ${await fromEnd()} vs ${before}`);

  await page.reload();
  await page.getByText('Line 70 of r-two.').first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  assert.ok(Math.abs(await fromEnd() - before) < 200, 'a reload keeps the place too');

});

test('the desk address opens the main chat when the last chat is gone', { skip }, async t => {
  const { app, page } = await desk(t);
  await page.addInitScript(() => localStorage.setItem('rex-last-chat-v1', JSON.stringify({ path: '/chat/deleted-run', fromEnd: 0 })));
  await page.goto(`${app.address}/`);
  await page.waitForFunction(() => location.hash === '#/chat', null, { timeout: 15000 });
});

test('the same version of a file opens again from the browser cache; a changed file does not', async t => {
  const app = await createApp({ dataDirectory: temporary('open-speed-raw'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  t.after(() => app.close());
  const file = path.join(temporary('open-speed-files'), 'pic.png');
  writeFileSync(file, Buffer.from('89504e470d0a1a0a', 'hex'));
  const opened = await (await fetch(`${app.address}/api/files/open?path=${encodeURIComponent(file)}`)).json();
  const raw = v => fetch(`${app.address}/api/files/raw?path=${encodeURIComponent(file)}${v === undefined ? '' : `&v=${v}`}`);
  assert.match((await raw(opened.mtime)).headers.get('cache-control'), /max-age=\d+/);
  assert.equal((await raw()).headers.get('cache-control'), 'no-store');
  assert.equal((await raw(opened.mtime - 1000)).headers.get('cache-control'), 'no-store');
});
