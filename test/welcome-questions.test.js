// The three questions of a new desk in a real browser. The AIs are pretended: nobody signs in anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { quietRunner, testFolder } from './test-desk.js';

async function desk(t, before = () => {}) {
  const { dir, remove } = testFolder('welcome-questions');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  app.store.saveConfig({ ...app.store.publicConfig(), name: 'Dara' });
  before(app);
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); remove(); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US', serviceWorkers: 'block' });
  await context.addInitScript(() => { localStorage.setItem('rex-lang', 'en'); localStorage.setItem('rex-install-guide-seen', '1'); });
  const page = await context.newPage(), asked = [], signedIn = new Set(), waiting = new Set(), errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  const answer = (route, data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  await page.route('**/api/local-ai', route => answer(route, { servers: [], pulls: [] }));
  await page.route('**/api/agents**', route => {
    const request = route.request(), url = new URL(request.url()), what = url.pathname.slice('/api/'.length), data = request.postDataJSON() || {};
    if (what === 'agents') return answer(route, Object.fromEntries(['claude', 'codex', 'gemini', 'openrouter'].map(id => [id, { selected: '', profiles: [{ profile: '', installed: true, loggedIn: signedIn.has(id) }] }])));
    if (request.method() === 'POST') asked.push([what, data]);
    if (what === 'agents/openrouter-key') {
      if (!data.key.startsWith('sk-or-')) return answer(route, { error: 'OpenRouter does not know this key.' }, 400);
      signedIn.add('openrouter'); return answer(route, { ok: true });
    }
    if (what === 'agents/login/code') { signedIn.add(data.provider); return answer(route, { state: 'signing-in', codeSent: true }); }
    if (what === 'agents/login/cancel') { waiting.delete(data.provider); return answer(route, {}); }
    if (request.method() === 'POST') { waiting.add(data.provider); return answer(route, { started: true }); }
    return answer(route, waiting.has(url.searchParams.get('provider')) ? { state: 'signing-in', url: 'https://example.com/sign-in' } : { state: 'none' });
  });
  await page.goto(`http://127.0.0.1:${app.server.address().port}/?lang=en`);
  const heading = name => page.getByRole('heading', { name }).waitFor({ timeout: 60000 });
  const press = name => page.locator('.wlq').getByRole('button', { name }).click();
  const row = id => page.locator(`.wlq-ai[data-ai=${id}]`);
  const over = () => page.locator('.wlc[data-feature=welcome] .wlq').waitFor({ state: 'detached', timeout: 60000 });
  return { app, page, asked, errors, heading, press, row, over };
}

test('what somebody does, a first job and a sign-in: the answers are kept and the desk is set to that AI', { timeout: 240000 }, async t => {
  const { app, page, asked, errors, heading, press, row, over } = await desk(t);
  await heading('What do you do, Dara?'); await page.getByRole('img', { name: 'Step 1 of 3' }).waitFor();
  await press('Marketing'); await heading('What should I do first?');
  await press('Plan a month of content'); await heading('Which AI do you use?'); await page.getByRole('img', { name: 'Step 3 of 3' }).waitFor();
  await row('claude').getByRole('button', { name: /Claude/ }).click();
  await page.getByRole('link', { name: 'Open the sign-in page' }).waitFor();
  await page.locator('.wlq').getByRole('status').getByText(/Claude: Waiting for you to sign in/).waitFor({ state: 'attached' });
  await page.getByLabel('Paste the code here').fill('CODE-1'); await press('Send');
  await over();
  assert.deepEqual(asked, [['agents/login', { provider: 'claude', profile: '', background: true }], ['agents/login/code', { provider: 'claude', code: 'CODE-1' }]]);
  // The questions leave first, the answers are saved a moment later.
  for (let i = 0; i < 100 && !app.store.config().tourDismissed; i++) await page.waitForTimeout(100);
  assert.equal(app.store.config().provider, 'claude'); assert.equal(app.store.config().tourDismissed, true);
  const kept = app.desk.snapshot().welcome;
  assert.equal(kept.work, 'marketing'); assert.equal(kept.job, 'Plan a month of content with me: dates, topics and who writes what.'); assert.ok(kept.began);
  assert.deepEqual(errors, []);
});

test('a refused OpenRouter key is told in its row, and the right one goes on', { timeout: 240000 }, async t => {
  const { app, page, heading, press, row, over } = await desk(t);
  await heading('What do you do, Dara?'); await press('Developer'); await press('Explain this project to me'); await heading('Which AI do you use?');
  await row('openrouter').getByRole('button', { name: /OpenRouter/ }).click();
  await page.getByLabel('OpenRouter API key').fill('wrong'); await press('Check and save');
  await row('openrouter').getByRole('alert').getByText('OpenRouter does not know this key.').waitFor();
  assert.equal(app.store.config().tourDismissed, false);
  await page.getByLabel('OpenRouter API key').fill('sk-or-v1-right'); await press('Check and save');
  await over();
  assert.equal(app.store.config().provider, 'openrouter');
});

test('loaded again in the middle of a sign-in, the question and the waiting sign-in come back; another pick stops it', { timeout: 240000 }, async t => {
  const { page, asked, heading, press, row } = await desk(t);
  await heading('What do you do, Dara?'); await press('Student'); await heading('What should I do first?');
  await page.reload(); await heading('What should I do first?');
  await press('Make a study plan'); await heading('Which AI do you use?');
  await row('gemini').getByRole('button', { name: /Gemini/ }).click(); await page.getByLabel('Paste the code here').waitFor();
  await page.reload(); await heading('Which AI do you use?');
  await row('gemini').getByRole('link', { name: 'Open the sign-in page' }).waitFor({ timeout: 30000 });
  assert.equal(asked.filter(([what]) => what === 'agents/login').length, 1, 'nothing is started a second time');
  await row('codex').getByRole('button', { name: /ChatGPT/ }).click();
  await row('codex').getByRole('link', { name: 'Open the sign-in page' }).waitFor();
  assert.deepEqual(asked.filter(([what]) => what === 'agents/login/cancel'), [['agents/login/cancel', { provider: 'gemini' }]]);
  await press('Back'); await heading('What should I do first?');
  assert.deepEqual(asked.at(-1), ['agents/login/cancel', { provider: 'codex' }]);
});

test('a desk with a chat of this computer opens as always, although its old tour was never closed', { timeout: 240000 }, async t => {
  const { app, page } = await desk(t, ({ store }) => store.put('run', 'old-chat', { id: 'old-chat', state: 'finished', role: 'coordinator', main: true, title: 'Rex Agent', prompt: 'Hello', createdAt: '2026-11-01T09:00:00.000Z', updatedAt: '2026-11-01T09:01:00.000Z' }));
  await page.locator('.chat-shell').waitFor({ timeout: 60000 }); await page.waitForTimeout(1500);
  assert.equal(await page.locator('.wlc').count(), 0); assert.equal(await page.locator('.chat-shell').isVisible(), true);
  assert.equal(app.store.config().tourDismissed, false);
});

test('agents that arrive while the first question stands leave only the question for the AI', { timeout: 240000 }, async t => {
  const { app, page, errors, heading, press, over } = await desk(t);
  await heading('What do you do, Dara?');
  app.store.put('specialist', 'from-laptop', { id: 'from-laptop', name: 'App Agent', kind: 'project', remote: true, createdAt: '2026-11-01T09:00:00.000Z' });
  await heading('Which AI do you use?'); await page.getByRole('heading', { name: 'What do you do, Dara?' }).waitFor({ state: 'detached' });
  await press('Later'); await over();
  assert.equal(app.store.config().tourDismissed, true); assert.equal(app.desk.snapshot().welcome, null, 'no first week for somebody who has a desk'); assert.deepEqual(errors, []);
});

test('an answer that could not be kept is said above the welcome', { timeout: 240000 }, async t => {
  const { page, heading, press } = await desk(t);
  await heading('What do you do, Dara?');
  await page.route('**/api/welcome', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The desk did not answer.' }) }));
  await press('Student'); await page.locator('#toast.on').getByText('The desk did not answer.').waitFor();
  const [message, welcome] = await page.evaluate(() => ['#toast', '.wlc'].map(at => Number(getComputedStyle(document.querySelector(at)).zIndex)));
  assert.ok(message > welcome, `${message} over ${welcome}`);
});

test('after a picked first job a phone opens on that job, never on the jobs to pick from', { timeout: 240000 }, async t => {
  const { page, errors, heading, press, row, over } = await desk(t);
  await page.setViewportSize({ width: 390, height: 844 });
  // The start of the job takes longer than the opening waits, and its chat comes even later, as on a slow computer. The page itself notes what shows once the desk can be seen.
  let begun = false; const wait = ms => new Promise(done => setTimeout(done, ms));
  await page.route('**/api/welcome/start', async route => { await wait(6000); begun = true; await route.fallback(); });
  await page.route('**/api/state*', async route => { if (begun) await wait(2000); await route.fallback().catch(() => {}); });
  await page.evaluate(() => {
    window.picks = 0;
    const look = () => { const jobs = document.querySelector('.starters'); if (jobs && jobs.checkVisibility() && !document.documentElement.classList.contains('wlc-on') && Number(getComputedStyle(document.querySelector('.chat-shell')).opacity) > 0.1) window.picks++; requestAnimationFrame(look); };
    look();
  });
  await heading('What do you do, Dara?'); await press('Marketing'); await heading('What should I do first?');
  await press('Plan a month of content'); await heading('Which AI do you use?'); await row('claude').getByRole('button', { name: /Claude/ }).click();
  await page.getByLabel('Paste the code here').fill('CODE-1'); await press('Send'); await over();
  await page.getByText('Plan a month of content with me').first().waitFor(); await page.locator('.wlc').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.picks), 0); assert.deepEqual(errors, []);
});
