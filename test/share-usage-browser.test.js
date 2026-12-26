// Settings, Account and backup: "Share usage counts", the way a person uses it, on a computer and a phone, in three languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';
import { until } from './locked-desk.js';

const shots = process.env.SHOTS_DIR, API = 'https://accounts.test', EVERY = 40;
let chrome;
test.before(async () => { chrome = await chromium.launch(); });
test.after(async () => { await chrome?.close(); });

async function settings(t, { lang = 'en', viewport = { width: 1440, height: 900 } } = {}) {
  const told = [], accountFetcher = async (url, options = {}) => { if (String(url).endsWith('/v1/pulse')) told.push(JSON.parse(options.body)); return { status: 200, ok: true, json: async () => ({ ok: true, flags: { usage_counts: true }, plan: null }) }; };
  const app = await createApp({ dataDirectory: temporary('share-usage'), port: 0, requireAccount: false, accountFetcher, accountApi: API, flagsEveryMs: EVERY, pulseEveryMs: EVERY, runnerFactory: () => ({ run: async () => ({}) }) }); t.after(() => app.close());
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  app.store.cloud.account.save({ token: 'token-1', expiresAt: '2027-12-01T00:00:00.000Z', user: { id: 'u1', name: 'Dara', email: 'dara@example.com' } }, { url: 'libsql://desk.example', expiresAt: '2027-12-01T00:00:00.000Z' });
  const context = await chrome.newContext({ viewport, deviceScaleFactor: shots ? 1.5 : 1, colorScheme: 'dark' }), errors = []; t.after(() => context.close());
  await context.addInitScript(code => { localStorage.setItem('rex-lang', code); localStorage.setItem('rex-install-guide-seen', '1'); }, lang);
  const page = await context.newPage(); page.setDefaultTimeout(120000); page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  const open = async () => { await page.goto(`${app.address}/#/settings?tab=backup`); await box.waitFor(); await box.scrollIntoViewIfNeeded(); }, box = page.locator('[data-share-usage]');
  await open(); return { app, page, box, told, open, on: () => app.store.config().shareUsage !== false };
}
const quiet = () => new Promise(resolve => { setTimeout(resolve, EVERY * 8); });

test('the switch is on at first, off sends nothing more and stays off, and on sends again', async t => {
  const { page, box, told, open, on } = await settings(t);
  assert.equal(await box.isChecked(), true); await until(() => told.length > 1, 'counts while it is on');
  await page.getByText('Share usage counts').click(); await page.getByText('Usage counts are off. Nothing is sent.').waitFor(); assert.equal(on(), false);
  await quiet(); const before = told.length; await quiet(); assert.equal(told.length, before);
  await page.reload(); await open(); assert.equal(await box.isChecked(), false);
  await box.focus(); await page.keyboard.press('Space'); await page.getByText('Usage counts are on.').waitFor(); assert.equal(on(), true); await until(() => told.length > before, 'counts again');
});

test('a change that did not get through puts the switch back and says so', async t => {
  const { page, box, on } = await settings(t);
  await page.route('**/api/config', route => route.fulfill({ status: 500, json: { error: 'The desk could not save that.' } }));
  await box.click(); await page.getByText('The desk could not save that.').waitFor(); assert.equal(await box.isChecked(), true); assert.equal(on(), true);
});

for (const [lang, name] of [['en', 'Share usage counts'], ['km', 'ចែករំលែកចំនួនប្រើប្រាស់'], ['ko', '사용 통계 공유']]) for (const [size, viewport] of [['computer', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  test(`its words are whole on a ${size} in ${lang}`, async t => {
    const { page, box } = await settings(t, { lang, viewport }), row = page.locator('label', { has: box }); assert.match(await row.innerText(), new RegExp(name));
    const { left, right, inside } = await row.evaluate(node => { const { left, right } = node.getBoundingClientRect(); return { left, right, inside: [...node.querySelectorAll('b,small')].every(text => text.scrollWidth <= text.clientWidth + 1) }; });
    assert.ok(left >= 0 && right <= viewport.width && inside, `${left} ${right}`);
    if (lang === 'ko') assert.equal(await row.locator('small').evaluate(node => getComputedStyle(node).wordBreak), 'keep-all', 'Korean breaks between words only');
    // Only the settings window: the bar above it can name projects of the computer the test runs on.
    if (shots) for (const colorScheme of ['dark', 'light']) { await page.emulateMedia({ colorScheme }); await row.evaluate(node => { for (let up = node; up; up = up.parentElement) up.scrollTop = up.scrollHeight; }); await page.waitForTimeout(300); await page.locator('.settings-pop').first().screenshot({ path: path.join(shots, `${size}-${lang}-${colorScheme}.png`) }); }
  });
}
