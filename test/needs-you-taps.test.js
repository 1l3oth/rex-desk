import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, at, desk, open, sendNow, settle, asks, oneAsk, write, answerOf, type, press, attach, uploads, quietly, tile, LANGS, SIZES, speak, place } from './tasks-page.js';

test('Needs you: the line with Undo says what was answered, for every kind of answer, and cuts only the answer', { skip }, async t => {
  const small = page => page.locator('.yd-undo small').textContent();
  const when = { requestedSchema: { properties: { when: { type: 'string', title: 'When?', options: [{ label: 'Today' }, { label: 'Monday' }] } }, required: ['when'] } }, words = { requestedSchema: { properties: { answer: { type: 'string' } } } };
  const long = 'Ask me again when the winter sale is over and every shop in the north and in the south has sent its numbers';
  const note = { field: 'q1', key: 'k', noteId: 'n', kind: 'suggestion', text: 'Likes tea' };
  const whole = page => page.locator('.yd-undo small span').evaluateAll(nodes => nodes.map(node => { const words = document.createRange(); words.selectNodeContents(node); return words.getBoundingClientRect().width <= node.getBoundingClientRect().width + .02; }));
  const cases = [
    ['question', when, page => tile(page, 'Today'), 'Today'], ['question', when, page => press(page, /^Skip$/), 'Skipped'], ['question', words, page => write(page, long), long], ['question', words, page => write(page, 'Blue.\nOr red.'), 'Blue. Or red'],
    ['approval', { command: 'x', allowAlways: true }, page => press(page, /Yes, go ahead/), 'Yes'], ['approval', { command: 'x', allowAlways: true }, page => press(page, /Always allow/), 'Always allow'],
    ['approval', { command: 'x' }, async page => { await type(page, 'only on staging'); await press(page, /No, not now/); }, 'No: only on staging'], ['approval', { command: 'x' }, page => write(page, 'only on staging'), 'No: only on staging'],
    ['approval', when, async page => { await tile(page, 'Monday'); await press(page, /Yes, go ahead/); }, 'Yes: Monday'],
    ['review', { pictures: [] }, page => press(page, /Looks good/), 'Looks good'], ['review', { pictures: [] }, page => write(page, 'Bigger'), 'Bigger'],
    ['question', { requestedSchema: { properties: { q1: { type: 'string' } } } }, page => press(page, /Yes, keep it/), 'Yes', { memoryCheck: { items: [note] } }],
  ];
  const state = desk(), { page } = await open(t, { state, hash: '/inbox' });
  for (const [index, [kind, request, act, said, more]] of cases.entries()) {
    state.interactions = [{ id: `c${index}`, runId: 'r1', kind, state: 'pending', title: 'The ask', createdAt: at(1), request, ...more }];
    await speak(page, 'en'); await act(page); await page.locator('.yd-undo button').waitFor({ timeout: 5000 }).catch(() => assert.fail(`${kind}: ${said} was not taken`));
    if (said !== long) assert.equal(await small(page), `${said}, sent to Builder chat.`, `${kind}: ${said}`);
    if (said === long) for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      const line = await small(page), [cut] = line.split('…'); assert.ok(line === `${cut}…, sent to Builder chat.` && cut.length > 3 && !/\s$/.test(cut) && long.startsWith(cut), line); assert.deepEqual(await whole(page), [true, true], `${width}x${height}`);
      const gap = await page.locator('.yd-undo small span').evaluateAll(nodes => { const [left, right] = nodes.map(node => { const words = document.createRange(); words.selectNodeContents(node); return words.getBoundingClientRect(); }); return right.left - left.right; });
      assert.ok(Math.abs(gap) < 1.5, `${width}x${height}: ${gap} px before the comma`);
      const pill = await place(page, '.yd-undo'); assert.ok(pill.left >= 0 && pill.right <= width && pill.height < 50, JSON.stringify(pill));
    }
    await page.setViewportSize({ width: 1280, height: 820 }); await page.locator('.yd-undo button').click(); await settle(page);
  }
  // A short answer is never the part that is cut: with a name like Release Agent all of it fits a phone, with a very long name the name gives way.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [title, fits] of [['Release Agent', true], ['The agent that looks after every shop', false]]) for (const lang of Object.keys(LANGS)) {
    Object.assign(state, { specialists: [], runs: [{ id: 'r1', state: 'idle', title }], interactions: [{ id: 'n1', runId: 'r1', kind: 'approval', state: 'pending', title: 'The ask', createdAt: at(1), request: { command: 'x' } }] });
    await speak(page, lang); await page.locator('.yd-tile').nth(1).click(); await page.locator('.yd-undo button').waitFor();
    assert.deepEqual(await whole(page), [true, fits], `${lang}: ${await small(page)}`); await page.locator('.yd-undo button').click(); await settle(page);
  }
});

test('Needs you: "Yes, go ahead" with nothing picked sends nothing and asks for it first', { skip }, async t => {
  const when = { type: 'string', title: 'When?', options: [{ label: 'Today' }, { label: 'Monday' }] };
  for (const required of [['when'], []]) {
    const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', { requestedSchema: { properties: { when }, required } }), hash: '/inbox' });
    await asks(page, 'The ask'); await settle(page); await press(page, /Yes, go ahead/);
    await page.locator('.yd-warn', { hasText: 'Answer this one first.' }).waitFor({ timeout: 3000 }); await quietly(page, sent);
    await tile(page, 'Today'); await press(page, /Yes, go ahead/); await sendNow(page);
    assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: { when: 'Today' } });
  }
});

test('Needs you: a second tap where Next was never says yes, at every size and in every language', { skip }, async t => {
  const version = { type: 'string', title: 'Which version?' }, last = { note: { type: 'string', title: 'Anything to add?' }, parts: { type: 'string', title: 'Which parts?', multiSelect: true, options: [{ label: 'Cart' }, { label: 'Prices' }] }, many: { type: 'number', title: 'How many?' } };
  const state = desk(), { page, sent, waitSent } = await open(t, { state, hash: '/inbox' });
  for (const [name, field] of Object.entries(last)) for (const allowAlways of [false, true]) for (const lang of Object.keys(LANGS)) for (const [width, height] of [...SIZES, [1280, 540], [390, 330], [844, 390]]) {
    if (lang !== 'en' && (allowAlways || name !== 'note') || allowAlways && name !== 'note') continue;
    const where = `${name} ${allowAlways} ${lang} ${width}x${height}`, main = page.locator('.yd-row .btn.primary');
    state.interactions = [{ id: 'z1', runId: 'r1', kind: 'approval', state: 'pending', title: 'The ask', createdAt: at(2), request: { allowAlways, requestedSchema: { properties: { version, [name]: field }, required: [] } } }, { id: 'z2', runId: 'r1', kind: 'approval', state: 'pending', title: 'Other', createdAt: at(3), request: {} }];
    await page.setViewportSize({ width, height }); await page.evaluate(() => localStorage.removeItem('rex-desk-ask:z1')); await speak(page, lang);
    await page.locator('.yd-label', { hasText: 'Which version?' }).waitFor(); await main.scrollIntoViewIfNeeded();
    const next = await main.boundingBox(); await main.click(); await page.locator('.yd-label', { hasText: field.title }).waitFor();
    const under = await page.locator('.yd-row .btn.primary, .yd-lead button').evaluateAll((nodes, was) => nodes.map(node => node.getBoundingClientRect()).filter(box => box.left < was.x + was.width && box.right > was.x && box.top < was.y + was.height && box.bottom > was.y).length, next);
    assert.equal(under, 0, where);
    await settle(page); await page.mouse.click(next.x + next.width / 2, next.y + next.height / 2); await page.waitForTimeout(150);
    assert.equal(await page.locator('.yd-undo button').count(), 0, where); assert.equal(sent.some(call => /answer$/.test(call.path)), false, where);
  }
  await speak(page, 'en'); if (await page.locator('.yd-label', { hasText: 'Which version?' }).count()) await press(page, /^Next$/);
  await page.locator('.yd-label', { hasText: 'How many?' }).waitFor(); await page.waitForTimeout(1600);
  await press(page, /Yes, go ahead/); await sendNow(page); assert.deepEqual(await answerOf(waitSent), { action: 'accept', content: {} });
});

test('Needs you: a quick second tap on a tile never lands on Yes', { skip }, async t => {
  const pick = { type: 'string', title: 'Which part?', options: [{ label: 'Cart' }, { label: 'Prices' }] };
  const { page, sent } = await open(t, { state: oneAsk('approval', { requestedSchema: { properties: { part: pick, note: { type: 'string', title: 'Anything to add?' } }, required: ['part'] } }), hash: '/inbox' });
  await asks(page, 'The ask'); await settle(page);
  // The worst case: the whole page of tiles lies where Yes comes up.
  await page.locator('.yd-tile').first().evaluate(node => { Object.assign(node.style, { position: 'fixed', inset: '0', zIndex: 99 }); }); await page.locator('.yd-tile').first().click({ position: { x: 5, y: 300 } });
  await page.locator('.yd-label', { hasText: 'Anything to add?' }).waitFor(); await settle(page); await press(page, /Yes, go ahead/); await quietly(page, sent);
});

const BOXED = {
  en: { file: ['If you say yes, it starts right away, without your file.', 'Send the file, do not start yet'], files: ['If you say yes, it starts right away, without your files.', 'Send the files, do not start yet'], both: ['If you say yes, it starts right away, without your words and files.', 'Send the words and files, do not start yet'] },
  km: { file: ['ចុច «បាទ/ចាស» វាចាប់ផ្ដើមភ្លាម ដោយគ្មានឯកសាររបស់អ្នក។', 'ផ្ញើឯកសារ តែកុំទាន់ចាប់ផ្ដើម'] },
  ko: { file: ['승인하면 첨부한 파일 없이 바로 시작돼요.', '시작하지 않고 파일만 보내기'] },
};
test('Needs you: the warning names what is in the box, goes when that changes, and never sends an empty no', { skip }, async t => {
  const { page, sent, waitSent } = await open(t, { state: oneAsk('approval', { command: 'npm run deploy' }), hash: '/inbox', routes: uploads });
  const warning = page.locator('.yd-warn'), says = async ([line, button], where) => { await warning.waitFor({ timeout: 3000 }); assert.deepEqual([await warning.locator('p').innerText(), await warning.locator('button').innerText()], [line, button], where); };
  const gone = async () => { await warning.waitFor({ state: 'detached', timeout: 3000 }); await quietly(page, sent); }, yes = () => page.locator('.yd-tile').first().click();
  for (const lang of Object.keys(LANGS)) for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await speak(page, lang); await attach(page); await yes(); await says(BOXED[lang].file, `${lang} ${width}x${height}`);
    const box = await place(page, '.yd-warn'), on = await place(page, '.yd-on'), say = await place(page, '.yd-say h2'); assert.ok(box.left >= 0 && box.right <= width && box.bottom <= on.top + 1 && box.top >= say.bottom - 1, `${lang} ${width}x${height}: ${JSON.stringify({ box, on, say })}`);
    await page.locator('.yd-on .attach button').click(); await gone();
  }
  await page.setViewportSize({ width: 1280, height: 820 }); await speak(page, 'en');
  await attach(page); await page.locator('.yd-on input[type=file]').first().setInputFiles({ name: 'two.txt', mimeType: 'text/plain', buffer: Buffer.from('{}') }); await page.waitForFunction(() => document.querySelectorAll('.yd-on .attach').length === 2);
  await yes(); await says(BOXED.en.files); await page.locator('.yd-on .attach button').first().click(); await gone(); await yes(); await says(BOXED.en.file);
  await type(page, 'only on staging'); await gone(); await yes(); await says(BOXED.en.both); await settle(page); await warning.locator('button').click();
  assert.deepEqual(await answerOf(waitSent), { action: 'decline', content: { feedback: 'only on staging', files: ['D:/up/shot.txt'] } });
});

test('Needs you: in a low computer window every answer is whole and clear of its number', { skip }, async t => {
  const many = { requestedSchema: { properties: { answer: { type: 'string', options: [{ label: 'ចាប់ផ្ដើមលក់នៅថ្ងៃសុក្រ', description: 'អតិថិជនទាំងអស់ឃើញតម្លៃថ្មី' }, { label: 'រង់ចាំដល់ថ្ងៃច័ន្ទ', description: 'ក្រុមមានពេលពិនិត្យ' }, { label: 'Not at all' }] } } } };
  const ask = (id, minutes, title, more) => ({ id, runId: 'r1', kind: 'approval', state: 'pending', title, createdAt: at(minutes), ...more });
  const { page } = await open(t, { hash: '/inbox', state: desk({ interactions: [ask('q1', 1, 'Command?', { request: { command: 'npm run deploy '.repeat(40), allowAlways: true } }), ask('q2', 2, 'Plain?', { request: { allowAlways: true } }), ask('q3', 3, 'Pick?', { kind: 'question', request: many })] }) });
  for (const lang of Object.keys(LANGS)) for (const [width, height] of [[1280, 540], [1280, 600], [1280, 680], [1024, 540], [1280, 820]]) {
    await page.setViewportSize({ width, height }); await speak(page, lang);
    for (const id of ['q1', 'q2', 'q3']) {
      await page.locator('.yd-count > button').click(); await page.locator(`[data-ny-pick=${id}]`).click(); await settle(page);
      const wrong = await page.locator('.yd-tile').evaluateAll(nodes => nodes.flatMap(node => {
        const box = node.getBoundingClientRect(), key = node.querySelector('.yd-key').getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(node.querySelector('b'));
        const lines = [...range.getClientRects()], all = node.querySelector('small') ? [...lines, node.querySelector('small').getBoundingClientRect()] : lines;
        // Korean words stay whole: no line ends between two Korean letters.
        const text = node.querySelector('b').firstChild, top = at => { range.setStart(text, at); range.setEnd(text, at + 1); return range.getBoundingClientRect().top; };
        const split = [...text.data].some((letter, at, all) => at && /[가-힣]/.test(letter) && /[가-힣]/.test(all[at - 1]) && Math.abs(top(at) - top(at - 1)) > 4);
        return split || all.some(line => line.top < box.top + 1 || line.bottom > box.bottom + 1) || node.scrollHeight > node.clientHeight + 1 || lines.some(line => line.right > key.left && line.left < key.right && line.top < key.bottom && line.bottom > key.top) ? [node.innerText] : [];
      }));
      assert.deepEqual(wrong, [], `${lang} ${width}x${height} ${id}`);
    }
  }
});
