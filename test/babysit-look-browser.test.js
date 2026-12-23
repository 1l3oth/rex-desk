import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

const schema = { requestedSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] } };

test('Babysit on a real desk: the agent list and the page agree', { timeout: 150000 }, async t => {
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = temporary('babysit-look-memory');
  const app = await createApp({ dataDirectory: temporary('babysit-look'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) }), { store, desk } = app;
  let browser; t.after(async () => { await browser?.close(); await app.close(); if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory; });
  store.saveConfig({ ...store.config(), tourDismissed: true });
  const now = new Date().toISOString(), make = (name, extra = {}) => {
    const agent = desk.specialists.create({ name, purpose: 'Helps the shop' }), runId = `chat-${agent.id}`;
    store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', title: name, createdAt: now, updatedAt: now, lastTokens: { cacheTtl: 3600 } });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId, projectSlug: 'shop', ...extra }); return store.get('specialist', agent.id);
  };
  const boss = make('Team Manager', { manager: true }), shop = make('Shop Agent'), design = make('Design Agent'), docs = make('Docs Agent'), video = make('Video Agent');
  const put = extra => store.put('babysit', boss.id, { id: boss.id, on: true, tipSeen: true, agents: [shop.id, design.id, docs.id], projects: [], open: [], learning: [], runId: boss.runId, since: now, updatedAt: now, ...extra });
  put();
  browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'en-US' });
  await page.goto(`${app.address}/#/babysit`);
  const side = agent => page.locator(`.drag-row[data-drag-id="${agent.id}"] .item`), row = name => page.locator('.bby-row.watch', { hasText: name });
  await t.test('the watcher looks awake, a sleeper asleep', async () => {
    await side(boss).getByText('Watching 3 agents').waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    assert.doesNotMatch(await side(boss).getAttribute('class'), /is-asleep/); assert.equal(await side(boss).getAttribute('data-warm'), null); assert.doesNotMatch(await side(boss).getAttribute('title') || '', /sleep/i);
    assert.match(await side(video).getAttribute('class'), /is-asleep/, 'an agent that sleeps still looks asleep');
  });

  await t.test('a stuck row the watcher still has does not ask for the person', async () => {
    desk.babysit.post(boss.id, { agent: docs.id, kind: 'blocker', line: 'The bank page does not open.' });
    await page.reload(); await page.locator('.bby-row.stuck', { hasText: 'I am still on it.' }).waitFor({ timeout: 20000 });
    assert.doesNotMatch(await page.locator('.bby-row.stuck:not(.watch)').innerText(), /needs you/i);
  });

  const same = async words => {
    await page.reload(); await page.locator('.bby-top h2', { hasText: '1 is left for you.' }).waitFor({ timeout: 20000 });
    assert.match(await side(shop).innerText(), /Needs you/, words); assert.match(await row('Shop Agent').innerText(), /Needs your answer/, words); assert.equal(await page.locator('.bby-left article').count(), 1, words);
  };
  const ask = title => desk.beginAsk(shop.runId, { kind: 'question', method: 'desk', title, request: schema }, { parked: true }).id;
  await t.test('a question while it learns shows the same everywhere', async () => {
    put({ learning: [{ project: 'shop', since: now, asks: [] }] });
    const first = ask('Which day should the sale start?'); await same('while it learns');
    store.put('interaction', first, { ...store.get('interaction', first), state: 'answered' });
  });
  await t.test('a question while it is paused shows the same everywhere', async () => {
    put(); desk.babysit.personTyped(shop.runId); assert.ok(desk.babysit.paused(shop.id));
    ask('Which color should the banner be?'); await same('while it is paused');
  });

  await t.test('names join in Khmer', async () => {
    await page.evaluate(() => localStorage.setItem('rex-lang', 'km')); await page.reload();
    const line = page.locator('.bby-top p', { hasText: 'Docs Agent' }); await line.waitFor({ timeout: 20000 });
    assert.match(await line.innerText(), / និង /); assert.doesNotMatch(await line.innerText(), /\band\b/);
  });

  await t.test('a clone is named by its task, on one line, in the rows and the picker', async () => {
    const long = await desk.localTasks.create({ title: 'Email a receipt after every order, in Khmer and in English, with the shop address and the tax line' }), short = await desk.localTasks.create({ title: 'Slow photos' });
    for (const [id, task] of [['c1', long.id], ['c2', short.id], ['c3', '']]) store.put('specialist', id, { ...store.get('specialist', shop.id), id, shadowOf: shop.id, shadowTask: task, runId: '' });
    // The desk tidies away a clone that has no task and is not working.
    store.put('run', 'c3-run', { ...store.get('run', shop.runId), id: 'c3-run', specialistId: 'c3', state: 'running' }); store.put('specialist', 'c3', { ...store.get('specialist', 'c3'), runId: 'c3-run' });
    await page.evaluate(() => localStorage.setItem('rex-lang', 'en')); await page.setViewportSize({ width: 390, height: 844 }); await page.reload();
    const names = page.locator('.bby-row.watch .bby-name'); await names.filter({ hasText: 'Slow photos' }).waitFor({ timeout: 20000 });
    const want = [`Clone · ${long.title}`, 'Clone · Shop Agent', 'Clone · Slow photos', 'Shop Agent'];
    const seen = async list => (await list.allInnerTexts()).filter(text => /Clone|Shop/.test(text)).sort();
    assert.deepEqual(await seen(names), want);
    const single = async list => { const heights = await list.evaluateAll(items => items.map(item => item.getBoundingClientRect().height)); assert.ok(Math.max(...heights) < 30, heights.join(' ')); };
    await single(names);
    await page.setViewportSize({ width: 1280, height: 820 }); await page.getByRole('button', { name: 'Change who' }).click();
    const picks = page.locator('.bby-faces button'), opened = () => picks.filter({ hasText: 'Slow photos' }).waitFor({ timeout: 20000 });
    await opened();
    assert.deepEqual((await page.locator('.bby-faces b').allInnerTexts()).filter(text => /^(Email|Slow|Shop)/.test(text)).sort(), [long.title, 'Shop Agent', 'Shop Agent', 'Slow photos']);
    assert.match(await picks.filter({ hasText: 'Slow photos' }).innerText(), /Clone, shop, idle/);
    const fits = async words => {
      const boxes = await picks.evaluateAll(items => items.map(item => { const box = item.getBoundingClientRect(); return { height: Math.round(box.height), out: [...item.querySelectorAll('*')].map(part => part.getBoundingClientRect()).filter(part => part.left < box.left - 1 || part.right > box.right + 1 || part.bottom > box.bottom + 1).length }; }));
      assert.equal(new Set(boxes.map(box => box.height)).size, 1, `${words}: ${JSON.stringify(boxes)}`); assert.ok(boxes.every(box => !box.out), `${words}: a name stays inside its box`);
      const lines = await page.locator('.bby-faces b').filter({ hasText: 'Email' }).evaluate(node => Math.round(node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight)));
      assert.equal(lines, 2, `${words}: a long task takes two lines`);
    };
    await fits('en, computer'); await page.setViewportSize({ width: 390, height: 844 }); await fits('en, phone');
    for (const code of ['km', 'ko']) {
      await page.evaluate(lang => localStorage.setItem('rex-lang', lang), code); await page.setViewportSize({ width: 1280, height: 820 }); await page.reload();
      await page.locator('.head-actions .ctl').first().click(); await opened(); await fits(`${code}, computer`);
      await page.setViewportSize({ width: 390, height: 844 }); await fits(`${code}, phone`);
    }
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.keyboard.press('Escape');
  });
  await t.test('Rex Agent as the watcher, on the computer and the phone list', async () => {
    for (const id of ['c1', 'c2', 'c3']) store.delete('specialist', id);
    desk.babysit.set(boss.id, { on: false }); desk.babysit.set('main', { agents: [shop.id] });
    await page.evaluate(() => localStorage.setItem('rex-lang', 'en')); await page.reload();
    const rex = page.locator('.item', { hasText: 'Watching 1 agent' }); await rex.waitFor({ timeout: 20000 });
    assert.match(await rex.innerText(), /Rex Agent/); assert.doesNotMatch(await rex.getAttribute('class'), /is-asleep/);
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`${app.address}/#/chats`); await page.reload();
    await page.locator('.m-row[data-open="main"]', { hasText: 'Watching 1 agent' }).waitFor({ state: 'attached', timeout: 20000 });
  });
});
