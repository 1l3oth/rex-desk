import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function run(boot = null) {
  const handlers = {}, timers = [], added = [], reloads = { count: 0 };
  const noop = () => {};
  const sandbox = {
    localStorage: { getItem: () => null }, navigator: { language: 'en' }, location: { origin: 'http://rex.test', href: 'http://rex.test/', reload: () => { reloads.count++; } },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop }, fetch: async () => ({ ok: true, json: async () => ({}) }),
    document: { querySelector: selector => (selector === '#root > .boot' ? boot : null), createElement: () => ({}), head: { append: el => added.push(el) }, body: { append: noop } },
    addEventListener: (name, fn) => { handlers[name] = fn; },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, setInterval: () => 0, clearInterval: noop, URL,
  };
  vm.runInNewContext(readFileSync(new URL('../public/boot-watch.js', import.meta.url), 'utf8'), sandbox);
  return { fail: el => handlers.error({ target: el, message: '' }), timers, added, reloads };
}

test('a page script that fails to load is asked for again twice, then reported', () => {
  const { fail, timers, added } = run();
  const retries = () => timers.filter(t => t.ms === 1000 || t.ms === 3000);
  const before = timers.length;
  fail({ tagName: 'SCRIPT', src: 'http://rex.test/chat.js', type: 'module' });
  assert.equal(timers.length, before + 1);
  assert.equal(timers.at(-1).ms, 1000);
  timers.at(-1).fn();
  assert.equal(added[0].src, 'http://rex.test/chat.js?rex-retry=1');
  assert.equal(added[0].type, 'module');
  fail({ tagName: 'SCRIPT', src: added[0].src, type: 'module' });
  assert.equal(timers.at(-1).ms, 3000);
  timers.at(-1).fn();
  assert.equal(added[1].src, 'http://rex.test/chat.js?rex-retry=2');
  const count = timers.length;
  fail({ tagName: 'SCRIPT', src: added[1].src, type: 'module' });
  assert.equal(timers.length, count, 'no third retry');
  assert.ok(retries().length >= 2);
});

test('the could not open screen waits while a script retry is still pending', async () => {
  const part = () => ({ textContent: '', onclick: null });
  const boot = { innerHTML: '', dataset: {}, shown: 0, classes: new Set(), get classList() { return { add: name => boot.classes.add(name) }; }, querySelector: selector => (selector === 'h2' ? (boot.shown ? {} : null) : part()) };
  Object.defineProperty(boot, 'innerHTML', { set(html) { if (html.includes('could not open')) boot.shown++; }, get() { return ''; } });
  const { fail, timers, added } = run(boot);
  const showFailed = timers.find(t => t.ms === 8000);
  fail({ tagName: 'SCRIPT', src: 'http://rex.test/chat.js', type: 'module' });
  showFailed.fn();
  assert.equal(boot.shown, 0, 'not shown while the retry is planned');
  assert.equal(timers.at(-1).ms, 500, 'it looks again shortly');
  timers.find(t => t.ms === 1000).fn();
  timers.at(-2).fn();
  assert.equal(boot.shown, 0, 'not shown while the retried script is loading');
  added[0].onload();
  await timers.at(-1).fn();
  assert.equal(boot.shown, 1, 'shown once the retry has finished and the page still did not start');
  assert.ok(boot.classes.has('boot-msg'));
});

test('a script that fails after the countdown started pauses it, and nothing reloads until the retry has finished', async () => {
  const count = { textContent: '' };
  const boot = { dataset: {}, shown: 0, classes: new Set(), get classList() { return { add: name => boot.classes.add(name) }; }, querySelector: selector => (selector === 'h2' ? (boot.shown ? {} : null) : selector === '.boot-count' ? count : { textContent: '', onclick: null }) };
  Object.defineProperty(boot, 'innerHTML', { set(html) { if (html.includes('could not open')) boot.shown++; }, get() { return ''; } });
  const { fail, timers, added, reloads } = run(boot);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const fire = async ms => { const timer = timers.filter(t => t.ms === ms && !t.done).at(-1); assert.ok(timer, `a ${ms} ms timer is waiting`); timer.done = true; await timer.fn(); await flush(); };
  await fire(8000);
  assert.equal(boot.shown, 1);
  for (let i = 0; i < 3; i++) await fire(1000);
  fail({ tagName: 'SCRIPT', src: 'http://rex.test/chat.js', type: 'module' });
  const retry = timers.at(-1); retry.done = true; assert.equal(retry.ms, 1000);
  await fire(1000);
  assert.match(count.textContent, /again/i, 'the countdown says it is trying again');
  for (let i = 0; i < 40; i++) await fire(500);
  assert.equal(reloads.count, 0, 'no reload while the retry is planned');
  retry.fn();
  for (let i = 0; i < 40; i++) await fire(500);
  assert.equal(reloads.count, 0, 'no reload while the retried script is loading');
  added[0].onload();
  await fire(500);
  for (let i = 0; i < 12 && !reloads.count; i++) await fire(1000);
  assert.equal(reloads.count, 1, 'reloads only after the retry has finished');
});

function watchOpenPage(answer, navigator = { language: 'en' }, clock = { now: 0 }) {
  const intervals = [], covers = [], asked = [], told = [], location = { origin: 'http://rex.test', href: 'http://rex.test/', reloads: 0, reload() { this.reloads++; told.push('reload'); } };
  const noop = () => {};
  const element = () => { const el = { dataset: {}, style: {}, html: '', button: { onclick: null } }; Object.defineProperty(el, 'innerHTML', { set(html) { el.html = html; }, get() { return el.html; } }); el.querySelector = () => el.button; el.setAttribute = noop; el.remove = () => { el.gone = true; }; return el; };
  const sandbox = {
    localStorage: { getItem: () => null }, navigator, location,
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    fetch: async (url, options) => { asked.push(options); const reply = await answer(); if (reply instanceof Error) throw reply; return reply; },
    document: { querySelector: () => null, createElement: () => element(), head: { append: noop }, body: { append: el => covers.push(el) } },
    addEventListener: noop, setTimeout: () => 0, setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: noop, URL,
    Date: { now: () => clock.now }, CustomEvent: class { constructor(type, { detail }) { Object.assign(this, { type, detail }); } }, dispatchEvent: event => { told.push(event.detail.out); event.detail.work.push(new Promise(resolve => { setImmediate(() => { told.push('cleared'); resolve(); }); })); },
  };
  vm.runInNewContext(readFileSync(new URL('../public/boot-watch.js', import.meta.url), 'utf8'), sandbox);
  const watch = intervals.find(item => item.ms === 4000);
  return { pass: ms => { clock.now += ms; }, tick: () => { clock.now += 4000; return watch.fn(); }, covers, location, asked, told, sandbox };
}

test('a phone signed out over the relay shows a signed-out screen with a Sign in button, not "server stopped"', async () => {
  // desk.rexdesk.dev answers a signed-out phone with a redirect that is not followed, so the browser sees it as opaque.
  const page = watchOpenPage(() => ({ ok: false, status: 0, type: 'opaqueredirect' }));
  await page.tick();
  assert.equal(page.asked[0].redirect, 'manual', 'the sign-in redirect is not followed to another site');
  assert.equal(page.covers.length, 1);
  assert.match(page.covers[0].innerHTML, /You are signed out/);
  assert.match(page.covers[0].innerHTML, />Sign in</);
  assert.doesNotMatch(page.covers[0].innerHTML, /server stopped/);
  page.covers[0].button.onclick();
  assert.equal(page.location.href, '/', 'Sign in opens the app again, which the relay sends to its sign-in page');
  await page.tick();
  assert.equal(page.covers.length, 1, 'still one screen on the next check');
});

test('a phone the computer signed out: the page clears what it keeps, then loads the page that says so, at the next check', async () => {
  const page = watchOpenPage(() => ({ ok: false, status: 403, type: 'basic', json: async () => ({ approve: true }) }));
  await page.tick(); assert.deepEqual(page.told, ['refused', 'cleared', 'reload']); assert.equal(page.covers.length, 0);
  const other = watchOpenPage(() => ({ ok: false, status: 403, type: 'basic', json: async () => ({ error: 'no' }) })); await other.tick(); assert.deepEqual(other.told, [], 'another refusal is not a sign-out');
  const away = watchOpenPage(() => ({ ok: false, status: 0, type: 'opaqueredirect' })); await away.tick(); await away.tick(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(away.told, ['signed-out', 'cleared'], 'signed out on our server: cleared once, under the screen that says so');
});

test('a 401 from the relay also reads as signed out', async () => {
  const page = watchOpenPage(() => ({ ok: false, status: 401, type: 'basic' }));
  await page.tick();
  assert.match(page.covers[0].innerHTML, /You are signed out/);
});

test('a stopped server (no connection for 15 seconds) keeps the desk on screen with a small note, and reloads when it is back', async () => {
  let reply = new TypeError('Failed to fetch');
  const page = watchOpenPage(() => reply);
  for (let i = 0; i < 4; i++) await page.tick();
  assert.equal(page.covers.length, 0, '12 seconds without an answer is not a stopped server yet');
  await page.tick();
  assert.match(page.covers[0].className, /reconnecting/, 'a small note, never a cover over the desk');
  assert.match(page.covers[0].innerHTML, /Reconnecting/);
  reply = { ok: true, status: 200, type: 'basic' };
  await page.tick();
  assert.equal(page.location.reloads, 1);
});

// Chrome's engine says TimeoutError, Safari's (the Mac window, iPhones) AbortError.
const frozen = (name = 'TimeoutError') => Object.assign(new Error('signal timed out'), { name });
for (const name of ['TimeoutError', 'AbortError']) test(`a frozen server (${name}) shows the small note only after 15 seconds, and nothing reloads when it answers again`, async () => {
  let reply = frozen(name);
  const page = watchOpenPage(() => reply);
  for (let i = 0; i < 4; i++) await page.tick();
  assert.equal(page.covers.length, 0, 'a busy computer that answers again within 15 seconds is not worth a word');
  for (let i = 0; i < 60; i++) await page.tick();
  assert.equal(page.covers.length, 1, 'one note, however long the freeze');
  assert.match(page.covers[0].innerHTML, /Reconnecting/);
  reply = { ok: true, status: 200, type: 'basic' };
  await page.tick();
  assert.equal(page.covers[0].gone, true, 'the note goes away');
  assert.equal(page.location.reloads, 0, 'unsent text and the place on the page stay');
});

test('each check has a time limit, and a slow check is never asked twice at once', async () => {
  let answer; const limit = { limit: true };
  const page = watchOpenPage(() => new Promise(resolve => { answer = resolve; }));
  page.sandbox.AbortSignal = { timeout: ms => { limit.ms = ms; return limit; } };
  const first = page.tick(); await page.tick(); await page.tick();
  assert.equal(page.asked.length, 1);
  assert.equal(page.asked[0].signal, limit); assert.equal(limit.ms, 5000);
  answer({ ok: true, status: 200, type: 'basic' }); await first;
  void page.tick(); assert.equal(page.asked.length, 2);
});

test('a freeze that ends in a real stop reloads once the server is back', async () => {
  let reply = frozen();
  const page = watchOpenPage(() => reply);
  await page.tick();
  reply = new TypeError('Failed to fetch');
  for (let i = 0; i < 5; i++) await page.tick();
  reply = frozen(); await page.tick();
  assert.equal(page.covers.length, 1);
  reply = { ok: true, status: 200, type: 'basic' }; await page.tick();
  assert.equal(page.location.reloads, 1);
});

test('the network is back but the desk does not answer: the note replaces "No connection"', async () => {
  const navigator = { language: 'en', onLine: false };
  let reply = new TypeError('Failed to fetch');
  const page = watchOpenPage(() => reply, navigator);
  await page.tick(); assert.match(page.covers[0].innerHTML, /No connection/);
  navigator.onLine = true; reply = frozen(); await page.tick();
  assert.equal(page.covers[0].gone, true); assert.match(page.covers[1].innerHTML, /Reconnecting/);
});

test('the silence counts from the moment the question went out, and freezes with an answer between them never add up', async () => {
  let reply = frozen(), slow = 0; const page = watchOpenPage(() => { page.pass(slow); return reply; });
  slow = 5000; await page.tick(); assert.equal(page.covers.length, 0); await page.tick(); assert.equal(page.covers.length, 0, '14 s');
  reply = { ok: true, status: 200, type: 'basic' }; slow = 0; await page.tick();
  reply = frozen(); slow = 5000; await page.tick(); await page.tick(); assert.equal(page.covers.length, 0, 'a new freeze starts anew');
  await page.tick(); assert.equal(page.covers.length, 1);
});

test('while the relay says the computer is off, or the tab belongs to another one, the small note is not shown beside it', async () => {
  let there = null; const page = watchOpenPage(() => ({ ok: false, status: 503, type: 'basic' })); page.sandbox.document.querySelector = selector => (selector === '[data-rd]' ? there : null);
  for (let i = 0; i < 6; i++) await page.tick(); assert.equal(page.covers.length, 1);
  there = {}; await page.tick(); assert.equal(page.covers[0].gone, true); assert.equal(page.covers.length, 1);
});

test('a relay drop of a few seconds (503 desk offline, then a failed fetch) never shows "server stopped"', async () => {
  const replies = [{ ok: false, status: 503, type: 'basic' }, new TypeError('Load failed'), { ok: false, status: 503, type: 'basic' }, { ok: true, status: 200, type: 'basic' }];
  const page = watchOpenPage(() => replies.shift() ?? { ok: true, status: 200, type: 'basic' });
  for (let i = 0; i < 4; i++) await page.tick();
  assert.equal(page.covers.length, 0);
  assert.equal(page.location.reloads, 0, 'nothing was covered, so nothing reloads');
  for (let i = 0; i < 3; i++) await page.tick();
  assert.equal(page.covers.length, 0, 'a second short drop later starts its count again');
});

test('checks while the phone is asleep or in the background do not count toward "server stopped"', async () => {
  let reply = new TypeError('Load failed');
  const page = watchOpenPage(() => reply);
  page.sandbox.document.hidden = true;
  for (let i = 0; i < 10; i++) await page.tick();
  page.sandbox.document.hidden = false;
  await page.tick(); await page.tick();
  assert.equal(page.covers.length, 0, 'the first failed checks after waking up are not a stopped server');
  reply = { ok: true, status: 200, type: 'basic' };
  await page.tick();
  assert.equal(page.covers.length, 0);
});

test('a device that lost its network says so at once, not "server stopped", and reloads when the desk answers again', async () => {
  const navigator = { language: 'en', onLine: false };
  let reply = new TypeError('Failed to fetch');
  const page = watchOpenPage(() => reply, navigator);
  await page.tick();
  assert.match(page.covers[0].innerHTML, /No connection/);
  assert.doesNotMatch(page.covers[0].innerHTML, /server stopped/);
  navigator.onLine = true; reply = { ok: true, status: 200, type: 'basic' };
  await page.tick();
  assert.equal(page.location.reloads, 1);
});

test('the start screen shows what the server is doing, keeps watching while the page swaps its start screen, and stops once ready (L701)', async () => {
  const intervals = [], cleared = [], label = { textContent: 'Opening Rex Desk…' };
  let shown = true, reply = { stage: 'Making your database smaller and faster: 40%', ready: false };
  const noop = () => {};
  const sandbox = {
    localStorage: { getItem: () => null }, navigator: { language: 'en' }, location: { origin: 'http://rex.test', href: 'http://rex.test/', reload: noop },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    fetch: async url => ({ ok: true, json: async () => (String(url).includes('/api/boot') ? reply : {}) }),
    document: { querySelector: selector => (selector === '#root > .boot:not(.boot-failed) span' && shown ? label : null), createElement: () => ({}), head: { append: noop }, body: { append: noop } },
    addEventListener: noop, setTimeout: () => 0, setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: id => cleared.push(id), URL,
  };
  vm.runInNewContext(readFileSync(new URL('../public/boot-watch.js', import.meta.url), 'utf8'), sandbox);
  const index = intervals.findIndex(item => item.ms === 800), stage = intervals[index];
  shown = false; await stage.fn();
  assert.equal(cleared.includes(index + 1), false, 'a moment without the start screen does not end the watch');
  shown = true; await stage.fn();
  assert.equal(label.textContent, 'Making your database smaller and faster: 40%…');
  reply = { stage: '', ready: true }; await stage.fn();
  assert.ok(cleared.includes(index + 1), 'the watch ends once the desk is ready');
});

test('a desk that is still opening (a long one-time compact) never shows "could not open"; the page gets its usual time once ready (L701)', async () => {
  const intervals = [], timers = [], noop = () => {};
  const boot = { dataset: {}, classes: new Set(), get classList() { return { add: name => boot.classes.add(name) }; }, querySelector: () => null };
  let reply = { stage: 'Making your database smaller and faster: 10%', ready: false };
  const sandbox = {
    localStorage: { getItem: () => null }, navigator: { language: 'en' }, location: { origin: 'http://rex.test', href: 'http://rex.test/', reload: noop },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    fetch: async () => ({ ok: true, json: async () => reply }),
    document: { querySelector: selector => (selector === '#root > .boot' ? boot : null), createElement: () => ({}), head: { append: noop }, body: { append: noop } },
    addEventListener: noop, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: noop, URL,
  };
  vm.runInNewContext(readFileSync(new URL('../public/boot-watch.js', import.meta.url), 'utf8'), sandbox);
  const stage = intervals.find(item => item.ms === 800);
  await stage.fn();
  timers.find(item => item.ms === 8000).fn();
  assert.equal(boot.classes.has('boot-msg'), false, 'not called broken while the server says it is opening');
  assert.ok(timers.some(item => item.ms === 1000), 'it looks again in a second');
  reply = { stage: '', ready: true }; await stage.fn();
  timers.filter(item => item.ms === 1000).at(-1).fn();
  assert.equal(boot.classes.has('boot-msg'), false, 'just after ready the page still has time to start');
});

test('when no answer was seen by the 8 s check (page files still loading on a slow disk), it asks the server before calling the page broken (L701)', async () => {
  const timers = [], noop = () => {};
  const boot = { dataset: {}, classes: new Set(), get classList() { return { add: name => boot.classes.add(name) }; }, querySelector: () => null };
  const sandbox = {
    localStorage: { getItem: () => null }, navigator: { language: 'en' }, location: { origin: 'http://rex.test', href: 'http://rex.test/', reload: noop },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    fetch: async () => ({ ok: true, json: async () => ({ stage: 'Opening your desk', ready: false }) }),
    document: { querySelector: selector => (selector === '#root > .boot' ? boot : null), createElement: () => ({}), head: { append: noop }, body: { append: noop } },
    addEventListener: noop, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, setInterval: () => 0, clearInterval: noop, URL,
  };
  vm.runInNewContext(readFileSync(new URL('../public/boot-watch.js', import.meta.url), 'utf8'), sandbox);
  await timers.find(item => item.ms === 8000).fn();
  assert.equal(boot.classes.has('boot-msg'), false);
  assert.equal(timers.at(-1).ms, 1000, 'it looks again in a second');
});

test('presence keeps one report in flight, so reports waiting for an opening desk cannot fill the browser connections (L701)', async () => {
  const calls = [], handlers = {}, intervals = [];
  let finish = [];
  const sandbox = {
    document: { visibilityState: 'visible', hasFocus: () => true },
    window: { addEventListener: (name, fn) => { handlers[name] = fn; } },
    fetch: (url, options) => { calls.push(JSON.parse(options.body)); return new Promise(done => finish.push(done)); },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return 1; },
  };
  sandbox.window.rexView = '';
  vm.runInNewContext(readFileSync(new URL('../public/presence.js', import.meta.url), 'utf8'), sandbox);
  assert.equal(calls.length, 1);
  intervals[0].fn(); intervals[0].fn(); intervals[0].fn();
  assert.equal(calls.length, 1, 'no new report while one waits');
  finish.shift()(); await new Promise(done => setTimeout(done, 0));
  assert.equal(calls.length, 2, 'the waiting report goes once the first is answered, once');
  handlers.pagehide({ type: 'pagehide' });
  assert.equal(calls.length, 3, 'leaving the page reports at once, even with one waiting');
  assert.deepEqual(calls.map(call => call.seen), [true, true, false], 'a page that is left is not seen any more');
});

test('presence says whether the page is seen: beside another window yes, minimized or behind others no, and at once when it is back', async () => {
  const calls = [], handlers = {}, sandbox = { document: { visibilityState: 'visible', hasFocus: () => false }, window: { rexView: '', addEventListener: (name, fn) => { handlers[name] = fn; } }, setInterval: () => 1,
    fetch: async (_url, options) => { const { focused, seen } = JSON.parse(options.body); calls.push([focused, seen]); } }, next = () => new Promise(done => setTimeout(done, 5));
  vm.runInNewContext(readFileSync(new URL('../public/presence.js', import.meta.url), 'utf8'), sandbox); await next();
  sandbox.window.__rexOutOfSight = true; handlers['rex-sight']({ type: 'rex-sight' }); await next();
  sandbox.window.__rexOutOfSight = false; handlers['rex-sight']({ type: 'rex-sight' }); await next();
  sandbox.document.visibilityState = 'hidden'; handlers.visibilitychange({ type: 'visibilitychange' }); await next();
  assert.deepEqual(calls, [[false, true], [false, false], [false, true], [false, false]]);
});
