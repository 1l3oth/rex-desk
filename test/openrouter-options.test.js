import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { openrouterModels, openrouterEfforts } from '../src/openrouter.js';
import { modesFor, defaultModeFor } from '../src/choices.js';
import { createApp } from '../src/server.js';

// OpenRouter shows its own choices: the models OpenRouter lists, effort only for a model that thinks (with the levels it has),
// plain mode names with no Auto (it needs Anthropic's own safety check), and a switch counts on the next turn. Nothing reaches
// OpenRouter: the model list is a fake answer and the agent's turn is a stub that keeps what it was given.
const LISTED = [
  { id: 'anthropic/claude-sonnet-5', name: 'Anthropic: Claude Sonnet 5', created: 3, pricing: { prompt: '0.000003', completion: '0.000015' }, supported_parameters: ['tools', 'reasoning'] },
  { id: 'openai/gpt-6-mini', name: 'OpenAI: GPT-6 Mini', created: 2, pricing: { prompt: '0.0000004', completion: '0.0000016' }, supported_parameters: ['tools', 'reasoning'] },
  { id: 'mistral/devstral-free', name: 'Mistral: Devstral (free)', created: 1, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] },
  { id: 'someone/no-tools', name: 'No tools', created: 4, pricing: { prompt: '0', completion: '0' }, supported_parameters: [] },
];

test('the model list comes from OpenRouter, with each model\'s own effort levels', async () => {
  const fetcher = async url => { assert.match(String(url), /openrouter\.ai\/api\/v1\/models\?supported_parameters=tools/); return { ok: true, json: async () => ({ data: LISTED }) }; };
  const models = await openrouterModels({ fetcher });
  assert.deepEqual(models.map(item => item.id), ['anthropic/claude-sonnet-5', 'mistral/devstral-free', 'openai/gpt-6-mini'], 'tool-using models only, Claude first, then free');
  assert.deepEqual(models.find(item => item.id === 'openai/gpt-6-mini').efforts, ['low', 'medium', 'high']);
  assert.deepEqual(models.find(item => item.id === 'mistral/devstral-free').efforts, [], 'a model that does not think has no effort');
  assert.deepEqual(openrouterEfforts(LISTED[0]), ['low', 'medium', 'high', 'xhigh', 'max']);
});

test('OpenRouter modes are plain words with no Auto, and an Auto default asks first instead', () => {
  const modes = modesFor('openrouter');
  assert.deepEqual(modes.map(item => item.label), ['Full access', 'Ask first', 'Accept edits', 'Plan']);
  assert.ok(!modes.some(item => /dangerous|auto/i.test(`${item.label} ${item.hint}`)));
  assert.equal(defaultModeFor('openrouter', 'auto'), 'manual');
});

test('switching the OpenRouter model, effort and mode under the message box is what the next turn runs on', async () => {
  const dir = mkdtempSync(path.join(process.env.REX_TEST_TMP || process.env.TEMP || process.cwd(), 'rex-openrouter-'));
  const shots = process.env.OPENROUTER_SHOTS || ''; if (shots) mkdirSync(shots, { recursive: true });
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const turns = [];
  const runnerFactory = options => ({ async start(prompt) { turns.push({ model: options.model, effort: options.run.effort, permissionMode: options.run.permissionMode, prompt }); options.event('agent-text', { text: 'Done.' }); options.event('agent-result', { result: 'Done.' }); return { status: 'completed' }; }, async interrupt() {}, close() {} });
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const browser = await chromium.launch();
  try {
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
    app.store.put('models', 'openrouter', { id: 'openrouter', items: await openrouterModels({ fetcher: async () => ({ ok: true, json: async () => ({ data: LISTED }) }) }) });
    app.store.put('specialist', 'ola', { id: 'ola', name: 'Ola', purpose: 'Test agent', provider: 'openrouter', createdAt: new Date().toISOString() });
    app.store.put('run', 'or-chat', { id: 'or-chat', role: 'specialist', specialistId: 'ola', title: 'Ola', provider: 'openrouter', model: 'anthropic/claude-sonnet-5', permissionMode: 'manual', sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3', state: 'finished', createdAt: new Date().toISOString() });
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true, serviceWorkers: 'block' })).newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const pick = async (id, text) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        await page.locator(`.composer [data-pick="${id}"] .pick2-btn`).click();
        const item = page.locator('.pop .pop-item', { hasText: text }).first();
        if (await item.isVisible().catch(() => false)) { await item.click(); break; }
        await page.waitForTimeout(300);
      }
      await page.waitForFunction(([field, want]) => document.getElementById(field)?.closest('[data-pick]')?.textContent.includes(want), [id, text], { timeout: 5000 });
    };
    const send = async (text, count) => {
      await page.locator('#draft').fill(text); await page.locator('[data-action="send"]').click();
      for (let i = 0; i < 100 && turns.length < count; i++) await page.waitForTimeout(100);
      for (let i = 0; i < 100 && ['queued', 'starting', 'running'].includes(app.store.get('run', 'or-chat')?.state); i++) await page.waitForTimeout(100);
      return turns[count - 1];
    };
    await page.goto(`${base}/#/run/or-chat`); await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await page.waitForSelector('#opt-mode', { state: 'attached', timeout: 45000 });
    await page.locator('.composer [data-pick="opt-mode"] .pick2-btn').click();
    const menu = await page.locator('.pop').innerText();
    assert.match(menu, /Full access[\s\S]*Ask first[\s\S]*Accept edits[\s\S]*Plan/);
    assert.doesNotMatch(menu, /Dangerous|\bAuto\b/, 'no Claude-only names and no Auto on OpenRouter');
    if (shots) await page.screenshot({ path: path.join(shots, 'openrouter-mode-menu.png') });
    await page.keyboard.press('Escape');

    // A model that does not think: the effort picker goes, and no effort is sent.
    await pick('opt-model', 'Devstral');
    await page.waitForFunction(() => !document.querySelector('.composer [data-pick="opt-effort"] .pick2-btn'), null, { timeout: 5000 });
    await pick('opt-mode', 'Plan');
    const one = await send('First', 1);
    assert.deepEqual([one?.model, one?.effort, one?.permissionMode], ['mistral/devstral-free', undefined, 'plan']);

    // A model that thinks with three levels: its effort picker offers only those, and the pick is sent.
    await pick('opt-model', 'GPT-6 Mini');
    await page.locator('.composer [data-pick="opt-effort"] .pick2-btn').click();
    const levels = await page.locator('.pop').innerText();
    assert.doesNotMatch(levels, /Extra high|\bMax\b/);
    if (shots) await page.screenshot({ path: path.join(shots, 'openrouter-effort-menu.png') });
    await page.keyboard.press('Escape');
    await pick('opt-effort', 'High');
    await pick('opt-mode', 'Full access');
    const two = await send('Second', 2);
    assert.deepEqual([two?.model, two?.effort, two?.permissionMode], ['openai/gpt-6-mini', 'high', 'bypassPermissions']);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
