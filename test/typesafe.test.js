import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, defaults, now } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { askTypesafe, typesafeEndpoint, severityQuestion, issueState } from '../src/typesafe.js';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const idle = () => ({ start: async () => ({ status: 'completed' }), interrupt: async () => {}, close() {} });
const reply = body => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

test('TypeSafe is asked through OpenRouter System One with typed questions and the OpenRouter key', async () => {
  let request;
  const fetcher = async (url, options) => { request = { url, options, body: JSON.parse(options.body) }; return reply({ model: 'typesafe/jev-1.13', answers: { severity: { type: 'score', score: 3 } }, usage: {} }); };
  const result = await askTypesafe({ apiKey: 'or-key', state: issueState({ title: 'Blank preview' }), questions: { severity: severityQuestion }, fetcher });
  assert.equal(request.url, typesafeEndpoint);
  assert.equal(request.options.headers.Authorization, 'Bearer or-key');
  assert.equal(request.body.model, '~typesafe/jev-latest');
  assert.equal(request.body.state.title, 'Blank preview'); assert.equal(request.body.questions.severity.type, 'score');
  assert.equal(result.answers.severity.score, 3);
  await assert.rejects(askTypesafe({ apiKey: 'bad', state: {}, questions: {}, fetcher: async () => new Response(JSON.stringify({ error: { message: 'No auth credentials found' } }), { status: 401 }) }), /\(401\): No auth credentials found/);
});

test('agents type the saved test account through placeholders and never read the password back', async () => {
  const http = await import('node:http');
  const site = http.createServer((request, response) => { response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<!doctype html><title>Sign in</title><input id="user"><input id="pass" type="password" oninput="document.getElementById(\'echo\').textContent = this.value"><p id="echo"></p>'); });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  const store = new Store(temporary('account'));
  store.saveConfig({ ...defaults, testAccounts: [{ id: 'local', site: '127.0.0.1', username: 'qa@example.invalid', password: 'S3cret-Test!' }] });
  assert.deepEqual(store.publicConfig().testAccounts, [{ id: 'local', site: '127.0.0.1', username: 'qa@example.invalid', hasPassword: true }]);
  const desk = new Desk(store, { root: temporary('account-root'), runnerFactory: idle });
  store.put('task', 't', { id: 't', title: 'Login check', active: true });
  store.put('run', 'w', { id: 'w', role: 'worker', taskId: 't', state: 'running', createdAt: now() });
  // The preview a run starts is the browser here; this test is about the placeholders, so the page is opened directly.
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const origin = `http://127.0.0.1:${site.address().port}`;
  await page.goto(`${origin}/`);
  desk.evidence.sessions.set('w', { browser, context, page, baseUrl: origin, assertions: [], actions: 0 });
  try {
    await assert.rejects(desk.evidence.action('w', { action: 'fill', selector: '#user', value: '{{test.password}}' }), /only be typed into a password field/);
    await desk.evidence.action('w', { action: 'fill', selector: '#user', value: '{{test.username}}' });
    assert.equal(await page.inputValue('#user'), 'qa@example.invalid');
    const filled = await desk.evidence.action('w', { action: 'fill', selector: '#pass', value: '{{test.password}}' });
    assert.equal(await page.inputValue('#pass'), 'S3cret-Test!', 'The real password reaches the field');
    assert.equal(filled.text.includes('S3cret-Test!'), false, 'An echoed password is masked');
    assert.match(filled.text, /\[test password\]/);
    assert.equal(store.events('w').some(event => JSON.stringify(event).includes('S3cret-Test!')), false, 'The journal never records it');
  } finally { desk.evidence.sessions.delete('w'); await browser.close(); await desk.evidence.stopAll(); site.close(); store.close(); }
});

test('sync keeps "Development Completed" out by default, and exact statuses win when chosen', async () => {
  const { matchesTaskStatus } = await import('../src/providers.js');
  const task = (statusName, statusCategory) => ({ statusName, statusCategory });
  assert.equal(matchesTaskStatus(task('Request', '0')), true);
  assert.equal(matchesTaskStatus(task('Re-request', '0')), true);
  assert.equal(matchesTaskStatus(task('In Development', '1')), true);
  assert.equal(matchesTaskStatus(task('Development Completed', '1')), false, 'Done-sounding names in the In progress group wait for QA');
  assert.equal(matchesTaskStatus(task('Development Completed', '1'), 'unfinished'), true, 'All unfinished still includes them');
  assert.equal(matchesTaskStatus(task('In Development', '1'), 'active', ['Request', 'Re-request']), false, 'Exact statuses win');
  assert.equal(matchesTaskStatus(task('re-request', '0'), 'active', ['Re-request']), true);
});

