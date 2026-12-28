import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { now, thisComputer } from '../src/store.js';

// Status and count words the app writes itself, in a desk where Rex Agent finished, one agent waits on a question while its clone works, and one is replying.
const NAMES = ['Shop Manager', 'Checkout Agent', 'Storefront Agent', 'Docs Writer', 'Release Bot', 'Checkout Agent 2', 'Launch planning'];
const SLUGS = ['shop', 'docs', 'rex-desk'];
const BRANDS = ['Rex', 'Agent', 'Desk', 'Claude', 'Code', 'Codex', 'Gemini', 'MCP', 'AI', 'Opus', 'Sonnet', 'Haiku', 'GPT'];

test('status words and counts show in Korean and Khmer: rows, the phone list and the list of who works now', { timeout: 240000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-status-words-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); mkdirSync(process.env.REX_DESK_MEMORY);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const { store, desk } = app;
  store.saveConfig({ ...store.config(), tourDismissed: true, name: 'Rex' });
  store.put('models', 'list', { items: [{ id: 'default', label: 'Default (recommended)' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }] });
  store.saveConfig({ ...store.config(), models: { claude: 'default' } });
  const mainRun = randomUUID();
  store.put('run', mainRun, { id: mainRun, role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: now(), taskIds: [] });
  store.event(mainRun, 'message', { text: 'Morning.' }, true);
  const ids = [1, 2, 3, 4, 5].map(n => `8f1c2a10-0000-4000-8000-00000000000${n}`);
  const make = (i, name, projectSlug, state = 'finished', extra = {}) => { const id = extra.id || ids[i], runId = `chat-${id}`; store.put('run', runId, { id: runId, role: 'specialist', specialistId: id, state, title: name, createdAt: now(), updatedAt: now() }); store.put('specialist', id, { id, name, projectSlug, runId, createdAt: now(), ...extra }); return id; };
  make(0, 'Shop Manager', 'shop'); make(1, 'Checkout Agent', 'shop', 'running'); make(2, 'Storefront Agent', 'shop', 'running'); make(3, 'Docs Writer', 'docs'); make(4, 'Release Bot', 'rex-desk');
  make(-1, 'Checkout Agent 2', 'shop', 'running', { id: '8f1c2a10-0000-4000-8000-000000000009', shadowOf: ids[1] });
  // One agent is on a task run: only then its status is "Working on #…", which the list of who works now has to translate itself.
  store.put('task', 'launch', { id: 'launch', taskNumber: 4812, title: 'Launch planning', projectSlug: 'rex-desk', source: 'local', active: true, createdAt: now() });
  store.put('run', 'launch-run', { id: 'launch-run', role: 'worker', specialistId: ids[4], taskId: 'launch', taskIds: ['launch'], state: 'running', title: 'Launch planning', createdAt: now(), updatedAt: now() });
  const ask = randomUUID(); store.put('interaction', ask, { id: ask, runId: `chat-${ids[1]}`, kind: 'question', title: 'Use the new payment API?', state: 'pending', createdAt: now() });
  desk.rooms.create('Launch planning', [ids[0], ids[3]]);
  const port = app.server.address().port;
  const device = String(thisComputer() || os.hostname());
  const allowed = new Set([...NAMES, ...SLUGS, ...BRANDS, device, 'Ctrl', 'Playbook'].flatMap(text => text.match(/[A-Za-z][A-Za-z'-]{2,}/g) || []).map(word => word.toLowerCase()));
  const english = text => (text.match(/[A-Za-z][A-Za-z'-]{2,}/g) || []).filter(word => !allowed.has(word.toLowerCase()));
  let browser;
  try {
    browser = await chromium.launch();
    for (const lang of ['ko', 'km']) {
      for (const [look, options, places] of [
        ['desktop', { viewport: { width: 1280, height: 800 } }, ['.rail .item .sub', '.rail .rail-tabs button', '.rail .plate', '.rail .seat', '.rail .places [aria-label]', '.rail .tool .word', '.win-working', '.chat-head .ch-sub', '.set-chip .chip-model', '.side .aps-row', '.su-toggle']],
        ['phone', devices['Pixel 7'], ['.m-sub', '.rail-states', '.m-tabs', '.m-head h2']],
      ]) {
        const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
        await context.addInitScript(({ lang, desktop }) => { localStorage.setItem('rex-lang', lang); localStorage.setItem('rex-install-guide-seen', '1'); if (desktop) window.__REX_SHELL = 'windows'; }, { lang, desktop: look === 'desktop' });
        const page = await context.newPage();
        await page.goto(`http://127.0.0.1:${port}/?lang=${lang}#/chat`);
        await page.locator(look === 'desktop' ? '.rail .item' : '.m-row').first().waitFor({ timeout: 30000 });
        await page.waitForTimeout(1500);
        const texts = await page.evaluate(places => places.flatMap(selector => [...document.querySelectorAll(selector)].filter(node => node.getClientRects().length).map(node => ({ selector, text: (node.getAttribute('aria-label') && !node.textContent.trim() ? node.getAttribute('aria-label') : node.innerText).replace(/\s+/g, ' ').trim() }))), places);
        assert.ok(texts.length > 3, `${lang} ${look}: found the status texts`);
        const leaks = texts.filter(item => english(item.text).length).map(item => `${item.selector}: "${item.text}"`);
        assert.deepEqual(leaks, [], `${lang} ${look}: app status and count words show in English`);
        if (look === 'desktop') {
          await page.locator('.win-working').click();
          const working = await page.locator('#wk-pop .wk-row').allInnerTexts();
          assert.ok(working.some(text => text.includes('#4812')), `${lang}: the agent on a task is in the list of who works now`);
          assert.deepEqual(working.filter(text => english(text).length), [], `${lang}: the list of who works now shows in English`);
        }
        await context.close();
      }
    }
  } finally {
    await browser?.close();
    await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
  }
});
