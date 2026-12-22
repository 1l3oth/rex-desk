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

// The card every customer with copies sees once, without opening Settings. Nothing goes until the button is pressed.
test('copied notes: a card appears by itself, "Ask me in a week" puts it off, "Remove copies" takes them out; English, Korean, Khmer, desktop and phone', { skip: !built && 'npm run build:ui first' }, async t => {
  const app = await createApp({ dataDirectory: temporary('copies-corner'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) }), { linked, vaultCopies } = app.desk;
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true, name: 'Rex' });
  const browser = await chromium.launch(); t.after(async () => { await browser.close(); await app.close(); });
  const open = async (lang, viewport = { width: 1280, height: 800 }) => {
    const context = await browser.newContext({ viewport }); await context.addInitScript(lang => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', lang); }, lang);
    const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    const looks = page.waitForResponse(response => response.url().endsWith('/api/memory/vault-copies'));
    await page.goto(`${app.address}/`); await looks; return { page, errors, card: page.locator('#copies-card') };
  };
  const shot = async (page, name) => { if (shots) { await page.waitForTimeout(400); if (page.viewportSize().width < 500) await page.evaluate(() => { const note = document.createElement('div'); note.id = 'shot-note'; note.textContent = 'Emulated, not a real iPhone'; note.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#111;color:#fff;font:600 12px/22px system-ui;text-align:center'; document.body.append(note); }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); await page.evaluate(() => document.getElementById('shot-note')?.remove()); } };
  const none = await open('en'); await none.page.waitForTimeout(800); assert.equal(await none.card.count(), 0, 'a desk without copies never sees it');
  for (let n = 0; n < 120; n++) linked.save({ layer: 'user', name: `Page ${n}`, body: `Text ${n}`, source: 'vault' }, { by: 'Rex Desk' });
  linked.save({ layer: 'user', name: 'Page 3', body: 'Mine now.' }, { by: 'person' });
  for (const [lang, title] of [['en', 'Remove copied notes?'], ['ko', '복사된 노트를 뺄까요?'], ['km', 'យកកំណត់ចំណាំដែលបានចម្លងចេញឬទេ?']]) {
    for (const [size, viewport] of [['desktop', undefined], ['phone', { width: 390, height: 844 }]]) {
      const { page, card, errors } = await open(lang, viewport); await card.getByText(title).waitFor(); await shot(page, `${lang}-${size}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${lang} ${size}: nothing runs off the screen`); assert.deepEqual(errors, []); await page.context().close();
    }
  }
  if (shots) for (const [size, viewport] of [['desktop', undefined], ['phone', { width: 390, height: 844 }]]) { const { page, card } = await open('en', viewport); await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await card.waitFor(); await shot(page, `dark-${size}`); await page.context().close(); }
  const { page, card, errors } = await open('en'); await card.getByText('119 copies in memory').waitFor();
  assert.match(await card.innerText(), /Your own files stay where they are/); await shot(page, 'en-desktop');
  const [box, send] = await Promise.all([card.boundingBox(), page.locator('.send-btn').first().boundingBox()]); assert.ok(send && box.y + box.height <= send.y, 'the send button stays free');
  await card.locator('.uc-actions').getByRole('button', { name: 'Ask me in a week' }).click(); assert.equal(await card.count(), 0); assert.equal(vaultCopies.job, null, 'putting it off changes nothing');
  await page.reload(); await page.waitForTimeout(1200); assert.equal(await card.count(), 0, 'put off for a week');
  await page.evaluate(() => localStorage.removeItem('rex-copies-later')); await page.reload(); await card.waitFor();
  vaultCopies.wait = 400;
  await card.getByRole('button', { name: 'Remove copies' }).click(); await card.getByText(/Taking them out|Making a backup/).waitFor(); await shot(page, 'en-working'); const phone = async name => { if (!shots) return; await page.setViewportSize({ width: 390, height: 844 }); await shot(page, name); await page.setViewportSize({ width: 1280, height: 800 }); }; await phone('en-working-phone');
  await card.getByText('119 copied notes taken out').waitFor({ timeout: 60000 }); assert.equal(linked.notes().filter(note => note.source === 'vault').length, 1); await shot(page, 'en-done'); await phone('en-done-phone');
  assert.match(await card.innerText(), /memory-backups/);
  await card.getByRole('button', { name: 'OK' }).click(); assert.equal(await card.count(), 0); assert.deepEqual(errors, []);
});
