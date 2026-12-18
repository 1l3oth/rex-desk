import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { chipOptions } from './helpers.js';

test('the message box chip shows and changes the AI, model, effort and permission, and the ring shows how full the context is', async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-chip-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const turns = [];
  const runnerFactory = options => ({ async start(prompt) { turns.push({ run: { ...options.run }, prompt }); options.event('context', { used: 84000, window: 200000 }); options.event('agent-text', { text: 'Done.' }); }, async interrupt() {}, close() {} });
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  const project = path.join(dir, 'projects', 'shop'); mkdirSync(path.join(project, '.git'), { recursive: true }); writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'shop' }));
  const desk = app.desk; desk.memory.scan({ roots: [path.join(dir, 'projects')] });
  const dara = desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
  await desk.specialistTurn(dara.id, { prompt: 'Hello.' });
  const runId = desk.store.get('specialist', dara.id).runId, idle = () => !['queued', 'starting', 'running'].includes(desk.store.get('run', runId).state);
  for (let i = 0; i < 200 && !idle(); i++) await new Promise(resolve => setTimeout(resolve, 25));
  await desk.resume(runId, { prompt: 'Set up.', model: 'claude-opus-5-5', effort: 'medium', permissionMode: 'auto', silent: true });
  for (let i = 0; i < 200 && !idle(); i++) await new Promise(resolve => setTimeout(resolve, 25));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'en-US', bypassCSP: true });
    await page.goto(`${base}/#/run/${runId}`); await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
    const chip = page.locator('.composer .set-chip');
    await chip.waitFor({ timeout: 20000 });

    assert.equal(await page.locator('#draft').getAttribute('placeholder'), 'Message, / for commands, hold Space to talk');
    assert.equal(await page.locator('.composer [data-pick="opt-model"]').count(), 0, 'the old pickers are gone from the foot');
    assert.deepEqual(await page.locator('.composer').evaluate(node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).borderTopWidth]), ['rgba(0, 0, 0, 0)', '0px'], 'nothing is drawn behind the floating box');
    assert.equal(await chip.locator('.chip-model').innerText(), 'Opus 5.5');
    assert.equal(await chip.locator('.chip-bars i').count(), 5, 'one bar per effort level');
    assert.equal(await chip.locator('.chip-bars i.on').count(), 2, 'medium fills two bars');
    assert.equal(await chip.locator('.chip-shield.safe').count(), 1, 'auto shows the safe shield');
    const full = await chip.getAttribute('data-tip');
    for (const part of ['Claude Code', 'Opus 5.5', 'Effort: Medium', 'Permission: Auto']) assert.ok(full.includes(part), `hover text has ${part}: ${full}`);

    await page.waitForFunction(() => document.querySelector('.composer .ring.ctx .ring-pct')?.textContent === 'Context 42%', null, { timeout: 10000 });
    await page.locator('.composer .ring.ctx').click();
    await page.locator('#ctx-panel').waitFor();
    await page.keyboard.press('Escape'); await page.mouse.click(5, 5);
    await page.locator('#ctx-panel').waitFor({ state: 'detached' });

    await chip.click();
    const pop = page.locator('.set-pop');
    assert.deepEqual(await chipOptions(page, 'opt-provider'), ['Claude Code', 'Codex', 'Gemini', 'OpenRouter', 'Local AI'], 'every AI is in the dropdown');
    await pop.locator('[data-effort="low"]').click();
    assert.equal(await chip.locator('.chip-bars i.on').count(), 1, 'low fills one bar');
    await pop.locator('[data-pick="opt-mode"] .pick2-btn').click();
    await page.locator('.pop .pop-item', { hasText: 'Plan' }).first().click();
    assert.equal(await pop.count(), 1, 'picking from the permission list keeps the popup open');
    assert.equal(await chip.locator('.chip-shield.safe').count(), 0, 'plan shows the plain shield');
    await page.screenshot({ path: path.join(process.env.REX_SHOT_DIR || dir, 'chip-open.png') });
    await page.keyboard.press('Escape');
    await pop.waitFor({ state: 'detached' });
    await chip.click(); await page.mouse.click(640, 120);
    await pop.waitFor({ state: 'detached' });

    await page.locator('#draft').fill('Next one');
    await page.locator('[data-action="send"]').click();
    for (let i = 0; i < 200 && !turns.some(turn => /Next one/.test(turn.prompt)); i++) await page.waitForTimeout(50);
    const next = turns.find(turn => /Next one/.test(turn.prompt))?.run;
    assert.deepEqual([next?.effort, next?.permissionMode], ['low', 'plan'], 'the next turn runs with what the chip picked');

    await page.setViewportSize({ width: 390, height: 844 });
    await chip.click();
    const box = await pop.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844, `the popup fits a phone screen: ${JSON.stringify(box)}`);
    const send = await page.locator('[data-action="send"]').boundingBox();
    assert.ok(send && send.x + send.width <= 390, 'send stays on screen at phone width');
    await page.screenshot({ path: path.join(process.env.REX_SHOT_DIR || dir, 'chip-phone.png') });
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { }
  }
});
