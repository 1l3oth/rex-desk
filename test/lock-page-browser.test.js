// Settings, "Lock your cloud copy", the way a person uses it at the computer, what a phone shows of it, and the question of a new computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { MAIL_CODE } from './fake-door.js';
import { LINA, lockDesk, PASSPHRASE } from './lock-desk.js';
import { lockIt } from './fake-account.js';
import { until } from './locked-desk.js';
import { onlyByHand } from './tasks-page.js';

const shots = process.env.SHOTS_DIR, WAIT = 120000, KEY = /^([0-9A-Z]{4}-){3}[0-9A-Z]{4}\n([0-9A-Z]{4}-){3}[0-9A-Z]{4}$/;
let chrome;
test.before(async () => { chrome = await chromium.launch(); });
test.after(async () => { await chrome?.close(); });

// Lina's window at this desk. database: what the page is told instead of how the cloud copy really stands.
async function window_(t, made, { lang = 'en', viewport = { width: 1440, height: 900 }, at = '/#/settings?tab=backup', tour = false } = {}) {
  made.store.saveConfig({ ...made.store.config(), tourDismissed: !tour });
  const { app } = made, context = await chrome.newContext({ viewport, deviceScaleFactor: shots ? 1.5 : 1, colorScheme: 'dark', timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone }), headers = { 'x-rex-desk': '1' }, errors = [], told = { database: null }; t.after(() => context.close());
  await context.addInitScript(code => { localStorage.setItem('rex-lang', code); localStorage.setItem('rex-install-guide-seen', '1'); window.print = () => { window.printed = document.querySelector('.lk-paper')?.innerText; }; }, lang);
  const post = async (route, data) => { const answer = await context.request.post(app.address + route, { headers, data }); assert.equal(answer.status(), 200, `${route}: ${await answer.text()}`); };
  await post('/api/auth/door/code', { email: LINA, otp: MAIL_CODE }); await post('/api/auth/login', { email: LINA, passphrase: PASSPHRASE });
  const page = await context.newPage(); page.setDefaultTimeout(WAIT); page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  await page.route(/\/api\/state(\?|$)/, async route => {
    if (!told.database) return route.continue();
    // The desk may close while the page still asks: that belongs to no test.
    const answer = await route.fetch({ headers: { ...route.request().headers(), 'if-none-match': '' } }).catch(() => null); if (!answer) return route.abort().catch(() => {}); const snap = await answer.json(); return route.fulfill({ json: { ...snap, database: { ...snap.database, lock: undefined, locking: undefined, ...told.database } } });
  });
  await page.goto(`${app.address}${at}`);
  const press = async id => { const button = page.locator(`[data-do="${id}"]`).first(); await button.waitFor(); await page.waitForFunction(node => node.getAttribute('aria-disabled') !== 'true', await button.elementHandle()); await button.click(); };
  const says = text => page.getByText(text).first().waitFor(), row = page.locator('[data-feature=lock-row]'), box = page.locator('[data-feature=lock-box]'), title = text => page.getByRole('heading', { name: text }).waitFor();
  const answer = name => box.getByRole('button', { name, exact: true }).click(), password = async (text = PASSPHRASE) => { await box.getByLabel('Password').fill(text); await answer('Continue'); };
  const tell = async database => { told.database = database; await page.reload(); await page.locator('.st-panel').waitFor(); };
  const cut = () => page.evaluate(() => [...document.querySelectorAll('.st-panel :is(p,button,h2,h3,b,small,span,code), .confirm :is(p,button,label), .pd :is(p,button,h2)')].filter(node => { if (!node.getClientRects().length) return false; const { left, right } = node.getBoundingClientRect(); return left < 0 || right > innerWidth + .5 || node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline'; }).map(node => `${node.tagName} ${node.textContent}`));
  const take = async name => {
    // Under the pointer a button has a shine that is wider than itself.
    await page.mouse.move(0, 0); await page.waitForTimeout(700); assert.deepEqual(await cut(), [], `${name}: a word is cut off`); if (!shots) return;
    const phone = viewport.width < 500; if (phone) await page.evaluate(() => { const note = document.createElement('div'); note.id = 'emulated'; note.textContent = 'Emulated, not a real iPhone'; note.style.cssText = 'position:fixed;inset:auto 0 0;z-index:999;padding:3px;background:#000;color:#fff;font:11px sans-serif;text-align:center'; document.body.append(note); });
    for (const colorScheme of ['dark', 'light']) { await page.emulateMedia({ colorScheme }); await page.waitForTimeout(250); await page.screenshot({ path: path.join(shots, `${name}-${colorScheme}.png`) }); } await page.emulateMedia({ colorScheme: 'dark' });
    if (phone) await page.evaluate(() => document.getElementById('emulated').remove());
  };
  // A big window is looked at a second time as a small one.
  const snap = async name => { await take(name); if (viewport.width !== 1440) return; await page.setViewportSize({ width: 1280, height: 720 }); await take(`w1280-${name}`); await page.setViewportSize(viewport); };
  return { page, context, press, says, row, box, title, answer, password, tell, cut, snap };
}
// Up to the key on the page.
const toKey = async ({ press, password, title, page }) => { await press('lock'); await password(); await title('Your recovery key'); return (await page.locator('.lk-key code').innerText()).trim(); };
const locked = made => until(() => made.cloud.lock === 1 && made.cloud.ready, 'it is locked');

test('from Set up to On, then the key is checked and a new one takes its place', { timeout: 800000 }, async t => {
  const made = await lockDesk(t, { others: ['Laptop'] }), win = await window_(t, made, { viewport: { width: 1280, height: 720 }, tour: true }), { page, press, says, row, box, title, answer, password, snap } = win;
  await row.getByText('Off. Your files, saved passwords and AI keys are locked already. Your chats, tasks and notes are not.').waitFor();
  // The first-visit tour is still open behind it: the box lies in front all the same.
  await page.locator('.tour-back').waitFor(); await press('lock'); await box.getByText('Type your password').waitFor(); await page.keyboard.press('Escape'); await row.waitFor(); assert.equal(await page.locator('[data-do=lock]').evaluate(node => node === document.activeElement), true, 'closed, the keyboard is back where it was');
  await press('lock'); await password('not it at all'); await says('That password is not right. 4 tries left.'); await password(); await title('Who can open it afterwards');
  await title('Your recovery key'); const key = (await page.locator('.lk-key code').innerText()).trim(); assert.match(key, KEY);
  // On a small window the key is below the edge: the blue button brings it up first, and only then says it was saved.
  await press('show'); await page.locator('[data-do=saved]').waitFor(); await snap('setup-small');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as file' }).click()]); assert.equal(file.suggestedFilename(), 'Rex Desk recovery key.txt'); assert.ok(readFileSync(await file.path(), 'utf8').includes(key.split('\n')[0]));
  await page.getByRole('button', { name: 'Print' }).click(); assert.ok((await page.evaluate(() => window.printed)).includes(key.split('\n')[1])); assert.equal(await page.locator('.lk-paper').count(), 0, 'the sheet is gone again');
  await press('saved'); await page.keyboard.type('zzzz'); await page.keyboard.press('Enter'); await says('These are not the last 4 of your key.'); assert.equal(made.cloud.switcher.job, null);
  await answer('Show the key again'); await box.waitFor({ state: 'detached' }); assert.equal((await page.locator('.lk-key code').innerText()).trim(), key, 'still the same key');
  await press('saved'); await page.keyboard.type(key.slice(-4).toLowerCase()); await answer('Lock my copy'); await row.waitFor(); await made.switcher.going; await locked(made); for (const one of made.others) { await one.tick(); await one.tick(); } await made.tick();
  await row.getByText('Your cloud copy is locked').waitFor(); assert.match(await row.innerText(), /On since \w+ \d+, \d{4}\. Only your own computers can open it\./);

  await press('lock'); await title('Computers that can open it'); await says('Older copies from before the lock are gone from our storage by January 6, 2027.'); assert.deepEqual(await page.locator('.in-row b').allInnerTexts(), ['Recovery key', 'Home PC', 'Laptop']);
  const field = box.getByLabel('Recovery key'), check = async text => { await field.fill(text); await page.keyboard.press('Enter'); };
  await press('check-key'); await field.pressSequentially(key.replace(/[-\n]/g, '').toLowerCase()); assert.equal(await field.inputValue(), key, 'the lines of the paper come by themselves'); await page.keyboard.press('Enter'); await says('It works. Put it back where you keep it.'); await page.keyboard.press('Enter'); await box.waitFor({ state: 'detached' });
  await press('new-key'); await title('Your new recovery key'); const next = (await page.locator('.lk-key code').innerText()).trim(); assert.match(next, KEY); assert.notEqual(next, key);
  await press('keep-old'); await press('check-key'); await check(key); await says('It works.'); await answer('Done');
  await press('new-key'); await title('Your new recovery key'); const last = (await page.locator('.lk-key code').innerText()).trim(); await press('saved'); await page.keyboard.type(last.slice(-4)); await answer('Use the new key'); await says('Your new recovery key works now.');
  await press('check-key'); await check(key); await says('This key does not open your desk.'); await check(`${last.slice(0, -1)}${last.endsWith('A') ? 'B' : 'A'}`); await says('This key has a typing mistake.'); await check(last); await says('It works.');
  const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href])); for (const one of [key, next, last]) assert.equal(kept.includes(one.slice(0, 19)), false);
});

test('the key goes with the page: left with "Not now" nothing is locked, and the next time it is another one', { timeout: 600000 }, async t => {
  const made = await lockDesk(t), win = await window_(t, made), key = await toKey(win), { page, press, row, title } = win;
  const gap = await page.evaluate(() => document.querySelector('.st-panel').getBoundingClientRect().bottom - document.querySelector('.in-foot').getBoundingClientRect().bottom); assert.ok(Math.abs(gap) < 2, `the bar lies on the lower edge: ${gap}`); assert.equal(await page.getByText('One of them is not yours?').count(), 0, 'there is only this one');
  await win.snap('setup'); await press('saved'); await win.snap('check'); await page.keyboard.type(key.slice(-4)); await win.snap('check-ready'); await win.answer('Not now'); await row.waitFor(); assert.equal(await page.locator('.lk-key').count(), 0); await until(() => !made.switcher.pending, 'it is forgotten'); assert.equal(made.cloud.lock, 0);
  await press('lock'); await title('Your recovery key'); assert.notEqual((await page.locator('.lk-key code').innerText()).trim(), key);
});

test('the page behind Manage, with one computer and with two, in three languages', { timeout: 800000 }, async t => {
  const one = await lockDesk(t); await (await lockIt(one)).done; await locked(one); let win = await window_(t, one); await win.press('lock'); await win.title('Computers that can open it'); assert.deepEqual(await win.page.locator('.in-row b').allInnerTexts(), ['Recovery key', 'Home PC']); await win.snap('manage-one');
  const made = await lockDesk(t, { others: ['Laptop'] }), [b] = made.others, { key } = await lockIt(made).then(async got => { await got.done; return got; }); await locked(made); await b.tick(); await b.tick(); await made.tick();
  win = await window_(t, made); const { page, press, says, title, box } = win, field = box.getByLabel('Recovery key'); await press('lock'); await title('Computers that can open it'); await win.snap('manage');
  await press('check-key'); await box.waitFor(); await win.snap('mykey'); await field.fill(`${key.slice(0, -1)}${key.endsWith('A') ? 'B' : 'A'}`); await page.keyboard.press('Enter'); await says('This key has a typing mistake.'); await win.snap('mykey-wrong'); await field.fill(key); await page.keyboard.press('Enter'); await says('It works.'); await win.snap('mykey-ok'); await win.answer('Done');
  await press('new-key'); await win.password(); await title('Your new recovery key'); await win.snap('newkey'); await press('saved'); await box.waitFor(); await win.snap('newkey-check');
  for (const lang of ['km', 'ko']) { win = await window_(t, made, { lang }); await win.press('lock'); await win.page.locator('[data-do=check-key]').waitFor(); await win.snap(`manage-${lang}`); await win.tell({ lock: { on: false, offered: true, since: '', stopped: { id: 's-9', name: 'Laptop', at: Date.now(), mine: false } } }); await win.page.locator('[data-do=end]').waitFor(); await win.snap(`row-who-${lang}`); }
});

test('what is in the way goes one by one: an older computer, a sign-in that opened nothing, and then the key is there', { timeout: 600000 }, async t => {
  const made = await lockDesk(t, { others: [{ name: 'Old laptop', offers: false }, 'Laptop'] }), win = await window_(t, made), { page, press, says, box, title, answer } = win, { account } = made;
  await press('lock'); await win.password(); await title('First, update your other computers'); await win.snap('setup-old'); assert.equal(await page.locator('.lk-key').count(), 0); assert.equal(await page.locator('[data-do=go-on]').getAttribute('aria-disabled'), 'true');
  await press('remove'); await box.getByText('Remove Old laptop?').waitFor(); await win.snap('remove'); await answer('Keep it'); assert.equal(account.sessions.length, 3); await press('remove'); await box.waitFor(); { const { newHandPair, handProof } = await import('../src/cloud-key.js'), pair = newHandPair(), desk = made.cloud.workspace, node = 'tablet-1'; account.signIn('Tablet PC').hand = { desk, node, key: pair.public, proof: handProof(made.store.key, desk, node, pair.public) }; }
  await answer('Remove'); await title('First, look at your computers'); assert.deepEqual(account.sessions.map(one => one.name), ['Home PC', 'Laptop', 'Tablet PC']); await win.snap('setup-stray');
  await press('end'); await says('Who can open it afterwards'); assert.deepEqual(await page.locator('.in-row b').allInnerTexts(), ['Home PC', 'Laptop']); await win.snap('setup-many');
});

test('a second desk is taken out, and two sign-ins under one name become one', { timeout: 600000 }, async t => {
  const other = '7a1f5b9e-0000-4000-8000-000000000002', made = await lockDesk(t, { others: [{ name: 'Office PC', workspace: other, key: Buffer.alloc(32, 9) }, 'Laptop'] }), win = await window_(t, made), { press, box, title, answer } = win, { account } = made, [, b] = made.others;
  const { newHandPair, handProof } = await import('../src/cloud-key.js'), pair = newHandPair(), desk = b.cloud.workspace, second = account.signIn('Laptop'); second.since += 5000; second.hand = { desk, node: b.store.nodeId, key: pair.public, proof: handProof(b.store.key, desk, b.store.nodeId, pair.public) };
  await press('lock'); await win.password(); await title('First, take one desk out'); await win.snap('setup-two'); await press('take-out'); await box.getByText('Take the desk of Office PC out of the cloud?').waitFor(); await win.snap('take-out'); await answer('Take it out');
  await title('First, sign one out'); assert.equal(account.sessions.some(one => one.name === 'Office PC'), false); await win.snap('setup-twice'); await win.page.locator('[data-do=end]').last().click(); await title('Your recovery key'); assert.equal(account.sessions.some(one => one.id === second.id), false);
});

test('while it is locked nobody waits: it stops without the cloud, goes on, and can be undone', { timeout: 600000 }, async t => {
  const made = await lockDesk(t), { account, who } = made; let free; who.hook = (when, sqls, url) => (free || url !== account.row.next ? undefined : new Promise(resolve => { free = resolve; })); t.after(() => free?.());
  const win = await window_(t, made), { page, press, row, box, answer } = win, key = await toKey(win); await press('saved'); await page.keyboard.type(key.slice(-4)); await answer('Lock my copy');
  await row.getByText('Locking your cloud copy').waitFor(); assert.equal(await row.locator('button').count(), 0); await until(() => free, 'it has begun'); who.down = true; free();
  await row.getByText('Locking stopped').waitFor(); await row.getByText('The cloud does not answer. Nothing is lost, and nothing goes up unlocked. It goes on by itself.').waitFor();
  await press('undo'); await box.getByText('The key you saved will not work any more, so throw it away.').waitFor(); await win.snap('take-back'); await answer('Keep locking'); await box.waitFor({ state: 'detached' }); assert.ok(made.switcher.job);
  // Asked for without the cloud, it is kept and done as soon as there is an answer.
  await press('undo'); await answer('Stop locking'); await win.says('It is not stopped yet. Rex Desk goes on trying.'); who.down = false; await row.getByText('Your chats, tasks and notes are not.').waitFor(); assert.equal(made.cloud.lock, 0); assert.equal(made.switcher.job, null);
});

test('a computer that cannot open the copy asks to come in, or makes a new one with a new key', { timeout: 600000 }, async t => {
  const made = await lockDesk(t, { others: ['Laptop'] }), [b] = made.others; await (await lockIt(b)).done; b.account = null; made.cloud.noteLock({ hand: '' }); await made.tick(); await made.tick(); assert.equal(made.switcher.state?.is, 'closed');
  let knocks = 0; made.app.lockCalls.join = { asks: () => [], answer: async () => ({ ok: true }), knock: async () => { knocks += 1; return { ok: true }; } };
  const win = await window_(t, made), { page, press, says, row, box, title, answer } = win; await row.getByText('This computer cannot open your cloud copy').waitFor(); await win.snap('row-closed'); await press('knock'); await says('Say yes on another computer. This one goes on by itself.'); assert.equal(knocks, 1);
  await press('again'); await win.password(); await box.getByText('You get a new recovery key. The old one stops working.').waitFor(); await win.snap('new-copy');
  // Two sign-ins under one name stand in the way first, and the page still says so after it has looked again by itself.
  const { newHandPair, handProof } = await import('../src/cloud-key.js'), pair = newHandPair(), desk = b.cloud.workspace, second = made.account.signIn('Laptop'); second.since += 5000; second.hand = { desk, node: b.store.nodeId, key: pair.public, proof: handProof(b.store.key, desk, b.store.nodeId, pair.public) };
  await answer('Make a new copy'); await title('First, sign one out'); await page.waitForTimeout(22_000); await title('First, sign one out'); assert.equal(await page.getByText('The cloud does not answer.').count(), 0); assert.equal(made.account.row.next, null, 'nothing starts without a press'); assert.equal(await page.locator('[data-do=go-on]').getAttribute('aria-disabled'), null, 'going on stays possible'); await page.locator('[data-do=end]').last().click(); await title('Your recovery key'); await win.snap('new-copy-key');
  const key = (await page.locator('.lk-key code').innerText()).trim(); await press('saved'); await page.keyboard.type(key.slice(-4)); await answer('Make a new copy'); await row.waitFor(); await made.switcher.going; await until(() => made.cloud.ready && made.cloud.state === 'connected', made.cloud.error); await row.getByText('Your cloud copy is locked').waitFor();
});

test('the old computer is asked about a new one, with the number of both', { timeout: 600000 }, async t => {
  const made = await lockDesk(t), said = [], ask = { id: 'q1', name: 'New laptop', place: 'Phnom Penh, KH', number: '418205', at: new Date().toISOString() }; let asks = [ask];
  made.app.lockCalls.join = { asks: () => asks, answer: async given => { said.push(given); asks = []; return { ok: true }; }, knock: async () => ({ ok: true }) };
  const win = await window_(t, made, { at: '/#/' }), { page } = win, door = page.locator('[data-feature=phone-door]'); await door.getByText('Let this computer in?').waitFor(); assert.equal(await door.locator('.pd-number').innerText(), '418 205'); await win.snap('ask-front');
  await page.keyboard.press('Escape'); await door.waitFor({ state: 'detached' }); await page.goto(`${made.app.address}/#/inbox`); await page.locator('.yd-code').waitFor(); assert.equal((await page.locator('.yd-code').innerText()).trim(), '418 205'); assert.ok(await page.evaluate(() => { const [head, code] = ['.yd-say h2', '.yd-say .yd-code'].map(name => document.querySelector(name).getBoundingClientRect()); return code.height >= 45 && code.top - head.bottom < 24; }), 'the number stands big, right under the question'); await win.snap('ask');
  await onlyByHand(page); assert.deepEqual(said, []); await page.getByRole('button', { name: /^Let it in/ }).click(); await page.locator('.yd-code').waitFor({ state: 'detached' }); assert.deepEqual(said, [{ id: 'q1', number: '418205', yes: true }]);
});

test('the account says no: the page says why, and the key is not needed', { timeout: 600000 }, async t => {
  const made = await lockDesk(t), { state } = made.account, win = await window_(t, made), { page, press, says, row, answer } = win;
  const NO = { 'no-big': [() => { state.big = true; }, 'too big to be locked right now'], 'no-wait': [() => { state.big = false; state.wait = 1200; }, 'You can start again to'], 'no-offer': [() => { state.wait = 0; state.offered = false; }, 'not open for your account yet'], 'no-plan': [() => { state.offered = true; state.paid = false; }, 'Cloud backup needs a plan'] };
  for (const [name, [says_, words]] of Object.entries(NO)) {
    says_(); const key = name === 'no-big' ? await toKey(win) : (await press('lock'), await page.locator('.lk-key code').innerText()).trim(); await press('saved'); await page.keyboard.type(key.slice(-4)); await answer('Lock my copy');
    await says(words); await says('Your key was not used, so throw it away.'); assert.equal(await page.locator('.lk-key').count(), 0); assert.equal(made.switcher.job, null); if (name === 'no-big') assert.equal(await page.getByRole('link', { name: 'hello@rexdesk.app' }).getAttribute('href'), 'mailto:hello@rexdesk.app'); await win.snap(name); assert.equal(await page.locator('[data-do=plan]').count(), name === 'no-plan' ? 1 : 0);
    await press('not-now'); await row.getByText('Your chats, tasks and notes are not.').waitFor();
  }
});

test('somebody else stopped the lock: the row says who, and signs that one out', { timeout: 600000 }, async t => {
  const made = await lockDesk(t), { account } = made, stranger = account.signIn('Unknown PC'); account.state.stopped = { id: stranger.id, name: stranger.name, at: account.now }; await made.switcher.place();
  const win = await window_(t, made), { page, row, press, says } = win; await row.getByText(/^The locking was stopped on Unknown PC, (today|yesterday) at \d\d:\d\d\. Not you\?/).waitFor(); assert.equal(await row.getByText('Sign out', { exact: true }).count(), 0, 'only the account above has a button with these words'); assert.equal(await row.locator('.lk-say [data-do=end]').innerText(), 'Sign that computer out'); await press('end'); await says('Unknown PC is signed out.');
  await page.locator('[data-do=end]').waitFor({ state: 'detached' }); await row.getByText(/^The locking was stopped on Unknown PC/).waitFor(); assert.equal(account.sessions.some(one => one.id === stranger.id), false);
});

const SINCE = '2026-12-25T09:00:00.000Z', NOW = new Date().setHours(14, 5, 0, 0), who = { id: 's-9', name: 'Laptop', at: NOW, mine: false }, off = { on: false, offered: true, since: '' }, on = { on: true, offered: true, since: SINCE }, by = { name: 'Laptop' };
// How the row can stand, and the words and buttons that must be there.
const ROWS = {
  'row-off': [{ lock: off }, 'Lock your cloud copy', 1], 'row-on': [{ lock: on }, 'On since December 25, 2026.', 1],
  'row-locking': [{ lock: off, locking: { is: 'locking', percent: 38, maker: true } }, '38%. Go on working.', 0], 'row-stopped': [{ lock: off, locking: { is: 'stopped', percent: 38, why: 'full', maker: true } }, 'Get more space', 2],
  'row-other': [{ lock: off, locking: { is: 'other', by } }, 'Your changes wait here until it is done.', 0], 'row-other-long': [{ lock: off, locking: { is: 'other', by, long: true } }, 'Keep Laptop on and online.', 1],
  'row-faster': [{ lock: off, locking: { is: 'faster', by } }, 'Use the key Laptop made.', 0], 'row-again': [{ lock: on, locking: { is: 'locking', again: true, maker: true } }, 'Making a new cloud copy', 0],
  'row-wait': [{ lock: off, locking: { is: 'stopped', percent: 38, why: 'wait', until: NOW, maker: true } }, 'There were too many tries to lock the copy. It goes on by itself today at 14:05.', 1, 'Locking paused at 38%'],
  'row-who': [{ lock: { ...off, stopped: who } }, 'The locking was stopped on Laptop, today at 14:05. Not you? Sign that computer out.', 2], 'row-who-on': [{ lock: { ...on, stopped: who } }, 'The new cloud copy was stopped on Laptop, today at 14:05.', 2],
  'row-who-here': [{ lock: { ...off, stopped: { ...who, id: '', mine: true } } }, 'The locking was stopped on this computer, today at 14:05.', 1],
  'row-ended': [{ lock: { ...off, stopped: { ...who, id: '', ended: true } } }, 'The locking was stopped on Laptop, today at 14:05, because your plan ended.', 1],
};
const PHONE = {
  'phone-off': [{ lock: { ...off, from: 'Home PC' } }, 'the key is never shown on a phone', 0], 'phone-locking': [{ lock: { ...off, from: 'Home PC' }, locking: { is: 'locking', percent: 38 } }, 'Home PC is at 38%. Go on working, here too.', 0],
  'phone-on': [{ lock: { ...on, from: 'Home PC' } }, 'Manage it on your computer.', 0], 'phone-closed': [{ lock: { ...on, from: 'Home PC' }, locking: { is: 'closed' } }, 'Go on at that computer.', 0],
  'phone-who': [{ lock: { ...off, from: 'Home PC', stopped: { ...who, id: '' } } }, 'The locking was stopped on Laptop, today at 14:05.', 0],
};
test('how it stands is said in one row, and a phone has no button there', { timeout: 600000 }, async t => {
  const made = await lockDesk(t); let win = await window_(t, made);
  for (const [name, [database, words, buttons, title]] of Object.entries(ROWS)) { await win.tell(database); await win.row.getByText(words).first().waitFor(); if (title) assert.equal(await win.row.locator('b').innerText(), title); assert.equal(await win.row.locator('button').count(), buttons, name); await win.row.scrollIntoViewIfNeeded(); await win.snap(name); }
  await win.tell({ lock: off, locking: { is: 'stopped', percent: 38, why: 'away' } }); await win.press('undo'); await win.box.getByText('The key that was saved for it will not work any more.').waitFor();
  win = await window_(t, made, { viewport: { width: 390, height: 844 } }); for (const [name, [database, words]] of Object.entries(PHONE)) { await win.tell(database); await win.row.getByText(words).first().waitFor(); assert.equal(await win.row.locator('button').count(), 0, name); await win.row.scrollIntoViewIfNeeded(); await win.snap(name); }
});

test('no word is cut off on the smallest window, in English, Khmer and Korean', { timeout: 800000 }, async t => {
  const made = await lockDesk(t, { others: [{ name: 'The big computer in the office upstairs', offers: false }] });
  for (const lang of ['en', 'km', 'ko']) {
    const win = await window_(t, made, { lang, viewport: { width: 320, height: 640 } }), { page, press, box } = win;
    for (const [name, [database]] of [...Object.entries(ROWS), ...Object.entries(PHONE)]) { await win.tell(database); await win.row.waitFor(); assert.deepEqual(await win.cut(), [], `${lang} ${name}`); }
    await win.tell(null); await press('lock'); await box.or(page.locator('[data-do=remove]')).first().waitFor(); if (await box.count()) { assert.deepEqual(await win.cut(), [], `${lang} password`); await box.locator('input').fill(PASSPHRASE); await page.keyboard.press('Enter'); }
    await page.locator('[data-do=remove]').waitFor(); await win.snap(`narrow-old-${lang}`); await press('remove'); await box.waitFor(); await win.snap(`narrow-remove-${lang}`); await page.keyboard.press('Escape');
  }
  // The window signed in last is the one that counts, so the test signs in again after each of them.
  const signIn = () => made.post('/api/auth/login', { email: LINA, passphrase: PASSPHRASE });
  await signIn(); await made.lock('password', { passphrase: PASSPHRASE }); assert.deepEqual((await made.lock('remove', { node: made.others[0].store.nodeId })).body, { ok: true });
  for (const lang of ['en', 'km', 'ko']) { const win = await window_(t, made, { lang, viewport: { width: 320, height: 640 } }); await win.press('lock'); await win.box.or(win.page.locator('.lk-key')).first().waitFor(); if (await win.box.count()) { await win.box.locator('input').fill(PASSPHRASE); await win.page.keyboard.press('Enter'); } await win.press('show'); await win.page.locator('[data-do=saved]').waitFor(); await win.snap(`narrow-key-${lang}`); await win.press('saved'); await win.box.waitFor(); assert.deepEqual(await win.box.locator('.confirm-foot .btn').evaluateAll(all => all.filter(one => { const words = document.createRange(); words.selectNodeContents(one); return words.getBoundingClientRect().height > parseFloat(getComputedStyle(one).fontSize) * 2; }).map(one => one.textContent)), [], `${lang}: a button on two lines`); await win.snap(`narrow-check-${lang}`); }
  await signIn(); await made.lock('password', { passphrase: PASSPHRASE }); const { body } = await made.lock('setup'); await made.lock('confirm', { typed: body.key.slice(-4) }); await made.switcher.going; await locked(made);
  for (const lang of ['en', 'km', 'ko']) { const win = await window_(t, made, { lang, viewport: { width: 320, height: 640 } }); await win.press('lock'); await win.page.locator('[data-do=check-key]').waitFor(); await win.snap(`narrow-manage-${lang}`); await win.press('check-key'); await win.box.waitFor(); await win.snap(`narrow-mykey-${lang}`); }
});
