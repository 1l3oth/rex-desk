import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { CodexRunner, codexPermissions, codexEffort, codexTool } from '../src/codex.js';
import { modesFor } from '../src/choices.js';
import { createApp } from '../src/server.js';

// L413: Codex shows its own permission levels (Workspace, Auto-review, Read only, Full access, as its permission profiles and
// approvals reviewer name them), never Claude's "Dangerous"; each model's own effort levels; and a model, effort or mode
// switched between turns, on a computer or a phone, is what Codex really gets on the next turn.
const MODELS = [
  { id: 'gpt-6-luna', label: 'GPT-6-Luna', hint: 'Fast and affordable model for easier tasks.', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna', hint: 'Legacy fast model for simpler tasks.', efforts: ['low', 'medium', 'high', 'xhigh'] },
];

// A fake app-server: records every request and ends each turn with a short reply.
function fakeCodex() {
  const calls = [];
  const clientFactory = options => ({
    open: async () => {}, close() {},
    request: async (method, params) => {
      calls.push({ method, params });
      if (method === 'account/read') return { account: { type: 'chatgpt' } };
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 't1' } };
      if (method === 'turn/start') {
        const id = `u${calls.length}`;
        setTimeout(() => {
          options.onNotification('turn/started', { threadId: 't1', turn: { id } });
          options.onNotification('item/completed', { threadId: 't1', item: { type: 'agentMessage', text: 'Done.' } });
          options.onNotification('turn/completed', { threadId: 't1', turn: { id, status: 'completed' } });
        }, 5);
        return { turn: { id } };
      }
      return {};
    },
  });
  return { calls, clientFactory, turns: () => calls.filter(call => call.method === 'turn/start').map(call => call.params) };
}

test('Codex lists its own permission levels, with no Claude mode names', () => {
  const modes = modesFor('codex');
  assert.deepEqual(modes.map(item => item.label), ['Workspace', 'Auto-review', 'Read only', 'Full access']);
  assert.ok(!modes.some(item => /dangerous|accept edits|plan/i.test(`${item.label} ${item.hint}`)));
  assert.deepEqual(codexPermissions('manual', ['D:/w']), { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'workspace-write', sandboxPolicy: { type: 'workspaceWrite', writableRoots: ['D:/w'], networkAccess: false } });
  assert.equal(codexPermissions('auto').approvalsReviewer, 'auto_review', 'Auto-review is Codex\'s own reviewer');
  assert.equal(codexPermissions('plan').sandbox, 'read-only');
  assert.equal(codexPermissions('bypassPermissions').sandbox, 'danger-full-access');
  assert.throws(() => codexPermissions('dontAsk'), /Workspace, Auto-review, Read only or Full access/);
});

test('the effort sent is one the model has: Max stays Max on a model with it, and goes to Extra high on one without', () => {
  assert.equal(codexEffort('max', MODELS[0].efforts), 'max');
  assert.equal(codexEffort('max', MODELS[1].efforts), 'xhigh');
  assert.equal(codexEffort('medium', MODELS[1].efforts), 'medium');
  assert.equal(codexEffort('high', []), 'high', 'an unknown model list passes the pick on');
});

test('a switch between turns reaches Codex: the next turn has the new model, effort and permission level', async () => {
  const fake = fakeCodex(), run = { permissionMode: 'manual', effort: 'max' };
  const first = new CodexRunner({ run, model: 'gpt-6-luna', efforts: MODELS[0].efforts, cwd: process.cwd(), clientFactory: fake.clientFactory });
  await first.start('One');
  const second = new CodexRunner({ run: { ...run, sessionId: 't1', permissionMode: 'auto', effort: 'max' }, model: 'gpt-5.6-luna', efforts: MODELS[1].efforts, cwd: process.cwd(), clientFactory: fake.clientFactory });
  await second.start('Two');
  const [one, two] = fake.turns();
  assert.deepEqual([one.model, one.effort, one.approvalPolicy, one.approvalsReviewer, one.sandboxPolicy.type], ['gpt-6-luna', 'max', 'on-request', 'user', 'workspaceWrite']);
  assert.deepEqual([two.model, two.effort, two.approvalPolicy, two.approvalsReviewer, two.sandboxPolicy.type], ['gpt-5.6-luna', 'xhigh', 'on-request', 'auto_review', 'workspaceWrite']);
  const resumed = fake.calls.find(call => call.method === 'thread/resume').params;
  assert.deepEqual([resumed.model, resumed.approvalsReviewer, resumed.sandbox], ['gpt-5.6-luna', 'auto_review', 'workspace-write']);
});

test('Codex\'s streamed words and every tool it uses show in the chat, each with what it worked on and its end', () => {
  const events = [], runner = new CodexRunner({ run: {}, event: (kind, data) => events.push({ kind, ...data }) });
  runner.threadId = 't1';
  const item = (method, value) => runner.notification(method, { threadId: 't1', item: value });
  runner.notification('item/agentMessage/delta', { threadId: 't1', itemId: 'm1', delta: 'Fixing the ' });
  item('item/started', { id: 'f1', type: 'fileChange', changes: [{ path: 'src/cart.js' }] });
  item('item/completed', { id: 'f1', type: 'fileChange', status: 'completed', changes: [{ path: 'src/cart.js' }] });
  item('item/started', { id: 'w1', type: 'webSearch', query: 'node 24 fetch' });
  item('item/completed', { id: 'w1', type: 'webSearch', query: 'node 24 fetch' });
  item('item/started', { id: 'p1', type: 'mcpToolCall', server: 'desk', tool: 'desk_message', arguments: { text: 'hi' }, status: 'inProgress' });
  item('item/completed', { id: 'p1', type: 'mcpToolCall', tool: 'desk_message', status: 'completed', result: { content: [{ type: 'text', text: 'sent' }] } });
  assert.deepEqual(events.find(event => event.kind === 'agent-text-partial')?.text, 'Fixing the ');
  const tools = events.filter(event => event.kind === 'agent-tool').map(event => [event.tool, JSON.stringify(event.input)]);
  assert.deepEqual(tools, [['Edit', '{"file_path":"src/cart.js"}'], ['WebSearch', '{"query":"node 24 fetch"}'], ['desk_message', '{"text":"hi"}']]);
  assert.deepEqual(events.filter(event => event.kind === 'agent-tool-result').map(event => event.id), ['f1', 'w1', 'p1'], 'no tool stays running');
  assert.equal(events.find(event => event.id === 'p1' && event.kind === 'agent-tool-result').text, 'sent');
  assert.deepEqual(codexTool({ type: 'commandExecution', command: 'npm test' }), { tool: 'commandExecution', input: { command: 'npm test' } });
});

// The whole path in a browser, on a computer and then a phone-size screen (the phone web app is this same page): pick the
// model, effort and mode under the message box, send, and the Codex turn that runs has exactly those.
test('switching Codex model, effort and mode under the message box, on a computer and a phone, is what the next turn runs on', async () => {
  const dir = mkdtempSync(path.join(process.env.REX_TEST_TMP || process.env.TEMP || process.cwd(), 'rex-codex-modes-'));
  const shots = process.env.CODEX_SHOTS || ''; if (shots) mkdirSync(shots, { recursive: true });
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const fake = fakeCodex();
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: options => new CodexRunner({ ...options, clientFactory: fake.clientFactory }) });
  const browser = await chromium.launch();
  try {
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
    app.store.put('models', 'codex', { id: 'codex', items: MODELS });
    app.store.put('specialist', 'cody', { id: 'cody', name: 'Cody', purpose: 'Test agent', provider: 'codex', createdAt: new Date().toISOString() });
    app.store.put('run', 'codex-chat', { id: 'codex-chat', role: 'specialist', specialistId: 'cody', title: 'Cody', provider: 'codex', model: 'gpt-6-luna', permissionMode: 'manual', sessionId: 't1', state: 'finished', createdAt: new Date().toISOString() });
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const pick = async (page, id, text) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        await page.locator(`.composer [data-pick="${id}"] .pick2-btn`).click();
        const item = page.locator('.pop .pop-item', { hasText: text }).first();
        if (await item.isVisible().catch(() => false)) { await item.click(); break; }
        await page.waitForTimeout(300);
      }
      await page.waitForFunction(([field, want]) => document.getElementById(field)?.closest('[data-pick]')?.textContent.includes(want), [id, text], { timeout: 5000 });
    };
    const send = async (page, text, count) => {
      await page.locator('#draft').fill(text); await page.locator('[data-action="send"]').click();
      for (let i = 0; i < 100 && fake.turns().length < count; i++) await page.waitForTimeout(100);
      for (let i = 0; i < 100 && !['finished', 'completed', 'stopped'].includes(app.store.get('run', 'codex-chat')?.state); i++) await page.waitForTimeout(100);
      return fake.turns()[count - 1];
    };
    const open = async page => { await page.goto(`${base}/#/run/codex-chat`); await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' }); await page.waitForSelector('#opt-mode', { state: 'attached', timeout: 20000 }); };

    // A computer.
    const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', bypassCSP: true });
    const page = await desk.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await open(page);
    await page.locator('.composer [data-pick="opt-mode"] .pick2-btn').click();
    const menu = await page.locator('.pop').innerText();
    assert.match(menu, /Workspace[\s\S]*Auto-review[\s\S]*Read only[\s\S]*Full access/);
    assert.doesNotMatch(menu, /Dangerous|Accept edits|\bPlan\b/, 'no Claude mode names on Codex');
    if (shots) await page.screenshot({ path: path.join(shots, 'codex-mode-menu-desktop.png') });
    await page.keyboard.press('Escape');
    await pick(page, 'opt-model', 'GPT-5.6-Luna');
    await page.locator('.composer [data-pick="opt-effort"] .pick2-btn').click();
    assert.doesNotMatch(await page.locator('.pop').innerText(), /\bMax\b/, 'GPT-5.6-Luna has no Max effort, so it is not offered');
    await page.keyboard.press('Escape');
    await pick(page, 'opt-effort', 'Extra high');
    await pick(page, 'opt-mode', 'Auto-review');
    const one = await send(page, 'First, on the computer', 1);
    assert.deepEqual([one?.model, one?.effort, one?.approvalsReviewer, one?.sandboxPolicy?.type], ['gpt-5.6-luna', 'xhigh', 'auto_review', 'workspaceWrite']);
    assert.deepEqual(errors, []);
    await desk.close();

    // A phone: the same chat, switched again.
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', bypassCSP: true });
    const mobile = await phone.newPage(); const phoneErrors = []; mobile.on('pageerror', error => phoneErrors.push(error.message));
    await open(mobile);
    await pick(mobile, 'opt-model', 'GPT-6-Luna');
    await pick(mobile, 'opt-effort', 'Max');
    await mobile.locator('.composer [data-pick="opt-mode"] .pick2-btn').click();
    if (shots) await mobile.screenshot({ path: path.join(shots, 'codex-mode-menu-phone.png') });
    await mobile.keyboard.press('Escape');
    await pick(mobile, 'opt-mode', 'Full access');
    const two = await send(mobile, 'Then, on the phone', 2);
    assert.deepEqual([two?.model, two?.effort, two?.approvalPolicy, two?.sandboxPolicy?.type], ['gpt-6-luna', 'max', 'never', 'dangerFullAccess']);
    assert.deepEqual(phoneErrors, []);
    await phone.close();
  } finally {
    await browser.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
  }
});
