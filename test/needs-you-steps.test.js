import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, at, agents, desk, open, sendNow, settle, asks, aside, bring, oneAsk, write, answerOf, type, press, attach, uploads, quietly, two, tile, LANGS, SIZES, speak, place } from './tasks-page.js';

test('Needs you: words typed on an early step of an approval have a Next button, on a computer and at phone size, in every language', { skip }, async t => {
  const request = { requestedSchema: { properties: { version: { type: 'string', title: 'Which version?' }, where: { type: 'string', title: 'Where?', options: [{ label: 'Site' }, { label: 'Shop' }] } }, required: ['version', 'where'] } };
  const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', request), hash: '/inbox' });
  for (const [lang, words] of Object.entries(LANGS)) for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await page.evaluate(() => localStorage.removeItem('rex-desk-ask:z1')); await speak(page, lang);
    const next = page.locator('.yd-row > .btn.primary');
    await page.locator('.yd-label', { hasText: 'Which version?' }).waitFor(); await type(page, '1.2.0');
    assert.equal(await next.innerText({ timeout: 3000 }), words.next, `${lang} ${width}x${height}`);
    await next.click(); await page.locator('.yd-label', { hasText: 'Where?' }).waitFor(); await quietly(page, sent);
  }
  await page.evaluate(() => localStorage.removeItem('rex-desk-ask:z1')); await speak(page, 'en');
  await press(page, /^Next$/); await page.getByText(LANGS.en.first).first().waitFor(); assert.equal(await page.locator('.yd-label').innerText(), 'Which version?', 'an empty box stays here');
  await type(page, '1.2.0'); await settle(page); await press(page, /^Next$/); await page.locator('.yd-label', { hasText: 'Where?' }).waitFor(); await settle(page);
  await tile(page, 'Site'); await press(page, /Yes, go ahead/); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { version: '1.2.0', where: 'Site' } });
});

test('Needs you: a yes with words in the box says that it takes none, and one button sends them as a no', { skip }, async t => {
  const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', { command: 'npm run deploy' }), hash: '/inbox' });
  const warning = page.locator('.yd-warn'), way = warning.locator('button');
  for (const [lang, words] of Object.entries(LANGS)) for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await speak(page, lang); await type(page, 'only on staging');
    // The second half of a double press lands where the button comes up.
    await page.locator('.yd-tile').first().click(); await warning.waitFor(); await way.click({ timeout: 3000, force: true }); await quietly(page, sent);
    assert.equal(await warning.locator('p').innerText(), words.warn); assert.equal(await way.innerText(), words.send);
    const line = await place(page, '.yd-warn p'), button = await place(page, '.yd-warn button'), box = await place(page, '.yd-warn'), on = await place(page, '.yd-on'), say = await place(page, '.yd-say h2');
    assert.ok(button.top >= line.bottom && button.height >= (width < 700 ? 43.9 : 36) && box.left >= 0 && box.right <= width && box.bottom <= on.top + 1 && box.top >= say.bottom - 1, `${lang} ${width}x${height}: ${JSON.stringify({ line, button, box, on, say })}`);
    await type(page, 'only on'); await warning.waitFor({ state: 'detached', timeout: 3000 }); await type(page, '');
  }
  await speak(page, 'en'); await type(page, 'only on staging'); await page.locator('.yd-tile').first().click(); await settle(page);
  await page.waitForTimeout(6500); await way.click(); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'decline', content: { feedback: 'only on staging' } });
});

test('Needs you: the warning on a step of an approval sends the words and the files as a no too', { skip }, async t => {
  const { page, waitSent } = await open(t, { state: oneAsk('approval', two), hash: '/inbox', routes: uploads });
  await asks(page, 'The ask'); await attach(page); await type(page, 'only on staging'); await tile(page, 'Cart');
  await page.locator('.yd-warn button').waitFor(); await settle(page); await page.locator('.yd-warn button').click();
  assert.deepEqual(await answerOf(waitSent), { action: 'decline', content: { feedback: 'only on staging', files: ['D:/up/shot.txt'] } });
});

test('Needs you: the line with Undo names the question, cuts a long one, and moves no answer when it comes or goes', { skip }, async t => {
  const long = 'Publish version 2.4 of the shop to every customer in the north and the south of the country before the weekend?';
  const ask = (id, minutes, title, kind = 'approval') => ({ id, runId: 'r1', kind, state: 'pending', title, createdAt: at(minutes), request: kind === 'review' ? { pictures: [] } : { command: 'npm test' } });
  const { page } = await open(t, { state: desk({ interactions: [ask('q1', 1, long), ask('q2', 2, 'Second one?'), ask('q3', 3, 'Is this OK? New cart page', 'review')] }), hash: '/inbox' });
  for (const [lang, words] of Object.entries(LANGS)) for (const [width, height] of SIZES) {
    const where = `${lang} ${width}x${height}`, pill = page.locator('.yd-undo');
    await page.setViewportSize({ width, height }); await speak(page, lang); await asks(page, 'Publish version');
    await page.locator('.yd-tile').nth(1).click(); await asks(page, 'Second one?'); await pill.locator('button').waitFor(); await settle(page);
    assert.equal(await pill.locator('b').textContent({ timeout: 3000 }), long, where); assert.equal(await pill.locator('small').textContent(), words.sent, where);
    assert.ok(await pill.locator('b').evaluate(node => node.scrollWidth > node.clientWidth && getComputedStyle(node).textOverflow === 'ellipsis' && node.getClientRects().length === 1), `${where}: one line, cut with dots`);
    const undo = await place(page, '.yd-undo'), shown = await place(page, '.yd-tile'), say = await place(page, '.yd-say h2');
    assert.ok(undo.left >= 0 && undo.right <= width && undo.top >= say.bottom - 1 && undo.bottom <= shown.top + 1, `${where}: ${JSON.stringify({ undo, shown, say })}`);
    await pill.locator('button').waitFor({ state: 'detached', timeout: 9000 }); await page.waitForTimeout(100);
    assert.ok(Math.abs((await place(page, '.yd-tile')).top - shown.top) < 1, `${where}: the answers stay where they are`);
  }
  await speak(page, 'en'); await bring(page, 'New cart page'); await settle(page); await page.locator('.yd-tile').first().click();
  assert.equal(await page.locator('.yd-undo b').textContent(), 'New cart page');
});

const PHONES = [[390, 844], [390, 420]];
test('Needs you on a phone: typed words and numbers go on by touch', { skip }, async t => {
  const version = { type: 'string', title: 'Which version?' }, many = { type: 'number', title: 'How many?' }, where = { type: 'string', title: 'Where?', options: [{ label: 'Site' }, { label: 'Shop' }] };
  for (const [properties, first] of [[{ version, many }, 'Which version?'], [{ many, where }, 'How many?']]) {
    const { page, sent, waitSent } = await open(t, { touch: true, state: oneAsk('approval', { requestedSchema: { properties, required: Object.keys(properties) } }), hash: '/inbox' });
    const label = text => page.locator('.yd-label', { hasText: text }).waitFor(), main = page.locator('.yd-row .btn.primary');
    for (const [width, height] of PHONES) {
      await page.setViewportSize({ width, height }); await page.evaluate(() => localStorage.removeItem('rex-desk-ask:z1')); await speak(page, 'en');
      await label(first); await type(page, '12'); await main.tap({ timeout: 3000 }); await label(properties.where ? 'Where?' : 'How many?'); await quietly(page, sent);
    }
    if (properties.where) await page.locator('.yd-tile', { hasText: 'Shop' }).tap(); else await type(page, '3');
    await settle(page); await main.tap(); await sendNow(page);
    assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: properties.where ? { many: 12, where: 'Shop' } : { version: '12', many: 3 } });
  }
});

test('Needs you on a phone: Enter on words where the last step needs a number says so at once', { skip }, async t => {
  const { page, sent } = await open(t, { touch: true, state: oneAsk('approval', { requestedSchema: { properties: { many: { type: 'number', title: 'How many?' } }, required: ['many'] } }), hash: '/inbox' });
  for (const [width, height] of PHONES) {
    await page.setViewportSize({ width, height }); await speak(page, 'en');
    for (const [words, told] of [['three', 'Type a number here.'], ['3', 'Press Yes, go ahead to send this with your yes.']]) {
      await write(page, words); await page.locator('.yd-warn').waitFor(); assert.equal(await page.locator('.yd-warn').innerText(), told, `${width}x${height}`);
      assert.equal(await page.locator('.yd-on .composer textarea').inputValue(), words); await quietly(page, sent);
    }
  }
});

test('Needs you on a phone: no answer moves while Undo comes and goes, and it lies over none of them', { skip }, async t => {
  const ask = (id, minutes) => ({ id, runId: 'r1', kind: 'approval', state: 'pending', title: `Ask ${id}?`, createdAt: at(minutes), request: { command: 'npm test', allowAlways: true } });
  const { page } = await open(t, { touch: true, state: desk({ interactions: [ask('q1', 1), ask('q2', 2), ask('q3', 3)] }), hash: '/inbox' });
  for (const [width, height] of [...PHONES, [390, 560], [390, 330], [844, 390]]) {
    await page.setViewportSize({ width, height }); await speak(page, 'en'); await asks(page, 'Ask q1?');
    // Every frame from the next question on: where its answers are, and whether Undo touches what the person can see of one.
    await page.evaluate(() => {
      const seen = window.seen = { tops: [], over: 0, shown: 0, gone: false };
      const look = () => {
        if (document.querySelector('.yd-say h2')?.textContent === 'Ask q2?') {
          const undo = document.querySelector('.yd-undo button') && document.querySelector('.yd-undo').getBoundingClientRect(), desk = document.querySelector('.yd-on').getBoundingClientRect();
          const tiles = [...document.querySelectorAll('.yd-on .yd-tile')].map(node => node.getBoundingClientRect()), tops = tiles.map(box => Math.round(box.top)).join();
          if (undo) seen.shown++; else if (seen.shown) seen.gone = true;
          if (!seen.tops.includes(tops)) seen.tops.push(tops);
          if (undo && tiles.some(box => Math.max(box.top, desk.top) < undo.bottom - 1 && Math.min(box.bottom, desk.bottom) > undo.top && box.left < undo.right && box.right > undo.left)) seen.over++;
        }
        requestAnimationFrame(look);
      };
      look();
    });
    await page.locator('.yd-tile', { hasText: 'No, not now' }).tap(); await page.waitForFunction(() => window.seen.gone, null, { timeout: 15000 }); await page.waitForTimeout(200);
    const seen = await page.evaluate(() => window.seen);
    assert.ok(seen.shown > 0 && seen.tops.length === 1 && seen.over === 0, `${width}x${height}: ${JSON.stringify(seen)}`);
  }
});

test('Needs you in a short window: a tap in the moment a warning goes away answers nothing', { skip }, async t => {
  const request = { requestedSchema: { properties: { version: { type: 'string', title: 'Which version?' } }, required: ['version'] } };
  const { page, sent, waitSent } = await open(t, { touch: true, state: oneAsk('approval', request), hash: '/inbox' });
  await page.setViewportSize({ width: 390, height: 420 }); await speak(page, 'en'); await write(page, '1.2.0'); await page.locator('.yd-warn').waitFor();
  await page.evaluate(() => { window.tapped = false; new MutationObserver((_, watch) => { if (document.querySelector('.yd-warn')) return; watch.disconnect(); window.tapped = true; document.querySelector('.yd-row .btn.primary').click(); }).observe(document.body, { childList: true, subtree: true }); });
  await page.waitForFunction(() => window.tapped, null, { timeout: 15000 }); await quietly(page, sent);
  await press(page, /Yes, go ahead/); await sendNow(page);
  assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { version: '1.2.0' } });
});

test('Needs you: the number beside it in the sidebar and on the phone tab is the number in line', { skip }, async t => {
  const ask = (id, minutes, more = {}) => ({ id, runId: 'r1', kind: 'approval', state: 'pending', title: `Ask ${id}?`, createdAt: at(minutes), request: { command: 'npm test' }, ...more });
  const state = desk({ interactions: [ask('q1', 1), ask('q2', 2), ask('q3', 3, { heldBy: 'b1' })], wakes: [{ id: 'w1', runId: 'r1', roomId: 'room1', from: 'Checker', text: 'Wake up please', at: at(4) }],
    phones: { pending: [{ id: 'p1', name: 'Pixel 10', code: '654321', createdAt: at(5) }] }, mcpExpired: [{ id: 'm1', name: 'slack', label: 'Slack', at: at(6) }], telegramInbox: [{ id: 'g1', chatName: 'Chat', text: 'Hello there', at: at(7), runId: 'r1', agentId: 'a1' }] });
  const { page } = await open(t, { state, hash: '/inbox' });
  const numbers = () => page.evaluate(() => [...document.querySelectorAll('.place > b, .tb-badge')].filter(node => `${node.parentElement.ariaLabel} ${node.parentElement.textContent}`.includes('Needs you')).map(node => node.textContent));
  await asks(page, 'Ask q1?'); await aside(page); await settle(page);
  assert.equal(await page.locator('.yd-count > button').innerText(), '6 in line'); assert.deepEqual(await numbers(), ['6', '6']);
  await press(page, /No, not now/); await asks(page, 'Ask q2?'); await page.locator('.yd-undo button').waitFor();
  assert.equal(await page.locator('.yd-count > button').innerText(), '5 in line'); assert.deepEqual(await numbers(), ['5', '5'], 'without the answer that waits for Undo');
  await page.locator('.yd-undo button').click(); await asks(page, 'Ask q1?'); assert.deepEqual(await numbers(), ['6', '6']);
});

test('The pill at the top leaves out a question that Babysit is on', { skip }, async t => {
  const ask = (id, minutes, runId, more = {}) => ({ id, runId, kind: 'approval', state: 'pending', title: `Ask ${id}?`, createdAt: at(minutes), request: {}, ...more });
  const state = desk({ runs: [{ id: 'r1', specialistId: 'a1', state: 'idle' }, { id: 'r2', specialistId: 'a2', state: 'idle' }], specialists: [{ ...agents[0], runId: 'r1' }, { ...agents[1], runId: 'r2' }], interactions: [ask('q1', 9, 'r1', { heldBy: 'b1' }), ask('q2', 1, 'r2')] });
  const { page } = await open(t, { state }), pill = page.locator('#island .isl-label');
  await pill.waitFor({ timeout: 20000 }); assert.match(await pill.innerText(), /^Checker needs you/); assert.equal(await page.locator('#island .isl-count:not(.isl-one)').count(), 0, 'it counts one, not two');
  state.interactions = [state.interactions[0]]; await page.reload(); await page.locator('.tk-list').getByText('Fix the cart').waitFor({ timeout: 20000 }); await settle(page);
  assert.equal(await page.getByText('needs you', { exact: false }).locator('visible=true').filter({ hasText: 'Builder' }).count(), 0);
});

test('The bell: replies nobody has read can be marked as read although the bell itself shows no number for them', { skip }, async t => {
  const reply = (id, title, runId) => ({ id, kind: 'reply', title, body: 'It works again.', read: false, at: at(3), key: `run:${runId}`, target: { type: 'run', id: runId }, agentId: 'a1' });
  const { page, waitSent } = await open(t, { state: desk({ notices: { unread: 0, byKey: {}, mutes: [], prefs: {}, recent: [reply('n1', 'Builder', 'r1'), reply('n2', 'Checker', 'r2')] } }) });
  const bell = page.locator('.rail-bell'), pane = page.locator('.nt-pane');
  await bell.click({ timeout: 20000 }); assert.equal(await bell.locator('.tb-badge').count(), 0); assert.equal(await pane.locator('.tcount').innerText(), '2', 'the tab counts its own list');
  await pane.getByRole('button', { name: 'Mark all as read' }).click(); assert.deepEqual((await waitSent('POST', /\/notices\/read$/)).data, { all: true });
});
