import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { drawNotice, firstLine } from '../public/news/notice-text.js';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';
import { newsServer } from './news-world.js';
import { onIphone } from './test-browser.js';

// Our own notices in Notifications (ui/src/features/news/list.tsx, ui/src/components/notices.tsx), the small line (line.tsx) and the switch for offers (offers.tsx).
const SHOTS = process.env.NEWS_SHOTS || '', WAIT = 20_000, UP = '.bn:not(.waits):not(.fresh):not(.leaves)', BELL = '.rail-bell', DOT = `${BELL} .news-dot`;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const NOTE = '**Long** chats forget.\n\n## Do this\n- Start a new one\n- [Read the guide](https://rexdesk.app/guides/)\n- [Not ours](https://example.com/)\n<img src=x onerror=alert(1)>';
const ago = hours => new Date(Date.now() - hours * 3_600_000).toISOString();
const rows = page => page.locator('.nt-pane .nt-row b').allTextContents();
const desk = async t => {
  const world = await newsServer(t), app = await activityDesk({ options: { accountApi: world.address, flagsEveryMs: 200 } }); t.after(() => app.close());
  return { world, app };
};
const seed = async t => {
  const { world, app } = await desk(t);
  world.put({ id: 'n1', title: 'When to start a new chat', text: NOTE, kind: 'guide', sent: ago(30) });
  world.put({ id: 'n2', title: 'We are on Product Hunt', html: '<h1 style="padding:40px">Hello</h1>', sent: ago(2) });
  world.put({ id: 'n3', title: 'Tomorrow', html: '<h1>Not yet</h1>', from: new Date(Date.now() + 3_600_000).toISOString() });
  return { world, app };
};

test('a note is drawn as the shared examples say', () => {
  for (const { name, text, html, line } of JSON.parse(readFileSync(new URL('./news-samples.json', import.meta.url), 'utf8'))) {
    assert.equal(drawNotice(text), html, name); assert.equal(firstLine(text), line, name);
  }
});

test('the bell has a dot, the tab shows what is out, a banner opens again, and read counts everywhere', async t => {
  const { world, app } = await seed(t), browser = await chromium.launch(); t.after(() => browser.close());
  const { page, errors } = await openActivity(browser, app, { tab: '' }), other = await openActivity(browser, app, { tab: '' }), up = page.locator(UP), dot = page.locator(DOT);
  await up.waitFor({ timeout: WAIT }); await page.locator('.bn-x').click(); await up.waitFor({ state: 'detached' }); await dot.waitFor(); await other.page.locator(DOT).waitFor();
  await page.locator(BELL).click(); await becomes(() => rows(page), ['We are on Product Hunt', 'When to start a new chat'], 'in All, newest first, and the planned one not yet');
  await becomes(() => page.locator('.nt-pane .tcount').textContent(), '2', 'both are unread'); await shot(page, 'list-all');
  await page.locator('.nt-pane .nt-open').first().click(); await up.waitFor({ timeout: WAIT }); assert.equal(await page.locator('.nt-pane').count(), 0, 'the list makes room for the banner');
  await page.locator('.bn-x').click(); await up.waitFor({ state: 'detached' }); await dot.waitFor();
  await page.locator(BELL).click(); await page.locator('.nt-pane').getByRole('button', { name: 'Rex Desk', exact: true }).click();
  await becomes(() => rows(page), ['We are on Product Hunt', 'When to start a new chat']);
  await page.locator('.nt-pane .nt-open').nth(1).click(); const note = page.locator('.news-note'); await note.waitFor(); await shot(page, 'list-note');
  assert.equal(await note.locator('strong').textContent(), 'Long'); assert.deepEqual(await note.locator('a').evaluateAll(all => all.map(node => node.href)), ['https://rexdesk.app/guides/']);
  assert.equal(await note.locator('.news-words img').count(), 0); assert.match(await note.textContent(), /<img src=x onerror=alert\(1\)>/);
  await dot.waitFor({ state: 'detached' }); await other.page.locator(DOT).waitFor({ state: 'detached' });
  world.put({ id: 'n4', title: 'One more', text: 'Hi.' }); await dot.waitFor(); await page.getByRole('button', { name: 'Mark all as read' }).click(); await dot.waitFor({ state: 'detached' });
  world.list = []; await becomes(() => page.locator('.nt-pane').textContent(), /Nothing yet/, 'all taken back'); assert.deepEqual([...errors, ...other.errors], []);
});

test('a note without a banner is a small line until it is read or closed, and offers can be switched off', async t => {
  const { world, app } = await desk(t), browser = await chromium.launch(); t.after(() => browser.close());
  world.put({ id: 'n1', title: 'When to start a new chat', text: NOTE, kind: 'guide', sent: ago(3) });
  const { page, errors } = await openActivity(browser, app, { tab: '' }), other = await openActivity(browser, app, { tab: '' }), LINE = '.chat-shell>.news-line', OFFER = 'A week at half price';
  const line = page.locator(LINE), there = other.page.locator(LINE); await line.waitFor({ timeout: WAIT }); await there.waitFor(); await shot(page, 'line');
  const [over, chat, list] = await page.evaluate(all => all.map(name => document.querySelector(name).getBoundingClientRect().toJSON()), [LINE, '#stage', '#rail']);
  assert.ok(over.height > 30 && chat.top >= over.bottom, `the line covers nothing of the chat: ${over.bottom}, ${chat.top}`);
  const off = [list.top - over.top, list.bottom - chat.bottom];
  assert.ok(off.every(by => Math.abs(by) <= 1), `the list keeps its height, and the chat ends where it ended: ${off}`);
  await line.getByRole('button', { name: 'Read' }).click(); await becomes(() => page.locator('.news-note h3').textContent(), 'When to start a new chat');
  await line.waitFor({ state: 'detached' }); await there.waitFor({ state: 'detached' });

  world.put({ id: 'n2', title: OFFER, text: 'Only this week.', kind: 'offer' });
  await becomes(() => there.locator('b').textContent(), OFFER); await there.getByRole('button', { name: 'Close' }).click();
  await there.waitFor({ state: 'detached' }); await line.waitFor({ state: 'detached' }); await other.page.locator(DOT).waitFor();
  await page.locator('.nt-pane .nt-open', { hasText: OFFER }).click(); await shot(page, 'offer');
  await page.locator('.news-note').getByText('Show me offers').click(); await page.getByText('Offers are off.').waitFor();
  await becomes(() => page.locator('.news-note h3').textContent(), 'When to start a new chat'); await shot(page, 'offers-off');
  assert.equal(await page.locator('.nt-pane .nt-row').count(), 0, 'the offer is not in the list');

  await page.locator('.nt-gear').click(); const inSettings = page.locator('.nt-settings .news-offers'), box = inSettings.locator('input');
  await inSettings.scrollIntoViewIfNeeded(); await becomes(() => box.isChecked(), false); await shot(page, 'offers-settings');
  await inSettings.click(); await becomes(() => box.isChecked(), true);
  await other.page.locator(BELL).click(); await becomes(() => rows(other.page), [OFFER, 'When to start a new chat'], 'on again, also in the other window');
  assert.deepEqual([...errors, ...other.errors], []);
});

test('on the phone the three tabs fit, the note is readable, and the small line stands under the name of the list', async t => {
  const { world, app } = await seed(t);
  await onIphone(app, async ({ page, errors, address }) => {
    await page.goto(address); const up = page.locator(UP); await up.waitFor({ timeout: 40_000 }); await page.locator('.bn-x').tap();
    await up.waitFor({ state: 'detached' });
    await page.locator('.m-round .news-dot').waitFor(); await shot(page, 'iphone-dot');
    await page.locator('.m-round[data-action=nt-panel]').tap(); await page.locator('.nt-pane .nt-open').nth(1).tap();
    await page.locator('.news-note').waitFor(); await shot(page, 'iphone-note');
    const right = await page.locator('.nt-pane').evaluate(node => Math.max(...[...node.querySelectorAll('*')].map(each => each.getBoundingClientRect().right))), wide = 390;
    assert.ok(right <= wide, `nothing sticks out: ${right} of ${wide}`);
    await page.locator('.m-round[data-action=nt-panel]').tap(); await page.locator('.nt-pane').waitFor({ state: 'detached' });
    world.put({ id: 'n5', title: 'Three small things that make long chats faster', text: 'Hi.' }); const line = page.locator('.m-head .news-line'); await line.waitFor({ timeout: WAIT });
    await shot(page, 'iphone-line'); assert.ok((await line.boundingBox()).width <= wide - 20, 'the line has air on both sides');
    await line.getByRole('button', { name: 'Read' }).tap(); await becomes(() => page.locator('.news-note h3').textContent(), 'Three small things that make long chats faster');
    await line.waitFor({ state: 'detached' }); assert.deepEqual(errors, []);
  });
});
