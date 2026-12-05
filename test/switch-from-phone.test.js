import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';

// L415: a model, effort and mode picked on the phone (through the relay) reach the agent's next turn, and a change made later
// on another device shows on the phone instead of the phone's own old pick. The AI is a stub that keeps what each turn got.
test('a model, effort and mode switched on the phone through the relay reach the agent, and a later change shows on the phone', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-switch-phone-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const turns = [];
  const runnerFactory = options => ({ async start(prompt) { turns.push({ run: { ...options.run }, prompt }); options.event('session', { sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3' }); options.event('agent-text', { text: `Reply on ${options.run.model || 'the default model'}` }); }, async interrupt() {}, close() {} });
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const project = path.join(dir, 'projects', 'shop'); mkdirSync(path.join(project, '.git'), { recursive: true }); writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'shop' }));
  const desk = app.desk; desk.memory.scan({ roots: [path.join(dir, 'projects')] });
  const dara = desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
  await desk.specialistTurn(dara.id, { prompt: 'Hello.' });
  const runId = desk.store.get('specialist', dara.id).runId, idle = () => !['queued', 'starting', 'running'].includes(desk.store.get('run', runId).state);
  for (let i = 0; i < 200 && !idle(); i++) await new Promise(resolve => setTimeout(resolve, 25));
  // The phone comes in through the relay, approved once with its code.
  desk.phoneRelay.save({ enabled: true });
  const waiting = desk.phoneRelay.pendingFor({ id: 'phone-1', name: 'Pixel', account: 'user-2' }); desk.phoneRelay.approve(waiting.ref, waiting.code);
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, bypassCSP: true, extraHTTPHeaders: { 'x-rex-relay': desk.phoneRelay.secret, 'x-rex-relay-device': 'phone-1', 'x-rex-relay-name': 'Pixel', 'x-rex-relay-account': 'user-2' } });
    const page = await context.newPage();
    const relayed = []; page.on('request', request => { if (/\/api\/runs\/[^/]+\/(resume|say)$/.test(request.url())) relayed.push(request.headers()['x-rex-relay'] === desk.phoneRelay.secret); });
    const value = id => page.locator(`#${id}`).inputValue();
    const choose = async (pick, text) => { for (let tries = 0; ; tries++) { await page.locator(`.composer [data-pick="${pick}"] .pick2-btn`).click(); const item = page.locator('.pop .pop-item', { hasText: text }).first(); try { await item.waitFor({ timeout: 5000 }); await item.click(); return; } catch (error) { if (tries >= 2) throw error; } } };
    await page.goto(`${base}/#/run/${runId}`); await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    await page.waitForSelector('#opt-model', { state: 'attached', timeout: 20000 });

    await choose('opt-model', 'Haiku 5.5'); await choose('opt-effort', 'Low'); await choose('opt-mode', 'Plan');
    await page.locator('#draft').fill('Switch on the phone');
    await page.locator('[data-action="send"]').click();
    for (let i = 0; i < 200 && !turns.some(turn => /Switch on the phone/.test(turn.prompt)); i++) await page.waitForTimeout(50);
    const turn = turns.find(item => /Switch on the phone/.test(item.prompt))?.run;
    assert.ok(relayed.length && relayed.every(Boolean), 'the message went through the relay path');
    assert.deepEqual([turn?.model, turn?.effort, turn?.permissionMode], ['claude-haiku-5-5', 'low', 'plan'], 'the agent\'s next turn ran on what the phone picked');
    await page.waitForFunction(() => document.getElementById('opt-model')?.value === 'claude-haiku-5-5', null, { timeout: 10000 });

    // Later the person switches the same chat on another device; its message reaches this desk with the new values.
    for (let i = 0; i < 200 && !idle(); i++) await page.waitForTimeout(25);
    await desk.resume(runId, { prompt: 'Switch on the laptop', model: 'claude-opus-5-5', effort: 'high', permissionMode: 'manual', silent: true });
    await page.waitForFunction(() => document.getElementById('opt-model')?.value === 'claude-opus-5-5' && document.getElementById('opt-mode')?.value === 'manual', null, { timeout: 15000 });
    assert.deepEqual([await value('opt-model'), await value('opt-effort'), await value('opt-mode')], ['claude-opus-5-5', 'high', 'manual'], 'the phone shows the new values, not its own old pick');
    await page.screenshot({ path: path.join(process.env.REX_SHOT_DIR || dir, 'switch-from-phone.png') });

    // The phone's next message, with nothing picked again, keeps them.
    await page.locator('#draft').fill('Next one');
    await page.locator('[data-action="send"]').click();
    for (let i = 0; i < 200 && !turns.some(item => /Next one/.test(item.prompt)); i++) await page.waitForTimeout(50);
    const next = turns.find(item => /Next one/.test(item.prompt))?.run;
    assert.deepEqual([next?.model, next?.effort, next?.permissionMode], ['claude-opus-5-5', 'high', 'manual']);
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
