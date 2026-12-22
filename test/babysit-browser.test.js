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

test('iPhone: a manager turns on Babysit for a whole project, sees its decisions with the rule used, marks one wrong (saved as a lesson) and turns it off', { timeout: 150000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-babysit-phone-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const repo = path.join(dir, 'projects', 'shop'); mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop', dependencies: { react: '1' } }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
  git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'start');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, catchUp: false, runnerFactory });
  const { store, desk } = app;
  store.saveConfig({ ...store.config(), tourDismissed: true });
  desk.memory.scan({ roots: [path.dirname(repo)] });
  desk.memory.learnWorkflow('shop', 'Agents commit on the dev branch, never on their own branches', { by: 'person' });
  desk.babysit.batchMs = 5;
  const at = () => new Date().toISOString();
  const make = (name, extra = {}) => { const agent = desk.specialists.create({ name, projectSlug: 'shop' }), runId = `chat-${agent.id}`; store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, state: 'finished', title: name, createdAt: at(), updatedAt: at() }); store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId, ...extra }); return store.get('specialist', agent.id); };
  const boss = make('Shop Manager', { manager: true }), checkout = make('Checkout Agent'); make('Storefront Agent');
  store.event(boss.runId, 'message', { text: 'Ready to watch the shop agents.' }, true);
  const way = await relay(app.server.address().port);
  let release, browser;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'en-US', serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', 'en'); });
    const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${way.port}/#/chat/${boss.runId}`);
    await page.getByText('Ready to watch the shop agents.').first().waitFor({ timeout: 30000 });
    assert.equal(await page.locator('[data-feature="babysit"]').count(), 0, 'off: no panel');

    await page.locator('.head-more').click();
    await page.locator('[data-item="babysit"]').click();
    await page.getByRole('dialog', { name: 'Who should I watch?' }).waitFor({ timeout: 15000 });
    assert.match(await page.locator('.bby-say').innerText(), /answer from the rules you saved.*ask you a few questions first/, 'the first time it says what it learns from');
    assert.ok(await page.getByRole('button', { name: 'Pick someone first' }).isDisabled());
    await page.getByRole('button', { name: 'All of shop' }).click();
    await page.getByRole('button', { name: /Storefront Agent/ }).click();
    assert.equal(await page.locator('.bby-faces [aria-pressed=true]').count(), 1, 'taking one out of the whole project keeps the other');
    await page.getByRole('button', { name: 'All of shop' }).click();
    await page.getByRole('button', { name: 'Start babysitting 2' }).click();
    await page.locator('[data-feature="babysit"]').waitFor({ timeout: 15000 });
    assert.match(await page.locator('.bby-line').innerText(), /Babysitting 2/);
    assert.equal(store.get('babysit', boss.id).tipSeen, true, 'the tip shows once');

    const question = desk.beginAsk(checkout.runId, { kind: 'question', title: 'Which branch should I commit the coupon fix to?', request: { requestedSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] } } }, { parked: true }).id;
    await new Promise(resolve => setTimeout(resolve, 200));
    const event = store.get('babysit', boss.id).open.find(item => item.ref === `interaction:${question}`);
    await desk.babysit.decide(boss.id, { event: event.id, decision: 'answer', answer: 'Commit it on dev.', source: 'Agents commit on the dev branch, never on their own branches' });
    await page.locator('.bby-line').getByText('answered 1').waitFor({ timeout: 15000 });
    const line = await page.evaluate(() => { const box = document.querySelector('.bby-line').getBoundingClientRect(), text = document.querySelector('.bby-text'); return { left: box.left, right: innerWidth - box.right, cut: text.scrollWidth - text.clientWidth }; });
    assert.ok(line.left >= 0 && line.right >= 0 && line.cut <= 0, `the line fits the phone: ${JSON.stringify(line)}`);
    if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, 'babysit-iphone.png') });

    await page.locator('.bby-line').click();
    await page.getByRole('heading', { name: 'I answered 1 question for you. Nothing is left for you.' }).waitFor({ timeout: 20000 });
    assert.ok(await page.evaluate(() => { const row = document.querySelector('.bby-row').getBoundingClientRect(); return row.left <= 1 && innerWidth - row.right <= 1 && document.querySelector('.head-actions').getBoundingClientRect().right > innerWidth - 20; }), 'rows run edge to edge and the menu sits at the right');
    assert.equal(await page.locator('.bby-row.watch').count(), 2, 'the page lists both watched agents');
    const row = page.locator('.bby-row', { hasText: 'Which branch should I commit the coupon fix to?' });
    assert.match(await row.innerText(), /Commit it on dev\.[\s\S]*Agents commit on the dev branch, never on their own branches/, 'the question, the answer and the rule it used');

    await row.getByRole('button', { name: 'Mark as wrong' }).click();
    await page.getByRole('button', { name: 'Save as a lesson' }).click();
    await page.getByText('Write what it should do first').waitFor();
    assert.match(await row.innerText(), /The answer it gave stays\. Open Checkout Agent to change it now/);
    await page.getByLabel('What should it have done?').fill('ask me first on release weeks');
    await page.waitForTimeout(3500);
    assert.equal(await page.getByLabel('What should it have done?').inputValue(), 'ask me first on release weeks', 'a live update keeps what is typed');
    await page.getByRole('button', { name: 'Save as a lesson' }).click();
    await page.getByText('Next time: ask me first on release weeks').waitFor({ timeout: 15000 });
    assert.match(await row.innerText(), /You marked this wrong/);
    assert.ok(store.get('specialist', boss.id).lessons.some(item => /ask me first on release weeks/.test(item.text)), 'saved as a lesson on the manager');

    const second = desk.beginAsk(checkout.runId, { kind: 'question', title: 'Publish version 2.4 to the shop now?', request: { requestedSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] } } }, { parked: true }).id;
    await new Promise(resolve => setTimeout(resolve, 200));
    await desk.babysit.decide(boss.id, { event: store.get('babysit', boss.id).open.find(item => item.ref === `interaction:${second}`).id, decision: 'leave', why: 'Publishing always stays with you.' });
    await page.locator('.bby-left').getByText('Publish version 2.4 to the shop now?').waitFor({ timeout: 15000 });
    assert.ok(await page.locator('.bby-left').getByRole('button', { name: 'Answer' }).isVisible(), 'what is left has its one main button');
    assert.ok(await page.getByRole('heading', { name: /1 is left for you\./ }).isVisible());
    await desk.answer(second, { action: 'accept', content: { answer: 'Not yet' } });
    await page.locator('.bby-left').waitFor({ state: 'detached', timeout: 15000 });
    desk.babysit.post(boss.id, { agent: checkout.id, kind: 'blocker', line: 'Coupon tests fail on the phone, retrying once.' });
    await page.locator('.bby-row.stuck').first().getByText('Coupon tests fail on the phone, retrying once.').waitFor({ timeout: 15000 });
    assert.match(await page.locator('.bby-row.stuck').first().innerText(), /Checkout Agent/, 'it updates live, with no reload');
    const board = await page.evaluate(() => { const box = document.querySelector('[data-feature="babysit-dashboard"]').getBoundingClientRect(); return { right: box.right, width: innerWidth, wide: [...document.querySelectorAll('[data-feature="babysit-dashboard"] *')].filter(node => node.getBoundingClientRect().right > box.right + 1).length }; });
    assert.ok(board.right <= board.width && board.wide === 0, `the dashboard fits the phone: ${JSON.stringify(board)}`);
    if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, 'babysit-dashboard-iphone.png'), fullPage: true });
    await page.goBack();
    await page.locator('[data-feature="babysit"]').waitFor({ timeout: 15000 });

    await page.locator('.head-more').click();
    await page.locator('[data-item="babysit-off"]').click();
    await page.locator('[data-feature="babysit"]').waitFor({ state: 'detached', timeout: 15000 });
    assert.equal(store.get('babysit', boss.id).on, false);
    await page.goto(`http://127.0.0.1:${way.port}/#/babysit`);
    await page.getByRole('button', { name: 'Choose who I watch' }).waitFor({ timeout: 20000 });
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser?.close(); release?.(); way.server.closeAllConnections?.(); way.server.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
  }
});
