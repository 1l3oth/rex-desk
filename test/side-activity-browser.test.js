import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { STATES, activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';

const SHOTS = process.env.ACTIVITY_SHOTS || '';
const over = page => page.evaluate(() => { const body = document.querySelector('#side-page .side-body'); return body.scrollWidth - body.clientWidth; });
async function run(work) { const app = await activityDesk(), browser = await chromium.launch(); try { await work(app, browser); } finally { await browser.close(); await app.close(); } }

test('one line: the steps that are done, the one it is on with its face, and what comes; every row opens', () => run(async (app, browser) => {
  await app.card(); app.work(); app.now();
  const { page, errors } = await openActivity(browser, app), side = page.locator('#side-page'), way = side.locator('.wk-way');
  await way.locator('.wk-stop').nth(4).waitFor({ timeout: 20000 });
  await becomes(() => way.locator('.wk-stop').evaluateAll(list => list.map(stop => stop.className.replace('wk-stop ', '').trim())), ['done', 'done', 'now', 'next', 'next']);
  await becomes(() => side.locator('h2').innerText(), 'Search finds every note'); await becomes(() => side.locator('.wk-head time').innerText(), /41 min so far/);
  await becomes(() => way.locator('.now .wk-face.on').count(), 1); await becomes(() => way.locator('.next .you').innerText(), 'S');
  await becomes(() => way.locator('.wk-card .wk-top b').innerText(), 'Putting notes with the word in the title first');
  await becomes(() => way.locator('.now > .wk-rows > li').count(), 2, 'the last two things it did');
  await way.getByRole('button', { name: /^\d earlier$/ }).click();
  await becomes(async () => await way.locator('.now > .wk-rows > li').count() > 2, true, 'the earlier ones are there too');
  assert.doesNotMatch(await way.innerText(), /score\.ts|npm test/, 'no file and no command before a press');
  // The card opens in place and stays open for what comes next.
  await way.getByRole('button', { name: 'Show the code' }).click(); await way.locator('.wk-card .wk-code .new').first().waitFor();
  await becomes(() => way.locator('.wk-card').innerText(), /score\.ts[\s\S]*export function score/);
  app.step('app', 0, 'Edit', { file_path: '/work/notes/list.ts' }, { change: { file: '/work/notes/list.ts', added: 1, removed: 0, diff: ['+// one more line'], more: 0 } });
  await way.locator('.wk-card').getByText('one more line').waitFor({ timeout: 15000 });
  // A step that is done opens to what it did, and that to the test and the change.
  await way.locator('.wk-stop.done .wk-hd').first().click();
  await becomes(() => way.locator('.done .bad').count(), 0, 'a test that passes now is not red any more');
  await way.getByRole('button', { name: /Trying the search/ }).click(); await way.locator('.wk-score').waitFor();
  await becomes(() => way.locator('.wk-stop.done .wk-view').innerText(), /11\s*of 12 tests passed[\s\S]*1 failed[\s\S]*npm test -- search/);
  await becomes(() => side.innerText(), /After this\s+Bigger text on the phone\s+Drag a picture into a note/);
  assert.deepEqual(errors, []);
}));

test('when a step is done the line goes on and the face moves down to the next one', () => run(async (app, browser) => {
  app.work(); app.now();
  const { page } = await openActivity(browser, app), way = page.locator('.wk-way'); await way.locator('.now', { hasText: 'Put the best match first' }).waitFor({ timeout: 20000 });
  await page.evaluate(() => { window.walks = 0; const animate = Element.prototype.animate; Element.prototype.animate = function (...given) { if (this.classList.contains('wk-face')) window.walks++; return animate.apply(this, given); }; });
  app.plan(4); app.store.emit('change', { kind: 'run', id: 'run-app', runId: 'run-app' });
  await way.locator('.now', { hasText: 'Try it with 2,000 notes' }).waitFor({ timeout: 15000 });
  await becomes(() => way.locator('.wk-stop.done').count(), 3); assert.equal(await page.evaluate(() => window.walks), 1);
}));

test('without steps the line goes from the message to the answer', () => run(async (app, browser) => {
  app.work({ plan: false }); app.now();
  const { page } = await openActivity(browser, app), way = page.locator('.wk-way'); await way.getByText('You wrote').waitFor({ timeout: 20000 });
  await becomes(() => way.locator('.wk-stop').first().innerText(), /You wrote[\s\S]*Search does not find my old notes/);
  await becomes(() => way.locator('.wk-stop').last().innerText(), /Answer to you/);
  await becomes(() => way.innerText(), /Code Reviewer answered: It is good/); const few = await way.locator('.wk-stop').count();
  await way.locator('.more button').click(); await becomes(async () => await way.locator('.wk-stop').count() > few, true, 'more stops');
  await way.getByRole('button', { name: /Code Reviewer answered/ }).click(); await way.getByRole('button', { name: 'Open the talk' }).click();
  await becomes(() => page.locator('#side-page').getAttribute('data-side-page'), 'messages');
}));

test('every state says what is so, and a question is answered in the chat', () => run(async (app, browser) => {
  const read = async options => { const { page, context } = await openActivity(browser, app, options); await page.locator('.wk-here').waitFor({ timeout: 20000 }); await page.waitForTimeout(400); return { page, text: await page.locator('#side-page').innerText(), end: () => context.close() }; };
  let seen = await read({ chat: 'run-new' }); assert.match(seen.text, /Nothing to do right now[\s\S]*Asleep[\s\S]*Nothing done yet\. Write to Writer/); await seen.end();
  app.work(); app.now(); seen = await read({ bend: STATES.off }); assert.match(seen.text, /Work PC is off[\s\S]*goes on when that computer is on again/);
  await becomes(() => seen.page.locator('.wk-face.on').count(), 0); await seen.end();
  app.run({ state: 'stopped', stuckStopped: true }); seen = await read(); assert.match(seen.text, /Stopped[\s\S]*got stuck several times/); await seen.end();
  app.run({ stuckStopped: undefined }); app.asks(); seen = await read(); assert.match(seen.text, /Needs you[\s\S]*Should notes in the bin be found too\?/);
  await seen.page.getByRole('button', { name: 'Answer in the chat' }).click(); await seen.page.waitForFunction(() => document.activeElement?.closest('.qfloat')); await seen.end();
  app.store.put('interaction', 'ask-1', { ...app.store.get('interaction', 'ask-1'), state: 'answered' }); app.ends(); app.plan(6);
  seen = await read(); assert.match(seen.text, /Asleep\s+since [\s\S]*wakes up when you/); await becomes(() => seen.page.locator('.wk-face.zz').count(), 1); await seen.end();
  seen = await read({ bend: STATES.meeting }); assert.match(seen.text, /In the meeting “How search should feel”[\s\S]*App Agent\s+Writes something now[\s\S]*Designer\s+Working[\s\S]*Code Reviewer\s+Asleep/); await seen.end();
}));

test('a closed panel leaves a button that opens the board, and reads nothing', () => run(async (app, browser) => {
  app.work(); app.now(); const { page, reads } = await openActivity(browser, app, { tab: 'about' }), pill = page.locator('[data-open-side]');
  await becomes(() => pill.count(), 0); await page.locator('#side .side-x').click(); await pill.waitFor(); await page.waitForFunction(() => !document.querySelector('#side-page'));
  reads.length = 0; app.event('app', 0, 'agent-text', { text: 'One more line.' }); await page.getByText('One more line.').waitFor({ timeout: 15000 }); await page.waitForTimeout(400); assert.deepEqual(reads.filter(at => at.endsWith('/doing')), []);
  await pill.click(); await page.locator('.b.t-now').waitFor(); await becomes(() => page.evaluate(() => document.activeElement.dataset.sidePage), 'board');
}));

test('a notice at the bottom right leaves the bar of the panel readable', () => run(async (app, browser) => {
  app.work(); app.now(); const { page } = await openActivity(browser, app, { tab: 'files' }); await page.locator('.wk-now').waitFor();
  const gap = () => page.evaluate(() => { for (const id of ['nt', 'update-card']) { const node = document.createElement('div'); if (id === 'nt') node.className = 'nt-stack'; else node.id = id; node.dataset.probe = '1'; node.style.height = '90px'; document.body.append(node); } const bar = document.querySelector('.wk-now')?.getBoundingClientRect().top ?? 0, ends = [...document.querySelectorAll('[data-probe]')].map(node => node.getBoundingClientRect().bottom); document.querySelectorAll('[data-probe]').forEach(node => node.remove()); return ends.map(end => bar - end); });
  for (const height of [864, 640]) { await page.setViewportSize({ width: 1280, height }); for (const space of await gap()) assert.ok(space >= 4, `${height}: ${space}`); }
}));

test('Activity fits in every look, language and window, in every state', { timeout: 900000 }, () => run(async (app, browser) => {
  const cut = [], shot = async (name, options = {}, act = null) => {
    for (const [look, lang] of [['dark', 'en'], ['light', 'en'], ['lacquer', 'en'], ...(name === 'works' || name === 'asks' ? [['dark', 'km'], ['dark', 'ko']] : [])]) for (const [width, height] of [[1536, 864], [1024, 640]]) {
      const { page, context } = await openActivity(browser, app, { width, height, lang, look: look === 'light' ? 'light' : 'dark', skin: look === 'lacquer' ? 'lacquer' : 'midnight', still: !SHOTS, ...options });
      if (options.shut) { await page.locator('#side .side-x').click(); await page.mouse.move(600, 400); await page.waitForTimeout(400); } else await page.locator('.wk-here').waitFor({ timeout: 20000 });
      await act?.(page); if (SHOTS) for (const close of await page.locator('.nt-stack button[aria-label]').all()) await close.click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(SHOTS ? 900 : 100);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}-${look}-${lang}-${width}.png`) });
      if (!options.shut) { const wide = await over(page); if (wide > 1) cut.push(`${name} ${look} ${lang} ${width}: ${wide}`); }
      await context.close();
    }
  };
  await shot('nothing-yet', { chat: 'run-new' });
  await app.card(); app.work(); app.now();
  await shot('works'); await shot('works-code', {}, async page => { await page.locator('.wk-card .wk-btn').click(); await page.locator('.wk-card .wk-code').waitFor(); });
  await shot('works-done-open', {}, async page => { await page.locator('.wk-stop.done .wk-hd').first().click(); await page.locator('.wk-stop.done .wk-did').nth(2).click(); await page.locator('.wk-score').waitFor(); });
  await shot('closed', { shut: true }); await shot('computer-off', { bend: STATES.off });
  app.run({ workNotes: undefined }); await shot('no-steps'); app.plan(3);
  app.asks(); await shot('asks'); app.store.put('interaction', 'ask-1', { ...app.store.get('interaction', 'ask-1'), state: 'answered' });
  app.run({ state: 'stopped', stuckStopped: true }); await shot('stopped'); app.run({ stuckStopped: undefined });
  app.ends(); app.plan(6); await shot('asleep'); await shot('meeting', { bend: STATES.meeting });
  assert.deepEqual(cut, []);
}));
