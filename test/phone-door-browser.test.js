import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, devices, webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { needsPage, quietRunner, standBetween, testFolder } from './test-desk.js';
import { webkitTurn } from './webkit-turn.js';

const shots = process.env.SHOTS_DIR;
const SLOW = 90000;
const until = async (check, what) => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 50)); } assert.fail(what); };

test('a new iPhone shows a number and waits; the window on the computer shows the same one, and its press lets it in or keeps it out', { skip: needsPage, timeout: 400000 }, async t => {
  const { dir, remove } = testFolder('phone-door');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const relay = app.desk.phoneRelay; relay.save({ enabled: true }); relay.account = 'me'; app.desk.peers.rename('Home PC');
  // What our relay adds to a phone's request; off: the computer has no line there; away: this phone is signed out, its requests lead to a slow sign-in page.
  const line = { id: 'lina', off: false, away: '' };
  const way = await standBetween(app.server.address().port, (request, response, pass) => {
    if (line.off) { response.writeHead(503, { 'cache-control': 'no-store' }); return response.end('desk offline'); }
    if (line.away) { response.writeHead(302, { location: line.away }); return response.end(); }
    Object.assign(request.headers, { 'x-rex-relay': relay.secret, 'x-rex-relay-device': line.id, 'x-rex-relay-name': 'Lina%27s%20iPhone', 'x-rex-relay-account': 'me', 'x-rex-relay-place': 'Phnom%20Penh%2C%20KH' }); pass(request, response);
  });
  let signIns = 0; const signInPage = await standBetween(0, (_request, response) => { signIns += 1; setTimeout(() => response.end('<h1>Sign in to Rex Desk</h1>'), 7000); });
  const release = await webkitTurn(), phoneBrowser = await webkit.launch(), pcBrowser = await chromium.launch();
  t.after(async () => { await phoneBrowser.close(); await pcBrowser.close(); release(); way.close(); signInPage.close(); await app.close(); remove(); });

  const pc = await (await pcBrowser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' })).newPage();
  pc.setDefaultTimeout(SLOW); // a busy computer opens the page slowly
  // The very moment the question opens a press lands on it, as from a hand that was about to press something else.
  await pc.addInitScript(() => { new MutationObserver((_list, seen) => { const yes = document.querySelector('.pd-acts button'); if (!yes) return; seen.disconnect(); yes.click(); window.pressedEarly = true; }).observe(document, { childList: true, subtree: true }); });
  await pc.goto(app.address); await pc.locator('.chat-shell').waitFor();
  const phone = await (await phoneBrowser.newContext({ ...devices['iPhone 13'], locale: 'en-US', serviceWorkers: 'block' })).newPage(), errors = [];
  phone.setDefaultTimeout(SLOW);
  phone.on('pageerror', error => errors.push(error.message)); phone.on('console', message => { if (!snapping && /Content.Security|Refused/i.test(message.text())) errors.push(message.text()); });
  // A picture puts a style of its own into the page, which the page's rules refuse.
  let snapping = false; const snap = async name => { if (!shots) return; snapping = true; await phone.screenshot({ path: path.join(shots, name) }); snapping = false; };
  const ask = pc.locator('[data-feature=phone-door]'), number = page => page.locator('.number').innerText();

  await phone.goto(way.address); await phone.getByRole('heading', { name: 'Now say yes on your computer' }).waitFor();
  await ask.waitFor(); const shown = await number(phone);
  assert.match(shown, /^\d{3} \d{3}$/); assert.equal(await ask.locator('.pd-number').innerText(), shown, 'the same number on both');
  assert.match(await ask.innerText(), /Lina's iPhone, near Phnom Penh, just now/); assert.equal(await phone.locator('main').innerText().then(text => /Waiting for Home PC/.test(text)), true);
  assert.equal(await pc.evaluate(() => window.pressedEarly && document.activeElement.className), 'pd', 'the box has the focus, not a button'); assert.equal(relay.pending().length, 1, 'the press that came too early did nothing');
  await snap('phone-waits.png'); if (shots) { await pc.screenshot({ path: path.join(shots, 'computer-asks.png') }); }

  await pc.setViewportSize({ width: 420, height: 760 }); await until(async () => { const box = await ask.boundingBox(); return box.x === 0 && box.width === 420 && Math.round(box.y + box.height) === 760; }, 'a narrow window: along the whole bottom edge'); await pc.setViewportSize({ width: 1280, height: 800 });

  line.off = true; await phone.getByText('No answer from Home PC. Trying again.').waitFor();
  line.off = false; await phone.getByText('Waiting for Home PC').waitFor(); assert.equal(await number(phone), shown, 'the same number still');

  const [yes, no] = await ask.locator('.pd-acts button').evaluateAll(nodes => nodes.map(node => { const { backgroundColor, color, boxShadow, fontWeight } = getComputedStyle(node); return [backgroundColor, color, boxShadow, fontWeight].join(' '); })); assert.equal(yes, no, 'both answers weigh the same');
  await pc.waitForTimeout(700); await ask.getByRole('button', { name: 'Not my phone' }).click(); await ask.waitFor({ state: 'detached' });
  await phone.getByRole('heading', { name: 'Your computer said no' }).waitFor();
  await snap('phone-no.png');
  await phone.reload(); await phone.getByRole('heading', { name: 'Your computer said no' }).waitFor(); assert.deepEqual(relay.pending(), [], 'a reload does not ask again');

  await phone.getByRole('button', { name: 'Try again' }).click(); await ask.waitFor();
  await pc.keyboard.press('Escape'); await ask.waitFor({ state: 'detached' }); assert.equal(relay.pending().length, 1, 'put aside, it still waits in Needs you');
  await pc.goto(`${app.address}/#/inbox`); await pc.locator('.yd-code').waitFor(); await until(async () => await pc.locator('.yd-code').innerText() === await number(phone), 'Needs you shows the same number');
  assert.deepEqual(await pc.locator('.yd-code').evaluate(e => { const { backgroundColor, borderTopWidth } = getComputedStyle(e); return [backgroundColor, borderTopWidth]; }), ['rgba(0, 0, 0, 0)', '0px'], 'the number does not look like a third answer to press');
  assert.equal(await ask.count(), 0, 'not twice on one screen');
  assert.deepEqual(errors, [], 'the waiting page keeps to its own rules'); await pc.getByRole('button', { name: /^Let it in/ }).click();
  await phone.locator('.chat-shell').waitFor();
  await phone.reload(); await phone.locator('.chat-shell').waitFor();

  // What the page keeps of the last desk in this browser: a line of it, and how many are left.
  const held = work => phone.evaluate(put => new Promise(resolve => { const open = indexedDB.open('rex-last-desk', 1); open.onupgradeneeded = () => open.result.createObjectStore('kept'); open.onsuccess = () => { const store = open.result.transaction('kept', 'readwrite').objectStore('kept'); if (put) store.put('a line of the desk', 'test'); store.count().onsuccess = event => { open.result.close(); resolve(event.target.result); }; }; }), work === 'put').catch(() => -1);
  // Its sign-in ended on our server while it is open: the page says so and keeps nothing of the desk.
  assert.ok(await held('put') >= 1); line.away = signInPage.address; await phone.getByRole('heading', { name: 'You are signed out' }).waitFor(); await until(async () => await held() === 0, 'nothing of the desk stays on the phone');
  line.away = ''; await phone.getByRole('heading', { name: 'You are signed out' }).waitFor({ state: 'detached' }); await phone.locator('.chat-shell').waitFor();

  // Signed out in Devices while it is open: the open page goes, and the next one is the no.
  assert.ok(await held('put') >= 1); await pc.goto(`${app.address}/#/devices`); await pc.getByRole('button', { name: "Sign Lina's iPhone out" }).click();
  await phone.getByRole('heading', { name: 'Your computer said no' }).waitFor(); assert.equal(await held(), 0, 'nothing of the desk stays on the phone');

  // Signed out on our server too: Try again leads to the sign-in page, also when that page takes its time.
  signIns = 0; line.away = signInPage.address; await phone.getByRole('button', { name: 'Try again' }).click();
  await phone.getByRole('heading', { name: 'Sign in to Rex Desk' }).waitFor({ timeout: 40000 }); assert.equal(signIns, 1, 'on its way it does not start over');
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
