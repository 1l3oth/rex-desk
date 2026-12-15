import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

test('Settings saves a waiting edit at once when it is closed or the section changes', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`); await page.locator('.pf-trigger').waitFor({ timeout: 60000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    const saver = async () => (await (await fetch(`${base}/api/state`)).json()).config.saver;
    const saverIs = async want => { for (let i = 0; i < 100 && await saver() !== want; i++) await page.waitForTimeout(100); return saver(); };
    const go = async id => {
      for (let i = 0; i < 5; i++) {
        await page.evaluate(section => document.querySelector(`.settings-pop [data-st-section="${section}"]`)?.click(), id);
        try { await page.locator(`.settings-pop [data-st-section="${id}"].on`).waitFor({ timeout: 10000 }); return; } catch {}
      }
      throw new Error(`Settings did not open ${id}`);
    };
    const saverBox = page.locator('.settings-pop [name="saver"]');
    await page.evaluate(() => { location.hash = '#/settings'; });
    await page.locator('.settings-pop').waitFor({ timeout: 30000 });
    await go('agents'); await saverBox.waitFor({ timeout: 30000 });
    await saverBox.evaluate(box => box.click());
    await go('notify');
    assert.equal(await saverIs(false), false, 'a section switch saves the edit of the section left');
    await go('agents'); await saverBox.waitFor({ timeout: 30000 });
    await saverBox.evaluate(box => box.click());
    await page.evaluate(() => document.querySelector('.settings-pop [data-st-close]').click());
    assert.equal(await saverIs(true), true, 'closing saves the waiting edit');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('Settings stays open while typing and closes on Escape', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false });
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`http://127.0.0.1:${app.server.address().port}/`); await page.waitForTimeout(2500);
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await page.evaluate(() => { location.hash = '#/settings'; }); await page.waitForTimeout(600);
    await page.locator('.settings-pop [name="name"]').click();
    await page.keyboard.type('abc'); await page.waitForTimeout(300);
    assert.equal(await page.locator('.settings-pop').count(), 1, 'typing keeps Settings open');
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    assert.equal(await page.locator('.settings-pop').count(), 0, 'Escape closes Settings');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a second click on the close button, or Escape twice, closes Settings once and stays on the page before it', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false });
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`http://127.0.0.1:${app.server.address().port}/`); await page.locator('.pf-trigger').waitFor({ timeout: 60000 });
    const visit = async hash => { await page.evaluate(next => { location.hash = next; }, hash); await page.waitForFunction(next => location.hash === next, hash); };
    for (const twice of [
      () => { const x = document.querySelector('.settings-pop .st-x'); x.click(); x.click(); },
      () => { for (let i = 0; i < 2; i++) document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); },
    ]) {
      await visit('#/tasks'); await visit('#/worktrees'); await visit('#/settings');
      await page.locator('.settings-pop .st-x').waitFor(); await page.evaluate(twice);
      await page.locator('.settings-pop').waitFor({ state: 'detached' }); await page.waitForTimeout(500);
      assert.equal(await page.evaluate(() => location.hash), '#/worktrees', 'one page back, not two');
    }
    // Closed this way it opens and closes again as usual.
    await visit('#/settings'); await page.locator('.settings-pop .st-x').click(); await page.locator('.settings-pop').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => location.hash), '#/worktrees');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('removing a test sign-in or a connection is saved', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const config = async () => (await (await fetch(`${base}/api/state`)).json()).config;
    const put = async data => fetch(`${base}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify(data) });
    const current = await config();
    const reply = await put({ ...current, testAccounts: [{ site: 'localhost', username: 'qa@example.com', password: 'x' }], sources: [{ id: 'conn1', type: 'morningmate', name: 'MM test', baseUrl: 'https://mm.example.test', projectIds: [], userId: '' }] });
    assert.ok(reply.ok, 'test setup: the config accepted a sign-in and a connection: ' + await reply.clone().text());
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`); await page.waitForTimeout(2500);
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await page.evaluate(() => { location.hash = '#/settings'; }); await page.waitForTimeout(600);
    const github = page.waitForResponse(response => response.url().includes('/api/github'));
    await page.evaluate(() => document.querySelector('[data-st-section="projects"]').click()); await github; await page.waitForTimeout(300);
    assert.equal((await config()).testAccounts.length, 1);
    await page.evaluate(() => document.querySelector('.settings-pop .st-adv:has([name="ta.0.site"]) > summary').click());
    await page.locator('.settings-pop [data-st-signin-remove]').first().click(); await page.waitForTimeout(800);
    assert.equal((await config()).testAccounts.length, 0, 'the removed sign-in is gone from the saved config');
    await page.evaluate(() => document.querySelector('[data-st-section="connectors"]').click()); await page.waitForTimeout(800);
    assert.equal((await config()).sources.length, 1);
    page.on('dialog', dialog => dialog.accept());
    await page.locator('.settings-pop [data-tr-remove]').first().evaluate(button => button.click()); await page.waitForTimeout(500);
    const confirmButton = page.locator('.dialog-back button.primary, .confirm-pop button.primary').last();
    if (await confirmButton.count()) await confirmButton.click();
    await page.waitForTimeout(800);
    assert.equal((await config()).sources.length, 0, 'the removed connection is gone from the saved config');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a slow first save cannot overwrite a newer edit', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    let release = () => {}, held = false;
    const gate = new Promise(done => { release = done; });
    await page.goto(`${base}/`); await page.waitForTimeout(2500);
    await page.route('**/api/autostart', async route => { if (route.request().method() === 'POST') { held = true; await gate; } await route.continue(); });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    const config = async () => (await (await fetch(`${base}/api/state`)).json()).config;
    await page.evaluate(() => { location.hash = '#/settings'; }); await page.waitForTimeout(600);
    await page.locator('.settings-pop [name="name"]').fill('First Name');
    for (let i = 0; i < 100 && !held; i++) await page.waitForTimeout(100);
    assert.ok(held, 'test setup: the first save is waiting on /autostart');
    await page.evaluate(() => document.querySelector('[data-st-section="agents"]').click()); await page.waitForTimeout(500);
    const saverBefore = await page.locator('.settings-pop [name="saver"]').isChecked();
    await page.locator('.settings-pop [name="saver"]').evaluate(box => box.click());
    await page.waitForTimeout(1500);
    release();
    for (let i = 0; i < 100 && (await config()).saver !== !saverBefore; i++) await page.waitForTimeout(100);
    await page.waitForTimeout(1500);
    const saved = await config();
    assert.equal(saved.saver, !saverBefore, 'the newer edit survives');
    assert.equal(saved.name, 'First Name', 'the first edit is kept too');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('an edit reverted while the first save waits ends as the reverted value', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    let release = () => {}, held = false;
    const gate = new Promise(done => { release = done; });
    await page.goto(`${base}/`); await page.waitForTimeout(2500);
    await page.route('**/api/autostart', async route => { if (route.request().method() === 'POST') { held = true; await gate; } await route.continue(); });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    const config = async () => (await (await fetch(`${base}/api/state`)).json()).config;
    await page.evaluate(() => { location.hash = '#/settings'; }); await page.waitForTimeout(600);
    const original = (await config()).name;
    const field = page.locator('.settings-pop [name="name"]');
    await field.fill('Changed Name');
    for (let i = 0; i < 100 && !held; i++) await page.waitForTimeout(100);
    assert.ok(held, 'test setup: the first save is waiting on /autostart');
    await field.fill(original);
    await page.waitForTimeout(1200);
    release();
    await page.waitForTimeout(3000);
    assert.equal((await config()).name, original, 'the reverted value is the stored one');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('an edit stays visible and stored after leaving and returning while its save is pending', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    let release = () => {}, held = false;
    const gate = new Promise(done => { release = done; });
    await page.goto(`${base}/`); await page.waitForTimeout(2500);
    await page.route('**/api/autostart', async route => { if (route.request().method() === 'POST') { held = true; await gate; } await route.continue(); });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    const config = async () => (await (await fetch(`${base}/api/state`)).json()).config;
    await page.evaluate(() => { location.hash = '#/settings'; }); await page.waitForTimeout(600);
    await page.locator('.settings-pop [name="name"]').fill('Pending Name');
    for (let i = 0; i < 100 && !held; i++) await page.waitForTimeout(100);
    assert.ok(held, 'test setup: the first save is waiting on /autostart');
    await page.evaluate(() => document.querySelector('[data-st-section="notify"]').click()); await page.waitForTimeout(500);
    await page.evaluate(() => document.querySelector('[data-st-section="general"]').click()); await page.waitForTimeout(800);
    assert.equal(await page.locator('.settings-pop [name="name"]').inputValue(), 'Pending Name', 'the form shows the new name, not the old confirmed one');
    const theme = page.locator('.settings-pop select[name="theme"]');
    const options = await theme.locator('option').evaluateAll(list => list.map(o => o.value));
    await theme.selectOption(options.find(value => value !== options[0]) || options[0]); await page.waitForTimeout(800);
    release();
    for (let i = 0; i < 100 && (await config()).name !== 'Pending Name'; i++) await page.waitForTimeout(100);
    await page.waitForTimeout(2000);
    assert.equal((await config()).name, 'Pending Name', 'the name survives the theme change');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a removed task app stays removed after leaving and returning while the save is pending', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const config = async () => (await (await fetch(`${base}/api/state`)).json()).config;
    const current = await config();
    const reply = await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ ...current, sources: [
      { id: 'conn1', type: 'morningmate', name: 'MM one', baseUrl: 'https://mm.example.test', projectIds: [], userId: '' },
      { id: 'conn2', type: 'morningmate', name: 'MM two', baseUrl: 'https://mm2.example.test', projectIds: [], userId: '' }] }) });
    assert.ok(reply.ok, 'test setup: two connections saved');
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    let release = () => {}, held = false;
    const gate = new Promise(done => { release = done; });
    await page.goto(`${base}/`); await page.waitForTimeout(2500);
    await page.route('**/api/config', async route => { if (route.request().method() === 'PUT') { held = true; await gate; } await route.continue(); });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    page.on('dialog', dialog => dialog.accept());
    await page.evaluate(() => { location.hash = '#/settings'; }); await page.waitForTimeout(600);
    await page.evaluate(() => document.querySelector('[data-st-section="connectors"]').click()); await page.waitForTimeout(800);
    await page.locator('.settings-pop [data-tr-remove]').first().waitFor({ state: 'attached', timeout: 30000 });
    assert.equal(await page.locator('.settings-pop [data-tr-remove]').count(), 2);
    await page.locator('.settings-pop [data-tr-remove]').first().evaluate(button => button.click()); await page.waitForTimeout(500);
    const confirmButton = page.locator('.dialog-back button.primary, .confirm-pop button.primary').last();
    if (await confirmButton.count()) await confirmButton.click();
    for (let i = 0; i < 100 && !held; i++) await page.waitForTimeout(100);
    assert.ok(held, 'test setup: the removal save is waiting');
    await page.evaluate(() => document.querySelector('[data-st-section="notify"]').click()); await page.waitForTimeout(500);
    await page.evaluate(() => document.querySelector('[data-st-section="connectors"]').click()); await page.waitForTimeout(800);
    assert.equal(await page.locator('.settings-pop [data-tr-remove]').count(), 1, 'the removed connection does not come back on screen');
    await page.locator('.settings-pop [name="syncMinutes"]').fill('7');
    await page.waitForTimeout(1200);
    release();
    for (let i = 0; i < 100 && (await config()).syncMinutes !== 7; i++) await page.waitForTimeout(100);
    await page.waitForTimeout(1500);
    const saved = await config();
    assert.equal(saved.syncMinutes, 7, 'the interval was saved');
    assert.equal(saved.sources.length, 1, 'the removal survives the interval change');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('the Market page opens from the sidebar, lists what agents can use, and Settings has no Tools section', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`http://127.0.0.1:${app.server.address().port}/`, { timeout: 120000 }); await page.waitForTimeout(2500);
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await page.evaluate(() => document.querySelector('[data-open="market"]').click()); await page.waitForTimeout(600);
    await page.waitForTimeout(1200);
    assert.ok(await page.locator('.page.mk .mk-card').count() >= 1, 'cards once loaded (Rex Desk itself at least)');
    assert.equal(await page.locator('.page.mk .mk-filters .mk-seg button').count(), 7, 'All, Team packs, Skills, Commands, Hooks, MCP, API');
    assert.ok(await page.locator('.page.mk .mk-card .mk-tag').count() >= 1, 'every card says what it is');
    await page.evaluate(() => { location.hash = '#/settings'; }); await page.waitForTimeout(600);
    assert.equal(await page.locator('[data-st-section="tools"]').count(), 0, 'no Tools and skills section in Settings');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a Voice and control switch change keeps the allowed actions and survives a slow background redraw', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const config = async () => (await (await fetch(`${base}/api/state`)).json()).config;
    const current = await config();
    const put = await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ ...current, control: { ...current.control, allow: ['close_app'] } }) });
    assert.ok(put.ok, 'test setup: an allowed action saved');
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`); await page.waitForTimeout(2500);
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    let release = () => {};
    const gate = new Promise(done => { release = done; });
    await page.route('**/api/speak/voices', async route => { await gate; await route.continue(); });
    await page.evaluate(() => { location.hash = '#/settings'; }); await page.waitForTimeout(600);
    await page.evaluate(() => document.querySelector('[data-st-section="voice"]').click()); await page.waitForTimeout(800);
    await page.locator('.settings-pop [name="control.agents"]').evaluate(box => box.click());
    release(); await page.waitForTimeout(1500);
    const saved = (await config()).control;
    assert.equal(saved.agents, true, 'the switch change was saved');
    assert.deepEqual(saved.allow, ['close_app'], 'the allowed actions are kept');
    assert.equal(await page.locator('.settings-pop [name="control.agents"]').isChecked(), true, 'the switch still shows on after the redraw');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

// Settings closes by going back one page, which lands a moment after the click: opened again before that, it is closed by the late step back.
async function closeSettings(page) {
  await page.evaluate(() => document.querySelector('.settings-pop [data-st-close]').click());
  await page.locator('.settings-pop').waitFor({ state: 'detached' });
}
async function openVoice(page) {
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.locator('.settings-pop').waitFor({ timeout: 30000 });
  await page.evaluate(() => document.querySelector('.settings-pop [data-st-section="voice"]').click());
  await page.locator('.settings-pop [data-st-tts="engine"]').waitFor({ state: 'attached', timeout: 30000 });
}
const pickEngine = (page, value) => page.waitForFunction(next => {
  const select = document.querySelector('.settings-pop [data-st-tts="engine"]'); if (!select) return false;
  select.value = next; select.dispatchEvent(new Event('change', { bubbles: true })); return true;
}, value, { timeout: 30000 });

test('a voice save answering during a pending switch change keeps the switch', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const config = async () => (await (await fetch(`${base}/api/state`)).json()).config;
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`); await page.locator('.pf-trigger').waitFor({ timeout: 60000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await openVoice(page); await page.waitForTimeout(1500);
    let release = () => {}, held = false;
    const gate = new Promise(done => { release = done; });
    await page.route('**/api/speak/engine', async route => { if (route.request().method() !== 'POST') return route.continue(); const reply = await route.fetch(); held = true; await gate; await route.fulfill({ response: reply }); });
    await pickEngine(page, 'fish');
    for (let i = 0; i < 100 && !held; i++) await page.waitForTimeout(50);
    assert.ok(held, 'test setup: the voice save is waiting');
    await page.evaluate(() => document.querySelector('.settings-pop [name="control.agents"]').click()); release();
    for (let i = 0; i < 50 && (await config()).control?.agents !== true; i++) await page.waitForTimeout(100);
    assert.equal((await config()).control?.agents, true, 'the switch change was saved');
    assert.equal(await page.locator('.settings-pop [name="control.agents"]').isChecked(), true, 'the switch still shows on');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a slow voice engine load cannot overwrite a newer voice save in the cache', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`); await page.locator('.pf-trigger').waitFor({ timeout: 60000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await openVoice(page); await page.waitForTimeout(1500);
    await closeSettings(page);
    let release = () => {}, held = false, answered = null;
    const gate = new Promise(done => { release = done; });
    const oldAnswer = new Promise(done => { answered = done; });
    await page.route('**/api/speak/engine', async route => { if (route.request().method() !== 'GET') return route.continue(); const reply = await route.fetch(); held = true; await gate; await route.fulfill({ response: reply }); answered(); });
    await openVoice(page);
    for (let i = 0; i < 100 && !held; i++) await page.waitForTimeout(50);
    assert.ok(held, 'test setup: the first load holds an old answer');
    const saved = page.waitForResponse(response => response.url().endsWith('/api/speak/engine') && response.request().method() === 'POST', { timeout: 30000 });
    await pickEngine(page, 'fish');
    assert.equal((await (await saved).json()).engine, 'fish', 'test setup: the newer save answered');
    const cachedEngine = () => page.evaluate(() => JSON.parse(localStorage.getItem('rex-desk-speak-cache') || '{}').tts?.engine);
    for (let i = 0; i < 300 && await cachedEngine() !== 'fish'; i++) await page.waitForTimeout(100);
    assert.equal(await cachedEngine(), 'fish', 'test setup: the newer save is in the cache before the old answer comes');
    release(); await oldAnswer;
    await page.evaluate(() => new Promise(done => setTimeout(done, 300)));
    assert.equal(await cachedEngine(), 'fish', 'the cache keeps the newer save');
    assert.equal(await page.locator('.settings-pop [data-st-tts="engine"]').inputValue(), 'fish', 'the screen keeps the newer save');
    await closeSettings(page);
    await page.unroute('**/api/speak/engine');
    await page.route('**/api/speak/engine', route => route.abort());
    await openVoice(page);
    assert.equal(await page.locator('.settings-pop [data-st-tts="engine"]').inputValue(), 'fish', 'the tab shows the saved engine');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a slow voice engine load from a closed Settings window cannot overwrite a save in the reopened one', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`); await page.locator('.pf-trigger').waitFor({ timeout: 60000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    let release = () => {}, held = false;
    const gate = new Promise(done => { release = done; });
    await page.route('**/api/speak/engine', async route => {
      if (route.request().method() !== 'GET' || held) return route.continue();
      held = true; const reply = await route.fetch(); await gate; await route.fulfill({ response: reply });
    });
    await openVoice(page);
    for (let i = 0; i < 100 && !held; i++) await page.waitForTimeout(50);
    assert.ok(held, 'test setup: the first window holds an old answer');
    await closeSettings(page);
    await openVoice(page); await page.waitForTimeout(1000);
    await pickEngine(page, 'fish');
    const cachedEngine = () => page.evaluate(() => JSON.parse(localStorage.getItem('rex-desk-speak-cache') || '{}').tts?.engine);
    for (let i = 0; i < 50 && await cachedEngine() !== 'fish'; i++) await page.waitForTimeout(100);
    release(); await page.waitForTimeout(1000);
    assert.equal(await cachedEngine(), 'fish', 'the cache keeps the save from the reopened window');
    await closeSettings(page);
    await page.unroute('**/api/speak/engine');
    await page.route('**/api/speak/engine', route => route.abort());
    await openVoice(page);
    assert.equal(await page.locator('.settings-pop [data-st-tts="engine"]').inputValue(), 'fish', 'the tab shows the saved engine');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a late voice list answer from a closed Settings window cannot bring back the old engine', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`); await page.locator('.pf-trigger').waitFor({ timeout: 60000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    let release = () => {}, held = false;
    const gate = new Promise(done => { release = done; });
    await page.route('**/api/speak/voices', async route => {
      if (held) return route.continue();
      held = true; const reply = await route.fetch(); await gate; await route.fulfill({ response: reply });
    });
    await openVoice(page); await page.waitForTimeout(1000);
    assert.ok(held, 'test setup: the first window holds its voice list');
    await closeSettings(page);
    await openVoice(page); await page.waitForTimeout(1000);
    await pickEngine(page, 'fish');
    const cachedEngine = () => page.evaluate(() => JSON.parse(localStorage.getItem('rex-desk-speak-cache') || '{}').tts?.engine);
    for (let i = 0; i < 50 && await cachedEngine() !== 'fish'; i++) await page.waitForTimeout(100);
    release(); await page.waitForTimeout(1000);
    assert.equal(await cachedEngine(), 'fish', 'the late list answer leaves the saved engine in the cache');
    await closeSettings(page);
    await page.route('**/api/speak/engine', route => route.abort());
    await openVoice(page);
    assert.equal(await page.locator('.settings-pop [data-st-tts="engine"]').inputValue(), 'fish', 'the tab shows the saved engine');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a voice save still out when Settings is reopened wins over the reopened window load', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`); await page.locator('.pf-trigger').waitFor({ timeout: 60000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await openVoice(page); await page.waitForTimeout(1500);
    let release = () => {}, held = false;
    const gate = new Promise(done => { release = done; });
    await page.route('**/api/speak/engine', async route => { if (route.request().method() !== 'POST') return route.continue(); held = true; await gate; await route.continue(); });
    await pickEngine(page, 'fish');
    for (let i = 0; i < 100 && !held; i++) await page.waitForTimeout(50);
    assert.ok(held, 'test setup: the voice save is out');
    await closeSettings(page);
    await openVoice(page); await page.waitForTimeout(1500);
    release();
    const cachedEngine = () => page.evaluate(() => JSON.parse(localStorage.getItem('rex-desk-speak-cache') || '{}').tts?.engine);
    for (let i = 0; i < 50 && await cachedEngine() !== 'fish'; i++) await page.waitForTimeout(100);
    await page.waitForTimeout(500);
    assert.equal(await cachedEngine(), 'fish', 'the cache holds the saved engine');
    assert.equal(await page.locator('.settings-pop [data-st-tts="engine"]').inputValue(), 'fish', 'the reopened window shows the saved engine');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('voice lists cached by an earlier build are kept after an engine refresh', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`); await page.locator('.pf-trigger').waitFor({ timeout: 60000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await openVoice(page); await page.waitForTimeout(1500);
    await closeSettings(page);
    await page.evaluate(() => {
      const engine = JSON.parse(localStorage.getItem('rex-desk-speak-cache'));
      localStorage.setItem('rex-desk-speak-cache', JSON.stringify({ tts: engine.tts, neural: { en: [['old-build-voice', 'Old build voice']], ko: [], km: [] } }));
      localStorage.removeItem('rex-desk-voice-list-cache');
    });
    // A new build starts with a fresh page: only what the earlier build kept in the browser is there.
    await page.reload(); await page.locator('.pf-trigger').waitFor({ timeout: 60000 });
    await page.route('**/api/speak/voices', route => route.abort());
    await openVoice(page); await page.waitForTimeout(1500);
    await closeSettings(page);
    await openVoice(page);
    assert.equal(await page.locator('.settings-pop [data-st-voice="en"] option[value="old-build-voice"]').count(), 1, 'the old cached voice list still shows');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a failed Orbit sync stays on its row, Paste a new key opens that connection, and the add form shows only add errors', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  let mode = 'ok';
  const orbitUrl = 'https://orbit.example.test';
  const fetcher = async (url, options = {}) => {
    if (!String(url).startsWith(orbitUrl)) return fetch(url, options);
    const input = JSON.parse(options.body || '{}').input || {}, refuse = mode === 'refuse' || (mode === 'refuse-sync' && input.limit === 200);
    return new Response(JSON.stringify(refuse ? { ok: false, error: 'bad key' } : { ok: true, result: { tasks: [] } }), { status: refuse ? 401 : 200, headers: { 'content-type': 'application/json' } });
  };
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, fetcher, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const call = async (url, data) => (await fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify(data) })).json();
    mode = 'refuse-sync';
    const saved = await call('/api/connectors/orbit', { name: 'Goal X', apiKey: 'dgm_testkey12345', baseUrl: orbitUrl });
    assert.ok(saved.source?.id, 'test setup: the connection was saved: ' + JSON.stringify(saved));
    const kept = (await (await fetch(`${base}/api/state`)).json()).sync.find(item => item.sourceId === saved.source.id);
    assert.match(kept?.error || '', /refused the key for Goal X/, 'a save whose sync fails keeps the error for the row');
    mode = 'ok'; await call('/api/sync', { sourceId: saved.source.id });
    mode = 'refuse';
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`, { timeout: 120000 }); await page.locator('.pf-trigger').waitFor({ timeout: 120000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await page.evaluate(() => { location.hash = '#/settings'; });
    await page.locator('.settings-pop').waitFor({ timeout: 30000 });
    await page.evaluate(() => document.querySelector('.settings-pop [data-st-section="connectors"]').click());
    await page.locator('.settings-pop [data-cn-add]').waitFor({ timeout: 30000 });
    assert.equal(await page.locator(`.settings-pop [data-cn-sync="${saved.source.id}"]`).count(), 1, 'the Orbit goal row is under Connectors');
    await page.locator('.settings-pop [data-cn-add]').click();
    assert.equal(await page.locator('.settings-pop [data-cn-pick="orbit"]').count(), 1, 'Orbit is in the connector picker');
    await page.locator('.settings-pop [data-cn-pick="orbit"]').click();
    const row = page.locator(`.settings-pop .cx-row:has([data-cn-sync="${saved.source.id}"])`);
    await row.waitFor({ timeout: 30000 });
    assert.equal(await row.locator('.tb-status.bad').count(), 0, 'test setup: the row starts without an error');
    await row.locator('[data-cn-sync]').click();
    await row.locator('.tb-status.bad').waitFor({ timeout: 30000 });
    assert.match(await row.locator('.tb-status.bad').innerText(), /refused the key for Goal X/, 'the sync error is on its own row');
    assert.equal((await row.locator('[data-cn-edit]').innerText()).trim(), 'Paste a new key', 'the row offers to paste a new key');
    await page.locator('.settings-pop [data-cn-orbit-save]').waitFor({ timeout: 10000 });
    assert.equal(await page.locator('.settings-pop .error-text').count(), 0, 'the add form shows no sync error');
    await page.locator('.settings-pop [data-cn-field="apiKey"]').fill('dgm_otherkey12345');
    await page.locator('.settings-pop [data-cn-field="baseUrl"]').evaluate((input, url) => { input.value = url; }, orbitUrl);
    await page.locator('.settings-pop [data-cn-orbit-save]').click();
    await page.locator('.settings-pop .error-text').waitFor({ timeout: 30000 });
    assert.match(await page.locator('.settings-pop .error-text').innerText(), /refused the key/, 'an add error shows on the add form');
    await row.locator('[data-cn-edit]').click();
    await page.locator('.settings-pop [data-cn-orbit-save]', { hasText: 'Save and sync' }).waitFor({ timeout: 10000 });
    assert.match(await page.locator('.settings-pop [data-st-panel]').innerText(), /Change Goal X/, 'Paste a new key opens that connection');
    assert.equal(await page.locator('.settings-pop .error-text').count(), 0, 'the change form does not carry over the add error');
    assert.equal(await page.locator('.settings-pop [data-cn-field="apiKey"]').count(), 1, 'the change form has the key field');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a voice engine load started during a save cannot bring the old engine back after the save', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`, { timeout: 120000 }); await page.locator('.pf-trigger').waitFor({ timeout: 120000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await openVoice(page); await page.waitForTimeout(1500);
    let releaseSave = () => {}, releaseLoad = () => {}, saveHeld = false, loadHeld = false, saved = false;
    const saveGate = new Promise(done => { releaseSave = done; }), loadGate = new Promise(done => { releaseLoad = done; });
    await page.route('**/api/speak/engine', async route => {
      if (route.request().method() === 'POST') { saveHeld = true; await saveGate; const reply = await route.fetch(); saved = true; return route.fulfill({ response: reply }); }
      const reply = await route.fetch(); loadHeld = true; await loadGate; await route.fulfill({ response: reply });
    });
    await pickEngine(page, 'fish');
    for (let i = 0; i < 100 && !saveHeld; i++) await page.waitForTimeout(50);
    assert.ok(saveHeld, 'test setup: the save is on its way');
    await closeSettings(page);
    await openVoice(page);
    for (let i = 0; i < 100 && !loadHeld; i++) await page.waitForTimeout(50);
    assert.ok(loadHeld, 'test setup: a load started during the save holds the old engine');
    releaseSave();
    const cachedEngine = () => page.evaluate(() => JSON.parse(localStorage.getItem('rex-desk-speak-cache') || '{}').tts?.engine);
    for (let i = 0; i < 50 && (!saved || await cachedEngine() !== 'fish'); i++) await page.waitForTimeout(100);
    assert.equal(await cachedEngine(), 'fish', 'test setup: the save landed');
    releaseLoad(); await page.waitForTimeout(1000);
    assert.equal(await cachedEngine(), 'fish', 'the cache keeps the save');
    assert.equal(await page.locator('.settings-pop [data-st-tts="engine"]').inputValue(), 'fish', 'the screen keeps the save');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test('a failed newer voice save does not hide an earlier save that worked', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-st-'));
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${base}/`, { timeout: 120000 }); await page.locator('.pf-trigger').waitFor({ timeout: 120000 });
    await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await openVoice(page); await page.waitForTimeout(1500);
    let release = () => {}, held = false, posts = 0;
    const gate = new Promise(done => { release = done; });
    await page.route('**/api/speak/engine', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      if (++posts === 1) { const reply = await route.fetch(); held = true; await gate; return route.fulfill({ response: reply }); }
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The voice service did not answer.' }) });
    });
    await pickEngine(page, 'fish');
    for (let i = 0; i < 100 && !held; i++) await page.waitForTimeout(50);
    assert.ok(held, 'test setup: the first save is on its way back');
    await pickEngine(page, 'standard');
    for (let i = 0; i < 50 && posts < 2; i++) await page.waitForTimeout(100);
    await page.waitForTimeout(300); release(); await page.waitForTimeout(1200);
    const cachedEngine = await page.evaluate(() => JSON.parse(localStorage.getItem('rex-desk-speak-cache') || '{}').tts?.engine);
    assert.equal(cachedEngine, 'fish', 'the save that worked is kept in the cache');
    assert.equal(await page.locator('.settings-pop [data-st-tts="engine"]').inputValue(), 'fish', 'and shown');
  } finally { await browser.close(); await app.close?.(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});
