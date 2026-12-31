import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { activityDesk, ago, openActivity } from './activity-desk.js';
import { becomes, stands } from './becomes.js';

// Every time field (ui/src/design/time.tsx) speaks the language of Rex Desk, not the one of the computer, and keeps times like 22:00. And the list behind the bell shows plain words.
const SHOTS = process.env.TIME_SHOTS || '', LIMIT = { timeout: 240_000 };
const shot = async (page, name) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const field = (page, label) => page.getByRole('textbox', { name: label, exact: true });
const type = async (page, label, words) => { await field(page, label).click(); await field(page, label).fill(words); await field(page, label).press('Enter'); };
const world = async t => {
  const app = await activityDesk(), browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); });
  return { app, browser };
};
// Opens a chat first, then goes to another place, as a person does.
const go = async (browser, app, hash, { phone = false, ...more } = {}) => {
  const opened = await openActivity(browser, app, { tab: '', ...more }); if (phone) await opened.page.setViewportSize({ width: 390, height: 844 });
  await opened.page.evaluate(place => { location.hash = `#/${place}`; }, hash); return opened;
};
const settings = async (page, section) => {
  await page.locator(`.settings-pop [data-st-section="${section}"]`).click(); await page.locator(`.settings-pop [data-st-section="${section}"].on`).waitFor();
};

test('quiet hours are written in the picked language, typed, stepped and picked, and kept as before', LIMIT, async t => {
  const { app, browser } = await world(t), quiet = () => app.desk.notifier.prefs().quiet;
  const { page, errors } = await go(browser, app, 'settings');
  await settings(page, 'notify'); await becomes(() => field(page, 'Starts at').inputValue(), '10:00 PM'); assert.equal(await field(page, 'Ends at').inputValue(), '08:00 AM');
  assert.equal(await page.locator('input[type=time]').count(), 0);
  await type(page, 'Starts at', '2130'); await becomes(() => quiet().from, '21:30'); await becomes(() => field(page, 'Starts at').inputValue(), '09:30 PM');
  await field(page, 'Starts at').press('ArrowUp'); await field(page, 'Starts at').press('ArrowUp'); await becomes(() => quiet().from, '23:30');
  await type(page, 'Starts at', 'soon'); await becomes(() => field(page, 'Starts at').inputValue(), '11:30 PM', 'what is no time changes nothing');
  await page.getByRole('button', { name: 'Pick a time: Ends at' }).click(); const picker = page.getByRole('dialog', { name: 'Ends at' });
  await stands(picker); await shot(page, 'quiet-en-lively');
  await picker.getByRole('radio', { name: '7 AM', exact: true }).click(); await picker.getByRole('radio', { name: '45', exact: true }).click();
  await becomes(() => quiet().to, '07:45'); await page.keyboard.press('Enter'); await picker.waitFor({ state: 'detached' });
  await page.evaluate(() => window.rexCalm.set(true)); await page.getByRole('button', { name: 'Pick a time: Ends at' }).click(); await stands(picker); await shot(page, 'quiet-en-calm');
  assert.deepEqual(errors, []);
});

test('beside a time stand its start and its end, in Korean and Khmer too', LIMIT, async t => {
  const { app, browser } = await world(t);
  for (const [lang, start, end, time] of [['ko', '시작 시간', '종료 시간', '오후 10:00'], ['km', 'ចាប់ផ្ដើមនៅ', 'បញ្ចប់នៅ', '10:00 PM']]) {
    const { page, context } = await go(browser, app, 'settings', { lang });
    await settings(page, 'notify'); await becomes(() => page.locator('.nt-row2').first().locator('label').allInnerTexts(), [start, end]);
    assert.equal(await field(page, start).inputValue(), time); await shot(page, `quiet-${lang}`); await context.close();
  }
});

test('the hours of an agent and the time of a message are fields of the same kind', LIMIT, async t => {
  const { app, browser } = await world(t); app.desk.specialists.update('app', { loop: { on: false, every: 60, hours: { on: true, start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5] } } });
  const hours = () => app.store.get('specialist', 'app').loop.hours, { page, errors } = await go(browser, app, 'specialist?id=app');
  await page.locator('[data-feature="agent-page"]').waitFor(); await page.getByRole('tab', { name: 'Work', exact: true }).click();
  await becomes(() => field(page, 'Ends at').inputValue(), '06:00 PM'); await type(page, 'Ends at', '7:30pm'); await becomes(() => hours().end, '19:30');
  await page.locator('.agp-form textarea').fill('Read the new notes'); await field(page, 'Time').scrollIntoViewIfNeeded();
  await type(page, 'Time', '4pm'); await becomes(() => app.store.list('schedmsg').map(item => item.text), ['Read the new notes'], 'Enter keeps the time and sends the form');
  assert.match(JSON.stringify(app.store.list('schedmsg')[0]), /16:00/); await field(page, 'Starts at').scrollIntoViewIfNeeded(); await shot(page, 'agent-en');
  assert.deepEqual(errors, []);
});

test('the sentences on the page of an agent fit together, in the zone of the message and in each language', LIMIT, async t => {
  const { app, browser } = await world(t), today = new Date().getDay();
  // Off duty the whole day, whatever the clock of this computer says.
  app.desk.specialists.update('app', { loop: { on: true, every: 60, hours: { on: true, start: '09:00', end: '18:00', days: [(today + 3) % 7] } } });
  await app.desk.schedules.create('app', { text: 'Read the new notes', repeat: 'daily', time: '16:00', tz: 'Asia/Seoul' });
  // The browser of the test runs in another zone than the message.
  const said = [['en', /^Every day at 4:00 PM · Next \w{3} 4:00 PM$/, 'Off duty now until 9:00 AM.', 'Mon', '15m'], ['ko', /^매일 오후 4:00 · .*오후 4:00/, '지금은 오전 9:00까지 근무 외 시간이에요.', '월', '15분'],
    ['km', /^រៀងរាល់ថ្ងៃ នៅម៉ោង 4:00 PM · .*ថ្ងៃ.* 4:00 PM$/, 'ឈប់សម្រាកឥឡូវនេះរហូតដល់ 9:00 AM។', 'ច័ន្ទ', '15 នាទី']];
  for (const [lang, every, off, monday, quarter] of said) {
    const { page, context, errors } = await go(browser, app, 'specialist?id=app', { lang });
    await page.locator('[data-feature="agent-page"]').waitFor(); await page.locator('.agp-tabs button').nth(2).click();
    await page.getByText(off).first().waitFor(); await becomes(() => page.locator('.agp-sched small').first().innerText(), every);
    assert.equal(await page.locator('.agp-days span').first().innerText(), monday); assert.equal(await page.locator('.agp-seg span').first().innerText(), quarter);
    if (lang === 'km') assert.doesNotMatch(await page.locator('.agp-seg').allInnerTexts().then(all => all.join(' ')), /[a-z]/i);
    await page.getByText(off).first().scrollIntoViewIfNeeded(); await shot(page, `sentences-${lang}`);
    await page.setViewportSize({ width: 390, height: 844 });
    const seg = page.locator('.agp-days').first(); await seg.scrollIntoViewIfNeeded(); await shot(page, `sentences-phone-${lang}`);
    const { x, width } = await seg.boundingBox(); assert.ok(x >= 0 && x + width <= 390, `${lang}: the days fit on a phone, ${x} to ${x + width}`);
    const cut = await page.locator('.agp-time input').evaluateAll(all => all.filter(one => one.scrollWidth > one.clientWidth).length); assert.equal(cut, 0, `${lang}: a time is cut off`);
    await page.setViewportSize({ width: 1536, height: 864 });
    if (lang === 'en') {
      await page.locator('.agp-sched').getByRole('button', { name: 'Edit' }).click(); await becomes(() => page.locator('.agp-spreview').first().innerText(), /^Next: \w{3}, \w{3} \d+, 4:00 PM · /);
      await page.locator('.agp-form').first().getByRole('button', { name: 'Save' }).click(); await page.locator('.agp-sched').waitFor();
      assert.equal(app.store.list('schedmsg')[0].rule.tz, 'Asia/Seoul', 'a change on a computer in another country keeps the zone');
    }
    assert.deepEqual(errors, []); await context.close();
  }
});

test('the time of the daily start is saved by the settings form', LIMIT, async t => {
  const { app, browser } = await world(t), board = { id: 'board', type: 'orbit', name: 'Board', url: 'http://127.0.0.1:1', enabled: false };
  app.store.saveConfig({ ...app.store.config(), sources: [board] });
  const { page, errors } = await go(browser, app, 'settings');
  // What the computer of the test itself has connected stays out of it.
  await page.route('**/api/connectors', route => route.fulfill({ json: { types: [], connectors: [], connections: [] } }));
  await settings(page, 'connectors'); await becomes(() => field(page, 'Time').inputValue(), '09:00 AM');
  await type(page, 'Time', '7:15'); await becomes(() => app.store.config().schedule?.time, '07:15'); await shot(page, 'schedule-en'); assert.deepEqual(errors, []);
});

test('on a phone a tap opens the picker as a sheet', LIMIT, async t => {
  const { app, browser } = await world(t);
  const { page, errors } = await go(browser, app, 'settings', { phone: true });
  const door = page.locator('.settings-pop [data-st-section="notify"]'); await door.click();
  await field(page, 'Starts at').click(); const sheet = page.locator('.ctl-sheet.ds-clock'); await sheet.waitFor(); await stands(sheet); await shot(page, 'phone-en');
  await sheet.getByRole('radio', { name: '9 PM', exact: true }).click(); await sheet.getByRole('button', { name: 'Done' }).click(); await sheet.waitFor({ state: 'detached' });
  await becomes(() => field(page, 'Starts at').inputValue(), '09:00 PM'); assert.deepEqual(errors, []);
});

test('the list behind the bell shows plain words, without the marks of bold ones', LIMIT, async t => {
  const { app, browser } = await world(t);
  const body = '**This computer is on 0.1.9 now** and all is well.';
  app.store.put('notice', 'one', { id: 'one', kind: 'reply', title: 'App Agent', body, from: 'App Agent', at: ago(2), key: 'run:run-app', target: { type: 'run', id: 'run-app' }, read: false });
  const { page } = await openActivity(browser, app, { tab: '', chat: 'run-review' }); await page.locator('.rail-bell').click();
  await becomes(() => page.locator('.nt-pane .nt-row small').allTextContents(), ['This computer is on 0.1.9 now and all is well.']);
});
