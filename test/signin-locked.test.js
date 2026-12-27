// The sign-in page in front of a desk whose cloud copy is locked, the way a person meets it on a new computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { MARKER } from './fake-account.js';
import { MAIL_CODE, OWN_CODE } from './fake-door.js';
import { until } from './locked-desk.js';
import { LINA, newComputer, OWN } from './new-computer.js';
import { atOnce, audit, byTab } from './signin-audit.js';

const shots = process.env.SHOTS_DIR, BIG = { width: 1440, height: 900 }, KEY = /^([0-9A-Z]{4}-){3}[0-9A-Z]{4}\n([0-9A-Z]{4}-){3}[0-9A-Z]{4}$/;
let chrome;
test.before(async () => { chrome = await chromium.launch(); });
test.after(async () => { await chrome?.close(); });

async function laptop(t, { lang = 'en', viewport = BIG, ...options } = {}) {
  const at = await newComputer(t, options), context = await chrome.newContext({ viewport, locale: 'en-US', deviceScaleFactor: shots ? 1.5 : 1 }), errors = [], heard = []; t.after(() => context.close());
  await context.addInitScript(code => { localStorage.setItem('rex-lang', code); localStorage.setItem('rex-install-guide-seen', '1'); window.open = url => { window.opened = String(url); return null; }; }, lang);
  const page = await context.newPage(); page.setDefaultTimeout(40000); page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  page.on('response', async answer => { if (answer.url().includes('/api/auth')) heard.push(await answer.text().catch(() => '')); });
  const title = async text => { await page.locator('#signin h1', { hasText: text }).waitFor().catch(async () => { throw new Error(`waited for "${text}", the page shows: ${await page.locator('body').innerText()}`); }); assert.deepEqual(await page.evaluate(audit, lang), [], `on "${text}"`); };
  const says = text => page.locator('#signin').getByText(text).first().waitFor(), press = id => page.locator(`#signin [data-do="${id}"]`).click(), type = (text, then = 'Enter') => page.keyboard.type(text).then(() => then && page.keyboard.press(then));
  const snap = async name => { if (!shots) return; await page.mouse.move(2, 2); await page.waitForTimeout(900); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  await page.goto(`${at.app.address}/signin`);
  const mailed = async () => { await page.locator('#signin input[name=email]').waitFor(); await page.locator('#signin input[name=email]').fill(LINA); await page.keyboard.press('Enter'); await page.locator('#signin input[name=code]').waitFor(); await type(MAIL_CODE, ''); };
  const number = () => page.locator('.signin-num').innerText();
  // Home PC looks for whoever wants to come in, until the page shows the number it has.
  const met = async () => { await until(async () => { await at.host.look(); return at.host.question && await page.locator('.signin-num').count() && await number() === at.host.question.number; }, 'the same number on both'); return at.host.question; };
  const answer = async yes => { const { id, number: shown } = await met(); await at.host.answer({ id, yes, number: shown }); };
  const password = async () => { await title('Create a password'); await type(OWN, 'Tab'); await type(OWN); };
  const inside = async () => { await page.waitForURL(url => !/signin/.test(url.href)); await page.locator('.chat-shell').waitFor(); assert.equal((await page.evaluate(() => fetch('/api/auth', { headers: { 'x-rex-desk': '1' } }).then(reply => reply.json()))).current?.email, LINA); };
  return { at, page, context, heard, title, says, press, type, snap, mailed, number, met, answer, password, inside };
}

test('a yes on Home PC: the same number on both, "Did you press it?", a password, and the desk is there', { timeout: 240000 }, async t => {
  const { at, page, heard, title, says, press, snap, mailed, number, met, answer, password, inside } = await laptop(t); await mailed();
  await title('Say yes on your other computer'); await says('Waiting for Home PC'); await says('Then press “Let it in” there.'); await met(); await says('Home PC shows this same number: press “Let it in” there.'); await title('Say yes on your other computer'); assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H1', 'no button has a ring before somebody uses Tab'); assert.deepEqual(await byTab(page), []); await snap('door-ask');
  const first = await number(); await answer(true); await title('Did you press “Let it in” on Home PC?'); assert.equal(await number(), first); assert.deepEqual(await byTab(page), []); await snap('door-same');
  // Nobody pressed it: nothing is taken over, and the next number is another one.
  await press('no'); await title('Say yes on your other computer'); await says('Good. Nothing was taken over.'); await until(async () => { await at.host.look(); return await page.locator('.signin-num').count() && await number() !== first; }, 'a new number');
  await answer(true); await title('Did you press “Let it in” on Home PC?'); await press('yes'); await title('Create a password'); await says('This password opens your desk on this computer.'); await snap('door-password');
  await password(); await inside(); assert.equal(at.app.store.get('task', 'local:2').title, `Task 2 ${MARKER}`);
  const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie])); for (const secret of [at.home.cloud.copyKey, at.home.store.key].map(key => key.toString('base64url'))) for (const text of [kept, ...heard]) assert.ok(!text.includes(secret));
});

test('the recovery key: a mistake is said beside it and stays to be mended, another key does not open, the right one does', { timeout: 240000 }, async t => {
  const { at, page, title, says, press, type, snap, mailed, password, inside } = await laptop(t), other = await newComputer(t); await mailed(); await title('Say yes on your other computer'); await page.evaluate(atOnce, [['Type your recovery key', '7']]); await press('my-key'); await title('Type your recovery key'); assert.equal(await page.locator('textarea[name=key]').inputValue(), '7', 'typed as the title appeared'); assert.deepEqual(await byTab(page), []); await snap('door-key');
  const field = page.locator('textarea[name=key]'); await field.fill(''); await field.focus(); await type(at.key.replace(/[^0-9A-Z]/g, '').toLowerCase().slice(0, 31), ''); assert.equal((await field.inputValue()).length, at.key.length - 1); await page.keyboard.press('Enter'); await says('This key is too short. It has 32 letters and numbers.'); assert.equal((await field.inputValue()).length, at.key.length - 1, 'what was typed stays'); await title('Type your recovery key');
  await type(at.key.endsWith('A') ? 'B' : 'A'); await says('This key has a typing mistake. Check it again.'); assert.equal((await field.inputValue()).length, at.key.length); await title('Type your recovery key'); await snap('door-wrong');
  await field.fill(''); await type(other.key.replace(/\s/g, '')); await says('This key does not open your desk. A newer one may have replaced it.');
  await field.fill(''); await type(at.key.replace(/[^0-9A-Z]/g, '').toLowerCase(), ''); assert.match(await field.inputValue(), KEY, 'as it stands on the paper'); await page.keyboard.press('Enter'); await password(); await inside(); assert.equal(at.app.store.cloud.lock, 1);
});

test('"Not my computer" on Home PC ends this sign-in, and Cancel takes the question away there', { timeout: 240000 }, async t => {
  const one = await laptop(t); await one.mailed(); await one.title('Say yes on your other computer'); await one.answer(false); await one.title('Your other computer said no'); await one.snap('door-no'); await one.press('again'); await one.title('Sign in to Rex Desk'); await one.says('Your sign-in ended. Sign in again.');
  const two = await laptop(t); await two.mailed(); await two.title('Say yes on your other computer'); await two.met(); await two.press('cancel'); await two.title('Sign in to Rex Desk'); await until(async () => { await two.at.host.look(); return !two.at.host.question; }, 'nobody asks any more'); assert.equal((await two.at.join('look')).code, 'signed_out');
});

test('the desk is still on its way: the page says why, and goes in by itself', { timeout: 240000 }, async t => {
  const { at, page, title, says, press, type, snap, mailed, password, inside } = await laptop(t); await mailed(); await title('Say yes on your other computer'); await press('my-key'); await title('Type your recovery key');
  let cut; const slow = new Promise((_, no) => { cut = () => no(new Error('fetch failed')); }); slow.catch(() => {}); at.who.hook = (when, [sql]) => (/FROM rex_(events|chat)/.test(sql) ? slow : null);
  await type(at.key); await password(); await title('Bringing your desk'); await says('Your agents, chats and settings are on their way.'); await page.locator('#signin progress').waitFor(); await snap('door-coming');
  cut(); await says('This computer is offline. Your desk comes as soon as it is back online.'); await title('Bringing your desk'); assert.equal(await page.locator('#signin progress').count(), 0); await snap('door-wait');
  // Closing the page and coming back changes nothing.
  await page.goto(`${at.app.address}/`); await title('Bringing your desk'); at.who.hook = null; await at.app.store.cloud.retry(); await inside(); assert.equal(at.app.store.get('task', 'local:3').title, `Task 3 ${MARKER}`);
});

test('no computer and no key: a page that is honest, one that says what goes, "Is it you?", and the lock before the empty desk', { timeout: 300000 }, async t => {
  const { at, page, title, says, press, type, snap, mailed } = await laptop(t), old = at.account.row.url; await mailed(); await title('Say yes on your other computer'); at.server.sessions.forEach(one => { one.fresh = false; });
  await press('my-key'); await title('Type your recovery key'); await press('no-key'); await title('Without the key, your old desk stays shut'); assert.deepEqual(await byTab(page), []); await snap('door-nokey'); await press('blank'); await title('Start with an empty desk?'); assert.deepEqual(await byTab(page), []); await snap('door-empty');
  await press('back'); await title('Type your recovery key'); await press('no-key'); await press('blank'); await title('Start with an empty desk?'); await press('erase'); await title('Is it you?'); await says('You are about to delete the locked copy for good.'); await says(`We sent a 6-digit code to ${LINA}.`); assert.ok(at.account.dbs.has(old)); await snap('door-prove');
  await page.locator('#signin input[name=code]').focus(); await type('000000', ''); await says('That code is not right.'); assert.ok(at.account.dbs.has(old), 'still there'); await page.waitForFunction(() => document.querySelector('#signin input[name=code]').value === ''); await type(OWN_CODE, ''); await title('Create a password'); assert.ok(!at.account.dbs.has(old));
  await type(OWN, 'Tab'); await type(OWN); await page.waitForURL(url => !/signin/.test(url.href)); const first = page.locator('[data-feature=lock-first]'); await first.getByRole('heading', { name: 'Your recovery key' }).waitFor();
  assert.equal(await first.locator('[data-do=not-now], [data-do=back], .st-x').count(), 0, 'there is no way past it'); await page.keyboard.press('Escape'); await page.mouse.click(5, 450); await first.waitFor();
  await first.getByRole('heading', { name: 'Your new desk needs its own key' }).waitFor(); assert.equal(await first.getByText('You cannot turn this off later.').count(), 0); assert.equal(await first.getByText('This computer', { exact: true }).count(), 0, 'nobody else is there to be named');
  await first.locator('[data-do=saved]').waitFor(); const edges = async () => { const bar = await first.locator('.in-foot').boundingBox(), box = await first.boundingBox(); return [box.x + box.width - bar.x - bar.width, box.y + box.height - bar.y - bar.height].map(Math.round); };
  assert.deepEqual((await edges()).map(gap => gap <= 2), [true, true], 'the bar goes to the edges'); await snap('first-lock'); const fold = first.getByText('What does the lock cover?'), covers = first.getByText('What it does not cover'); assert.equal(await covers.isVisible(), false); await fold.click(); await covers.waitFor(); await snap('first-lock-open'); await fold.click();
  await page.setViewportSize({ width: 480, height: 700 }); await first.getByRole('heading', { name: 'Your new desk needs its own key' }).waitFor(); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); assert.deepEqual((await edges()).map(gap => gap <= 2), [true, true], 'also in a small window'); assert.equal(Math.round((await first.boundingBox()).width), 480, 'it fills a small window'); await snap('first-lock-480'); await page.setViewportSize({ width: 1280, height: 600 }); await first.locator('[data-do=saved], [data-do=show]').first().waitFor(); const foot = await first.locator('.in-foot').boundingBox(), whole = await first.boundingBox(); assert.ok(foot.y + foot.height <= whole.y + whole.height + 1, 'the button stays in sight'); await snap('first-lock-600'); await page.setViewportSize(BIG);
  // Another computer of the account got into the new desk already: it can be signed out right here, and then there is a new key.
  let other = true; const ended = []; await page.route('**/api/lock/setup', async route => { const reply = await route.fetch(), look = await reply.json(); if (other && look.ready) look.computers.push({ id: 'office', name: 'Office PC', what: 'Windows', place: '', since: '2026-12-03T09:00:00.000Z', this: false }); await route.fulfill({ response: reply, json: look }); });
  await page.route('**/api/lock/end', route => { ended.push(route.request().postDataJSON()); other = false; return route.fulfill({ json: { ok: true } }); });
  await page.reload(); await first.getByText('Office PC', { exact: true }).waitFor(); await first.getByText('One of them is not yours? Sign it out before you save the key.').waitFor(); assert.equal(await first.getByText('Devices').count(), 0, 'no link to a page that is not there'); assert.equal(await first.locator('[data-do=end]').count(), 1, 'never this computer');
  assert.deepEqual(await first.locator('.in-title').evaluate(title => [document.activeElement === title, getComputedStyle(title).outlineStyle]), [true, 'none'], 'a screen reader starts at the title, and nobody sees a ring'); assert.equal(new Set(await first.locator('.in-mark svg').evaluateAll(all => all.map(one => one.innerHTML))).size, 1, 'no guess at the kind of computer'); await snap('first-lock-two');
  await page.setViewportSize({ width: 480, height: 700 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); await snap('first-lock-two-480'); await page.setViewportSize(BIG);
  const shown = (await page.locator('.lk-key code').innerText()).trim(); await first.locator('[data-do=end]').click(); await first.getByText('Throw the key you saved away: it does not work.').waitFor(); await first.getByRole('heading', { name: 'Your recovery key' }).waitFor(); assert.deepEqual(ended, [{ id: 'office' }]); assert.equal(await first.getByText('Office PC', { exact: true }).count(), 0); assert.notEqual((await page.locator('.lk-key code').innerText()).trim(), shown, 'another key');
  await page.unroute('**/api/lock/setup'); await page.unroute('**/api/lock/end'); await page.reload(); await first.getByRole('heading', { name: 'Your recovery key' }).waitFor();
  const key = (await page.locator('.lk-key code').innerText()).trim(); assert.match(key, KEY); assert.notEqual(key, at.key); await page.locator('[data-do=saved]').click(); await page.locator('.lk-check').getByText('After this, only Laptop and this key can open your desk.', { exact: true }).waitFor(); await page.locator('.lk-check').getByRole('button', { name: 'Open my desk' }).waitFor(); await snap('first-check'); await page.locator('.lk-check').getByRole('button', { name: 'Go back' }).click(); await first.getByRole('heading', { name: 'Your recovery key' }).waitFor(); assert.equal((await page.locator('.lk-key code').innerText()).trim(), key, 'the same key'); await page.locator('[data-do=saved]').click(); await page.locator('.lk-check').waitFor(); await type(key.slice(-4)); await first.waitFor({ state: 'detached' });
  at.app.store.saveConfig({ ...at.app.store.config(), tourDismissed: true });
  await until(() => at.app.store.cloud.lock === 1 && !at.app.store.cloud.shut, 'the new copy is locked'); await page.reload(); await page.locator('.chat-shell').waitFor(); assert.equal(await first.count(), 0);
});

test('a cloud copy with no desk of this person in it: one warning before the password, and none for an account without a copy', { timeout: 240000 }, async t => {
  const { title, says, press, snap, mailed, page } = await laptop(t, { locked: false }); await mailed(); await title('Create a password'); await says('Did you lock your cloud copy? Then stop here and open Rex Desk on your other computer first.'); assert.equal(await page.locator('.signin-warn').count(), 1); await snap('door-new-warn'); await press('cancel'); await title('Sign in to Rex Desk');
  const small = await laptop(t, { locked: false, lang: 'ko', viewport: { width: 480, height: 700 } }); await small.mailed(); await small.page.locator('.signin-warn').waitFor(); assert.deepEqual(await small.page.evaluate(audit, 'ko'), []); await small.snap('ko-480-new-warn');
  const none = await laptop(t, { locked: false }); none.at.person.sync = false; await none.mailed(); await none.title('Create a password'); assert.equal(await none.page.locator('.signin-warn').count(), 0); await none.says('Use another account');
});

test('from Settings, on a computer that has the desk: the same pages, and a way back to it', { timeout: 240000 }, async t => {
  const { at, page, title, says, press, type, mailed, password, inside } = await laptop(t); await mailed(); await title('Say yes on your other computer'); await press('my-key'); await title('Type your recovery key'); await type(at.key); await password(); await inside();
  Object.defineProperty(at.app.store.cloud, 'keyless', { value: true, configurable: true }); const knock = () => page.evaluate(() => fetch('/api/lock/knock', { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json' }, body: '{}' }).then(reply => reply.json()).then(({ at: where }) => { location.hash = `#${where}`; }));
  await knock(); await title('Say yes on your other computer'); await says('Your cloud copy is locked.'); await press('my-key'); await title('Type your recovery key'); assert.equal(await page.locator('[data-do=no-key]').count(), 0, 'nobody is asked to give up a desk that is here'); await press('back'); await title('Say yes on your other computer'); await says('Back to my desk'); await press('cancel'); await inside(); assert.equal(at.app.joins.knocked, false);
});

for (const [lang, viewport] of [['km', BIG], ['ko', BIG], ['en', { width: 1280, height: 720 }], ['km', { width: 480, height: 700 }], ['ko', { width: 480, height: 700 }]]) test(`nothing is cut off: ${lang}, ${viewport.width} wide`, { timeout: 240000 }, async t => {
  const { at, page, press, snap, mailed, met, answer } = await laptop(t, { lang, viewport }), look = async (id, name) => { await page.locator(`#signin [data-do="${id}"]`).first().waitFor(); await page.waitForTimeout(500); assert.deepEqual(await page.evaluate(audit, lang), [], name); await snap(`${lang}-${viewport.width}-${name}`); };
  await mailed(); await look('my-key', 'ask-first'); await met(); await look('my-key', 'ask'); await press('my-key'); await look('no-key', 'key'); await page.locator('textarea[name=key]').fill('RX7K'); await page.keyboard.press('Enter'); await page.locator('#signin em').waitFor(); await look('no-key', 'wrong');
  await press('no-key'); await look('blank', 'nokey'); await press('blank'); await look('erase', 'empty'); await press('back'); await press('back'); await answer(true); await look('yes', 'same'); at.who.down = true; await press('yes'); await page.locator('.signin-note').waitFor(); await look('yes', 'offline');
});
