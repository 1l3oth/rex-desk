// The shared start of the browser tests for the Tasks pages and Needs you. They are three files, because one file may take 10 minutes on GitHub.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const skip = !existsSync(path.join(root, 'public', 'app', 'index.html')) && 'npm run build:ui first';
export const at = minutes => new Date(Date.now() - minutes * 60000).toISOString();
export const task = (number, fields = {}) => ({ id: `t${number}`, taskNumber: `L${number}`, title: `Task ${number}`, local: true, active: true, status: 'todo', priority: 'normal', projectSlug: 'shop', createdAt: at(1000 - number), ...fields });
export const agents = [{ id: 'a1', name: 'Builder', projectSlug: 'shop' }, { id: 'a2', name: 'Checker', projectSlug: 'shop' }];

export function desk(extra = {}) {
  return {
    computer: 'pc', mainAgent: { id: 'main', name: 'Main agent', kind: 'main' }, specialists: agents, runs: [{ id: 'r1', specialistId: 'a1', state: 'idle', title: 'Builder chat' }], interactions: [], rooms: [],
    tasks: [
      task(1, { title: 'Fix the cart', status: 'in_progress', assignee: 'a1', priority: 'urgent', checklist: [{ text: 'Find the bug', done: true }, { text: 'Write the fix', done: false }], comments: [{ by: 'Builder', at: at(30), text: 'Found it.' }] }),
      task(2, { title: 'Write the shop guide', assignee: 'a1' }),
      task(3, { title: 'Check the prices', assignee: 'a1' }),
      task(4, { title: 'Old report', status: 'done' }),
      task(5, { title: 'Cart button piece', parentTaskId: 't1', assignee: 'a2' }),
      { id: 'x1', externalId: '900', title: 'Tracker bug', titleEn: 'Tracker bug', active: true, sourceId: 's1', status: 'open', statusName: 'Open', description: 'It breaks.' },
    ],
    lanes: { a1: ['t1', 't2', 't3'], a2: ['t5'] },
    config: { tourDismissed: true, sources: [{ id: 's1', type: 'flow', name: 'Team tracker' }] },
    sync: [{ sourceId: 's1', at: at(5) }],
    ...extra,
  };
}

export async function open(t, { state = desk(), hash = '/tasks', routes = {}, zone, now, touch = false } = {}) {
  const app = await createApp({ dataDirectory: temporary('new-look-tasks'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'en-US', timezoneId: zone, hasTouch: touch, isMobile: touch });
  const sent = [];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), call = { method: route.request().method(), path: url.pathname.replace(/^\/api/, ''), data: route.request().postDataJSON?.() ?? null };
    if (call.path === '/events') return route.fallback();
    if (call.path === '/state') return route.fulfill({ json: state });
    if (call.path === '/memory') return route.fulfill({ json: { projects: [{ slug: 'shop' }] } });
    if (call.path.startsWith('/playbook')) return route.fulfill({ json: { slug: 'shop', steps: [] } });
    sent.push(call);
    const own = Object.entries(routes).find(([pattern]) => new RegExp(pattern).test(`${call.method} ${call.path}`));
    if (own) return own[1](route, call);
    return route.fulfill({ json: call.path === '/sync' ? [{ name: 'Team tracker' }] : {} });
  });
  if (now) await page.clock.setFixedTime(new Date(now));
  await page.goto(`${app.address}/#${hash}`);
  const posted = (method, pattern) => sent.find(call => call.method === method && pattern.test(call.path));
  const waitSent = async (method, pattern) => { for (let i = 0; i < 100 && !posted(method, pattern); i++) await page.waitForTimeout(50); return posted(method, pattern); };
  return { page, sent, waitSent };
}

// At the desk an answer waits for Undo; closing the window sends it at once, as here.
export const sendNow = async page => { await page.locator('.yd-undo button').waitFor(); await page.evaluate(() => dispatchEvent(new Event('pagehide'))); };

// After a question changes, presses count again half a second later (so a double click answers one question, not two).
export const settle = page => page.waitForTimeout(600);
export const asks = (page, text) => page.locator('.yd-say', { hasText: text }).waitFor({ timeout: 20000 });

// A new phone asks in front of the page: put aside, it waits in the line with the rest.
export const aside = async page => { const box = page.locator('[data-feature=phone-door]'); await box.waitFor({ timeout: 20000 }); while (await box.count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(100); } };
export const bring = async (page, text) => {
  if (await page.locator('.yd-say', { hasText: text }).count()) return;
  await page.getByRole('button', { name: /^\d+ in line$/ }).click();
  await settle(page); await page.locator('.yd-all button', { hasText: text }).click(); await asks(page, text); await page.waitForTimeout(600);
};
// An answer that lets somebody in weighs what the other one weighs, and no number key presses it, however often.
export const onlyByHand = async page => {
  await page.waitForTimeout(700);
  const [yes, no] = await page.locator('.yd-tile').evaluateAll(nodes => nodes.map(node => { const { backgroundColor, color } = getComputedStyle(node); return { look: `${backgroundColor} ${color}`, key: node.querySelector('.yd-key')?.textContent || '' }; }));
  assert.equal(yes.look, no.look, 'both answers weigh the same'); assert.deepEqual([yes.key, no.key], ['', '2']);
  for (let times = 0; times < 3; times++) { await page.keyboard.press('1'); await page.waitForTimeout(600); }
  assert.equal(await page.locator('.yd-code').count(), 1, 'key 1 answers nothing');
  const [picture, words, front] = await page.evaluate(() => { const at = name => document.querySelector(name).getBoundingClientRect(), picture = at('.yd-device svg'), words = at('.yd-device span'); return [picture.right <= words.left && picture.top < words.bottom && picture.bottom > words.top, words.width > 0, document.querySelectorAll('.yd-agent.front').length]; });
  assert.deepEqual([picture, words, front], [true, true, 0], 'the picture stands beside the title');
};
export const oneAsk = (kind, request, title = 'The ask') => desk({ interactions: [{ id: 'z1', runId: 'r1', kind, state: 'pending', title, createdAt: at(1), request }] });
export const write = async (page, words) => { const box = page.locator('.yd-on .composer textarea'); await box.fill(words); await box.press('Enter'); };
export const answerOf = async waitSent => (await waitSent('POST', /\/interactions\/z1\/answer$/))?.data;
export const type = (page, words) => page.locator('.yd-on .composer textarea').fill(words);
export const press = (page, name) => page.locator('.yd-on').getByRole('button', { name }).last().click();
export const attach = async page => { await page.locator('.yd-on input[type=file]').first().setInputFiles({ name: 'shot.txt', mimeType: 'text/plain', buffer: Buffer.from('{}') }); await page.locator('.yd-on .attach .nm', { hasText: 'shot.txt' }).waitFor(); };
export const uploads = { 'POST /uploads': route => route.fulfill({ json: { name: 'shot.txt', path: 'D:/up/shot.txt' } }) };
export const quietly = async (page, sent) => { await page.waitForTimeout(700); assert.equal(await page.locator('.yd-undo button').count(), 0); assert.equal(sent.some(call => /answer$|ok-all$/.test(call.path)), false); };
export const parts = { requestedSchema: { properties: { parts: { type: 'string', title: 'Which parts?', multiSelect: true, options: [{ label: 'Cart' }, { label: 'Prices' }] } }, required: ['parts'] } };
export const two = { requestedSchema: { properties: { part: { type: 'string', title: 'Which part?', options: [{ label: 'Cart' }, { label: 'Prices' }] }, when: { type: 'string', title: 'When?', options: [{ label: 'Today' }, { label: 'Monday' }] } }, required: ['part', 'when'] } };
export const tile = (page, name) => page.locator('.yd-tile', { hasText: name }).click();

export const LANGS = {
  en: { next: 'Next', first: 'Answer this one first.', warn: 'If you say yes, it starts right away, without your words.', send: 'Send the words, do not start yet', sent: 'No, sent to Builder chat.' },
  km: { next: 'បន្ទាប់', warn: 'ចុច «បាទ/ចាស» វាចាប់ផ្ដើមភ្លាម ដោយគ្មានពាក្យរបស់អ្នក។', send: 'ផ្ញើពាក្យ តែកុំទាន់ចាប់ផ្ដើម', sent: 'ទេ បានផ្ញើទៅ Builder chat។' },
  ko: { next: '다음', warn: '승인하면 쓴 내용 없이 바로 시작돼요.', send: '시작하지 않고 쓴 내용만 보내기', sent: '아니요, Builder chat에게 보냄.' },
};
export const SIZES = [[1280, 820], [390, 844], [390, 420]];
export const speak = async (page, lang) => { await page.evaluate(code => localStorage.setItem('rex-lang', code), lang); await page.reload(); await page.locator('.yd-on').waitFor({ timeout: 20000 }); await settle(page); };
export const place = (page, selector) => page.locator(selector).first().evaluate(node => { const { top, bottom, left, right, height } = node.getBoundingClientRect(); return { top, bottom, left, right, height }; });
