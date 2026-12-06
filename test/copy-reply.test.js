import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

// L464: the copy icon under an agent's reply puts the reply on the clipboard as plain text (Markdown marks gone, lines kept),
// says "Copied" for a moment, and works on a computer and a phone, in light and dark. COPY_SHOTS=<folder> saves screenshots.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' };
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const shots = process.env.COPY_SHOTS || '';
const REPLY = [
  '## Next steps',
  'Run the **build** first, then open `src/server.js:12` and check the [guide](https://example.com/guide).',
  'Second line of the same paragraph.',
  '',
  '- Install *packages*',
  '- Start the app',
  '  - on port 4317',
  '',
  '1. One',
  '2. Two',
  '',
  '> A quoted note.',
  '',
  '| Name | Port |',
  '| --- | ---: |',
  '| app | 4317 |',
  '',
  '```',
  'npm ci',
  'npm test',
  '```',
  '',
  'Done.',
].join('\n');
const EXPECTED = [
  'Next steps',
  '',
  'Run the build first, then open src/server.js:12 and check the guide (https://example.com/guide).\nSecond line of the same paragraph.',
  '',
  '- Install packages\n- Start the app\n  - on port 4317',
  '',
  '1. One\n2. Two',
  '',
  'A quoted note.',
  '',
  'Name\tPort\napp\t4317',
  '',
  'npm ci\nnpm test',
  '',
  'Done.',
].join('\n');

test('the copy icon copies an agent reply as plain text and says Copied, on a computer and a phone, light and dark', async () => {
  const dir = mkdtempSync(path.join(process.env.REX_TEST_TMP || process.env.TEMP || process.cwd(), 'rex-copy-reply-'));
  if (shots) mkdirSync(shots, { recursive: true });
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const browser = await chromium.launch();
  try {
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
    app.store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [] });
    app.store.event('main-chat', 'human-message', { text: 'What do I do next?' }, true);
    app.store.event('main-chat', 'agent-text', { text: REPLY }, true);
    const base = `http://127.0.0.1:${app.server.address().port}`;
    for (const [name, device, theme] of [['desktop-light', DESKTOP, 'light'], ['desktop-dark', DESKTOP, 'dark'], ['phone-light', PHONE, 'light'], ['phone-dark', PHONE, 'dark']]) {
      const context = await browser.newContext({ ...device, serviceWorkers: 'block' });
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
      await context.addInitScript(value => { localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-desk-theme', value); localStorage.setItem('rex-desk-skin', 'default'); localStorage.setItem('rex-desk-view', JSON.stringify({ type: 'main', id: '' })); }, theme);
      const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.goto(`${base}/#/run/main-chat`);
      const reply = page.locator('#feed-inner .msg:not(.mine)', { hasText: 'Next steps' }).last();
      await reply.waitFor({ timeout: 30000 });
      assert.equal(await page.locator('#feed-inner .msg.mine [data-copy-reply]').count(), 0, `${name}: your own message has no copy icon`);
      assert.equal(await reply.locator('[data-copy-reply]').count(), 1, `${name}: one copy icon per reply, none on its table, list or code`);
      const button = reply.locator('[data-copy-reply]');
      if (device === DESKTOP) {
        await page.mouse.move(5, 5); assert.equal(await button.evaluate(node => getComputedStyle(node).opacity), '0', `${name}: hidden until hover`);
        await reply.hover(); await page.waitForFunction(node => getComputedStyle(node).opacity === '1', await button.elementHandle());
      } else assert.ok(Number(await button.evaluate(node => getComputedStyle(node).opacity)) > 0, `${name}: always there on a phone`);
      if (device === PHONE) await button.tap(); else await button.click();
      await reply.locator('.copy-reply.done .copy-note', { hasText: 'Copied' }).waitFor({ timeout: 3000 });
      assert.equal(await page.evaluate(() => navigator.clipboard.readText().then(text => text.replace(/\r\n/g, '\n'))), EXPECTED, `${name}: the clipboard holds the plain text (Windows stores its line breaks as CRLF)`);
      const look = await button.evaluate(node => ({ color: getComputedStyle(node).color, theme: document.documentElement.dataset.theme || '' }));
      assert.notEqual(look.color, 'rgba(0, 0, 0, 0)', `${name}: the confirmation is visible`);
      if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
      await reply.locator('.copy-reply.done').waitFor({ state: 'detached', timeout: 4000 });
      assert.deepEqual(errors, [], `${name}: no page errors`);
      await context.close();
    }
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
