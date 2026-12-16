import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { webkit, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { webkitTurn } from './webkit-turn.js';

// Rex's phone could not open More > AI usage: the dialog waited on /api/agents?refresh=1, which runs one sign-in check per
// account and took 32 to 58 s on his desk, while the relay answers 504 after 30 s. The failed read was swallowed, so the
// dialog sat on "Checking your AI accounts" with no close. Here the relay cuts off at 3 s and each sign-in check takes 6 s.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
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

test('an iPhone over a relay that cuts off at 30 s opens AI usage at once, and the slow sign-in check follows behind', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-acct-phone-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const profileEnv = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'].map(key => [key, process.env[key]]); for (const [key] of profileEnv) delete process.env[key];
  const home = path.join(dir, 'home'); mkdirSync(path.join(home, '.claude'), { recursive: true }); writeFileSync(path.join(home, '.claude', '.credentials.json'), '{}');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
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
    await page.getByRole('button', { name: 'AI usage' }).click();
    const dialog = page.locator('.acct-dialog');
    const listed = await page.locator('.acct-dialog .acct-tabs').waitFor({ timeout: 2500 }).then(() => true, () => false);
    if (shots) await page.screenshot({ path: path.join(shots, 'accounts-phone-open.png') });
    const early = await page.evaluate(() => document.body.innerText.slice(0, 400));
    assert.ok(listed, `the account list shows within 2.5 s, before any sign-in check ends; the page showed: ${JSON.stringify(early)}`);
    assert.ok(await page.getByRole('button', { name: 'Close' }).first().isVisible(), 'the dialog can be closed while it checks');
    await page.waitForFunction(() => document.body.innerText.includes('phone-test@example.com'), null, { timeout: 30000 });
    if (shots) await page.screenshot({ path: path.join(shots, 'accounts-phone-checked.png') });
    console.log('MEASURE', JSON.stringify({ checkedAfterMs: Date.now() - opened, checks, reads }));
    assert.ok(!reads.some(read => read.status === 504) || await dialog.isVisible(), 'a cut-off read never leaves the dialog stuck');
    await page.getByRole('button', { name: 'Done' }).click();
    await dialog.waitFor({ state: 'detached', timeout: 3000 });
    await context.close();
  } finally {
    await browser?.close(); release?.(); relay.server.closeAllConnections?.(); relay.server.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    for (const [key, value] of profileEnv) if (value !== undefined) process.env[key] = value;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
  }
});

test('when every account read fails, AI usage says so in plain words and can be closed', { timeout: 90000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-acct-fail-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  let release, browser;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); });
    await context.route(/\/api\/agents\b/, route => route.fulfill({ status: 504, contentType: 'text/plain', body: 'desk did not answer' }));
    const page = await context.newPage();
    await page.goto(`${app.address}/#/chat`);
    await page.locator('[data-action="m-more"]').click({ timeout: 30000 });
    await page.getByRole('button', { name: 'AI usage' }).click();
    const error = page.locator('.accounts [role="alert"]');
    await error.waitFor({ timeout: 10000 });
    assert.match(await error.innerText(), /could not/i);
    await page.waitForFunction(() => [...document.querySelectorAll('.accounts button')].some(button => button.textContent === 'Check again' && !button.disabled), null, { timeout: 5000 });
    if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, 'accounts-phone-failed.png') });
    await page.locator('.accounts').getByRole('button', { name: 'Close' }).first().click();
    await page.locator('.accounts').waitFor({ state: 'detached', timeout: 3000 });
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
