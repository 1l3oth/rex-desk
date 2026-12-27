import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { devices, webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { fakeOutside, taskAsk } from './fake-outside.js';
import { needsPage, quietRunner, standBetween, testFolder } from './test-desk.js';
import { webkitTurn } from './webkit-turn.js';

// SHOTS_DIR: a folder that gets a picture of every screen.
const shots = process.env.SHOTS_DIR, SLOW = 90000, SINCE = '2026-12-20T08:00:00.000Z', WORDS = 'Make the settings page open faster.';
const until = async (check, what) => { for (let i = 0; i < 300; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 50)); } assert.fail(`timed out: ${what}`); };

// A computer where this iPhone was in use before phones needed a yes. line.id: which phone the relay says it is; empty: a phone that came another way.
async function home(t, label) {
  const { dir, remove } = testFolder(label);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const { phoneRelay: relay, outside, peers, net } = app.desk, overview = net.overview.bind(net); net.overview = () => ({ ...overview(), signedIn: true }); relay.save({ enabled: true }); relay.account = 'me'; peers.rename('Home PC'); relay.list.save({ until: 0 });
  relay.list.put({ key: createHash('sha256').update('rex-phone:old').digest('hex'), ref: 'ref-old', name: 'iPhone', account: 'me', signin: 's-old', at: SINCE, how: 'came' });
  const way = await standBetween(app.server.address().port, (request, response, pass) => { Object.assign(request.headers, { 'x-rex-relay': relay.secret, 'x-rex-relay-device': 'old', 'x-rex-relay-name': 'iPhone', 'x-rex-relay-account': 'me', 'x-rex-relay-signin': 's-old' }); pass(request, response); });
  const release = await webkitTurn(), browser = await webkit.launch();
  t.after(async () => { await browser.close(); release(); way.close(); await app.close(); remove(); });
  const open = async (options, address) => {
    const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block', ...options }); await context.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { value: true }); });
    const page = await context.newPage(); page.setDefaultTimeout(SLOW); if (address) { await page.goto(address); await page.locator('.chat-shell').waitFor(); } return page;
  };
  const wait = () => outside.question.askPerson({ action: 'task.start', from: { cn: 'cn_1', name: 'ChatGPT' }, facts: ['ChatGPT asks App Agent to do something.', WORDS, 'App Agent works on its own version.'], choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], hours: 5, then: { do: 'task.start', cn: 'cn_1' } });
  return { app, relay, way, open, wait };
}
const snap = async (page, name) => { if (shots) { await page.waitForTimeout(600); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };

test('a phone in use before: "Later" holds until something new waits, and after one press on the computer the questions open on it without a reload', { skip: needsPage, timeout: 400000 }, async t => {
  const { app, relay, way, open, wait } = await home(t, 'phone-yes-page'); for (let i = 0; i < 3; i++) await wait();
  const pc = await open({ viewport: { width: 1280, height: 800 } }, `${app.address}/#/devices`), phone = await open(devices['iPhone 13'], `${way.address}/#/inbox`);
  const go = (page, where) => page.evaluate(hash => { location.hash = hash; }, `#/${where}`), tile = words => phone.locator('.yd-tile', { hasText: words });
  const ask = pc.locator('[data-feature=phone-door]'), sheet = phone.locator('[data-feature=phone-yes]'), number = async box => (await box.locator('.pd-number').innerText()).trim();

  await phone.getByRole('heading', { name: '3 questions wait for you on Home PC' }).waitFor(); await phone.getByText('1 in line').waitFor();
  await phone.getByText('Home PC has not said yes to this phone yet, so they cannot show here.').waitFor(); assert.deepEqual(await phone.locator('.yd-tile b').allInnerTexts(), ['Let this phone in', 'Later']);
  assert.equal(await phone.getByRole('button', { name: 'Later' }).count(), 1, 'one "Later", not a second one that only moves it back'); await snap(phone, 'needs-you');
  await tile('Later').click(); await phone.getByText('Your desk is clear').waitFor(); await phone.reload(); await phone.getByText('Your desk is clear').waitFor(); await phone.waitForTimeout(1500); await phone.getByText('Your desk is clear').waitFor();

  await go(phone, 'net'); await phone.getByText('3 questions wait on Home PC').waitFor(); await phone.getByText('They cannot show on this phone yet.').waitFor();
  assert.deepEqual([await phone.getByText('Waits for your yes').count(), await phone.getByRole('button', { name: 'Read and answer' }).count()], [0, 0], 'no button that leads nowhere'); await snap(phone, 'who-can-reach');

  await pc.getByText('Cannot yet answer what other AIs ask, or see their codes.').waitFor(); await pc.getByText('To change that, press “Let this phone in” on the phone.').waitFor(); assert.equal(await pc.getByRole('button', { name: 'Let this phone in' }).count(), 0, 'the computer has nothing to press before the phone asks'); await snap(pc, 'devices');
  await go(phone, 'devices'); const row = phone.locator('.dv-came'); await row.getByRole('button', { name: 'Let this phone in' }).waitFor(); await row.scrollIntoViewIfNeeded(); assert.equal(await row.getByText('To change that').count(), 0); await snap(phone, 'devices-phone');

  await wait(); await go(phone, 'inbox'); await phone.getByRole('heading', { name: '4 questions wait for you on Home PC' }).waitFor();
  assert.equal(relay.pending().length, 0, 'looking asks nothing'); await tile('Let this phone in').dblclick(); await sheet.getByRole('heading', { name: 'Now say yes on Home PC' }).waitFor();
  await ask.waitFor(); await until(async () => /^\d{3} \d{3}$/.test(await number(sheet)), 'a number on the phone'); assert.equal(await number(ask), await number(sheet), 'the same number on both'); await sheet.getByText('Waiting for Home PC').waitFor();
  assert.match(await ask.innerText(), /iPhone, in use here since Dec 20/); assert.match(await ask.innerText(), /Then it can also answer other AIs for you\./); await snap(phone, 'number-phone'); await snap(pc, 'number-computer');
  await sheet.getByRole('button', { name: 'Cancel' }).click(); await sheet.waitFor({ state: 'detached' }); await ask.waitFor({ state: 'detached' }); await phone.waitForTimeout(2500); assert.equal(relay.pending().length, 0, 'Cancel takes it away for good'); assert.equal(relay.approved('old'), false);

  // The question went from the computer's screen by itself: the phone still waits, so it asks again.
  await go(phone, 'net'); await phone.evaluate(() => { window.sameTab = true; }); await phone.getByRole('button', { name: 'Let this phone in' }).click(); await ask.waitFor(); const first = await number(ask);
  relay.waiting.clear(); relay.changed(); await until(async () => relay.pending().length === 1 && relay.pending()[0].code !== first.replace(' ', ''), 'a new question'); await until(async () => await number(sheet) !== first && await number(sheet) === await number(ask), 'the new number on both');
  await pc.waitForTimeout(700); await ask.getByRole('button', { name: 'Let it in' }).click(); await sheet.waitFor({ state: 'detached' });
  await phone.locator('.oai-paper blockquote', { hasText: WORDS }).waitFor(); await phone.getByText('4 in line').waitFor(); await tile('Yes, start').waitFor(); assert.equal(await phone.evaluate(() => window.sameTab && location.hash.startsWith('#/inbox')), true, 'without a reload'); await snap(phone, 'questions-open');
  await pc.getByText(/^Approved /).waitFor(); assert.equal(await pc.locator('.dv-came').count(), 0); assert.equal(relay.approved('old'), true);
  await go(phone, 'net'); await phone.getByText('Waits for your yes').waitFor(); assert.equal(await phone.getByRole('button', { name: 'Let this phone in' }).count(), 0);
});

test('a device that cannot ask gets only "Later"; every word fits on a small phone in three languages', { skip: needsPage, timeout: 400000 }, async t => {
  const { app, way, open, wait } = await home(t, 'phone-yes-words'); await wait();
  const bare = () => { const { id, action, home: at, until: end } = taskAsk(); return { id, action, home: at, until: end }; }, side = fakeOutside(); side.set({ locked: true, waiting: [bare(), bare()] });
  const other = await open(devices['iPhone 13']); await side.wire(other); await other.goto(`${app.address}/#/inbox`); await other.getByRole('heading', { name: '2 questions wait for you on Home PC' }).waitFor();
  assert.deepEqual(await other.locator('.yd-tile b').allInnerTexts(), ['Later']); await other.getByText('Open Rex Desk there, or on a phone it let in.').waitFor(); await snap(other, 'cannot-ask');
  await other.locator('.yd-tile').click(); await other.getByText('Your desk is clear').waitFor(); side.set({ waiting: [...side.told.waiting, bare()] }); await other.evaluate(() => { location.hash = '#/net'; }); await other.getByText('3 questions wait on Home PC').waitFor(); assert.equal(await other.getByRole('button', { name: 'Let this phone in' }).count(), 0);

  for (const [code, asks, back] of [['en', 'A question waits for you on Home PC', 'Cancel'], ['km', 'មានសំណួរមួយរង់ចាំអ្នកនៅលើ Home PC', 'បោះបង់'], ['ko', 'Home PC에서 질문 1개가 답을 기다려요', '취소']]) {
    const page = await open(devices['iPhone SE']); await page.addInitScript(language => localStorage.setItem('rex-lang', language), code); await page.goto(`${way.address}/#/inbox`); await page.getByRole('heading', { name: asks }).waitFor();
    const cut = where => page.locator(where).evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth + 1 || node.getBoundingClientRect().right > innerWidth + 1).map(node => node.textContent));
    assert.deepEqual(await cut('.yd-say, .yd-tile, .yd-tile b, .yd-tile small'), [], code); await snap(page, `small-${code}`);
    await page.locator('.yd-tile').first().click(); const box = page.locator('[data-feature=phone-yes]'); await until(async () => /\d{3} \d{3}/.test(await box.innerText()), 'the number'); assert.deepEqual(await cut('.pd, .pd h2, .pd p, .pd .ctl'), [], code); await snap(page, `small-number-${code}`);
    await box.getByRole('button', { name: back }).click(); await box.waitFor({ state: 'detached' });
    await page.evaluate(() => { location.hash = '#/devices'; }); await page.locator('.dv-yes').waitFor(); assert.deepEqual(await cut('.dv-came, .dv-came small, .dv-yes'), [], code); await page.locator('.dv-came').scrollIntoViewIfNeeded(); await snap(page, `small-devices-${code}`); await page.context().close();
  }
});
