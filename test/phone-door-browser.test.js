import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, devices, webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { needsPage, quietRunner, standBetween, testFolder } from './test-desk.js';
import { webkitTurn } from './webkit-turn.js';

const shots = process.env.SHOTS_DIR;
const until = async (check, what) => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 50)); } assert.fail(what); };

test('a new iPhone shows a number and waits; the window on the computer shows the same one, and its press lets it in or keeps it out', { skip: needsPage, timeout: 400000 }, async t => {
  const { dir, remove } = testFolder('phone-door');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const relay = app.desk.phoneRelay; relay.save({ enabled: true }); relay.account = 'me'; app.desk.peers.rename('Home PC');
  // What our relay adds to a phone's request; off: the computer has no line there.
  const line = { id: 'lina', off: false };
  const way = await standBetween(app.server.address().port, (request, response, pass) => {
    if (line.off) { response.writeHead(503, { 'cache-control': 'no-store' }); return response.end('desk offline'); }
    Object.assign(request.headers, { 'x-rex-relay': relay.secret, 'x-rex-relay-device': line.id, 'x-rex-relay-name': 'Lina%27s%20iPhone', 'x-rex-relay-account': 'me', 'x-rex-relay-place': 'Phnom%20Penh%2C%20KH' }); pass(request, response);
  });
  const release = await webkitTurn(), phoneBrowser = await webkit.launch(), pcBrowser = await chromium.launch();
  t.after(async () => { await phoneBrowser.close(); await pcBrowser.close(); release(); way.close(); await app.close(); remove(); });

  const pc = await (await pcBrowser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' })).newPage();
  // The very moment the question opens a press lands on it, as from a hand that was about to press something else.
  await pc.addInitScript(() => { new MutationObserver((_list, seen) => { const yes = document.querySelector('.pd .main'); if (!yes) return; seen.disconnect(); yes.click(); window.pressedEarly = true; }).observe(document, { childList: true, subtree: true }); });
  await pc.goto(app.address); await pc.locator('.chat-shell').waitFor();
  const phone = await (await phoneBrowser.newContext({ ...devices['iPhone 13'], locale: 'en-US', serviceWorkers: 'block' })).newPage(), errors = [];
  phone.on('pageerror', error => errors.push(error.message)); phone.on('console', message => { if (/Content.Security|Refused/i.test(message.text())) errors.push(message.text()); });
  const ask = pc.locator('[data-feature=phone-door]'), number = page => page.locator('.number').innerText();

  await phone.goto(way.address); await phone.getByRole('heading', { name: 'Now say yes on your computer' }).waitFor();
  await ask.waitFor(); const shown = await number(phone);
  assert.match(shown, /^\d{3} \d{3}$/); assert.equal(await ask.locator('.pd-number').innerText(), shown, 'the same number on both');
  assert.match(await ask.innerText(), /Lina's iPhone, near Phnom Penh, just now/); assert.equal(await phone.locator('main').innerText().then(text => /Waiting for Home PC/.test(text)), true);
  assert.equal(await pc.evaluate(() => window.pressedEarly && document.activeElement.className), 'pd', 'the box has the focus, not a button'); assert.equal(relay.pending().length, 1, 'the press that came too early did nothing');
  if (shots) { await phone.screenshot({ path: path.join(shots, 'phone-waits.png') }); await pc.screenshot({ path: path.join(shots, 'computer-asks.png') }); }

  line.off = true; await phone.getByText('No answer from Home PC. Trying again.').waitFor({ timeout: 15000 });
  line.off = false; await phone.getByText('Waiting for Home PC').waitFor({ timeout: 15000 }); assert.equal(await number(phone), shown, 'the same number still');

  await pc.waitForTimeout(700); await ask.getByRole('button', { name: 'Not my phone' }).click(); await ask.waitFor({ state: 'detached' });
  await phone.getByRole('heading', { name: 'Your computer said no' }).waitFor({ timeout: 15000 });
  if (shots) await phone.screenshot({ path: path.join(shots, 'phone-no.png') });
  await phone.reload(); await phone.getByRole('heading', { name: 'Your computer said no' }).waitFor(); assert.deepEqual(relay.pending(), [], 'a reload does not ask again');

  await phone.getByRole('button', { name: 'Try again' }).click(); await ask.waitFor();
  await pc.keyboard.press('Escape'); await ask.waitFor({ state: 'detached' }); assert.equal(relay.pending().length, 1, 'put aside, it still waits in Needs you');
  await pc.goto(`${app.address}/#/inbox`); await pc.locator('.yd-code').waitFor(); await until(async () => await pc.locator('.yd-code').innerText() === await number(phone), 'Needs you shows the same number');
  assert.equal(await ask.count(), 0, 'not twice on one screen');
  await pc.getByRole('button', { name: /^Let it in/ }).click();
  await phone.locator('.chat-shell').waitFor({ timeout: 20000 });
  await phone.reload(); await phone.locator('.chat-shell').waitFor({ timeout: 20000 });

  // Signed out in Devices while it is open: the open page goes, and the next one is the no.
  await pc.goto(`${app.address}/#/devices`); await pc.getByRole('button', { name: "Sign Lina's iPhone out" }).click();
  await phone.getByRole('heading', { name: 'Your computer said no' }).waitFor({ timeout: 40000 });
  assert.deepEqual(errors, []);
});

test('the waiting page speaks Khmer and Korean, and no word is cut off on a small phone', { timeout: 300000 }, async t => {
  const { dir, remove } = testFolder('phone-door-words');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  const relay = app.desk.phoneRelay; relay.save({ enabled: true }); app.desk.peers.rename('The big computer in the office upstairs');
  const release = await webkitTurn(), browser = await webkit.launch();
  t.after(async () => { await browser.close(); release(); await app.close(); remove(); });
  for (const [locale, words] of [['en-US', 'Waiting for'], ['km-KH', 'កំពុងរង់ចាំ'], ['ko-KR', '기다리는 중']]) {
    const page = await (await browser.newContext({ ...devices['iPhone SE'], locale, extraHTTPHeaders: { 'x-rex-relay': relay.secret, 'x-rex-relay-device': `phone-${locale}`, 'x-rex-relay-account': 'me' } })).newPage();
    await page.goto(app.address);
    const cut = () => page.evaluate(() => [...document.querySelectorAll('main *')].filter(item => item.getClientRects().length && ((item.clientWidth && item.scrollWidth > item.clientWidth + 1) || item.getBoundingClientRect().right > innerWidth + 1)).map(item => item.className || item.tagName));
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme }); await page.getByText(words).waitFor(); assert.deepEqual(await cut(), [], `${locale} waiting`);
      if (shots) await page.screenshot({ path: path.join(shots, `phone-small-${locale}-${colorScheme}.png`), fullPage: true });
    }
    relay.deny(relay.pending()[0].id); await page.locator('body[data-state=no]').waitFor(); assert.deepEqual(await cut(), [], `${locale} no`);
    // After a no it stays with its answer: another question would only lead a phone that is signed out away from it.
    let asked = 0; page.on('request', () => { asked += 1; }); await page.waitForTimeout(3000); assert.equal(asked, 0);
    await page.locator('#again').click(); await page.getByText(words).waitFor(); await until(() => relay.pending().length === 1, 'it asks again');
    relay.deny(relay.pending()[0].id); await page.close();
  }
});
