import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { now, thisComputer } from '../src/store.js';

// Status and count words the app writes itself, in a desk where Rex Agent finished, one agent waits on a question and its clone works.
const NAMES = ['Shop Manager', 'Checkout Agent', 'Storefront Agent', 'Docs Writer', 'Release Bot', 'Checkout Agent 2', 'Launch planning'];
const SLUGS = ['shop', 'docs', 'rex-desk'];
const BRANDS = ['Rex', 'Agent', 'Desk', 'Claude', 'Code', 'Codex', 'Gemini', 'MCP', 'AI', 'Opus', 'Sonnet', 'Haiku', 'GPT'];

test('status words, counts and chips show in Korean and Khmer, and the title pill, rows and filter chips agree on who works', { timeout: 240000 }, async () => {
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
  make(0, 'Shop Manager', 'shop'); make(1, 'Checkout Agent', 'shop', 'running'); make(2, 'Storefront Agent', 'shop'); make(3, 'Docs Writer', 'docs'); make(4, 'Release Bot', 'rex-desk');
  make(-1, 'Checkout Agent 2', 'shop', 'running', { id: '8f1c2a10-0000-4000-8000-000000000009', shadowOf: ids[1] });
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
        ['desktop', { viewport: { width: 1280, height: 800 } }, ['.rail .item .sub', '.rail .sec-name', '.rail .places [aria-label]', '.win-working', '.chat-head .ch-sub', '.set-chip .chip-model', '.side .aps-row', '.su-toggle']],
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
        if (look === 'phone') {
          const chips = await page.locator('.rail-states .state-chip').allTextContents();
          assert.equal(chips.length, 1, 'the phone shows only Working: a chip with nothing in it hides, and Needs you has its own tab');
        }
        if (look === 'desktop') {
          const pill = await page.locator('.win-working').textContent();
          assert.match(pill, /Checkout Agent 2/, 'the title pill names the one working clone');
          const catalog = JSON.parse(readFileSync(new URL(`../public/i18n/${lang}.json`, import.meta.url), 'utf8'));
          const row = await page.locator(`.rail .drag-row[data-drag-id="${ids[1]}"] .item .sub`).first().innerText();
          assert.ok(row.includes(catalog['1 clone working']), `the parent row says its clone works: ${row}`);
          assert.equal(await page.locator('.set-chip .chip-model').innerText(), catalog['Model: {0}'].replace('{0}', catalog.Default), 'the AI\'s Default model shows translated');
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
