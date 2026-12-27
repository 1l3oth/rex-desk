// The first visit in a real browser: someone who never had a desk, one question at a time, up to the open desk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_CODE, MAIL_CODE, OWN_CODE } from './fake-door.js';
import { byTab, stands } from './signin-audit.js';
import { bench, OWN, TOM } from './signin-bench.js';

const DARA = 'dara@example.com', KEY = { id: 'k1', name: 'Windows Hello', madeAt: new Date().toISOString(), usedAt: null };
const HI = 'Hi, I’m Rex Agent. What should I call you?', PW = 'Now pick a password.', KEEP = 'How do I know it is really you?', SCAN = 'Scan this with your phone.', CODES = 'Keep these 10 codes somewhere safe.', READY = 'Your desk is ready.', OFF = 'No internet right now. What you did so far stays.';
const box = page => page.locator('[data-feature=prove]'), signOut = at => at.page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json' }, body: '{}' }));

// Up to a screen, the shortest way.
async function until(at, screen, { name = 'Dara' } = {}) {
  await at.mailed(DARA); await at.title(HI); if (screen === 'name') return; await at.type(name); await at.title(PW); if (screen === 'pw') return; await at.type(OWN); await at.title(KEEP); if (screen === 'keep') return;
  await at.press('scan'); await at.title(SCAN); if (screen === 'scan') return; await at.type(APP_CODE, ''); await at.title(CODES); if (screen === 'codes') return;
  await at.press('copy'); await at.says('Saved. You can go on.'); await at.press('on'); await at.title(READY);
}

test('someone new: a name, a password, the code from the phone, ten codes, and one button leads into the desk, where the welcome takes over', async t => {
  const { visit, door, app } = await bench(t), at = await visit(); await at.mailed(DARA); await at.title(HI); await at.says('I hand out the work to your other agents.');
  await at.type('', 'Enter'); await at.says('Type a name first.'); await at.type('  Dara   Kim '); await at.title('Nice to meet you, Dara Kim. Now pick a password.'); const person = door.people.get(DARA); assert.equal(person.name, 'Dara Kim'); assert.equal(await at.page.locator('.door-letter').textContent(), 'D');
  await at.says('Forgot it later? We cannot send it.'); await at.type('short'); await at.says('Use 8 or more letters, numbers or signs.'); assert.equal(app.accounts.byEmail(DARA), undefined);
  await at.page.locator('input[name=passphrase]').fill(OWN); await at.page.getByRole('button', { name: 'Show' }).click(); assert.equal(await at.page.locator('input[name=passphrase]').getAttribute('type'), 'text'); await at.page.locator('input[name=passphrase]').focus(); await at.page.keyboard.press('Enter'); await at.title(KEEP);
  assert.ok(app.accounts.byEmail(DARA), 'the desk is made with the password'); assert.deepEqual(await byTab(at.page), []); await at.press('scan'); await at.title(SCAN);
  assert.equal(await at.page.locator('.signin-scan img').evaluate(node => node.complete && node.naturalWidth > 0), true, 'the picture is drawn'); await at.press('as-text'); await at.says('JBSW Y3DP');
  await at.page.locator('input[name=code]').focus(); await at.type('111111', ''); await at.says('That code is not right. 4 tries left.'); await at.type(APP_CODE, ''); await at.title(CODES); assert.equal(await at.page.locator('.signin-paper li').count(), 10); assert.equal(await at.page.locator('[data-do=on]').count(), 0, 'not before they are saved');
  await at.press('copy'); await at.says('Saved. You can go on.'); assert.equal((await at.page.evaluate(() => navigator.clipboard.readText())).trim().split('\n').length, 10);
  person.mailDown = true; await at.press('on'); await at.says('Our mail did not go out, so nothing was turned on. Try again in a minute.'); await at.title(CODES); assert.equal(person.step, false); assert.equal(await at.page.locator('[data-do=on]').innerText(), 'Try again'); assert.equal(await at.page.getByText('You can go on.').count(), 0, 'nothing says it worked'); person.mailDown = false;
  await at.press('on'); await at.title('Come in, Dara Kim. Your desk is ready.'); assert.equal(person.step, true);
  const { token } = door.session(DARA), kept = await at.page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, document.documentElement.outerHTML])); for (const text of [kept, ...at.heard]) assert.equal(text.includes(token), false, 'the key of the account never reaches the page');
  await at.press('come'); await at.page.locator('html.wlc-on [data-feature=welcome]').waitFor(); assert.equal(app.store.config().tourDismissed, false); await at.inside(DARA);
});

test('whoever types in the very moment a title appears loses nothing: email, code from the mail, name, password, code from the phone, also after a wrong one', async t => {
  const { visit, door } = await bench(t), WRONG = 'That code is not right. 4 tries left.', at = await visit({ first: [['Sign in to Rex Desk', DARA], ['Enter the code we sent', MAIL_CODE], [HI, 'Dara'], [PW, OWN], [WRONG, APP_CODE], [SCAN, '111111']].map(([words, text]) => [words, text[0]]) });
  await at.rest('Sign in to Rex Desk', 'email', DARA); await at.rest('Enter the code we sent', 'code', MAIL_CODE, ''); await at.rest(HI, 'name', 'Dara'); await at.rest(PW, 'passphrase', OWN); await at.title(KEEP);
  await at.press('scan'); await at.rest(SCAN, 'code', '111111', ''); await at.says(WRONG); await at.rest(SCAN, 'code', APP_CODE, ''); await at.title(CODES); assert.equal(door.people.get(DARA).name, 'Dara'); await at.out();
});

test('with another person\'s desk on this computer the password page asks whether to stay signed in, and while the desk is made nothing leads away', async t => {
  const { visit, desk, app } = await bench(t); let at = await visit(); await until(at, 'pw'); assert.equal(await at.page.locator('input[name=staySignedIn]').count(), 0, 'alone on this computer: nothing to ask'); await at.out();
  await desk(TOM); at = await visit(); await at.title('Welcome back'); await at.press('not-you'); await until(at, 'pw'); const stay = at.page.getByRole('checkbox', { name: 'Stay signed in on this computer' }); assert.equal(await stay.isChecked(), true); await stay.uncheck();
  let go; const held = new Promise(done => { go = done; }); await at.page.route('**/api/auth/create', async route => { await held; await route.continue(); }); await at.page.locator('input[name=passphrase]').fill(OWN); await at.page.keyboard.press('Enter');
  await at.page.waitForFunction(() => document.querySelector('#signin form button.primary').disabled); assert.equal(await at.page.locator('[data-do=back]').isDisabled(), true); go(); await at.title(KEEP);
  assert.equal(app.accounts.byEmail(DARA).remembered, undefined, 'the box was empty'); await at.out();
});

test('Google knows the name; "Not now" is final, and after "Look around first" and the tour the desk has nothing in front of it', async t => {
  const { visit, door, app } = await bench(t); door.person(DARA, { name: 'Dara' }); const at = await visit(); await at.title('Sign in to Rex Desk');
  await at.page.locator('[data-provider="google"]').click(); await at.title('Go on in your browser'); await at.page.waitForFunction(() => window.opened); assert.equal((await door.browser(await at.page.evaluate(() => window.opened), DARA)).status, 200);
  await at.title(HI); assert.equal(await at.page.locator('input[name=name]').inputValue(), 'Dara'); await at.page.keyboard.press('Enter'); await at.title(PW); assert.equal(door.seen.some(call => /update-user/.test(call.route)), false, 'a name that stays is not sent');
  await at.type(OWN); await at.title(KEEP); await at.press('later'); await at.title(READY); assert.equal(door.people.get(DARA).step, false);
  await at.press('come'); await at.page.getByRole('button', { name: 'Look around first' }).click(); await at.page.locator('.wlc-tc').waitFor(); await at.page.keyboard.press('Escape'); await at.page.locator('.wlc-tc').waitFor({ state: 'detached' }); await at.page.locator('.chat-shell').waitFor(); assert.equal(await at.page.locator('.wlc').count(), 0); assert.equal(app.store.config().tourDismissed, true); await at.inside(DARA);
  const back = await visit(); await back.title('Welcome back, Dara'); await back.type(OWN); await back.inside(DARA); // whoever comes back sees nothing of this
});

test('closed in the middle: before the password it asks again, after it the desk just opens', async t => {
  const { visit, door } = await bench(t); let at = await visit(); await until(at, 'pw'); await at.page.reload(); await at.title(HI); assert.equal(await at.page.locator('input[name=name]').inputValue(), 'Dara', 'the name is kept'); await at.page.keyboard.press('Enter'); await at.title(PW);
  await at.type(OWN); await at.title(KEEP); await at.page.reload(); await at.page.waitForURL(url => !/signin/.test(url.href)); await at.page.locator('html.wlc-on [data-feature=welcome]').waitFor(); assert.equal(door.people.get(DARA).step, false);
  await signOut(at); await at.out();
  at = await visit(); await at.title('Welcome back, Dara'); await at.out();
});

test('a passkey: back from the browser without one, the choice is there again, and one that was made after all is enough', async t => {
  const { visit, door } = await bench(t), at = await visit(); await until(at, 'keep'); const person = door.people.get(DARA);
  await at.press('passkey'); await at.title('Go on in your browser'); await at.says('Waiting for your browser'); assert.match(await at.page.evaluate(() => window.opened), /\/passkey\/new#/);
  await at.page.evaluate(() => { dispatchEvent(new Event('blur')); setTimeout(() => dispatchEvent(new Event('focus')), 2300); }); await at.title(KEEP); assert.equal(await at.page.locator('#signin [role=alert]').count(), 0, 'nothing went wrong'); assert.equal(person.step, false);
  await at.press('passkey'); await at.title('Go on in your browser'); await at.page.evaluate(() => { window.opened = ''; }); await at.press('reopen'); assert.match(await at.page.evaluate(() => window.opened), /\/passkey\/new#/);
  await at.press('back'); await at.title(KEEP); const pages = door.seen.filter(call => /passkeys\/start/.test(call.route)).length; person.passkeys = [structuredClone(KEY)]; await at.press('passkey'); await at.title(CODES); assert.equal(door.seen.filter(call => /passkeys\/start/.test(call.route)).length, pages, 'one that was made after all is enough');
  await at.press('later'); await at.title(READY); assert.equal(person.step, false); await at.out();
});

test('a passkey that is made while the app waits leads on by itself', async t => {
  const { visit, door } = await bench(t), at = await visit(); await until(at, 'keep'); const person = door.people.get(DARA); await at.press('passkey'); await at.title('Go on in your browser');
  person.passkeys = [structuredClone(KEY)]; await at.title(CODES); await at.press('copy'); await at.press('on'); await at.title(READY); assert.equal(person.step, true); await at.out();
});

test('no internet on any screen: one line, what was typed stays, and Try again goes on', async t => {
  const { visit, door } = await bench(t), at = await visit(), person = () => door.people.get(DARA), cut = async work => { door.down = true; await work(); await at.says(OFF); door.down = false; };
  await at.mailed(DARA); await at.title(HI); await cut(() => at.type('Dara')); assert.equal(await at.page.locator('input[name=name]').inputValue(), 'Dara'); await at.press('again'); await at.title(PW);
  door.down = true; await at.type(OWN); await at.title(KEEP); door.down = false; // the desk is on this computer, so it needs no line
  await cut(() => at.press('passkey')); await at.title(KEEP); await cut(() => at.press('scan')); await at.press('again'); await at.title(SCAN);
  await cut(() => at.type(APP_CODE, '')); assert.equal((await at.page.locator('input[name=code]').inputValue()).replace(/\s/g, ''), APP_CODE); await at.press('again'); await at.title(CODES); const codes = await at.page.locator('.signin-paper').innerText();
  await at.press('copy'); await cut(() => at.press('on')); assert.equal(await at.page.locator('.signin-paper').innerText(), codes, 'the same codes'); assert.equal(person().step, false); assert.equal(await at.page.getByRole('button', { name: 'Try again' }).count(), 1); await at.press('on'); await at.title(READY); assert.equal(person().step, true); await at.out();
});

test('"Is it you?" in the middle: closed, nothing happened; answered, it goes on by itself', async t => {
  const { visit, door } = await bench(t), at = await visit(); await until(at, 'keep'); door.session(DARA).fresh = false;
  await at.press('scan'); await box(at.page).waitFor(); await box(at.page).getByRole('button', { name: 'Not now' }).click(); await box(at.page).waitFor({ state: 'detached' }); await at.title(KEEP); assert.equal(await at.page.locator('#signin [role=alert]').count(), 0);
  await at.press('scan'); await box(at.page).getByText(`We sent a 6-digit code to ${DARA}.`).waitFor(); await at.page.keyboard.type(OWN_CODE); await at.page.keyboard.press('Enter'); await box(at.page).waitFor({ state: 'detached' }); await at.title(SCAN); await at.out();
});

test('only someone new is asked: with a desk on another computer it is the password for this one, and a browser that is signed in is no desk', async t => {
  const { visit, door } = await bench(t), other = (id, name, kind = 'computer') => ({ id, name, kind, place: '', usedAt: new Date().toISOString() });
  const person = door.person(DARA, { name: 'Dara' }); person.devices = [other('d1', 'Laptop')]; let at = await visit(); await at.mailed(DARA); await at.title('Create a password'); await at.press('not-you');
  person.devices = [other('d2', 'Chrome, Windows'), other('d3', 'iPhone', 'phone')]; await at.mailed(DARA); await at.title(HI); await at.press('not-you'); await at.title('Sign in to Rex Desk');
  person.step = true; await at.mailed(DARA); await at.title('Enter the 6-digit code'); await at.type(APP_CODE, ''); await at.title('Create a password'); await at.out();
  person.step = false; person.offered = { step: false, passkey: false }; at = await visit(); await at.title('Create a password'); await at.press('not-you'); await at.mailed(DARA); await at.title(HI); await at.page.keyboard.press('Enter'); await at.type(OWN); await at.title(READY); await at.out(); // no second step where the server has none
});

test('every screen of the first visit in English, Khmer and Korean on a narrow window: nothing cut off, every button has a name, and the door and the title stay where they are', async t => {
  for (const lang of ['en', 'km', 'ko']) {
    const { visit, door } = await bench(t); // a computer without a desk, each time
    const places = new Set(), at = await visit({ lang, viewport: { width: 390, height: lang === 'en' ? 700 : 844 } }), email = `${lang}@example.com`, next = async work => { const before = await at.page.locator('#signin h1').innerText(); await work(); await at.page.waitForFunction(old => { const now = document.querySelector('#signin h1')?.innerText; return now && now !== old; }, before); await at.title(''); places.add(await at.page.evaluate(stands)); };
    await at.title(''); places.add(await at.page.evaluate(stands)); await next(() => at.type(email)); await next(() => at.type(MAIL_CODE, '')); await next(() => at.type('Sreymom Chanthavy')); await next(() => at.type(OWN));
    await next(() => at.press('passkey')); await next(() => at.press('back')); await next(() => at.press('scan')); await at.press('as-text'); await at.title(''); await next(() => at.type(APP_CODE, '')); await at.press('copy'); await at.page.locator('[data-do=on]').waitFor(); await at.title('');
    const person = door.people.get(email); person.mailDown = true; await at.press('on'); await at.page.locator('.signin-note').waitFor(); await at.title(''); places.add(await at.page.evaluate(stands)); person.mailDown = false;
    await next(() => at.press('on')); assert.equal(person.step, true); assert.equal(places.size, 1, `${lang}: ${[...places].join(' | ')}`); await at.out();
  }
});
