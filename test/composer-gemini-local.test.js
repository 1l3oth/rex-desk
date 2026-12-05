import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

// Gemini and Local AI show their own choices under the message box, never Claude Code's: Gemini lists agy's modes and
// thinking levels, Local AI (a model talked to directly) has no effort or mode at all. What is picked goes out with the
// message. Sends are caught in the browser, so no AI runs.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });

test('Gemini and Local AI pickers show their own options and send the ones picked', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-own-pick-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const at = new Date().toISOString(), shots = process.env.REX_SHOT_DIR || dir;
  app.store.put('models', 'gemini', { id: 'gemini', items: [{ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] }, { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', efforts: ['low', 'medium', 'high', 'xhigh'] }] });
  app.store.put('models', 'local', { id: 'local', items: [{ id: 'local:ollama/qwen3:1.7b', label: 'qwen3:1.7b · on this computer', local: true }, { id: 'local:ollama/llama3.2:3b', label: 'llama3.2:3b · on this computer', local: true }] });
  app.store.put('run', 'chat-g', { id: 'chat-g', role: 'worker', title: 'Gemini chat', provider: 'gemini', model: 'gemini-4-hydrogen', permissionMode: 'manual', state: 'finished', createdAt: at });
  app.store.put('run', 'chat-l', { id: 'chat-l', role: 'worker', title: 'Local chat', provider: 'claude', model: 'local:ollama/qwen3:1.7b', permissionMode: 'bypassPermissions', effort: 'max', state: 'finished', createdAt: at });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, bypassCSP: true })).newPage();
    const sent = [];
    await page.route('**/api/runs/*/resume', route => { sent.push(route.request().postDataJSON()); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
    const open = async id => { await page.goto(`${base}/#/run/${id}`); await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' }); await page.waitForSelector('#opt-provider', { state: 'attached', timeout: 15000 }); };
    const menu = async id => { await page.locator(`.composer [data-pick="${id}"] .pick2-btn`).click(); await page.waitForSelector('.pop .pop-item'); return page.locator('.pop .pop-item').allInnerTexts(); };
    const choose = async (id, text) => { await menu(id); await page.locator('.pop .pop-item', { hasText: text }).first().click(); };
    const send = async text => { const count = sent.length; await page.locator('#draft').fill(text); await page.locator('[data-action="send"]').click(); for (let i = 0; i < 50 && sent.length === count; i++) await page.waitForTimeout(100); return sent.at(-1); };

    await open('chat-g');
    const modes = (await menu('opt-mode')).join('\n');
    for (const label of ['Skip permissions', 'Default', 'Accept edits', 'Auto', 'Plan']) assert.match(modes, new RegExp(label), `Gemini mode ${label}`);
    assert.doesNotMatch(modes, /Dangerous|Ask first|Manual/, 'no Claude Code names');
    await page.screenshot({ path: path.join(shots, 'gemini-mode-menu.png') });
    await page.keyboard.press('Escape');
    const efforts = (await menu('opt-effort')).join('\n');
    assert.match(efforts, /Extra high/); assert.doesNotMatch(efforts, /\bMax\b/, 'agy has no Max');
    await page.screenshot({ path: path.join(shots, 'gemini-effort-menu.png') });
    await page.keyboard.press('Escape');
    await choose('opt-model', 'Gemini 3.8 Flash'); await choose('opt-effort', 'Extra high'); await choose('opt-mode', 'Plan');
    const gemini = await send('Plan it');
    assert.deepEqual([gemini?.provider, gemini?.model, gemini?.effort, gemini?.permissionMode], ['gemini', 'gemini-3.8-flash', 'xhigh', 'plan']);

    await open('chat-l');
    assert.equal(await page.locator('#opt-provider').inputValue(), 'local');
    assert.equal(await page.locator('.composer [data-pick="opt-effort"] .pick2-btn').count(), 0, 'no effort picker for a local model');
    assert.equal(await page.locator('.composer [data-pick="opt-mode"] .pick2-btn').count(), 0, 'no mode picker for a local model');
    const models = (await menu('opt-model')).join('\n');
    assert.match(models, /llama3\.2:3b/); assert.doesNotMatch(models, /Opus|Sonnet/, 'only the models on this computer');
    await page.screenshot({ path: path.join(shots, 'local-model-menu.png') });
    await page.locator('.pop .pop-item', { hasText: 'llama3.2:3b' }).first().click();
    const local = await send('Hello');
    assert.deepEqual([local?.provider, local?.model, local?.effort, local?.permissionMode], ['claude', 'local:ollama/llama3.2:3b', undefined, undefined], 'no Claude effort or mode goes out with it');

    // Switching the same chat to Claude Code brings its effort and mode pickers back.
    await choose('opt-provider', 'Claude Code');
    assert.equal(await page.locator('.composer [data-pick="opt-mode"] .pick2-btn').count(), 1);
    assert.equal(await page.locator('.composer [data-pick="opt-effort"] .pick2-btn').count(), 1);
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
