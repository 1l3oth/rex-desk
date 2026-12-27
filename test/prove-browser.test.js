// The box "Is it you?" the way a person meets it: it opens before a big change, and after the yes the change happens by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { accountApp, fakeTurso } from './fake-cloud.js';
import { API, BACKUP, fakeDoor, fakeLock, MAIL_CODE, OWN_CODE } from './fake-door.js';
import { temporary } from './helpers.js';

const LINA = 'lina@example.com', WAIT = 60000;
let app, chrome, server;
test.before(async () => {
  server = fakeDoor(); server.careful = true;
  app = await accountApp(temporary('prove'), { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: server.fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock() }); chrome = await chromium.launch();
});
test.after(async () => { await chrome?.close(); await app?.close(); });

// Lina presses "Sign out everywhere" in Settings, some time after she signed in.
async function pressed(t, { step = false, passkeys = [], lang = 'en', viewport = { width: 1280, height: 800 } } = {}) {
  const context = await chrome.newContext({ viewport }), headers = { 'x-rex-desk': '1' }, errors = []; t.after(() => context.close());
  await context.addInitScript(code => { localStorage.setItem('rex-lang', code); localStorage.setItem('rex-install-guide-seen', '1'); window.open = url => { window.opened = String(url); return null; }; }, lang);
  Object.assign(server.people.get(LINA) || server.person(LINA), { step: false, passkeys: [], left: 5 });
  const post = async (route, data) => { const answer = await context.request.post(app.address + route, { headers, data }); assert.equal(answer.status(), 200, `${route}: ${await answer.text()}`); };
  const known = app.accounts.byEmail(LINA);
  await post('/api/auth/door/code', { email: LINA, otp: MAIL_CODE }); await post(`/api/auth/${known ? 'login' : 'create'}`, { email: LINA, passphrase: 'correct horse battery' });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  Object.assign(server.people.get(LINA), { step, code: step, passkeys, backup: new Set([BACKUP.replace('-', '')]) }); const session = server.session(LINA); session.fresh = false;
  const page = await context.newPage(); page.setDefaultTimeout(WAIT); page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${app.address}/#/settings?tab=backup`); await page.locator('.st-everywhere button').click(); await page.locator('.confirm-back [data-confirm=yes]').click();
  const box = page.locator('[data-feature=prove]'); await box.waitFor();
  const gone = async () => { await box.waitFor({ state: 'detached' }); assert.deepEqual(errors, []); };
  return { page, box, session, gone, says: text => box.getByText(text).first().waitFor(), out: () => server.session(LINA) === undefined };
}

test('with the second step on: the code from the phone, and the change goes on by itself', async t => {
  const { page, box, gone, says, out } = await pressed(t, { step: true });
  await says('This signs out every device, so we check it is really you. Type the 6 digits from your authenticator app.');
  await page.keyboard.type('00000'); await page.keyboard.press('Enter'); assert.equal(await box.getByRole('alert').count(), 0, 'five digits are not sent');
  assert.equal(await box.getByRole('button', { name: 'Continue' }).getAttribute('aria-disabled'), 'true');
  await page.keyboard.type('0'); await page.keyboard.press('Enter'); await says('That code is not right. 4 tries left.');
  assert.equal(await box.locator('input').inputValue(), '', 'empty again for the next try'); assert.equal(out(), false);
  await page.keyboard.type('135 790'); await box.getByRole('button', { name: 'Continue' }).click(); await gone();
  await page.getByText('Signed out everywhere.').first().waitFor(); assert.equal(out(), true);
});

test('closed, nothing happened', async t => {
  const { page, box, gone, session, out } = await pressed(t, { step: true });
  await page.keyboard.type('135790'); await page.keyboard.press('Escape'); await gone();
  assert.equal(session.fresh, false); assert.equal(out(), false); assert.equal(await page.locator('.st-everywhere button').isEnabled(), true, 'and it can be pressed again');
  await page.locator('.st-everywhere button').click(); await page.locator('.confirm-back [data-confirm=yes]').click(); await box.getByRole('button', { name: 'Not now' }).click(); await gone(); assert.equal(out(), false);
});

test('without the second step a code comes by mail, once', async t => {
  const { page, box, gone, says, session, out } = await pressed(t);
  await says(`We sent a 6-digit code to ${LINA}.`); assert.equal(session.mailed, 1);
  await box.getByRole('button', { name: 'Send it again' }).click(); await page.waitForFunction(() => document.querySelector('[data-feature=prove] .btn.primary') && !document.querySelector('[data-feature=prove] input').readOnly); assert.equal(session.mailed, 2);
  await page.keyboard.type(OWN_CODE); await page.keyboard.press('Enter'); await gone(); assert.equal(out(), true);
});

test('a passkey in the browser, and the other ways stay one press away', async t => {
  const { page, box, gone, says, session, out } = await pressed(t, { step: true, passkeys: [{ id: 'k1' }] });
  await says('Your browser asks for your face, finger or PIN.'); await page.keyboard.press('Enter'); await says('Go on in your browser.');
  const first = await page.evaluate(() => window.opened); assert.match(first, /\/desktop\/confirm\?/); assert.equal(first.includes(session.token), false);
  await box.locator('[data-way=backup]').click(); await says('Each one works once.'); assert.equal(await box.getByLabel('Backup code').evaluate(node => node === document.activeElement), true);
  await page.keyboard.type('wrong-one'); await page.keyboard.press('Enter'); await says('That code is not right.');
  await box.locator('[data-way=passkey]').click(); await box.getByRole('button', { name: 'Continue' }).click(); await says('Go on in your browser.');
  await page.waitForFunction(before => window.opened !== before, first); await server.browser(await page.evaluate(() => window.opened), LINA); await gone(); assert.equal(out(), true);
});

test('a backup code', async t => {
  const { page, box, gone, out } = await pressed(t, { step: true });
  await box.locator('[data-way=backup]').click(); await page.keyboard.type(BACKUP.toLowerCase()); await page.keyboard.press('Enter'); await gone(); assert.equal(out(), true);
});

test('the keyboard stays in the box, and on a phone nothing is cut in any language', async t => {
  const { page, box } = await pressed(t, { step: true, passkeys: [{ id: 'k1' }] });
  await box.locator('[data-way=code]').click();
  for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 7; i++) { await page.keyboard.press(key); assert.equal(await box.evaluate(node => node.contains(document.activeElement)), true, `${key} ${i + 1}`); }
  for (const lang of ['en', 'km', 'ko']) {
    const { page: phone, box: small } = await pressed(t, { step: true, passkeys: [{ id: 'k1' }], lang, viewport: { width: 320, height: 640 } });
    for (const way of ['code', 'backup', 'passkey']) {
      if (await small.locator(`[data-way=${way}]`).count()) await small.locator(`[data-way=${way}]`).click();
      const cut = await phone.evaluate(() => [...document.querySelectorAll('[data-feature=prove] :is(p,button,label,input,span)')].filter(node => { const { left, right, height } = node.getBoundingClientRect(); return left < 0 || right > innerWidth + .5 || (node.matches('button') && height < 43.5) || (!node.matches('input,span') && node.scrollWidth > node.clientWidth + 1); }).map(node => `${node.tagName} ${node.textContent}`));
      assert.deepEqual(cut, [], `${lang} ${way}`);
    }
  }
});
