// Settings, "Signing in", the way a person uses it, and the two questions about it in Needs you.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { accountApp, fakeTurso } from './fake-cloud.js';
import { API, BACKUP, fakeDoor, fakeLock, MAIL_CODE, OWN_CODE } from './fake-door.js';
import { APP_CODE } from './fake-signing.js';
import { temporary } from './helpers.js';
import { onlyByHand } from './tasks-page.js';

const LINA = 'lina@example.com', WAIT = 60000, from = (days, hours = 0) => new Date(Date.now() + days * 86400000 + hours * 3600000).toISOString();
const LAPTOP = { id: 'd1', name: 'Laptop', kind: 'computer', place: 'Phnom Penh, KH', usedAt: from(-1) }, PHONE = { id: 'd2', name: 'iPhone', kind: 'phone', place: 'Phnom Penh, KH', usedAt: from(0) }, KEY = { id: 'k1', name: 'Home PC', madeAt: from(-3), usedAt: null };
let app, chrome, server;
test.before(async () => {
  server = fakeDoor(); server.careful = true;
  app = await accountApp(temporary('signing-page'), { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: server.fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock() }); chrome = await chromium.launch();
});
test.after(async () => { await chrome?.close(); await app?.close(); });

// Lina's window, some time after she signed in. More: how her account stands.
async function window_(t, more = {}, { lang = 'en', viewport = { width: 1280, height: 800 }, fresh = true, at = '/#/settings?tab=backup' } = {}) {
  const context = await chrome.newContext({ viewport, permissions: ['clipboard-read', 'clipboard-write'] }), headers = { 'x-rex-desk': '1' }, errors = []; t.after(() => context.close());
  await context.addInitScript(code => { localStorage.setItem('rex-lang', code); localStorage.setItem('rex-install-guide-seen', '1'); delete window.showSaveFilePicker; window.open = url => { window.opened = String(url); return null; }; }, lang);
  const person = server.people.get(LINA) || server.person(LINA); Object.assign(person, { step: false, code: false, passkeys: [], accounts: [], devices: [], trusted: [], atStep: [], asks: [], waits: [], undo: null, left: 5, mailDown: false, kept: false, said: undefined, again: '', backup: new Set() });
  const post = async (route, data = {}) => { const answer = await context.request.post(app.address + route, { headers, data }); assert.equal(answer.status(), 200, `${route}: ${await answer.text()}`); };
  const known = app.accounts.byEmail(LINA);
  await post('/api/auth/door/code', { email: LINA, otp: MAIL_CODE }); await post(`/api/auth/${known ? 'login' : 'create'}`, { email: LINA, passphrase: 'correct horse battery' });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  Object.assign(person, structuredClone(more)); if (person.step) person.backup = new Set([BACKUP.replace('-', '')]); const session = server.session(LINA); session.fresh = fresh; await post('/api/signing/look');
  const page = await context.newPage(); page.setDefaultTimeout(WAIT); page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${app.address}${at}`);
  const press = async (id, where = page) => { const button = where.locator(`[data-do="${id}"]`).first(); await button.waitFor(); await page.waitForFunction(node => node.getAttribute('aria-disabled') !== 'true', await button.elementHandle()); await button.click(); };
  const says = text => page.getByText(text).first().waitFor(), row = title => page.locator('.in-row', { has: page.locator('b', { hasText: title }) }).first(), yes = () => page.locator('.confirm-back [data-confirm=yes]').click();
  const open = async () => { await press('signing'); await page.locator('[data-feature=signing]').waitFor(); };
  return { context, page, person, session, press, says, row, yes, open };
}

test('from "only your email code" to a second step that is on, with the ten codes saved in between', async t => {
  const { page, person, press, says, row, open } = await window_(t, { devices: [LAPTOP, PHONE] });
  await says('Only your email code protects your account.'); await open(); await says(LINA); await press('set-up-code'); await says('Scan this picture');
  assert.equal(await page.locator('.in-scan img').evaluate(node => node.complete && node.naturalWidth > 0), true, 'the picture is drawn');
  await page.getByRole('button', { name: 'No camera? Show the key as text' }).click(); await says('JBSW Y3DP');
  await page.getByLabel('6-digit code').focus(); await page.keyboard.type('111111'); await says('That code is not right. 4 tries left.'); assert.equal(person.code, false);
  await page.keyboard.type(APP_CODE); await says('Keep these 10 codes somewhere safe'); assert.equal(await page.locator('.in-codes li').count(), 10); assert.equal(person.step, false, 'nothing is on yet');
  await page.locator('[data-do=turn-on]').click({ force: true }); assert.equal(person.step, false, 'not before they are saved');
  await press('copy'); await says('Saved. You can go on.'); assert.equal((await page.evaluate(() => navigator.clipboard.readText())).trim().split('\n').length, 10);
  person.mailDown = true; await press('turn-on'); await says('Our mail did not go out, so nothing was turned on.'); assert.equal(await page.locator('.in-codes li').count(), 10, 'the codes stay on screen'); assert.equal(person.step, false);
  person.mailDown = false; await press('turn-on'); await says('Your second step is on'); await says('Laptop and iPhone'); await press('others-out'); await says('Signed out.'); assert.deepEqual(person.devices, []);
  await press('done'); await row('Code from your phone').getByText('asked on new devices').waitFor(); await row('Backup codes').getByText('10 of 10 left').waitFor(); await says('the link in our mail can turn the second step off again');
  await press('back'); await says('Code from your phone is on. 10 backup codes left.'); assert.equal(await page.locator('[data-do=signing]').evaluate(node => node === document.activeElement), true, 'the keyboard is back where it was');
});

test('the codes go into a file', async t => {
  const { page, press, says, yes, open } = await window_(t, { step: true, code: true });
  await open(); await press('new-codes'); await yes(); await says('your old codes stopped working');
  const [file] = await Promise.all([page.waitForEvent('download'), press('save')]); assert.equal(file.suggestedFilename(), 'Rex Desk backup codes.txt'); await says('Saved. You can go on.'); await press('done'); await says('10 of 10 left');
});

test('"Is it you?" comes in between, and closed nothing happened', async t => {
  const { page, person, press, says, yes, open } = await window_(t, { step: true, code: true }, { fresh: false });
  await open(); await press('new-codes'); await yes(); const box = page.locator('[data-feature=prove]'); await box.waitFor(); await box.getByRole('button', { name: 'Not now' }).click(); await box.waitFor({ state: 'detached' }); assert.equal(person.backup.size, 1);
  await press('new-codes'); await yes(); await box.waitFor(); await page.keyboard.type(APP_CODE); await page.keyboard.press('Enter'); await says('Keep these 10 codes somewhere safe'); assert.equal(person.backup.size, 10);
});

test('a passkey: made in the browser, seen by itself, renamed, and the last way cannot go', async t => {
  const { page, person, press, says, row, yes, open } = await window_(t, { step: true, code: false });
  await open(); await press('passkeys'); await press('add-passkey'); await says('Go on in your browser.'); assert.match(await page.evaluate(() => window.opened), /\/passkey\/new#/);
  person.passkeys = [structuredClone(KEY)]; await says('Your passkey is ready.'); await row('Home PC').getByText('Not used yet.').waitFor(); await row('Add a passkey').waitFor();
  await press('rename'); const box = page.locator('[data-feature=signing-box]'); await box.getByLabel('Name').fill('Desk at home'); await page.keyboard.press('Enter'); await row('Desk at home').waitFor(); assert.equal(await box.count(), 0);
  await press('remove'); await yes(); await says('This is your only one. Set up another first.'); assert.equal(person.passkeys.length, 1);
  await press('off'); await yes(); await says('The second step is off.'); assert.equal(person.step, false); await press('ask-passkey'); await says('Keep these 10 codes somewhere safe');
});

test('Google, GitHub and the password of the account', async t => {
  const { page, person, press, row, yes, says, open } = await window_(t, { accounts: [{ id: 'a1', provider: 'google' }] });
  await open(); await row('Google').getByText(LINA).waitFor(); await press('off-google'); await yes(); await row('Google').getByText('Not connected').waitFor(); assert.deepEqual(person.accounts, []);
  await press('on-google'); await says('Ready. Sign in with Google once'); assert.equal(person.again, 'google');
  await press('password'); const box = page.locator('[data-feature=signing-box]'); await box.getByLabel('New password of your account').fill('too short'); assert.equal(await box.getByRole('button', { name: 'Save' }).getAttribute('aria-disabled'), 'true');
  await box.getByLabel('New password of your account').fill('long enough now'); await page.keyboard.press('Enter'); await box.waitFor({ state: 'detached' }); await row('Password of your account').getByText('Set. A code by mail works too.').waitFor();
});

test('who is signed in: this computer first, the others can go one by one or all at once', async t => {
  const { page, person, press, yes, open } = await window_(t, { devices: [PHONE, LAPTOP, { ...LAPTOP, id: 'd3', name: 'Old laptop', usedAt: '2026-10-02T09:00:00.000Z' }] });
  await open(); const names = () => page.locator('.in-row', { hasText: /This computer|Last used/ }).locator('b').allTextContents(); assert.deepEqual((await names()).slice(1), ['iPhone', 'Laptop', 'Old laptop']);
  assert.equal(await page.locator('.in-row', { hasText: 'This computer' }).locator('button').count(), 0); await page.getByText('Last used yesterday, Phnom Penh').waitFor();
  await page.getByRole('button', { name: 'Sign Laptop out' }).click(); await yes(); await page.getByRole('button', { name: 'Sign Laptop out' }).waitFor({ state: 'detached' }); assert.deepEqual(person.devices.map(item => item.id), ['d2', 'd3']);
  await press('all-out'); await yes(); await page.locator('[data-do=all-out]').waitFor({ state: 'detached' }); assert.deepEqual(person.devices, []);
});

test('someone at the second step, and "It was not me" with every key that is left', async t => {
  const { page, person, press, says, row, yes, open } = await window_(t, { step: true, code: true, passkeys: [KEY], accounts: [{ id: 'a1', provider: 'google' }, { id: 'a2', provider: 'password' }], devices: [LAPTOP], atStep: [{ id: 's1', name: 'Chrome, Windows', place: 'Singapore, SG', at: from(0, -.01), wrong: 3 }, { id: 's2', name: 'Safari, iPhone', place: '', at: from(0), wrong: 0 }] });
  await says('Something here needs you.'); await open(); await says('Someone has your password and stands at your second step.'); assert.match(await page.locator('.in-needs').textContent(), /Chrome, Windows, near Singapore, today, \d\d:\d\d\. 3 wrong codes\./);
  assert.equal(await page.locator('.in-needs .in-row').count(), 1, 'the owner on the way in is no alarm');
  await press('not-me-step'); await yes(); await says('Are these yours?'); assert.deepEqual(person.devices, []); await row('Code from your phone').getByText('Added on this computer on').waitFor();
  await press('yes-k1'); await row('Home PC').getByText('Yours').waitFor(); await press('no-a1'); await row('Google').getByText('Taken away').waitFor(); assert.deepEqual(person.accounts.map(item => item.id), ['a2']);
  await press('no-backup'); await says('Keep these 10 codes somewhere safe'); await press('copy'); await press('done'); await says('Are these yours?'); assert.equal(await page.locator('[data-do=no-backup]').count(), 0); await press('done'); await says('Your keys');
});

test('a second step that somebody else turned on goes off with a code by mail', async t => {
  const { page, person, press, says, yes, open } = await window_(t, { step: true, code: true, undo: from(5), devices: [LAPTOP] });
  await open(); await press('undo'); await yes(); await says(`We sent a 6-digit code to ${LINA}.`); await page.keyboard.type('000000'); await page.keyboard.press('Enter'); await says('That code is not right.');
  await page.keyboard.type(OWN_CODE); await page.keyboard.press('Enter'); await says('There is no key left.'); assert.equal(person.step, false); assert.deepEqual(person.devices, []);
});

test('a lost phone: 3 days, said with their end, and stopped again', async t => {
  const { press, says, yes, person, open } = await window_(t, { step: true, code: true, trusted: [{ id: 't1', name: 'Laptop', until: from(20) }] });
  await open(); await press('code'); await says('Not asked until'); await press('lost'); await yes(); await says('You can set up a new phone here on'); assert.equal(person.waits.length, 1);
  await press('stop-lost'); await says('I lost my phone'); assert.deepEqual(person.waits, []); await press('untrust'); await says('I lost my phone'); assert.deepEqual(person.trusted, []);
});

test('Needs you: who asks to come in shows its number, and the yes sends it back', async t => {
  const ask = { id: 'q1', number: '418 205', name: 'Chrome, Windows', place: 'Phnom Penh, KH', at: from(0), until: from(0, .08) };
  const { page, person, says } = await window_(t, { step: true, code: true, asks: [ask] }, { at: '/#/inbox' });
  await says('Someone wants to come in'); await says('Chrome, Windows, near Phnom Penh, just now'); assert.equal((await page.locator('.yd-code').textContent()).trim(), '418 205');
  assert.equal(await page.getByText('just came').count(), 0, 'when it came is said once');
  const size = () => page.locator('.yd-code').evaluate(node => getComputedStyle(node).fontSize), { width, height } = page.viewportSize();
  assert.equal(await size(), '46px', 'the number to compare stands big'); await page.setViewportSize({ width, height: 420 }); await page.waitForFunction(() => getComputedStyle(document.querySelector('.yd-code')).fontSize === '30px'); await page.setViewportSize({ width, height });
  await onlyByHand(page); assert.equal(person.asks.length, 1); await page.getByRole('button', { name: /^Let it in/ }).click(); await page.locator('.yd-code').waitFor({ state: 'detached' }); assert.equal(person.said, true);
});

test('Needs you: someone says the phone is lost', async t => {
  const wait = { id: 'w1', name: 'Safari, iPhone', place: 'Singapore, SG', since: from(-1), until: from(2), this: false };
  const { page, person, says } = await window_(t, { step: true, code: true, waits: [wait] }, { at: '/#/inbox' });
  await says('Someone says your phone is lost'); await says('Safari, iPhone, near Singapore'); await page.waitForTimeout(700); await page.getByRole('button', { name: /^That is me/ }).click(); await page.getByText('Someone says your phone is lost').first().waitFor({ state: 'detached' }); assert.equal(person.waits.length, 1);
  await page.goto(`${app.address}/#/settings?tab=signing`); await says('You said your phone is lost.'); await page.locator('[data-do=stop-wait]').click(); await page.locator('.in-needs').waitFor({ state: 'detached' }); assert.deepEqual(person.waits, []);
});

test('on a phone it can be looked at, nothing is cut in any language, and no answer is an answer in words', async t => {
  const full = { step: true, code: true, passkeys: [KEY], accounts: [{ id: 'a1', provider: 'google' }, { id: 'a2', provider: 'password' }], devices: [LAPTOP, PHONE], atStep: [{ id: 's1', name: 'Chrome, Windows', place: 'Singapore, SG', at: from(0, -.01), wrong: 3 }], undo: from(5) };
  for (const lang of ['en', 'km', 'ko']) for (const readOnly of [false, true]) {
    const { page } = await window_(t, full, { lang, viewport: { width: 320, height: 700 }, at: '/#/settings' });
    if (readOnly) await page.route('**/api/signing/look', async route => { const answer = await route.fetch(); await route.fulfill({ json: { ...await answer.json(), asks: [], readOnly: true } }); });
    await page.goto(`${app.address}/#/settings?tab=signing`); await page.locator('.in-row').nth(5).waitFor();
    const cut = await page.evaluate(() => [...document.querySelectorAll('.st-panel :is(p,button,h2,h3,b,small,span)')].filter(node => { const { left, right } = node.getBoundingClientRect(); return left < 0 || right > innerWidth + .5 || node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline'; }).map(node => `${node.tagName} ${node.textContent}`));
    assert.deepEqual(cut, [], lang); if (readOnly) assert.equal(await page.locator('.in-row button').count(), 0);
  }
  const { page, says } = await window_(t, {}); await page.route('**/api/signing/look', route => route.fulfill({ status: 503, json: { error: 'Rex Desk could not reach its account service. Nothing was changed.', code: 'unreached' } }));
  await page.locator('[data-do=signing]').click(); await says('This page could not be loaded'); await page.unroute('**/api/signing/look'); await page.locator('[data-do=again]').click(); await says('Your keys');
});
