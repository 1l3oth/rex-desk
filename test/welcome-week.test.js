import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { needsPage, testFolder } from './test-desk.js';

// "Your first week": the small card in the side list, the first job that runs by itself and the offer to repeat it.
const SHOTS = process.env.WELCOME_SHOTS || '';

async function bench(run, { before = () => {}, kept = { work: 'marketing', job: 'Plan a month of content with me.', began: true }, width = 1440, height = 860, theme = 'dark', lang = 'en', skin = '', phone = false, signed = true } = {}) {
  const { dir, remove } = testFolder('welcome-week'), ai = { signed, pull: null, model: false };
  let app, browser;
  try {
    app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: options => ({
      async start() {
        if (!app.desk.welcome.first()) return;
        const file = path.join(dir, 'plan.md'); writeFileSync(file, '# January\n\n12 pieces.\n');
        app.store.event(options.run.id, 'agent-text', { text: 'Done. Here it is.' }, true);
        app.store.event(options.run.id, 'agent-text', { text: 'Twelve pieces, one page.' }, true);
        app.desk.showFile(options.run.id, { file });
        app.desk.shownFile = null;
      }, async interrupt() {}, close() {} }) });
    app.store.saveConfig({ ...app.store.config(), name: 'Dara', tourDismissed: true });
    if (kept) app.desk.welcome.keep(kept);
    before({ app, ai });
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width, height }, locale: 'en-US', serviceWorkers: 'block', ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
    await context.addInitScript(([theme, lang, skin]) => {
      for (const [key, value] of Object.entries({ 'rex-lang': lang, 'rex-install-guide-seen': '1', 'rex-tour-done': '1', 'rex-desk-theme': theme, ...(skin ? { 'rex-desk-skin': skin } : {}) })) localStorage.setItem(key, value);
    }, [theme, lang, skin]);
    const answer = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    // No AI is asked: what is signed in and what the free AI has downloaded is said here.
    await context.route('**/api/agents', route => answer(route, { claude: { profiles: [{ profile: '', installed: true, loggedIn: ai.signed }] } }));
    await context.route('**/api/agents?**', route => answer(route, { claude: { profiles: [{ profile: '', installed: true, loggedIn: ai.signed }] } }));
    await context.route('**/api/local-ai', route => answer(route, { servers: [{ id: 'ollama', running: ai.model, models: ai.model ? [{ name: 'qwen3:4b', tools: true }] : [] }], pulls: ai.pull ? [ai.pull] : [] }));
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const url = `http://127.0.0.1:${app.server.address().port}/?lang=${lang}`;
    const card = page.locator('[data-feature="first-week"]'), row = mark => card.locator(`[data-mark="${mark}"]`), count = text => card.locator('.wlw-count', { hasText: text }).waitFor();
    const shot = async name => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(600); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
    await page.goto(url);
    await run({ app, page, card, row, count, shot, ai, errors });
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await app?.close?.(); remove(); }
}
// The offer stands under the text of the answer, as far from it as one part of the answer from the next. Also where a face is shown beside it.
async function standsUnder(page) {
  await page.locator('[data-feature="first-habit"] .btn').first().waitFor({ timeout: 60000 });
  for (const faces of [false, true]) {
    const at = await page.evaluate(faces => {
      const under = document.querySelector('.wlw-under'), parts = [...document.querySelectorAll('.feed .msg:not(.mine):not(.wlw-under)')].slice(-2);
      for (const node of [...parts, under]) node.querySelector('.avatar').style.display = faces ? 'grid' : '';
      const box = node => node.getBoundingClientRect(), [first, last] = parts;
      return { text: box(last.querySelector('.md')).left, pill: box(under.querySelector('.btn')).left, parts: box(last).top - box(first).bottom, offer: box(under).top - box(last).bottom };
    }, faces);
    console.log('measured', faces ? 'with faces' : 'without faces', JSON.stringify(at));
    assert.ok(Math.abs(at.pill - at.text) < 1, `left edge: ${JSON.stringify(at)}`);
    assert.ok(at.offer <= at.parts + 1, `distance: ${JSON.stringify(at)}`);
    await page.evaluate(() => { for (const node of document.querySelectorAll('.feed .msg .avatar')) node.style.display = ''; });
  }
}
const until = async check => { for (let tries = 0; tries < 300; tries++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 100)); } assert.fail('It did not happen.'); };

test('the first job runs by itself, then the card leads through the week', { skip: needsPage, timeout: 180000 }, () => bench(async ({ app, page, card, row, count, shot }) => {
  await card.waitFor({ timeout: 60000 });
  await count('1 of 4');
  assert.deepEqual(await card.locator('.wlw-row span').allInnerTexts(), ['Your first job', 'Your own agent', 'Rex Desk on your phone', 'A job that runs by itself']);
  assert.equal(await row('job').isDisabled(), true, 'ticked');
  assert.equal(await page.locator('.su').count(), 0, 'the old setup list is not for them');
  const offer = page.locator('[data-feature="first-habit"]');
  await offer.getByRole('button', { name: 'Five new posts, every Monday at 9:00' }).waitFor();
  await standsUnder(page);
  await shot('card-and-offer');

  await row('agent').click();
  const pop = page.getByRole('dialog', { name: 'Your own agent' });
  await pop.getByText('Content Writer').waitFor(); await shot('pop-agent');
  await page.keyboard.press('Escape'); await pop.waitFor({ state: 'detached' });
  await row('agent').click(); await pop.getByRole('button', { name: 'Make it' }).click();
  await count('2 of 4');
  assert.ok(app.store.list('specialist').some(agent => agent.name === 'Content Writer' && agent.general));

  await row('phone').click(); await page.getByRole('dialog', { name: 'Rex Desk on your phone' }).getByRole('button', { name: 'Show me' }).waitFor(); await shot('pop-phone');
  await page.getByRole('button', { name: 'Later' }).click();

  await card.getByRole('button', { name: 'Close' }).click(); await card.waitFor({ state: 'detached' });
  assert.ok(app.desk.welcome.view().closed);
  await page.goto(page.url().replace(/#.*$/, '') + '#/chat');
  await page.locator('#draft').fill('/setup'); await page.keyboard.press('Enter');
  await card.waitFor(); assert.equal(app.desk.welcome.view().closed, '');
  assert.equal(await page.locator('.su').count(), 0);

  await row('daily').click();
  const daily = page.getByRole('dialog', { name: 'A job that runs by itself' });
  await daily.getByText('Every Monday at 9:00').waitFor(); await shot('pop-daily');
  await daily.getByRole('button', { name: 'Yes, do it' }).click();
  await count('3 of 4');
  const [schedule, ...more] = app.desk.schedules.list('main');
  assert.equal(more.length, 0); assert.equal(schedule.repeat, 'weekly'); assert.equal(schedule.time, '09:00');
  assert.match(schedule.text, /^Plan a month of content with me\.\n\nDo it like the first time, then tell me it is ready\.$/);
  await offer.waitFor({ state: 'detached' });

  // Brought back by /setup it stays; a start later it says goodbye by itself.
  app.desk.phoneList = { read: () => ({ phones: [{ how: 'yes' }] }) }; app.store.emit('change', { kind: 'phone' });
  await count('4 of 4'); await page.waitForTimeout(3200);
  assert.equal(await card.count(), 1);
  await page.reload();
  await card.getByText('All set, Dara').waitFor({ timeout: 60000 }); await shot('all-set');
  await card.waitFor({ state: 'detached' });
  assert.ok(app.desk.welcome.view().closed);
}));

test('"Not now" to the repeating job is remembered', { skip: needsPage, timeout: 120000 }, () => bench(async ({ app, page }) => {
  const offer = page.locator('[data-feature="first-habit"]');
  await offer.getByRole('button', { name: 'Not now' }).click({ timeout: 60000 });
  await offer.waitFor({ state: 'detached' });
  await page.reload(); await page.locator('[data-feature="first-week"]').waitFor({ timeout: 60000 }); await page.waitForTimeout(800);
  assert.equal(await offer.count(), 0);
  assert.equal(app.desk.schedules.list().length, 0);
}));

test('after "Look around first" the empty chat shows their three jobs, and a press is the first job', { skip: needsPage, timeout: 120000 }, () => bench(async ({ app, page, count, shot }) => {
  const jobs = page.locator('.welcome .starter');
  await jobs.first().waitFor({ timeout: 60000 });
  assert.deepEqual(await jobs.allInnerTexts(), ['Quiz me for my exam', 'Make a study plan', 'Tidy my notes']);
  await count('0 of 4'); await shot('three-jobs');
  await jobs.nth(1).click();
  await until(() => app.desk.welcome.view().list.job);
  assert.equal(app.desk.welcome.main().prompt, 'Make a study plan until my exam. Ask me for my free hours.');
  await count('1 of 4');
}, { kept: { work: 'student', job: '', look: true, began: true } }));

for (const chosen of [false, true]) test(`with the free AI still downloading${chosen ? ', chosen in the questions,' : ''} the job waits, says how far it is, and starts by itself`, { skip: needsPage, timeout: 120000 }, () => bench(async ({ app, page, card, count, shot, ai }) => {
  await card.getByText('Your first job starts when the free AI is ready, 42 %').waitFor({ timeout: 60000 });
  await shot('waiting');
  assert.equal(app.desk.welcome.view().started, '');
  await page.reload();
  await card.getByText('Your first job starts when the free AI is ready, 42 %').waitFor({ timeout: 60000 });
  ai.pull = null; ai.model = true;
  await count('1 of 4');
  assert.equal(app.store.config().models.claude, 'local:ollama/qwen3:4b');
}, { signed: false, before: ({ app, ai }) => {
  ai.pull = { setup: true, state: 'downloading', completed: 42, total: 100 };
  if (chosen) app.store.saveConfig({ ...app.store.config(), provider: 'claude', models: { ...app.store.config().models, claude: 'local:ollama/qwen3:4b' } });
} }));

test('on a phone the offer stands under the answer and the card is in the list', { skip: needsPage, timeout: 120000 }, () => bench(async ({ app, page, card, row, shot }) => {
  await until(() => app.desk.welcome.view().list.job);
  await page.goto(page.url().replace(/#.*$/, '') + `#/run/${app.desk.welcome.main().id}`);
  await standsUnder(page); await shot('phone-offer');
  await page.getByRole('button', { name: 'Back to the list' }).first().click();
  await card.waitFor(); await shot('phone-list');
  await row('agent').click();
  await page.getByRole('dialog', { name: 'Your own agent' }).getByRole('button', { name: 'Make it' }).waitFor(); await shot('phone-sheet');
}, { width: 390, height: 844, phone: true }));

test('everybody else keeps the old checklist and the old three starts', { skip: needsPage, timeout: 120000 }, () => bench(async ({ page, card }) => {
  await page.locator('.welcome .starter').first().waitFor({ timeout: 60000 });
  assert.deepEqual(await page.locator('.welcome .starter b').allInnerTexts(), ['Developer', 'Media and marketing', 'Other work']);
  assert.equal(await card.count(), 0);
}, { kept: null }));
