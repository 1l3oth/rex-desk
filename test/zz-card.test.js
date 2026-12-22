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

test('Settings, Storage: the card for copied notes asks first, takes them out, can stop, and puts them back', { skip: !built && 'npm run build:ui first' }, async t => {
  const T0 = Date.now(), tick = name => console.log(`TICK ${name} ${Date.now() - T0}`); let worst = 0, last = Date.now(); const lag = setInterval(() => { worst = Math.max(worst, Date.now() - last - 50); last = Date.now(); }, 50); t.after(() => { clearInterval(lag); console.log(`TICK worst-server-pause ${worst}`); });
  const app = await createApp({ dataDirectory: temporary('copies-card'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) }), { linked, vaultCopies } = app.desk;
  const browser = await chromium.launch(); t.after(async () => { await browser.close(); await app.close(); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }); await context.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); });
  tick('open'); const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
  const card = page.locator('section[aria-labelledby="sg-copies"]'), shot = async name => { if (shots) { await card.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  const looks = page.waitForResponse(response => response.url().endsWith('/api/memory/vault-copies'));
  await page.goto(`${app.address}/#/settings?tab=storage`); await looks; await page.getByText('Database').first().waitFor().catch(() => {});
  assert.equal(await card.count(), 0, 'nobody without copies sees the card');
  tick('first-page'); for (let n = 0; n < 300; n++) linked.save({ layer: 'user', name: `Page ${n}`, body: `Text ${n}`, source: 'vault' }, { by: 'Rex Desk' });
  linked.save({ layer: 'user', name: 'Page 3', body: 'Mine now.' }, { by: 'person' }); linked.save({ layer: 'agent', scope: 'a-1', name: 'Plan', body: 'See [[Page 9]].' });
  tick('saved'); worst = 0; await page.reload({ timeout: 120000 }); tick('reloaded'); console.log('TICK pause-in-reload ' + worst); await card.getByText('298 notes were copied').waitFor(); assert.match(await card.innerText(), /Kept: 2 \(1 changed after the copy, 1 linked/); await shot('1-card');
  await card.getByRole('button', { name: 'Take them out' }).click(); await page.getByText('Take 298 copied notes out of memory?').waitFor(); await shot('2-ask');
  await page.getByRole('button', { name: 'Cancel' }).click(); assert.equal(vaultCopies.job, null, 'Cancel changes nothing'); assert.equal(linked.notes().length, 301);
  tick('card'); vaultCopies.wait = 1500;
  await card.getByRole('button', { name: 'Take them out' }).click(); await page.locator('.confirm-back').getByRole('button', { name: 'Take them out' }).click();
  await card.getByText(/Taking them out: \d+ of 298/).waitFor(); await shot('3-working'); await card.getByRole('button', { name: 'Stop' }).click();
  await card.getByRole('button', { name: 'Go on' }).waitFor(); assert.match(await card.innerText(), /Stopped\. \d+ are out so far\./); await shot('4-stopped');
  tick('stopped'); vaultCopies.wait = 1;
  await card.getByRole('button', { name: 'Go on' }).click(); await page.locator('.confirm-back').getByRole('button', { name: 'Take them out' }).click();
  await card.getByText('298 copied notes were taken out.').waitFor(); assert.equal(linked.notes().length, 3); await shot('5-done');
  tick('out'); await page.setViewportSize({ width: 390, height: 844 }); await shot('6-phone');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing runs off a phone screen');
  await card.getByRole('button', { name: 'Put them back' }).click(); await page.locator('.confirm-back').getByRole('button', { name: 'Put them back' }).click();
  await card.getByText('298 notes were copied').waitFor(); assert.equal(linked.notes().length, 301); assert.deepEqual(errors, []);
});
