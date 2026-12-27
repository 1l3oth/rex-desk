import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { webkit, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { webkitTurn } from './webkit-turn.js';

// A full check runs one sign-in check per account and can take longer than the 30 s after which the phone relay answers 504.
// Here the relay cuts off at 3 s and each sign-in check takes 6 s: the page must show at once and fill in behind.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
// A desk asks Anthropic for the limits of the main account with the sign-in in this computer's home folder: a test must not.
const askNobody = app => { app.desk.refreshClaudeUsage = async () => {}; };
const RELAY_MS = 3000, CHECK_MS = 6000;

function cuttingRelay(target) {
  const server = http.createServer((request, response) => {
    let answered = false;
    const timer = setTimeout(() => { if (answered) return; answered = true; upstream.destroy(); response.writeHead(504, { 'content-type': 'text/plain' }); response.end('desk did not answer'); }, RELAY_MS);
    const upstream = http.request({ host: '127.0.0.1', port: target, method: request.method, path: request.url, headers: request.headers }, reply => {
      if (answered) return reply.resume(); answered = true; clearTimeout(timer);
      response.writeHead(reply.statusCode, reply.headers); reply.pipe(response);
    });
    upstream.on('error', () => { if (!answered) { answered = true; clearTimeout(timer); response.destroy(); } });
    request.pipe(upstream);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

// Parts of the logo that its own edge cuts off.
const outside = (page, parts) => page.evaluate(parts => {
  const slab = document.querySelector('.ais-slab').getBoundingClientRect();
  return [...document.querySelectorAll(parts)].map(part => part.getBoundingClientRect()).filter(box => box.bottom > slab.bottom - 4 || box.right > slab.right - 4 || box.top < slab.top + 4 || box.left < slab.left + 4).map(box => `${Math.round(box.bottom - slab.bottom)} px below, ${Math.round(box.right - slab.right)} px right`);
}, parts);

test('an iPhone over a relay that cuts off at 30 s opens Your AIs at once, and the slow sign-in check follows behind', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-acct-phone-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const profileEnv = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'].map(key => [key, process.env[key]]); for (const [key] of profileEnv) delete process.env[key];
  const home = path.join(dir, 'home'); mkdirSync(path.join(home, '.claude'), { recursive: true }); writeFileSync(path.join(home, '.claude', '.credentials.json'), '{}');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true }); askNobody(app);
  const agents = app.desk.agents;
  agents.roots = { home }; agents.found = () => true; agents.checkKey = async () => ({ ok: false, error: '' });
  let checks = 0;
  agents.run = async (command, args) => {
    checks++; await new Promise(resolve => setTimeout(resolve, CHECK_MS));
    if (args.includes('auth')) return { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'phone-test@example.com', subscriptionType: 'max' }), stderr: '' };
    return { code: 1, stdout: 'Not logged in', stderr: '' };
  };
  const relay = await cuttingRelay(app.server.address().port);
  let release, browser;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); });
    const page = await context.newPage();
    const reads = [];
    page.on('response', response => { if (/\/api\/agents\b/.test(response.url())) reads.push({ url: new URL(response.url()).search, status: response.status() }); });
    await page.goto(`http://127.0.0.1:${relay.port}/#/chat`);
    await page.locator('[data-action="m-more"]').click({ timeout: 30000 });
    const shots = process.env.SHOTS_DIR, opened = Date.now();
    await page.getByRole('button', { name: 'Your AIs' }).click();
    const claude = page.locator('[data-feature="your-ais"] [data-ai="claude"] .ais-face-of');
    const listed = await claude.waitFor({ timeout: 2500 }).then(() => true, () => false);
    if (shots) await page.screenshot({ path: path.join(shots, 'accounts-phone-open.png') });
    const early = await page.evaluate(() => document.body.innerText.slice(0, 400));
    assert.ok(listed, `the AIs show within 2.5 s, before any sign-in check ends; the page showed: ${JSON.stringify(early)}`);
    assert.doesNotMatch(await page.locator('[data-feature="your-ais"]').innerText(), /@/, 'no address in the big view');
    assert.deepEqual(await outside(page, '.ais-tile'), [], 'all four squares lie inside the logo');
    await claude.click();
    await page.waitForFunction(() => document.body.innerText.includes('phone-test@example.com'), null, { timeout: 30000 });
    if (shots) await page.screenshot({ path: path.join(shots, 'accounts-phone-checked.png') });
    console.log('MEASURE', JSON.stringify({ checkedAfterMs: Date.now() - opened, checks, reads }));
    const back = page.getByRole('button', { name: /^Back/ }); assert.equal(await back.count(), 1, 'one arrow leads back, the one in the head');
    await back.click();
    await page.locator('[data-ai="codex"] .ais-face-of').click({ trial: true, timeout: 5000 });
    assert.doesNotMatch(await page.locator('[data-feature="your-ais"]').innerText(), /@/, 'back in the big view the address is gone again');
    assert.deepEqual(app.store.list('usage'), [], 'no real account was asked for its limits');
    await context.close();
  } finally {
    await browser?.close(); release?.(); relay.server.closeAllConnections?.(); relay.server.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    for (const [key, value] of profileEnv) if (value !== undefined) process.env[key] = value;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
  }
});

test('when every account read fails, Your AIs says so in plain words and offers to check again', { timeout: 90000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-acct-fail-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true }); askNobody(app); app.desk.agents.found = () => false;
  let release, browser;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); });
    await context.route(/\/api\/agents\b/, route => route.fulfill({ status: 504, contentType: 'text/plain', body: 'desk did not answer' }));
    const page = await context.newPage();
    await page.goto(`${app.address}/#/chat`);
    await page.locator('[data-action="m-more"]').click({ timeout: 30000 });
    await page.getByRole('button', { name: 'Your AIs' }).click();
    const error = page.locator('[data-feature="your-ais"] [role="alert"]', { hasText: 'could not read' });
    await error.waitFor({ timeout: 10000 });
    const again = error.getByRole('button', { name: 'Check again' });
    await again.click({ trial: true, timeout: 90000 });
    if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, 'accounts-phone-failed.png') });
    assert.doesNotMatch(await page.locator('[data-feature="your-ais"]').innerText(), /Checking your AI accounts/, 'it does not say it still checks once it gave up');
    await context.close();
  } finally {
    await browser?.close(); release?.(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
  }
});

test('five accounts of one AI fit on a phone, one model at its limit empties no glass, and a full account can still be picked', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-acct-five-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true }); askNobody(app); app.desk.agents.found = () => false;
  const soon = Date.now() + 3 * 3600000, row = (profile, account, more = {}) => ({ profile, label: profile || 'main', installed: true, loggedIn: true, account, plan: 'max', method: '', error: '', removable: Boolean(profile), sameAs: null, ...more });
  const none = { selected: '', profiles: [] }, accounts = { claude: { selected: '', profiles: [row('', 'one@example.com'), row('/two', 'two@example.com'), row('/three', 'three@example.com'), row('/four', 'four@example.com'), row('/five', '', { loggedIn: false, plan: '' })] }, codex: none, gemini: none, openrouter: none };
  const used = (profile, windows) => app.store.put('usage', `claude:${profile || 'default'}`, { id: `claude:${profile || 'default'}`, provider: 'claude', profile, at: '2026-01-01T00:00:00.000Z', windows });
  used('', { five_hour: { used: 38, resetsAt: soon }, seven_day: { used: 20, resetsAt: soon }, seven_day_opus: { used: 100, resetsAt: soon, label: 'Week, Opus' } });
  used('/two', { five_hour: { used: 100, resetsAt: null } }); used('/three', { five_hour: { used: 0, resetsAt: soon } });
  let release, browser;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' }), picked = [];
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); });
    await context.route(/\/api\/agents\b/, route => {
      if (route.request().method() === 'POST') picked.push([new URL(route.request().url()).pathname, route.request().postDataJSON().profile]);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(route.request().method() === 'POST' ? { ok: true } : accounts) });
    });
    const page = await context.newPage();
    await page.goto(`${app.address}/#/ais?id=claude`);
    const glasses = page.locator('.ais-tile.open .ais-tank-text');
    await page.waitForFunction(() => /62\s*%/.test(document.querySelector('.ais-tile.open .ais-tank-text')?.innerText || ''), null, { timeout: 60000 });
    assert.match(await glasses.nth(1).innerText(), /0\s*%\s*empty/); assert.match(await glasses.nth(3).innerText(), /Not known yet/); assert.match(await glasses.nth(4).innerText(), /Not signed in/);
    assert.equal(await page.getByText('is empty').count(), 0, 'nothing says the account is empty while other models go on');
    const cut = () => page.evaluate(() => {
      const row = document.querySelector('.ais-tile.open .ais-tanks');
      return [row.scrollWidth > row.clientWidth ? `the row is ${row.scrollWidth} wide in ${row.clientWidth}` : '', ...[...row.querySelectorAll('.ais-tank-text :is(b, small, strong)')].map(word => word.scrollWidth > word.clientWidth || word.scrollHeight > word.clientHeight + 2 ? `cut: ${word.innerText}` : '')].filter(Boolean);
    });
    const wrong = async () => [...await cut(), ...await outside(page, '.ais-tile.open .ais-tank')];
    let left = await wrong(); for (let tries = 0; tries < 20 && left.length; tries++) { await page.waitForTimeout(500); left = await wrong(); }
    if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, 'accounts-phone-five.png') });
    assert.deepEqual(left, [], 'five glasses fit and no word is cut');
    await page.locator('.ais-tile.open .ais-tank').nth(1).click();
    await page.getByRole('button', { name: 'Use this one' }).click({ timeout: 15000 });
    for (let tries = 0; tries < 40 && !picked.length; tries++) await page.waitForTimeout(250);
    assert.deepEqual(picked, [['/api/agents/profile', '/two']], 'a full account without a known reset time is a choice of the person');
    await context.close();
  } finally {
    await browser?.close(); release?.(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
  }
});

test('a full account check answers within its time limit, and the quick read never waits on a check', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-acct-wait-'));
  const home = path.join(dir, 'home'); mkdirSync(path.join(home, '.claude'), { recursive: true });
  const { AgentProfiles } = await import('../src/agents.js'), { Store } = await import('../src/store.js');
  const store = new Store(path.join(dir, 'store'));
  const agents = new AgentProfiles(store, { roots: { home }, found: () => true, checkKey: async () => ({ ok: false, error: '' }), run: () => new Promise(resolve => setTimeout(() => resolve({ code: 0, stdout: '{"loggedIn":true,"email":"late@example.com"}', stderr: '' }), 1500)) });
  try {
    let started = Date.now(); const quick = await agents.overview({ quick: true });
    assert.ok(Date.now() - started < 300, 'the quick read runs no check');
    assert.equal(quick.claude.profiles[0].checking, true);
    started = Date.now(); const capped = await agents.overview({ refresh: true, wait: 300 });
    assert.ok(Date.now() - started < 1000, 'the full read answers by its limit');
    assert.equal(capped.claude.profiles[0].checking, true, 'a check still running shows as checking');
    await new Promise(resolve => setTimeout(resolve, 1700));
    const done = await agents.overview({ quick: true });
    assert.equal(done.claude.profiles[0].account, 'late@example.com', 'the check that ran on behind fills the next quick read');
    assert.ok(!done.claude.profiles[0].checking);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
});
