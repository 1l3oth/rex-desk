// The sign-in page of the app the way a person meets it: every way in, with the keyboard alone, and what a screen reader is told.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { accountApp, browser as client, fakeTurso } from './fake-cloud.js';
import { API, APP_CODE, BACKUP, fakeDoor, fakeLock, MAIL_CODE } from './fake-door.js';
import { temporary } from './helpers.js';

const OWN = 'correct horse battery', LINA = 'lina@example.com', TOM = 'tom@example.com';

// What must be true of every screen, whatever it looks like. Read in the page, so it only uses what a page has.
const audit = lang => {
  const out = [], all = selector => [...document.querySelectorAll(selector)].filter(node => node.type !== 'hidden' && !node.closest('.win-bar')), name = node => (node.getAttribute('aria-label') || node.labels?.[0]?.textContent || node.textContent || '').trim();
  if (document.documentElement.lang !== lang) out.push('language not named');
  if (all('h1').length !== 1 || all('main').length !== 1) out.push('needs one title and one main part');
  for (const node of all('button,input,select,a')) if (!name(node)) out.push(`no name: ${node.outerHTML.slice(0, 80)}`);
  for (const node of all('button')) if (node.getBoundingClientRect().height < 43.5) out.push(`small to press: ${name(node)}`);
  for (const node of all('#signin svg, #signin img')) if (!node.closest('[aria-hidden=true]') && node.getAttribute('alt') !== '') out.push('a drawing that is read out');
  for (const node of all('[aria-invalid=true]')) if (document.getElementById(node.getAttribute('aria-describedby') || '-')?.getAttribute('role') !== 'alert') out.push('a mistake nobody hears');
  for (const node of all('#signin h1, #signin p, #signin b, #signin small, #signin label, #signin button')) if (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline') out.push(`cut off: ${node.textContent} (${node.scrollWidth} in ${node.clientWidth})`);
  if (getComputedStyle(document.documentElement).colorScheme !== 'dark' || document.querySelector('meta[name=theme-color]').content !== '#111622') out.push('not one dark look');
  const field = document.querySelector('#signin input:not([type=hidden],[type=checkbox])'); if (field && !document.activeElement?.closest('form, .signin-code')) out.push('the field has no focus');
  if (document.activeElement?.matches('h1') && getComputedStyle(document.activeElement).outlineStyle !== 'none') out.push('a box around the title');
  if (document.documentElement.scrollWidth > innerWidth) out.push('wider than the window');
  for (const node of all('#signin p')) for (const quote of node.textContent.match(/[“«][^”»]{1,20}[”»]/g) || []) if (![...node.querySelectorAll('*')].some(part => part.textContent.includes(quote) && getComputedStyle(part).whiteSpace === 'nowrap')) out.push(`can break inside ${quote}`);
  const plate = document.querySelector('.door-plate'), door = plate.getBoundingClientRect(); if (plate.dataset.look === 'above' && door.top + 375 * (door.width / 1240) > document.querySelector('#signin h1').getBoundingClientRect().top + 1) out.push('the door stands behind the title');
  if (document.documentElement.scrollHeight > Math.max(innerHeight, scrollY + document.querySelector('#signin .signin-lang').getBoundingClientRect().bottom) + 1) out.push('empty space under the page');
  return out;
};

// Every button and field by Tab alone, each with a ring that shows where you are.
const byTab = async page => {
  const all = '#signin :is(button:not(:disabled),input:not([type=hidden]),select)', count = await page.locator(all).count(), seen = new Set(), out = []; await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < count + 2; i++) { await page.keyboard.press('Tab'); const [at, ring] = await page.evaluate(all => { const node = document.activeElement, look = getComputedStyle(node); return [[...document.querySelectorAll(all)].indexOf(node), look.outlineStyle !== 'none' || node.name === 'code']; }, all); if (at >= 0) seen.add(at); if (at >= 0 && !ring) out.push(`no ring on ${at}`); }
  return seen.size < count ? [...out, `Tab reaches ${seen.size} of ${count}`] : out;
};

async function bench(t, options = {}) {
  const door = fakeDoor(), app = await accountApp(temporary('signin-page'), { cloudClientFactory: fakeTurso().clientFactory, accountFetcher: door.fetcher, accountApi: API, requireAccount: true, dpapi: fakeLock(), ...options }), chrome = await chromium.launch();
  t.after(async () => { await chrome.close(); await app.close(); });
  const desk = async (email, password = OWN) => { const call = client(app), post = (route, data) => call(`/api/auth/${route}`, { method: 'POST', data }); await post('door/code', { email, otp: MAIL_CODE }); assert.equal((await post('create', { passphrase: password })).status, 200); await post('logout', {}); };
  const visit = async ({ lang = 'en', viewport = { width: 1100, height: 760 } } = {}) => {
    const context = await chrome.newContext({ viewport, locale: 'en-US' }), heard = [], errors = [];
    await context.addInitScript(code => { localStorage.setItem('rex-lang', code); window.open = url => { window.opened = String(url); return null; }; new MutationObserver(() => { if (document.querySelector('.walk-in-room')) window.walked = true; }).observe(document, { childList: true, subtree: true }); }, lang);
    const page = await context.newPage(); page.setDefaultTimeout(30000); page.on('pageerror', error => errors.push(error.message));
    page.on('response', async answer => { if (answer.url().includes('/api/auth')) heard.push(await answer.text().catch(() => '')); });
    const title = async text => { await page.locator('#signin h1', { hasText: text }).waitFor().catch(async () => { throw new Error(`waited for "${text}", the page shows: ${await page.locator('body').innerText()}`); }); assert.deepEqual(await page.evaluate(audit, lang), [], `on "${text}"`); };
    const says = text => page.locator('#signin').getByText(text).first().waitFor(), press = id => page.locator(`#signin [data-do="${id}"]`).click(), type = (text, then = 'Enter') => page.keyboard.type(text).then(() => then && page.keyboard.press(then));
    const inside = async email => { await page.waitForURL(url => !/signin/.test(url.href)); const { current } = await page.evaluate(() => fetch('/api/auth', { headers: { 'x-rex-desk': '1' } }).then(reply => reply.json())); assert.equal(current?.email, email); assert.deepEqual(errors, []);
      await page.waitForFunction(() => window.walked && document.querySelector('.chat-shell') && !document.querySelector('.walk-in-room') && !document.documentElement.classList.contains('walk-in')); // through the door, and nothing of it is left over the desk
      await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json' }, body: '{}' })); await context.close(); };
    const out = async () => { assert.deepEqual(errors, []); await context.close(); };
    const mailed = async email => { await title('Sign in to Rex Desk'); await type(email); await title('Enter the code we sent'); await type(MAIL_CODE, ''); };
    await page.goto(`${app.address}/signin`);
    return { page, context, heard, title, says, press, type, inside, out, mailed };
  };
  return { door, app, desk, visit };
}
const within = (page, minutes) => page.evaluate(ahead => { const real = Date.now, at = real() + ahead; Date.now = () => at + (real() - at + ahead); }, minutes * 60000);

test('a new person gets in with the keyboard alone: email, the code from the mail, a password typed twice', async t => {
  const { visit, door } = await bench(t), at = await visit(); await at.title('Sign in to Rex Desk');
  await at.type('new person'); await at.says('Check the email address.'); assert.equal(door.seen.some(call => /send-verification/.test(call.route)), false);
  await at.page.locator('input[name=email]').fill(''); await at.type('New@Example.com'); await at.title('Enter the code we sent'); await at.says('new@example.com');
  await at.type('111111', ''); await at.says('That code is not right.'); await at.title('Enter the code we sent'); assert.equal(await at.page.locator('input[name=code]').inputValue(), '', 'ready for the next try');
  await at.type(MAIL_CODE, ''); await at.title('Create a password');
  await at.type(OWN, 'Tab'); await at.type('something else'); await at.says('The two passwords are not the same.');
  await at.page.locator('input[name=repeat]').fill(OWN); await at.page.keyboard.press('Enter'); await at.inside('new@example.com');
});

test('the second step: a wrong code, a backup code, and the key of a half sign-in never reaches the page', async t => {
  const { visit, door } = await bench(t), lina = door.person(LINA, { step: true, computer: true }), at = await visit(); await at.mailed(LINA);
  await at.title('Enter the 6-digit code'); const { token } = door.session(LINA);
  await at.type('000000', ''); await at.says('That code is not right. 4 tries left.');
  await at.press('lost'); await at.title('Get back in without your phone'); await at.press('backup'); await at.title('Enter a backup code');
  await at.type('nope-nope'); await at.says('3 tries left.'); await at.page.locator('input[name=backup]').fill(BACKUP.toLowerCase()); await at.page.keyboard.press('Enter'); await at.title('Create a password');
  const kept = await at.page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, document.documentElement.outerHTML])); assert.ok(at.heard.length > 5);
  for (const text of [kept, ...at.heard]) assert.equal(text.includes(token), false); assert.equal(lina.backup.size, 0); await at.out();
});

test('trusted once, this computer is not asked for the second step again', async t => {
  const { visit, door } = await bench(t); door.person(LINA, { step: true }); const at = await visit(); await at.mailed(LINA); await at.title('Enter the 6-digit code');
  await at.page.getByLabel('Trust this computer for 30 days').check(); await at.page.locator('input[name=code]').focus(); await at.type(APP_CODE, ''); await at.title('Create a password');
  await at.press('not-you'); await at.mailed(LINA); await at.title('Create a password'); await at.out();
});

test('no phone: the other computer says no, does not answer, says yes; or 3 days, which a restart does not lose', async t => {
  const { visit, door } = await bench(t); door.person(LINA, { step: true, computer: true }); let at = await visit(); await at.mailed(LINA); await at.title('Enter the 6-digit code');
  const ask = async () => { await at.press('ask'); await at.title('Now say yes on your other computer'); await at.says('418 205'); return door.session(LINA).ask; };
  await at.press('lost'); await at.title('Get back in without your phone'); (await ask()).answer = 'no'; await at.title('Your other computer said no');
  await at.press('lost'); (await ask()).until = new Date(Date.now() - 1000).toISOString(); await at.says('Nobody answered in time.'); await at.title('Get back in without your phone');
  await at.press('none'); await at.title('You can come in on'); await at.says('We told your email'); assert.equal(await at.page.locator('progress').getAttribute('value') < 0.01, true); await at.out();
  door.down = true; at = await visit(); await at.title('Rex Desk could not connect'); door.down = false; await at.press('again'); await at.title('You can come in on'); await at.out(); // a bad line at the start does not hide the 3 days
  at = await visit(); await at.title('You can come in on'); await at.press('stop'); await at.title('Enter the 6-digit code');
  await at.press('lost'); const asked = await ask(); await at.page.evaluate(() => { window.looks = setInterval(() => document.dispatchEvent(new Event('visibilitychange')), 150); window.ended = false; new MutationObserver(() => { if (document.querySelector('.signin-note')) window.ended = true; }).observe(document.body, { childList: true, subtree: true }); });
  door.slow['GET /v1/me'] = 900; asked.answer = 'yes'; await at.title('Create a password'); await at.page.waitForTimeout(1200); assert.equal(await at.page.evaluate(() => window.ended), false, 'looking again and again while the yes is on its way says nothing wrong'); await at.title('Create a password'); await at.out();
});

test('the line drops right after the last code: Try again goes on, and nothing has to be typed twice', async t => {
  const { visit, door } = await bench(t); door.person(LINA, { step: true }); const at = await visit(); await at.mailed(LINA); await at.title('Enter the 6-digit code');
  await at.press('lost'); await at.press('backup'); door.slow['GET /v1/me'] = 400; await at.type(BACKUP); while (!door.seen.some(call => call.route === 'GET /v1/me')) await new Promise(resolve => setTimeout(resolve, 20));
  door.down = true; await at.title('Rex Desk could not connect'); door.down = false; await at.press('again'); await at.title('Create a password'); await at.out();
});

test('"I did not turn this on" is there only when it can help, sends the mail once, and says when it is too late', async t => {
  const { visit, door } = await bench(t), lina = door.person(LINA, { step: true }), at = await visit(); await at.mailed(LINA); await at.title('Enter the 6-digit code');
  await at.press('lost'); await at.title('Get back in without your phone'); assert.equal(await at.page.locator('[data-do="not-mine"]').count(), 0); await at.out();
  lina.notMine = true; const again = await visit(); await again.title('Enter the 6-digit code'); await again.press('lost'); await again.title('Get back in without your phone');
  await again.page.setViewportSize({ width: 480, height: 480 }); await again.page.mouse.move(240, 240); await again.page.mouse.wheel(0, 3000); await again.page.waitForFunction(() => document.querySelector('#signin .lang-pick').getBoundingClientRect().bottom <= innerHeight); await again.page.setViewportSize({ width: 1100, height: 760 });
  await again.press('not-mine'); await again.title('Look in your mail'); assert.equal(lina.mailed, 1);
  await again.press('back'); await again.title('Get back in without your phone'); lina.notMine = false; await again.press('not-mine'); await again.says('That is not possible any more.'); await again.title('Get back in without your phone'); assert.equal(await again.page.locator('[data-do="not-mine"]').count(), 0); await again.out();
});

test('a code that did not go out by mail: the page says so, the email stays, and the next press sends it', async t => {
  const { visit, door } = await bench(t), at = await visit(), field = at.page.locator('#signin input[type=email]'); door.person(LINA); door.noMail = true;
  await at.title('Sign in to Rex Desk'); await at.type(LINA); await at.says('Our mail did not go out. Try again in a minute.'); await at.title('Sign in to Rex Desk'); assert.equal(await field.inputValue(), LINA);
  door.noMail = false; await field.press('Enter'); await at.title('Enter the code we sent');
  door.noMail = true; await at.press('mail'); await at.says('Our mail did not go out. Try again in a minute.'); await at.title('Enter the code we sent');
  door.noMail = false; await at.press('mail'); await at.says('A new code is on its way.'); await at.type(MAIL_CODE, ''); await at.title('Create a password'); await at.out(); // typed right after the link, with no click into the boxes
});

test('too many tries: a pause that counts down, and another way stays open', async t => {
  const { visit, door } = await bench(t), lina = door.person(LINA, { step: true, computer: true }), at = await visit(); await at.mailed(LINA); await at.title('Enter the 6-digit code');
  lina.retryAfter = 840; await at.type('000000', ''); await at.title('Too many tries'); await at.says('Try again in 14 min'); await within(at.page, 13); await at.says(/Try again in (60|5\d) s/);
  await at.page.reload(); await at.title('Too many tries'); await at.says('Try again in 14 min'); await within(at.page, 13); await at.says(/Try again in (60|5\d) s/);
  await at.press('other'); await at.title('Get back in without your phone'); lina.retryAfter = 0; await at.press('ask'); await at.title('Now say yes on your other computer'); await at.out();
});

test('coming back: the password of this computer, wrong ones, the pause, and a sign-in that was ended elsewhere', async t => {
  const { visit, door, desk, app } = await bench(t); door.person(LINA); await desk(LINA);
  let at = await visit(); await at.title('Welcome back, Lina'); await at.says(LINA); assert.equal(await at.page.locator('.door-letter').textContent(), 'L');
  await at.type('not the password'); await at.says('That is not the right password. 4 tries left.'); await at.title('Welcome back, Lina');
  for (const left of ['3 tries', '2 tries', '1 try']) { await at.page.locator('input[name=passphrase]').fill('not the password'); await at.page.keyboard.press('Enter'); await at.says(`${left} left.`); }
  await at.page.keyboard.press('Enter'); await at.title('Too many tries'); await at.says('Try again in 15 min'); await at.press('forgot'); await at.title('Forgot this computer’s password?'); await at.press('back'); await at.title('Too many tries'); await at.out();
  const entry = app.accounts.byEmail(LINA); entry.waitUntil = Date.now() - 1; app.accounts.save();

  door.sessions.clear(); at = await visit(); await at.title('Welcome back, Lina'); await at.type(OWN); await at.title('Sign in again'); await at.says('Your sign-in on this computer ended.');
  await at.press('mail'); await at.title('Enter the code we sent'); await at.type(MAIL_CODE, ''); await at.inside(LINA); // the password typed before is not asked for twice
});

test('without internet a known desk still opens, and a new person is told what is missing', async t => {
  const { visit, door, desk } = await bench(t), offline = page => page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); dispatchEvent(new Event('offline')); });
  let at = await visit(); await at.title('Sign in to Rex Desk'); await offline(at.page); await at.title('No internet right now'); await at.says('for the first time needs a connection'); await at.out();
  door.person(LINA); await desk(LINA); door.down = true; at = await visit(); await at.title('Welcome back, Lina'); await offline(at.page); await at.title('No internet right now'); await at.type(OWN); await at.inside(LINA);
});

test('a forgotten password: an empty desk beside the old one, and each keeps its own password', async t => {
  const { visit, door, desk, app } = await bench(t); door.person(LINA); await desk(LINA); const old = app.accounts.byEmail(LINA).id;
  const at = await visit(); await at.title('Welcome back, Lina'); await at.press('forgot'); await at.title('Forgot this computer’s password?'); await at.press('empty'); await at.title('Sign in again'); await at.says('An empty desk is made for your account');
  await at.press('mail'); await at.title('Enter the code we sent'); await at.type(MAIL_CODE, ''); await at.title('Create a password'); await at.says('This password opens the empty desk.');
  await at.type('a brand new one', 'Tab'); await at.type('a brand new one'); await at.inside(LINA); assert.notEqual(app.accounts.byEmail(LINA).id, old); assert.equal(app.accounts.workspaces.length, 2);
});

test('two people on one computer: the last one is asked, "Use another account" lists both, and someone else starts from the beginning', async t => {
  const { visit, door, desk } = await bench(t); door.person(LINA); door.person(TOM, { name: 'Tom' }); await desk(TOM); await desk(LINA);
  const at = await visit(); await at.title('Welcome back, Lina'); await at.press('not-you'); await at.title('Who is it?'); await at.press(`desk-${TOM}`); await at.title('Welcome back, Tom');
  await at.press('not-you'); await at.press('stranger'); await at.title('Sign in to Rex Desk'); await at.type(TOM); await at.title('Welcome back, Tom'); await at.type(OWN); await at.inside(TOM);
});

test('Google goes on in the browser and comes back by itself; Cancel goes back to where it started', async t => {
  const { visit, door } = await bench(t); door.person(LINA, { step: true }); door.ways.passkey = false; const at = await visit(); await at.title('Sign in to Rex Desk'); await at.page.locator('[data-provider="passkey"]').waitFor({ state: 'detached' }); // switched off by the server
  const google = async () => { await at.page.evaluate(() => { window.opened = ''; }); await at.page.locator('[data-provider="google"]').click(); await at.title('Go on in your browser'); await at.says('Waiting for Google'); await at.page.waitForFunction(() => window.opened); return at.page.evaluate(() => window.opened); };
  assert.equal(new URL(await google()).searchParams.get('provider'), 'google'); await at.press('cancel'); await at.title('Sign in to Rex Desk');
  await at.mailed(LINA); await at.title('Enter the 6-digit code'); await at.page.reload(); await at.title('Enter the 6-digit code');
  await at.press('lost'); await at.press('not-you'); await at.title('Sign in to Rex Desk'); assert.equal((await door.browser(await google(), LINA)).status, 200); await at.title('Create a password'); await at.out();
});

test('a checkout without accounts: a new desk with an email and a password, and back in', async t => {
  const { visit } = await bench(t, { requireAccount: false }); let at = await visit(); await at.title('Sign in to your desk'); assert.equal(await at.page.locator('[data-tab="create"]').getAttribute('aria-selected'), 'true');
  await at.type(LINA, 'Tab'); await at.type(OWN, 'Tab'); await at.type(OWN); await at.inside(LINA);
  at = await visit(); await at.title('Sign in to your desk'); assert.equal(await at.page.locator('input[name=email]').inputValue(), LINA); await at.type('not the password'); await at.says('The email or password is wrong.');
  await at.page.locator('input[name=passphrase]').fill(OWN); await at.page.keyboard.press('Enter'); await at.inside(LINA);
});

// Every screen from made-up answers, so the words of each language are checked for room, names and focus without walking there.
const desks = [{ id: 'd1', email: LINA, name: 'Lina', way: 'google', claimed: true }, { id: 'd2', email: TOM, claimed: true }], soon = new Date(Date.now() + 3600000).toISOString(), step = { state: 'step', user: { name: 'Lina', email: LINA }, ways: { passkey: true, code: true, backup: true, computer: true }, canTrust: true };
const whole = workspace => ({ auth: { workspaces: workspace === 'claim' ? [{ id: 'old', email: '', claimed: false }] : [], account: { email: LINA, name: 'Lina', image: '', workspace } } }), inStep = (more, press = []) => ({ auth: { half: true }, state: { ...step, ...more }, press });
const ALL = {
  first: {}, who: { auth: { workspaces: desks }, press: ['not-you'] }, back: { auth: { workspaces: desks } }, forgot: { auth: { workspaces: desks }, press: ['forgot'] }, again: { auth: { workspaces: desks }, press: ['forgot', 'empty'] },
  code: inStep(), key: inStep({ ways: { passkey: true, backup: true } }), backup: inStep({}, ['lost', 'backup']), lost: inStep({}, ['lost']), all: inStep({ notMine: true }, ['lost']), sent: inStep({ notMine: true }, ['lost', 'not-mine']), many: inStep({ retryAfter: 840 }), wait3: inStep({ wait: { since: new Date().toISOString(), until: soon } }),
  ask: inStep({ ask: { number: '418 205', until: soon, answer: 'waiting' } }, ['lost', 'ask']), denied: inStep({ ask: { number: '418 205', until: soon, answer: 'no' } }, ['lost', 'ask']),
  new: whole('new'), claim: whole('claim'), cloud: whole('backup'), here: whole('here'),
};
test('every screen in English, Khmer and Korean on a narrow window: nothing cut off, every button has a name, the field has the focus', async t => {
  const { app } = await bench(t), chrome = await chromium.launch(); t.after(() => chrome.close()); const wrong = [], titles = new Set();
  for (const lang of ['en', 'km', 'ko']) {
    const context = await chrome.newContext({ viewport: { width: 360, height: 740 }, locale: 'en-US' }), page = await context.newPage(); let now = {}; page.setDefaultTimeout(15000); await context.addInitScript(code => localStorage.setItem('rex-lang', code), lang);
    await page.route('**/api/auth{,/**}', route => { const path = new URL(route.request().url()).pathname, answer = path === '/api/auth' ? { mode: 'accounts', workspaces: [], current: null, occupied: false, requireAccount: true, account: null, half: false, ...now.auth } : path.endsWith('/ways') ? { google: true, github: true } : path.includes('/door/') ? now.state || { state: 'out' } : { ok: true }; return route.fulfill({ json: answer }); });
    for (const [name, screen] of Object.entries(ALL)) try {
      now = screen; await page.goto(`${app.address}/signin`); await page.locator('#signin .signin-lang select').waitFor(); await page.waitForFunction(() => document.querySelector('#signin h1 ~ *')); if (screen.state) await page.waitForFunction(() => !document.querySelector('input[name=email]'));
      for (const id of screen.press || []) await page.locator(`#signin [data-do="${id}"]`).click(); await page.waitForTimeout(150);
      titles.add(`${lang} ${await page.locator('#signin h1').innerText()}`); for (const found of await page.evaluate(audit, lang)) wrong.push(`${lang} ${name}: ${found}`);
      if (lang === 'en') for (const found of await byTab(page)) wrong.push(`${name}: ${found}`);
    } catch (error) { wrong.push(`${lang} ${name}: ${error.message.split('\n')[0]}`); }
    await context.close();
  }
  assert.deepEqual(wrong, []); assert.equal(titles.size, 3 * (Object.keys(ALL).length - 2), 'each screen was really there; "here" greets like "back", "all" is "lost" with one more row');
});
