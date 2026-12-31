import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { LIMIT_WHY } from '../src/babysit.js';
import { temporary } from './helpers.js';

const schema = { requestedSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] } };

// In Khmer the word "Agent" stays in Latin letters.
const leftEnglish = (text, code) => /[a-z]{3}/i.test(code === 'km' ? text.replace(/\bAgent\b/g, '') : text);

test('Babysit on a real desk: the agent list and the page agree', { timeout: 240000 }, async t => {
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = temporary('babysit-look-memory');
  const app = await createApp({ dataDirectory: temporary('babysit-look'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) }), { store, desk } = app;
  let browser; t.after(async () => { await browser?.close(); await app.close(); if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory; });
  store.saveConfig({ ...store.config(), tourDismissed: true });
  const now = new Date().toISOString(), make = (name, extra = {}) => {
    const agent = desk.specialists.create({ name, purpose: 'Helps with Orbit' }), runId = `chat-${agent.id}`;
    store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', title: name, createdAt: now, updatedAt: now, lastTokens: { cacheTtl: 3600 } });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId, projectSlug: 'orbit', ...extra }); return store.get('specialist', agent.id);
  };
  const boss = make('Team Manager', { manager: true }), orbit = make('Orbit Agent'), design = make('Design Agent'), docs = make('Docs Agent'), video = make('Video Agent');
  const put = extra => store.put('babysit', boss.id, { id: boss.id, on: true, tipSeen: true, agents: [orbit.id, design.id, docs.id], projects: [], open: [], learning: [], runId: boss.runId, since: now, updatedAt: now, ...extra });
  put();
  browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'en-US' });
  await page.addInitScript(() => localStorage.setItem('rex-desk-open', '["team-orbit"]'));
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
    assert.match(await side(orbit).innerText(), /Needs you/, words); assert.match(await row('Orbit Agent').innerText(), /Needs your answer/, words); assert.equal(await page.locator('.bby-left article').count(), 1, words);
  };
  const ask = title => desk.beginAsk(orbit.runId, { kind: 'question', method: 'desk', title, request: schema }, { parked: true }).id;
  await t.test('a question while it learns shows the same everywhere', async () => {
    put({ learning: [{ project: 'orbit', since: now, asks: [] }] });
    const first = ask('Which day should the sale start?'); await same('while it learns');
    store.put('interaction', first, { ...store.get('interaction', first), state: 'answered' });
  });
  await t.test('a question while it is paused shows the same everywhere', async () => {
    put(); desk.babysit.personTyped(orbit.runId); assert.ok(desk.babysit.paused(orbit.id));
    ask('Which color should the banner be?'); await same('while it is paused');
  });

  await t.test('names join in Khmer', async () => {
    await page.evaluate(() => localStorage.setItem('rex-lang', 'km')); await page.reload();
    const line = page.locator('.bby-top p', { hasText: 'Docs Agent' }); await line.waitFor({ timeout: 20000 });
    assert.match(await line.innerText(), / និង /); assert.doesNotMatch(await line.innerText(), /\band\b/);
  });

  await t.test('a clone is named by its task, on one line, in the rows and the picker', async () => {
    const long = await desk.localTasks.create({ title: 'Email a receipt after every order, in Khmer and in English, with the address and the tax line' }), short = await desk.localTasks.create({ title: 'Slow photos' });
    for (const [id, task] of [['c1', long.id], ['c2', short.id], ['c3', '']]) store.put('specialist', id, { ...store.get('specialist', orbit.id), id, shadowOf: orbit.id, shadowTask: task, runId: '' });
    // The desk tidies away a clone that has no task and is not working.
    store.put('run', 'c3-run', { ...store.get('run', orbit.runId), id: 'c3-run', specialistId: 'c3', state: 'running' }); store.put('specialist', 'c3', { ...store.get('specialist', 'c3'), runId: 'c3-run' });
    await page.evaluate(() => localStorage.setItem('rex-lang', 'en')); await page.setViewportSize({ width: 390, height: 844 }); await page.reload();
    const names = page.locator('.bby-row.watch .bby-name'); await names.filter({ hasText: 'Slow photos' }).waitFor({ timeout: 20000 });
    const want = [`Clone · ${long.title}`, 'Clone · Orbit Agent', 'Clone · Slow photos', 'Orbit Agent'];
    const seen = async list => (await list.allInnerTexts()).filter(text => /Clone|Orbit/.test(text)).sort();
    assert.deepEqual(await seen(names), want);
    const single = async list => { const heights = await list.evaluateAll(items => items.map(item => item.getBoundingClientRect().height)); assert.ok(Math.max(...heights) < 30, heights.join(' ')); };
    await single(names);
    const sentence = () => page.locator('.bby-top p').innerText(), whole = async words => { assert.doesNotMatch(await sentence(), /…/, words); assert.match(await sentence(), /Orbit Agent.*3/, words); };
    assert.match(await sentence(), /and Orbit Agent with 3 clones\.$/); await whole('en');
    await page.setViewportSize({ width: 1280, height: 820 }); await page.getByRole('button', { name: 'Change who' }).click();
    const picks = page.locator('.bby-faces button'), opened = () => picks.filter({ hasText: 'Slow photos' }).waitFor({ timeout: 20000 });
    await opened();
    assert.deepEqual((await page.locator('.bby-faces b').allInnerTexts()).filter(text => /^(Email|Slow|Orbit)/.test(text)).sort(), [long.title, 'Orbit Agent', 'Orbit Agent', 'Slow photos']);
    assert.match(await picks.filter({ hasText: 'Slow photos' }).innerText(), /Clone, orbit, idle/);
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
    english.forEach((reason, index) => desk.babysit.write(boss.id, { agent: design.id, agentName: 'Design Agent', project: 'orbit', event: 'question', ref: `x:${index}`, text: '1' }, { action: 'left', text: '1', reason }));
    put(); await page.evaluate(() => localStorage.setItem('rex-lang', 'en')); await page.reload(); await row('Design Agent').waitFor({ timeout: 20000 });
    const quiet = await row('Design Agent').innerText(); assert.doesNotMatch(quiet, /No answer yet|tokens/);
    const reasons = async () => { const more = page.locator('.bby-more button'); if (await more.count()) await more.first().click(); return page.locator('.bby-row:not(.watch) .bby-rule span').allInnerTexts(); };
    const plain = await reasons(); assert.equal(plain.length, english.length); assert.ok(plain.includes('Publishing always stays with you.')); assert.equal(await page.locator('.bby-left', { hasText: 'It asked you directly, so I left it to you.' }).count(), 1); assert.doesNotMatch(plain.join(' '), /saved rule allows|push or release|babysitter|the person/);
    for (const code of ['km', 'ko']) {
      await page.evaluate(lang => localStorage.setItem('rex-lang', lang), code); await page.reload(); await row('Design Agent').waitFor({ timeout: 20000 });
      const shown = await reasons(); assert.equal(shown.length, english.length); assert.deepEqual(shown.filter(text => leftEnglish(text, code)), [], code);
    }
    await page.evaluate(() => localStorage.setItem('rex-lang', 'en'));
    for (const item of store.list('babysit-log')) store.delete('babysit-log', item.id);
  });

  await t.test('a question that only wants words has one box, and every other question still answers', async () => {
    const card = title => page.locator('.qcard', { hasText: title }), got = async id => { for (let n = 0; n < 50 && store.get('interaction', id).state === 'pending'; n++) await page.waitForTimeout(100); return store.get('interaction', id).answer; };
    const type = async (box, text) => { await box.locator('.qreply textarea').fill(text); await box.locator('.qreply textarea').press('Enter'); };
    put({ learning: [{ project: 'orbit', since: now, asks: [] }] });
    desk.babysit.learn(boss.id, { project: 'orbit', questions: [{ question: 'Who checks a new page?', guess: 'You do' }, { question: 'Which money is shown first?', guess: 'Dollars' }] });
    const [first, second] = desk.babysit.view(boss.id).learning[0].asks;
    await page.goto(`${app.address}/#/chat/${boss.runId}`); await page.reload(); await card('Who checks a new page?').waitFor({ timeout: 20000 });
    assert.equal(await page.locator('.qnote').count(), 1, 'what the questions are for is said once');
    for (const title of ['Who checks a new page?', 'Which money is shown first?']) {
      const box = card(title); assert.equal(await box.locator('.qtext').innerText(), title);
      assert.equal(await box.locator('.qsend, .qfield, .qinput').count(), 0); assert.equal(await box.locator('.qreply').count(), 1); assert.equal(await box.getByRole('button', { name: 'Skip', exact: true }).count(), 1);
    }
    await type(card('Who checks a new page?'), 'I do'); assert.deepEqual(await got(first), { action: 'accept', content: { answer: 'I do' } });
    await card('Which money is shown first?').getByRole('button', { name: 'Skip', exact: true }).click(); assert.equal((await got(second)).action, 'decline');

    const make = (title, properties, extra = {}) => desk.beginAsk(design.runId, { kind: 'question', method: 'desk', title, request: { requestedSchema: { type: 'object', properties, required: Object.keys(properties) } }, ...extra }, { parked: true }).id;
    const ids = { named: make('Where do I send it?', { mail: { type: 'string', title: 'Name of the place' } }), pick: make('Which color?', { color: { type: 'string', title: 'Color', enum: ['Red', 'Blue'] } }), yes: make('Add a banner?', { ok: { type: 'boolean', title: 'Banner' } }), count: make('How many photos?', { n: { type: 'integer', title: 'Photos' } }), two: make('Two things', { a: { type: 'string', title: 'First thing' }, b: { type: 'string', title: 'Second thing' } }), allow: make('Run the check?', {}, { kind: 'approval' }) };
    await page.goto(`${app.address}/#/chat/${design.runId}`); await page.reload(); await card('Which color?').waitFor({ timeout: 20000 });
    assert.match(await card('Where do I send it?').innerText(), /Name of the place/, 'a label the agent wrote stays'); assert.equal(await page.locator('.qnote').count(), 0);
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
    desk.babysit.set(boss.id, { on: false }); desk.babysit.set('main', { agents: [orbit.id] });
    await page.evaluate(() => localStorage.setItem('rex-lang', 'en')); await page.reload();
    const rex = page.locator('.item', { hasText: 'Watching 1 agent' }); await rex.waitFor({ timeout: 20000 });
    assert.match(await rex.innerText(), /Rex Agent/); assert.doesNotMatch(await rex.getAttribute('class'), /is-asleep/);
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`${app.address}/#/chats`); await page.reload();
    await page.locator('.m-row[data-open="main"]', { hasText: 'Watching 1 agent' }).waitFor({ state: 'attached', timeout: 20000 });
  });
});

test('Babysit in the chat is one small pill beside "...", and nothing in the head overlaps', { timeout: 240000 }, async t => {
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = temporary('babysit-pill-memory');
  const app = await createApp({ dataDirectory: temporary('babysit-pill'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) }), { store, desk } = app;
  let browser; t.after(async () => { await browser?.close(); await app.close(); if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory; });
  store.saveConfig({ ...store.config(), tourDismissed: true });
  const now = new Date().toISOString(), long = 'Orbit, videos and release notes boss';
  const make = (name, extra = {}) => {
    const agent = desk.specialists.create({ name, purpose: 'Helps with Orbit' }), runId = `chat-${agent.id}`;
    store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', title: name, createdAt: now, updatedAt: now });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId, projectSlug: 'orbit', ...extra }); return store.get('specialist', agent.id);
  };
  const boss = make('Team Manager', { manager: true }), team = ['Orbit Agent', 'Design Agent', 'Docs Agent', 'Video Agent'].map(name => make(name)), orbit = team[0];
  for (let index = 0; index < 30; index++) store.event(boss.runId, 'message', { text: `Note ${index}: dollars first, riel under it in small text. That is the rule you saved, so every agent of Orbit got the same answer.` }, true);
  const put = extra => store.put('babysit', boss.id, { id: boss.id, on: true, tipSeen: true, agents: team.map(agent => agent.id), projects: [], open: [], learning: [], runId: boss.runId, since: now, updatedAt: now, ...extra });
  const ask = title => desk.beginAsk(orbit.runId, { kind: 'question', method: 'desk', title, request: schema }, { parked: true }).id;
  put();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } }), pill = page.locator('.bby-pill');
  const COMPUTER = { width: 1280, height: 820 }, PHONE = { width: 390, height: 844 };
  const at = async (size, lang = 'en') => { await page.setViewportSize(size); await page.evaluate(code => localStorage.setItem('rex-lang', code), lang); await page.reload(); await pill.waitFor({ timeout: 20000 }); };
  const words = async () => (await pill.innerText()).replace(/\s+/g, ' ').trim();
  // Every pill of the head keeps its own place: in one row, inside the head, none on another, and no text runs out of its pill.
  const apart = async (why, on = page) => {
    const seen = await on.evaluate(() => {
      const box = node => { const { left, right, top, bottom } = node.getBoundingClientRect(); return { left, right, top, bottom }; };
      const head = document.querySelector('.chat-head'), shown = node => node.getClientRects().length && getComputedStyle(node).opacity !== '0';
      const parts = [...head.querySelectorAll('.ch-left, .ch-win, .ch-stop, .bby-pill, .ch-actions')].filter(shown).map(node => ({ name: node.className, ...box(node) }));
      const spills = [...head.querySelectorAll('.ch-left *, .bby-pill *')].filter(node => node.getClientRects().length && !node.closest('.ch-app, .ch-badge, .ch-shadow, .av') && !(node.closest('.ch-meta')?.offsetWidth <= 1)).filter(node => { const own = node.getBoundingClientRect(), pill = node.closest('.ch-pill').getBoundingClientRect(); return own.width > 1 && (own.right > pill.right + 1 || own.left < pill.left - 1); }).map(node => node.className);
      return { head: box(head), parts, spills };
    });
    assert.deepEqual(seen.spills, [], why); const middle = seen.parts.map(part => (part.top + part.bottom) / 2);
    assert.ok(Math.max(...middle) - Math.min(...middle) < 2, `${why}: one row ${JSON.stringify(seen.parts)}`);
    seen.parts.sort((a, b) => a.left - b.left).forEach((part, index, all) => {
      assert.ok(part.left >= seen.head.left - 1 && part.right <= seen.head.right + 1, `${why}: ${part.name} is inside the head ${JSON.stringify(seen)}`);
      if (index) assert.ok(part.left >= all[index - 1].right + 3, `${why}: ${part.name} is clear of ${all[index - 1].name} ${JSON.stringify(seen.parts)}`);
    });
    return seen.parts.map(part => part.name.split(' ').at(-1));
  };
  await page.goto(`${app.address}/#/chat/${boss.runId}`); await pill.waitFor({ timeout: 20000 });

  await t.test('it sits in the row of the name, as high as "...", and nothing spans the chat', async () => {
    for (const [name, size] of [['computer', COMPUTER], ['phone', PHONE]]) {
      await at(size); assert.deepEqual(await apart(name), ['ch-left', 'bby-pill', 'ch-actions'], name);
      const seen = await page.evaluate(() => { const of = selector => document.querySelector(selector).getBoundingClientRect(); return { pill: document.querySelector('.bby-pill').offsetHeight, more: document.querySelector('.ch-actions').offsetHeight, wide: of('.bby-pill').width / of('.chat-head').width, faces: document.querySelectorAll('.bby-pill .tsk-face').length, members: document.querySelector('#members').childElementCount, head: getComputedStyle(document.querySelector('.stage-main.float')).getPropertyValue('--head-h'), tall: document.querySelector('.chat-head').offsetHeight }; });
      assert.equal(seen.pill, seen.more, name); assert.ok(seen.wide < .5, `${name}: ${seen.wide}`); assert.equal(seen.faces, 2, name); assert.equal(seen.members, 0, name); assert.equal(parseFloat(seen.head), seen.tall, `${name}: messages scroll under it`);
    }
  });

  const states = async (name, wide, slim, spoken) => {
    await at(COMPUTER); assert.equal(await words(), wide, `${name}, computer`); await apart(`${name}, computer`);
    assert.equal(await pill.getAttribute('aria-label'), spoken, name);
    await at(PHONE); assert.equal(await words(), slim, `${name}, phone`); await apart(`${name}, phone`);
    assert.equal(await pill.getAttribute('aria-label'), spoken, `${name}: the phone says it in full too`);
    for (const code of ['km', 'ko']) for (const size of [COMPUTER, PHONE]) {
      await at(size, code); await apart(`${name}, ${code}, ${size.width}`);
      assert.equal(leftEnglish(`${await words()} ${await pill.getAttribute('aria-label')}`, code), false, `${name}, ${code}`);
    }
  };
  await t.test('each state has its short words, and a screen reader hears all of it', async () => {
    await states('nothing left', 'Babysitting 4', '4', 'Babysitting 4. Open Babysit');
    desk.babysit.write(boss.id, { agent: orbit.id, agentName: orbit.name, project: 'orbit', event: 'question', ref: 'x:1', text: '1' }, { action: 'answered', text: '1', reason: 'A saved rule' });
    await states('answered some', 'Babysitting 4 answered 1', '4', 'Babysitting 4, answered 1. Open Babysit');
    put({ learning: [{ project: 'orbit', since: now, asks: [] }] });
    await states('learning first', 'Learning first answered 1', '4', 'Learning first, Babysitting 4, reading how you work, answered 1. Open Babysit');
    desk.babysit.learn(boss.id, { project: 'orbit', questions: [{ question: 'Who checks a new page?', guess: 'You do' }, { question: 'Which money is shown first?', guess: 'Dollars' }] });
    await states('questions', 'Learning first 2 questions', '2', 'Learning first, Babysitting 4, 2 questions for you, answered 1. Open Babysit');
    ask('Which day should the sale start?');
    await states('questions and one left', 'Learning first 3 for you', '3', 'Learning first, Babysitting 4, 2 questions for you, 1 left for you, answered 1. Open Babysit');
    put(); ask('Publish version 2.4 now?');
    await states('two left', 'Babysitting 4 2 for you', '2', 'Babysitting 4, 2 left for you, answered 1. Open Babysit');
  });

  // The name is whole, or cut with enough left to know it by, or away with only the face showing; it can always be read out.
  const named = async why => {
    const seen = await page.evaluate(() => { const name = document.querySelector('.ch-name'); return { away: name.closest('.ch-meta').offsetWidth <= 1, wide: name.clientWidth, whole: name.scrollWidth <= name.clientWidth, said: name.innerText, faces: [...document.querySelectorAll('.bby-pill .tsk-face')].filter(node => node.getClientRects().length).length }; });
    assert.equal(seen.said, long, why); assert.ok(seen.away || seen.whole || seen.wide >= 56, `${why}: ${JSON.stringify(seen)}`); return [seen.away, seen.faces];
  };
  await t.test('nothing shows through the pill, and the amber is readable, in dark and light', async () => {
    for (const theme of ['dark', 'light']) {
      await page.evaluate(name => localStorage.setItem('rex-desk-theme', name), theme); await at(COMPUTER);
      const ratio = await page.locator('.bby-pill mark').evaluate(node => {
        const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), style = getComputedStyle(node);
        const light = color => { pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map(part => { const level = part / 255; return level <= .04045 ? level / 12.92 : ((level + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
        const [low, high] = [light(style.backgroundColor), light(style.color)].sort((a, b) => a - b); return (high + .05) / (low + .05);
      });
      assert.ok(ratio >= 4.5, `${theme}: ${ratio}`);
      for (const over of [false, true]) {
        if (over) await pill.hover(); else await page.mouse.move(640, 500);
        const back = await pill.evaluate(node => getComputedStyle(node, '::before').backgroundColor);
        assert.ok(!/rgba|\/|transparent/.test(back), `${theme}, pointer over it ${over}: ${back}`);
      }
    }
  });

  await t.test('a long name, a narrow chat, a working agent and an own window never overlap', async () => {
    store.put('specialist', boss.id, { ...store.get('specialist', boss.id), name: long });
    store.put('run', boss.runId, { ...store.get('run', boss.runId), state: 'running' });
    for (const code of ['en', 'km', 'ko']) {
      for (const width of [320, 390, 761, 800, 900, 940, 981, 1280]) { await at({ width, height: 820 }, code); assert.ok((await apart(`${code}, ${width}`)).includes('ch-stop')); await named(`${code}, ${width}`); }
    }
    const strip = () => page.locator('.chat-head').evaluate(node => getComputedStyle(node).backgroundColor);
    await at({ width: 240, height: 820 }); assert.deepEqual(await named('smallest chat, working'), [true, 0]);
    for (const theme of ['dark', 'light']) { await page.evaluate(name => localStorage.setItem('rex-desk-theme', name), theme); await at({ width: 240, height: 820 }); assert.doesNotMatch(await strip(), /rgba|\/|transparent/, `${theme}: no message reads between the buttons of the smallest chat`); }
    for (const width of [800, 1280, 390]) { await at({ width, height: 820 }); assert.equal(await strip(), 'rgba(0, 0, 0, 0)', `${width}: no strip behind the row of a wider chat`); }
    store.put('run', boss.runId, { ...store.get('run', boss.runId), state: 'finished' });
    for (const [width, away, faces] of [[761, false, 2], [900, false, 2], [320, false, 1], [390, false, 2]]) { await at({ width, height: 820 }); await apart(`at rest, ${width}`); assert.deepEqual(await named(`at rest, ${width}`), [away, faces], `at rest, ${width}`); }
    store.put('run', boss.runId, { ...store.get('run', boss.runId), state: 'running' });
    await at({ width: 1000, height: 820 }); const chat = () => page.locator('.chat-head').evaluate(node => node.clientWidth), before = await chat(); await page.keyboard.press('Control+.'); await page.waitForTimeout(500); assert.notEqual(await chat(), before, 'the side panel turned over'); await apart('the side panel turned over');
    const own = await browser.newPage({ viewport: { width: 480, height: 600 } }); await own.addInitScript(() => { window.__REX_SHELL = 'windows'; });
    await own.goto(`${app.address}/?embed=1&detached=1#/chat/${boss.runId}`); await own.locator('.bby-pill').waitFor({ timeout: 20000 });
    for (const width of [480, 620, 900]) {
      await own.setViewportSize({ width, height: 600 }); await own.mouse.move(200, 400); await own.waitForTimeout(300); assert.ok(!(await apart(`own window ${width}`, own)).includes('ch-win'));
      await own.locator('.bby-pill').hover(); await own.waitForTimeout(300); assert.ok((await apart(`own window ${width}, its buttons out`, own)).includes('ch-win'));
    }
    await own.close();
  });

  await t.test('it goes and comes back with the head, and opens the Babysit page', async () => {
    store.put('run', boss.runId, { ...store.get('run', boss.runId), state: 'finished' });
    for (const size of [COMPUTER, PHONE]) {
      await at(size); const gone = () => page.evaluate(() => document.querySelector('.bby-pill').getBoundingClientRect().bottom <= document.querySelector('.stage-main').getBoundingClientRect().top);
      await page.waitForFunction(() => { const feed = document.querySelector('#feed'); return feed.scrollHeight > feed.clientHeight + 400 && feed.scrollTop > 400; });
      const { x, y } = await page.locator('#feed').evaluate(node => { const box = node.getBoundingClientRect(); return { x: box.left + 60, y: box.top + 300 }; }); await page.mouse.move(x, y);
      await page.mouse.wheel(0, -300); await page.waitForFunction(() => document.querySelector('.head-away')); await page.waitForTimeout(400); assert.ok(await gone(), `${size.width}: it goes with the head`);
      await page.mouse.wheel(0, 120); await page.waitForFunction(() => !document.querySelector('.head-away')); await page.waitForTimeout(400); assert.ok(!await gone(), `${size.width}: it comes back`);
      await pill.focus(); await page.keyboard.press('Enter'); await page.locator('.bby-top').waitFor({ timeout: 20000 }); await page.goBack(); await pill.waitFor({ timeout: 20000 });
    }
  });

  await t.test('turned on or off outside the page, the pill and the menu follow by themselves', async () => {
    await at(COMPUTER); desk.babysit.set(boss.id, { on: false }); await page.reload();
    const more = page.locator('.ch-actions button').last(), item = name => page.getByRole('menuitem', { name });
    await more.waitFor({ timeout: 20000 }); await page.waitForTimeout(2500);
    assert.equal(await pill.count(), 0);
    let asked = 0; const count = request => { if (/\/api\/babysit\?/.test(request.url())) asked++; };
    page.on('request', count); await page.waitForTimeout(6000); page.off('request', count);
    assert.equal(asked, 0, 'an open chat does not keep asking while Babysit is off');
    store.put('run', boss.runId, { ...store.get('run', boss.runId), state: 'running' });
    desk.babysit.set(boss.id, { agents: team.map(agent => agent.id), runId: boss.runId });
    await pill.waitFor({ timeout: 5000 });
    await more.click(); await item('Turn off').waitFor({ timeout: 5000 }); assert.equal(await item('Babysit for me').count(), 0); await page.keyboard.press('Escape');
    desk.babysit.set(boss.id, { on: false });
    await pill.waitFor({ state: 'detached', timeout: 3000 });
    await more.click(); await item('Babysit for me').waitFor({ timeout: 5000 });
  });
});
