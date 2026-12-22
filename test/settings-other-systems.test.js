import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { needsPage, quietRunner, testFolder } from './test-desk.js';

test('Settings, General names no other system, and shows the start-up switch only where it works', { skip: needsPage }, async t => {
  const { dir, remove } = testFolder('settings-systems');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner }), browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); remove(); });
  for (const supported of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.addInitScript(() => { localStorage.setItem('rex-tour-done', '1'); });
    await page.route('**/api/autostart', route => route.fulfill({ json: { supported, enabled: false } }));
    const answered = page.waitForResponse('**/api/autostart');
    await page.goto(`http://127.0.0.1:${app.server.address().port}/#/settings?tab=general`); await answered;
    const theme = page.locator('.settings-pop select[name="theme"]'); await theme.waitFor({ timeout: 30000 });
    if (supported) await page.locator('.settings-pop [name="autostart"]').waitFor({ state: 'attached' });
    else { await page.waitForTimeout(500); assert.equal(await page.locator('.settings-pop [name="autostart"]').count(), 0, 'no switch that cannot work'); assert.doesNotMatch(await page.locator('.settings-pop').innerText(), /in to Windows/); }
    assert.equal(await theme.locator('option').first().textContent(), 'Follow the system');
    await page.close();
  }
});
