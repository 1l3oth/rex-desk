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

// Our own notices in Notifications (ui/src/features/news/list.tsx, ui/src/components/notices.tsx).
const SHOTS = process.env.NEWS_SHOTS || '', WAIT = 20_000, UP = '.bn:not(.waits):not(.fresh):not(.leaves)', BELL = '.rail-bell', DOT = `${BELL} .news-dot`;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const NOTE = '**Long** chats forget.\n\n## Do this\n- Start a new one\n- [Read the guide](https://rexdesk.app/guides/)\n- [Not ours](https://example.com/)\n<img src=x onerror=alert(1)>';
const ago = hours => new Date(Date.now() - hours * 3_600_000).toISOString();
const rows = page => page.locator('.nt-pane .nt-row b').allTextContents();
const seed = async t => {
  const world = await newsServer(t), app = await activityDesk({ options: { accountApi: world.address, flagsEveryMs: 200 } }); t.after(() => app.close());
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

test('on the phone the three tabs fit, and the note is readable', async t => {
  const { app } = await seed(t);
  await onIphone(app, async ({ page, errors, address }) => {
    await page.goto(address); const up = page.locator(UP); await up.waitFor({ timeout: 40_000 }); await page.locator('.bn-x').tap();
    await up.waitFor({ state: 'detached' });
    await page.locator('.m-round .news-dot').waitFor(); await shot(page, 'iphone-dot');
    await page.locator('.m-round[data-action=nt-panel]').tap(); await page.locator('.nt-pane .nt-open').nth(1).tap();
    await page.locator('.news-note').waitFor(); await shot(page, 'iphone-note');
    const right = await page.locator('.nt-pane').evaluate(node => Math.max(...[...node.querySelectorAll('*')].map(each => each.getBoundingClientRect().right))), wide = 390;
    assert.ok(right <= wide, `nothing sticks out: ${right} of ${wide}`); assert.deepEqual(errors, []);
  });
});
