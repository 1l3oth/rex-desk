import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

const built = existsSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'app', 'index.html'));
const shots = process.env.SHOTS_DIR;

async function open(t, name, { count = 300, ...options } = {}) {
  const app = await createApp({ dataDirectory: temporary(name), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) }), { linked, vaultCopies } = app.desk;
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const browser = await chromium.launch(); t.after(async () => { await browser.close(); await app.close(); });
  for (let n = 0; n < count; n++) linked.save({ layer: 'user', name: `Page ${n}`, body: `Text ${n}`, source: 'vault' }, { by: 'Rex Desk' });
  const show = async (look = {}) => { const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 }, ...options, ...look }); await context.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); }); const page = await context.newPage(); await page.goto(`${app.address}/#/settings?tab=storage`); const card = page.locator('section[aria-labelledby="sg-copies"]'); await card.waitFor({ timeout: 30000 }); return { page, card }; };
  return { linked, vaultCopies, show };
}

test('after Stop the total stays the same: what is out and what is left add up, also when putting back was stopped', { skip: !built && 'npm run build:ui first' }, async t => {
  const { vaultCopies, show, linked } = await open(t, 'copies-total'), { page, card } = await show(), left = () => linked.notes().length, press = async name => { await card.getByRole('button', { name }).click(); await page.locator('.confirm-back .btn.primary, .confirm-back [data-confirm=yes]').first().click(); };
  vaultCopies.wait = 1200; await press(/^Take/); await card.getByText(/Taking them out: [1-9]\d* of 300/).waitFor(); await card.getByRole('button', { name: 'Stop' }).click();
  await card.getByText('of 300 taken out.').waitFor({ timeout: 10000 }); assert.ok((await card.innerText()).includes(`${300 - left()} of 300 taken out. ${left()} left.`), await card.innerText()); assert.doesNotMatch(await card.innerText(), /were copied/);
  vaultCopies.wait = 1; await press(/^(Go on|Take)/); await card.getByText('300 copied notes were taken out.').waitFor();
  vaultCopies.wait = 1200; await press(/^Put/); await card.getByText(/Putting them back: [1-9]/).waitFor(); await card.getByRole('button', { name: 'Stop' }).click();
  await card.getByText('of 300 taken out.').waitFor({ timeout: 10000 }); assert.ok(left() > 0 && (await card.innerText()).includes(`${300 - left()} of 300 taken out. ${left()} left.`), await card.innerText());
  vaultCopies.wait = 1; await press(/^(Go on|Take)/); await card.getByText('300 copied notes were taken out.').waitFor();
});

test('the backup is told in words; the link that shows it is only on the computer it is on', { skip: !built && 'npm run build:ui first' }, async t => {
  const { vaultCopies, show } = await open(t, 'copies-backup', { count: 20 }), shown = []; vaultCopies.show = () => { shown.push(vaultCopies.status().backup); return { opened: true }; };
  vaultCopies.start('remove'); await vaultCopies.job; const { card, page } = await show(); await card.getByText('A backup was kept.').waitFor(); assert.doesNotMatch(await card.innerText(), /memory-backups|ndjson/);
  await card.getByRole('button', { name: 'Show in folder' }).click(); await page.waitForTimeout(500); assert.deepEqual(shown, [vaultCopies.status().backup]); assert.equal(vaultCopies.job, null);
  const phone = await show({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile' }); await phone.card.getByText('A backup was kept.').waitFor(); assert.equal(await phone.card.getByRole('button', { name: 'Show in folder' }).count(), 0);
});

test('Settings, Storage: the card for copied notes asks first, takes them out, can stop, and puts them back', { skip: !built && 'npm run build:ui first' }, async t => {
  const app = await createApp({ dataDirectory: temporary('copies-card'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) }), { linked, vaultCopies } = app.desk;
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const browser = await chromium.launch(); t.after(async () => { await browser.close(); await app.close(); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }); await context.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); });
  const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
  const card = page.locator('section[aria-labelledby="sg-copies"]'), shot = async name => { if (shots) { await card.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  const looks = page.waitForResponse(response => response.url().endsWith('/api/memory/vault-copies'));
  await page.goto(`${app.address}/#/settings?tab=storage`); await looks; await page.getByText('Database').first().waitFor().catch(() => {});
  assert.equal(await card.count(), 0, 'nobody without copies sees the card');
  for (let n = 0; n < 300; n++) linked.save({ layer: 'user', name: `Page ${n}`, body: `Text ${n}`, source: 'vault' }, { by: 'Rex Desk' });
  linked.save({ layer: 'user', name: 'Page 3', body: 'Mine now.' }, { by: 'person' }); linked.save({ layer: 'agent', scope: 'a-1', name: 'Plan', body: 'See [[Page 9]].' });
  await page.reload(); await card.getByText('298 notes were copied').waitFor(); assert.match(await card.innerText(), /1 note stays, because it was changed after it was copied\.\s+1 note stays, because another note links to it\./); await shot('1-card');
  await card.getByRole('button', { name: 'Take the copies out' }).click(); await page.getByText('Take 298 copied notes out of memory?').waitFor(); await shot('2-ask');
  await page.getByRole('button', { name: 'Cancel' }).click(); assert.equal(vaultCopies.job, null, 'Cancel changes nothing'); assert.equal(linked.notes().length, 301);
  vaultCopies.wait = 1500;
  await card.getByRole('button', { name: 'Take the copies out' }).click(); await page.locator('.confirm-back').getByRole('button', { name: 'Take the copies out' }).click();
  await card.getByText(/Taking them out: \d+ of 298/).waitFor(); await shot('3-working'); await card.getByRole('button', { name: 'Stop' }).click();
  await card.getByRole('button', { name: 'Take out the rest' }).waitFor(); assert.match(await card.innerText(), /\d+ of 298 taken out\. \d+ left\./); await shot('4-stopped');
  vaultCopies.wait = 1;
  await card.getByRole('button', { name: 'Take out the rest' }).click(); await page.locator('.confirm-back').getByRole('button', { name: 'Take out the rest' }).click();
  await card.getByText('298 copied notes were taken out.').waitFor(); assert.equal(linked.notes().length, 3); await shot('5-done');
  await page.setViewportSize({ width: 390, height: 844 }); await shot('6-phone');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing runs off a phone screen');
  await card.getByRole('button', { name: 'Put the copies back' }).click(); await page.locator('.confirm-back').getByRole('button', { name: 'Put the copies back' }).click();
  await card.getByText('298 notes were copied').waitFor(); assert.equal(linked.notes().length, 301); assert.deepEqual(errors, []);
});
