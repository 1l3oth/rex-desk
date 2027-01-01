// What keeps Rex Desk quiet on a laptop while an agent works: few writes, small answers, and few pictures laid over each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, expect } from 'playwright/test';
import { DeskAnswer } from '../src/desk-answer.js';
import { HostRunner } from '../src/hosts.js';
import { joinDesk } from '../ui/src/lib/desk-parts.ts';
import { activityDesk } from './activity-desk.js';
import { becomes } from './becomes.js';
import { temporary } from './helpers.js';

const line = (kind, text) => `${JSON.stringify({ type: 'event', kind, data: { text } })}\n`;

test('words still being written are not saved one by one, and a restart in the middle loses nothing', async () => {
  const directory = temporary('few-saves'), journal = path.join(directory, 'run.jsonl'), saved = [], got = [];
  const follower = () => new HostRunner({ run: { id: 'r' }, event: (kind, { text }) => got.push(`${kind} ${text}`) }, { directory, pollMs: 10, onState: state => saved.push(state) });
  const comes = async words => { for (let tries = 0; tries < 500 && !got.includes(words); tries++) await new Promise(done => { setTimeout(done, 10); }); assert.ok(got.includes(words), words); };
  writeFileSync(journal, line('agent-text', 'first'));
  const before = follower(); void before.attach({ pid: process.pid, port: 1, journal, stateFile: '', offset: 0 });
  await comes('agent-text first'); const real = saved.length;
  for (let index = 0; index < 12; index++) { appendFileSync(journal, line('agent-text-partial', `word ${index}`)); await comes(`agent-text-partial word ${index}`); }
  assert.equal(saved.length, real, 'the record was not written for a word');
  before.detach(); got.length = 0;
  const after = follower(), ended = after.attach(saved.at(-1));
  appendFileSync(journal, `${line('agent-text', 'second')}{"type":"done"}\n`);
  await ended;
  assert.deepEqual(got.filter(text => !text.includes('partial')), ['agent-text second'], 'what was said comes once');
});

test('a page that has the desk gets only what changed, and ends up with the same desk', () => {
  const answer = new DeskAnswer(), desk = { runs: [{ id: 'a', says: 'one' }, { id: 'b' }], tasks: [{ id: 't' }], name: 'Sam', gone: undefined };
  const ask = (from, held) => { answer.take(desk); const news = answer.since(from); if (!news) return held; const body = JSON.parse(news.text); return news.parts ? joinDesk(held, body) : body; };
  let page = ask(''), tag = answer.tag; assert.deepEqual(page, { runs: desk.runs, tasks: desk.tasks, name: 'Sam' });
  const late = { page, tag };
  answer.take(desk); assert.equal(answer.since(tag), null, 'nothing new, nothing sent');
  desk.runs = [{ id: 'a', says: 'two' }, { id: 'b' }]; answer.take(desk);
  assert.deepEqual(JSON.parse(answer.since(tag).text), { set: {}, rows: { runs: { 0: { id: 'a', says: 'two' } } } });
  const { tasks, runs: [, still] } = page; page = ask(tag, page); tag = answer.tag;
  assert.deepEqual(page.runs, desk.runs); assert.equal(page.tasks, tasks, 'what did not change is the same object'); assert.equal(page.runs[1], still);
  desk.tasks = []; desk.name = 'Kim'; page = ask(tag, page); tag = answer.tag; assert.deepEqual(page, { runs: desk.runs, tasks: [], name: 'Kim' });
  assert.deepEqual(ask(late.tag, late.page), page, 'a window that slept gets all it missed');
  delete desk.name; page = ask(tag, page); assert.deepEqual(page, { runs: desk.runs, tasks: [] }, 'what is gone is gone');
  assert.deepEqual(ask('"desk-another-3"', {}), page, 'a mark from before a restart gets the whole desk');
});

test('the window: small answers, no blur behind the message box at the end of a chat, nothing laid over the moving line', async t => {
  const app = await activityDesk(), browser = await chromium.launch(); t.after(async () => { await browser.close(); await app.close(); });
  app.work(); app.now?.(); for (let index = 0; index < 40; index++) app.event('app', 0, 'agent-text', { text: `Line ${index} of the work.` });
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 900 }, serviceWorkers: 'block', reducedMotion: 'no-preference' })).newPage();
  const answers = [];
  await page.addInitScript(() => {
    const kept = { 'rex-tour-done': '1', 'rex-lang': 'en', 'rex-desk-theme': 'dark', 'rex-desk-skin': 'midnight' };
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value);
  });
  page.on('response', response => { if (response.url().endsWith('/api/state') && response.status() === 200) answers.push(response.headers()['x-desk-parts'] || 'whole'); });
  await page.goto(`${app.address}/#/chat/run-app`);
  const box = page.locator('.composer .float-box'), glass = () => box.evaluate(node => getComputedStyle(node).backdropFilter);
  await expect(page.locator('.feed')).toHaveAttribute('data-bare', ''); await expect.poll(glass).toBe('none');
  await page.locator('.feed').hover(); await page.mouse.wheel(0, -400);
  await expect(page.locator('.feed')).not.toHaveAttribute('data-bare', ''); await expect.poll(glass).not.toBe('none');
  await page.mouse.wheel(0, 2000); await expect.poll(glass).toBe('none');
  app.store.put('specialist', 'review', { ...app.store.get('specialist', 'review'), name: 'Careful Reader' });
  await expect(page.locator('.rail')).toContainText('Careful Reader'); assert.equal(answers[0], 'whole'); assert.ok(answers.slice(1).includes('1'), answers.join());
  assert.equal(answers.filter(one => one === 'whole').length, 1, 'the whole desk comes once');
  // A sleeping Rex Agent holds no movement.
  await becomes(() => page.evaluate(() => document.getAnimations().filter(one => one.effect.target?.closest('.is-asleep .rex-core')).map(one => one.animationName).join()), '');
  const row = page.locator('.nd-line > div').first(); await row.waitFor();
  await expect(row).toHaveCSS('mask-image', 'none');
  // Paler where it is old: the strongest dot of each end of the picture.
  const ends = () => row.locator('canvas').first().evaluate(node => {
    const { width, height } = node, brush = node.getContext('2d');
    const strong = (from, to) => Math.max(...brush.getImageData(Math.floor(width * from), 0, Math.floor(width * (to - from)), height).data.filter((_, index) => index % 4 === 3));
    return strong(0, .06) < strong(.5, .9) / 2;
  });
  await becomes(ends, true);
});
