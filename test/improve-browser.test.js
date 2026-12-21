import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { webkit, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { webkitTurn } from './webkit-turn.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });

// The phone reaches the desk through the relay, which gives up after 30 s; this one passes everything through like it.
function relay(target) {
  const server = http.createServer((request, response) => {
    const upstream = http.request({ host: '127.0.0.1', port: target, method: request.method, path: request.url, headers: request.headers }, reply => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response); });
    upstream.setTimeout(30000, () => { upstream.destroy(); response.writeHead(504); response.end('desk did not answer'); });
    upstream.on('error', () => response.destroy());
    request.pipe(upstream);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

test('iPhone: an agent page shows Getting better: score trend, a lesson kept, a reverted one with its reason, and a skill draft waiting for the OK', { timeout: 150000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-better-phone-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const repo = path.join(dir, 'projects', 'shop'); mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
  git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'start');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, catchUp: false, runnerFactory });
  const { store, desk } = app;
  store.saveConfig({ ...store.config(), tourDismissed: true });
  desk.memory.scan({ roots: [path.dirname(repo)] });
  const agent = desk.specialists.create({ name: 'Translator', projectSlug: 'shop' }), runId = `chat-${agent.id}`;
  store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId });
  let clock = Date.parse('2026-12-01T09:00:00Z');
  const finish = async (title, sendBacks = 0) => { const task = await desk.localTasks.create({ title, project: 'shop', assignee: agent.id }); mkdirSync(path.join(store.directory, 'task-notes'), { recursive: true }); writeFileSync(path.join(store.directory, 'task-notes', `${String(task.id).replace(/[^a-z0-9._-]+/gi, '-')}.md`), '## Done\n- Read the page, change the words, run its test\n'); const started = new Date(clock += 3600000).toISOString(); store.put('task', task.id, { ...store.get('task', task.id), startedAt: started, stepHistory: Array.from({ length: sendBacks }, () => ({ to: 'Build', by: 'review: Reviewer changes', at: started })) }); const done = new Date(clock += 3600000).toISOString(); store.put('task', task.id, { ...store.get('task', task.id), status: 'done', doneAt: done }); };
  await finish('Fix the cart badge', 1);
  desk.improve.trial(agent.id, 'Run the phone tests before saying it is done', { why: 'The same correction came back' });
  for (const title of ['Translate the settings page to Korean', 'Translate the billing page to Korean', 'Translate the profile page to Korean']) await finish(title);
  desk.improve.trial(agent.id, 'Always write a long summary of every file you read', { why: 'Self-review' });
  for (const title of ['Fix the price filter', 'Fix the size picker', 'Fix the wish list']) await finish(title, 1);
  const way = await relay(app.server.address().port);
  let release, browser;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'en-US', serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', 'en'); });
    const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${way.port}/#/specialist?id=${agent.id}`);
    await page.getByRole('tab', { name: 'Getting better' }).click({ timeout: 30000 });
    await page.locator('[data-feature="getting-better"]').waitFor({ timeout: 20000 });
    assert.equal(await page.locator('.gb-bar').count(), 7, 'one bar per scored task');
    await page.getByText('Run the phone tests before saying it is done').first().waitFor();
    assert.ok(await page.locator('.gb-tag.good', { hasText: 'Kept' }).count() >= 1, 'the kept lesson');
    assert.ok(await page.locator('.gb-tag.bad', { hasText: 'Reverted' }).count() >= 1, 'the reverted lesson with its reason');
    assert.ok(await page.getByText(/Scores fell/).first().isVisible());
    assert.equal(await page.getByRole('button', { name: 'Review' }).count(), 1, 'the skill draft waits for the OK');
    const fit = await page.evaluate(() => { const box = document.querySelector('[data-feature="getting-better"]').getBoundingClientRect(); return { right: box.right, width: innerWidth, wide: [...document.querySelectorAll('[data-feature="getting-better"] *')].filter(node => node.getBoundingClientRect().right > box.right + 1).length }; });
    assert.ok(fit.right <= fit.width && fit.wide === 0, `it fits the phone: ${JSON.stringify(fit)}`);
    if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, 'better-iphone.png'), fullPage: true });
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser?.close(); release?.(); way.server.closeAllConnections?.(); way.server.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
  }
});
