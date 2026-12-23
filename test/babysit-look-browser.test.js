import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { LIMIT_WHY } from '../src/babysit.js';
import { temporary } from './helpers.js';

const schema = { requestedSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] } };

test('Babysit on a real desk: the agent list and the page agree', { timeout: 240000 }, async t => {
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
    const sentence = () => page.locator('.bby-top p').innerText(), whole = async words => { assert.doesNotMatch(await sentence(), /…/, words); assert.match(await sentence(), /Shop Agent.*3/, words); };
    assert.match(await sentence(), /and Shop Agent with 3 clones\.$/); await whole('en');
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
      await page.locator('.head-actions .ctl').first().click(); await opened(); await whole(code); await fits(`${code}, computer`);
      await page.setViewportSize({ width: 390, height: 844 }); await fits(`${code}, phone`);
    }
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.keyboard.press('Escape');
  });
  await t.test('fixed reasons are in the reader\'s language, and a row without an answer or tokens says nothing', async () => {
    for (const item of store.list('babysit-log')) store.delete('babysit-log', item.id);
    const english = [...Object.values(LIMIT_WHY), 'It is about push or release, which stays with you (no saved rule allows it).', 'Team Manager made no decision on it in 10 minutes.', 'The babysitter chat could not start, so this waits for you.', 'Needs the person.', 'Answered elsewhere before the babysitter decided.', 'Your answer was saved as a lesson, but it could not be passed on: gone', 'Tried 2 times on the same problem and it came back. Handing it to you instead of looping.'];
    english.forEach((reason, index) => desk.babysit.write(boss.id, { agent: design.id, agentName: 'Design Agent', project: 'shop', event: 'question', ref: `x:${index}`, text: '1' }, { action: 'left', text: '1', reason }));
    put(); await page.evaluate(() => localStorage.setItem('rex-lang', 'en')); await page.reload(); await row('Design Agent').waitFor({ timeout: 20000 });
    const quiet = await row('Design Agent').innerText(); assert.doesNotMatch(quiet, /No answer yet|tokens/);
    const reasons = async () => { const more = page.locator('.bby-more button'); if (await more.count()) await more.first().click(); return page.locator('.bby-row:not(.watch) .bby-rule span').allInnerTexts(); };
    const plain = await reasons(); assert.equal(plain.length, english.length); assert.ok(plain.includes('Publishing always stays with you.')); assert.equal(await page.locator('.bby-left', { hasText: 'It asked you directly, so I left it to you.' }).count(), 1); assert.doesNotMatch(plain.join(' '), /saved rule allows|push or release|babysitter|the person/);
    for (const code of ['km', 'ko']) {
      await page.evaluate(lang => localStorage.setItem('rex-lang', lang), code); await page.reload(); await row('Design Agent').waitFor({ timeout: 20000 });
      const shown = await reasons(); assert.equal(shown.length, english.length); assert.deepEqual(shown.filter(text => /[a-z]{3}/i.test(text)), [], code);
    }
    await page.evaluate(() => localStorage.setItem('rex-lang', 'en'));
    for (const item of store.list('babysit-log')) store.delete('babysit-log', item.id);
  });

  await t.test('a question that only wants words has one box, and every other question still answers', async () => {
    const card = title => page.locator('.qcard', { hasText: title }), got = async id => { for (let n = 0; n < 50 && store.get('interaction', id).state === 'pending'; n++) await page.waitForTimeout(100); return store.get('interaction', id).answer; };
    const type = async (box, text) => { await box.locator('.qreply textarea').fill(text); await box.locator('.qreply textarea').press('Enter'); };
    put({ learning: [{ project: 'shop', since: now, asks: [] }] });
    desk.babysit.learn(boss.id, { project: 'shop', questions: [{ question: 'Who checks a new page?', guess: 'You do' }, { question: 'Which money is shown first?', guess: 'Dollars' }] });
    const [first, second] = desk.babysit.view(boss.id).learning[0].asks;
    await page.goto(`${app.address}/#/chat/${boss.runId}`); await page.reload(); await card('Who checks a new page?').waitFor({ timeout: 20000 });
    assert.equal(await page.locator('.qnote').count(), 1, 'what the questions are for is said once');
    for (const title of ['Who checks a new page?', 'Which money is shown first?']) {
      const box = card(title); assert.equal(await box.locator('.qtext').innerText(), title);
      assert.equal(await box.locator('.qsend, .qfield, .qinput').count(), 0); assert.equal(await box.locator('.qreply').count(), 1); assert.equal(await box.getByRole('button', { name: 'Skip', exact: true }).count(), 1);
    }
    for (const [width, height] of [[1280, 820], [390, 844]]) {
      await page.setViewportSize({ width, height }); await page.locator('.bby-line').waitFor(); await page.waitForTimeout(400);
      for (const to of [0, 1e5]) { await page.locator('#feed').evaluate((feed, at) => { feed.scrollTop = at; }, to); await page.mouse.move(width / 2, height / 2); await page.mouse.wheel(0, to ? -60 : 60); await page.waitForTimeout(400);
        const at = await page.evaluate(() => { const box = name => document.querySelector(name).getBoundingClientRect(); return { feed: box('#feed').top + (parseFloat(getComputedStyle(document.querySelector('#feed')).clipPath.split('(')[1]) || 0), behind: Boolean(document.elementFromPoint(innerWidth / 2, box('.bby-line').top - 4)?.closest('.feed-inner')), line: box('.bby-line').bottom, name: box('.ch-left').bottom, top: box('.ch-left').top }; });
        assert.ok(!at.behind && at.top >= 0 && at.feed >= at.line && at.feed >= at.name, `${width}: nothing covers a message ${JSON.stringify(at)}`); }
    }
    await page.setViewportSize({ width: 1280, height: 820 });
    await type(card('Who checks a new page?'), 'I do'); assert.deepEqual(await got(first), { action: 'accept', content: { answer: 'I do' } });
    await card('Which money is shown first?').getByRole('button', { name: 'Skip', exact: true }).click(); assert.equal((await got(second)).action, 'decline');

    const make = (title, properties, extra = {}) => desk.beginAsk(design.runId, { kind: 'question', method: 'desk', title, request: { requestedSchema: { type: 'object', properties, required: Object.keys(properties) } }, ...extra }, { parked: true }).id;
    const ids = { named: make('Where do I send it?', { mail: { type: 'string', title: 'Name of the shop' } }), pick: make('Which color?', { color: { type: 'string', title: 'Color', enum: ['Red', 'Blue'] } }), yes: make('Add a banner?', { ok: { type: 'boolean', title: 'Banner' } }), count: make('How many photos?', { n: { type: 'integer', title: 'Photos' } }), two: make('Two things', { a: { type: 'string', title: 'First thing' }, b: { type: 'string', title: 'Second thing' } }), allow: make('Run the check?', {}, { kind: 'approval' }) };
    await page.goto(`${app.address}/#/chat/${design.runId}`); await page.reload(); await card('Which color?').waitFor({ timeout: 20000 });
    assert.match(await card('Where do I send it?').innerText(), /Name of the shop/, 'a label the agent wrote stays'); assert.equal(await page.locator('.qnote').count(), 0);
    await type(card('Where do I send it?'), 'Lotus'); assert.deepEqual((await got(ids.named)).content, { mail: 'Lotus' });
    await card('Which color?').locator('.sugg-chip', { hasText: 'Blue' }).click(); await card('Which color?').locator('.qsend').click(); assert.deepEqual((await got(ids.pick)).content, { color: 'Blue' });
    await card('Add a banner?').locator('.seg button').first().click(); await card('Add a banner?').locator('.qsend').click(); assert.deepEqual((await got(ids.yes)).content, { ok: true });
    await card('How many photos?').locator('.qinput').fill('3'); await card('How many photos?').locator('.qsend').click(); assert.deepEqual((await got(ids.count)).content, { n: 3 });
    const two = card('Two things'); await two.locator('.qslide.on .qinput').fill('one'); await two.locator('.qnext').click(); await two.locator('.qslide.on .qinput').fill('two'); await two.locator('.qsend').click(); assert.deepEqual((await got(ids.two)).content, { a: 'one', b: 'two' });
    await card('Run the check?').locator('.qsend').click(); assert.equal((await got(ids.allow)).action, 'accept');
    await page.goto(`${app.address}/#/babysit`);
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
