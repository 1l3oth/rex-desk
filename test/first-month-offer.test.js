import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { createApp } from '../src/server.js';
import { DEVICES, needsPage, quietRunner, testFolder } from './test-desk.js';
import { webkitTurn } from './webkit-turn.js';

const API = 'https://accounts.test', reply = (status, data) => ({ status, ok: status < 300, json: async () => data });
const NEXT = '2027-01-24T09:00:00.000Z';

// A stand-in account service: one signed-in person on Free, whose claims end the way the test says.
function accounts() {
  const service = { calls: [], offer: { state: 'open', last: null, code: 'FULLPOWER', first: 1, month: 4.89, off: 3.89, nextBill: NEXT, closed: false }, paid: null, refuse: null };
  service.fetcher = async (url, options = {}) => {
    if (service.gate?.()) throw new TypeError('fetch failed');
    const route = `${options.method || 'GET'} ${String(url).replace(API, '')}`; service.calls.push({ route, body: options.body ? JSON.parse(options.body) : null });
    if (route === 'GET /v1/me') return reply(200, { user: { email: 'demo@example.com' }, plan: service.paid ? 'plus' : 'free', space: service.paid || { paid: false, packs: 0, offer: { full: { month: 6.99, year: 69 }, launch: { month: 4.89, year: 48 }, codePct: 15 } }, offer: service.offer });
    if (route === 'POST /v1/billing/offer') { if (service.refuse) return reply(service.refuse.status, { error: service.refuse }); service.at = new Date().toISOString(); return reply(200, { url: `${API}/pay`, at: service.at }); }
    if (route === 'POST /v1/billing/offer/close') { service.offer = { ...service.offer, closed: true }; return reply(200, {}); }
    if (route === 'GET /v1/billing/details') return reply(200, { card: null, invoices: [] });
    return reply(404, { error: { message: 'not in the stand-in' } });
  };
  service.pay = () => { service.offer = { state: 'paid', paid: 1, paidAt: new Date().toISOString() }; service.paid = { paid: true, status: 'active', interval: 'month', amount: 4.89, nextAmount: 4.89, renews: new Date(Date.now() + 31 * 86400000).toISOString(), endsAtPeriodEnd: false, packs: 0, files: { used: 0, limit: 1024 ** 3 } }; };
  service.end = (reason, state = 'refused') => { service.offer = { ...service.offer, last: { state, reason, at: service.at } }; };
  service.count = route => service.calls.filter(call => call.route === route).length;
  return service;
}

async function desk(label) {
  const service = accounts(), { dir, remove } = testFolder(label);
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner, accountApi: API, accountFetcher: service.fetcher });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  app.store.cloud.account.save({ token: 'session-1', expiresAt: new Date(Date.now() + 86400000).toISOString(), user: { id: 'u1', email: 'demo@example.com', name: 'Demo' } }, { url: '', expiresAt: '' });
  return { app, service, base: `http://127.0.0.1:${app.server.address().port}`, close: async () => { await app.close?.(); remove(); } };
}
async function open(where, device = DEVICES[0].device, engine = chromium, hash = '#/settings?tab=plan') {
  const browser = await engine.launch(), context = await browser.newContext({ ...device, serviceWorkers: 'block' });
  await context.route(`${API}/**`, route => route.fulfill({ contentType: 'text/html', body: 'pay here' }));
  await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); });
  const page = await context.newPage(); await page.goto(`${where.base}/${hash}`);
  return { page, close: () => browser.close() };
}
const post = (where, target, data = {}) => fetch(`${where.base}/api${target}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify(data) }).then(async answer => ({ status: answer.status, body: await answer.json() }));
const offerNow = where => fetch(`${where.base}/api/billing`, { headers: { 'x-rex-desk': '1' } }).then(answer => answer.json());

test('the desk passes the offer on, starts a claim in the language of the page, and closes the card for the account', async () => {
  const where = await desk('offer-api');
  try {
    assert.deepEqual((await offerNow(where)).offer, where.service.offer);
    const made = await post(where, '/billing/offer', { lang: 'km' });
    assert.equal(made.body.url, `${API}/pay`);
    assert.deepEqual(where.service.calls.find(call => call.route === 'POST /v1/billing/offer').body, { lang: 'km' });
    where.service.end('card');
    const until = Date.now() + 15000; let last = null;
    while (!last && Date.now() < until) { await new Promise(resolve => setTimeout(resolve, 200)); last = (await offerNow(where)).offer.last; }
    assert.equal(last?.reason, 'card', 'a claim that ended is seen without waiting for the kept answer to run out');
    await post(where, '/billing/offer/close');
    assert.equal((await offerNow(where)).offer.closed, true);
    where.service.refuse = { status: 409, code: 'offer_used', message: 'The first month offer works one time per person. Nothing was charged.' };
    const no = await post(where, '/billing/offer', { lang: 'en' });
    assert.ok(no.status >= 400); assert.match(no.body.error, /one time per person/);
  } finally { await where.close(); }
});

for (const { name, device } of DEVICES) test(`the claim window on a ${name}: what you get, $1 today, the day and the price after it, then the page after paying`, { skip: needsPage, timeout: 120000 }, async () => {
  const where = await desk(`offer-${name}`), phone = name === 'phone', release = phone ? await webkitTurn() : () => {};
  let seen;
  try {
    seen = await open(where, device, phone ? webkit : chromium); const { page } = seen;
    await page.getByRole('button', { name: 'Unlock full power for $1' }).click({ timeout: 30000 });
    const box = page.getByRole('dialog', { name: 'Use Rex Desk like its creator.' }); await box.waitFor();
    const text = (await box.innerText()).replace(/\s+/g, ' ');
    for (const words of ['Full power: your phone, all your computers, one team. First month $1.', 'Rex Desk Plus, 1 month $4.89', 'Code FULLPOWER added −$3.89', 'Pay today $1', 'From 24 January 2027 $4.89 a month', "Cancel any time. We remind you before the first $4.89. One time per person. You pay on Stripe's page."]) assert.ok(text.includes(words), `${words} in ${text}`);
    assert.equal(await box.evaluate(node => node.scrollWidth > node.clientWidth), false, 'nothing is cut at the side');
    const go = box.getByRole('button', { name: 'Unlock full power for $1' }); await go.scrollIntoViewIfNeeded();
    assert.ok((await go.boundingBox()).height >= 44);
    await go.click();
    await box.getByText('Waiting for your payment').waitFor();
    assert.equal(await box.getByRole('link', { name: 'Open the payment page again' }).getAttribute('href'), `${API}/pay`);
    assert.equal(where.service.count('POST /v1/billing/offer'), 1);
    where.service.pay();
    await page.getByText('Full power is on').waitFor({ timeout: 45000 });
    assert.equal(await box.count(), 0, 'the window closes by itself');
    const plan = (await page.locator('.settings-pop').innerText()).replace(/\s+/g, ' ');
    const day = new Date(where.service.paid.renews), long = day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    for (const words of ['Next step: open your desk on your phone.', 'Paid today $1', `Next bill, ${long} $4.89`, 'and you pay nothing more.', 'New payments show up here after a few minutes.']) assert.ok(plan.includes(words), `${words} in ${plan}`);
    await page.getByRole('button', { name: 'Connect my phone' }).click();
    await page.locator('[data-feature="devices"]').waitFor();
  } finally { await seen?.close(); release(); await where.close(); }
});

test('a refused claim says why and that nothing was charged; full and used show no $1 to pay', { skip: needsPage, timeout: 120000 }, async () => {
  const where = await desk('offer-no'); let seen;
  try {
    seen = await open(where); const { page } = seen, box = page.getByRole('dialog', { name: 'Use Rex Desk like its creator.' });
    await page.getByRole('button', { name: 'Unlock full power for $1' }).click({ timeout: 30000 });
    await box.getByRole('button', { name: 'Unlock full power for $1' }).click();
    await box.getByText('Waiting for your payment').waitFor(); where.service.end('card');
    await box.getByText('This card already had its $1 month').waitFor({ timeout: 45000 });
    assert.match(await box.innerText(), /Nothing was charged\.\s+You can get Plus for \$4\.89 a month\./);
    assert.ok(await box.getByRole('button', { name: 'Get Plus for $4.89 a month' }).isVisible());
    assert.doesNotMatch(await box.innerText(), /FULLPOWER|Pay today|First month|Unlock/, 'a card that had its month: no first month price anywhere');
    const again = box.getByRole('button', { name: 'Try another card' }); await again.click(); await box.getByText('Pay today').waitFor(); await box.getByText('Waiting for your payment').waitFor();
    where.service.end('card'); await again.waitFor({ timeout: 45000 });
    where.service.offer = { ...where.service.offer, state: 'full', last: null }; where.service.refuse = { status: 503, code: 'full', message: 'Rex Desk Plus is full right now. Nothing was charged. Try again tomorrow.' };
    await again.click();
    await box.getByText('Rex Desk Plus is full right now').waitFor();
    assert.equal(await box.getByRole('button', { name: /Unlock/ }).count(), 0, 'no way to pay while it is full');
    assert.equal(await box.getByText('Pay today').count(), 0);
    const asked = where.service.count('GET /v1/me'); await box.getByRole('button', { name: 'Try again' }).click();
    await box.getByText('Still full.').waitFor(); assert.ok(where.service.count('GET /v1/me') > asked, 'asked now, not an answer from a moment ago');
  } finally { await seen?.close(); await where.close(); }
});

// Every way the offer can go wrong while its window is open: what happened, that nothing was charged, and a button for what comes next.
test('nothing leaves the person stuck: switched off, full, no answer, bank says no, card used, card being checked', { skip: needsPage, timeout: 180000 }, async () => {
  const where = await desk('offer-stuck'); let seen;
  try {
    seen = await open(where); const { page } = seen, box = page.getByRole('dialog', { name: 'Use Rex Desk like its creator.' }), pay = box.locator('.ofr-pay'), { service } = where, fresh = service.offer;
    const button = name => box.getByRole('button', { name }), go = button('Unlock full power for $1'), normal = button('Get Plus for $4.89 a month');
    await page.getByRole('button', { name: 'Unlock full power for $1' }).click({ timeout: 30000 });
    const refuse = (status, code) => { service.refuse = { status, code, message: 'words of the service' }; };
    refuse(502, 'stripe_error'); await go.click(); await box.getByText('That did not work').waitFor();
    assert.match(await pay.innerText(), /Nothing was charged\.\s+Try again in a minute\./); assert.doesNotMatch(await pay.innerText(), /words of the service/);
    service.refuse = null; await go.click(); await box.getByText('Waiting for your payment').waitFor();
    service.offer = { ...fresh, last: { state: 'charging', reason: '', at: service.at } };
    await box.getByText('Your card is being checked.').waitFor({ timeout: 45000 }); assert.doesNotMatch(await pay.innerText(), /Nothing was charged|Finish paying/);
    assert.equal(await go.count(), 0);
    service.end('card_refused', 'failed'); await box.getByText('Your bank did not accept the card').waitFor({ timeout: 60000 });
    assert.deepEqual([await go.count(), await normal.count()], [1, 0], 'another card, still for $1');
    service.offer = { ...fresh, state: 'full', last: null }; refuse(503, 'full'); await go.click(); await box.getByText('Rex Desk Plus is full right now').waitFor();
    service.refuse = null; service.offer = fresh; await post(where, '/billing/offer/close'); service.offer = fresh; await button('Try again').click(); await go.waitFor();
    service.offer = { state: 'off' }; refuse(409, 'offer_off'); await go.click(); await box.getByText('The $1 month has ended').waitFor();
    assert.match(await pay.innerText(), /Nothing was charged\.\s+You can get Plus for \$4\.89 a month\./); assert.equal(await box.getByText('Pay today').count(), 0);
    await normal.click(); await page.getByRole('button', { name: 'Get Rex Desk Plus' }).waitFor();
  } finally { await seen?.close(); await where.close(); }
});

test('Plus paid a moment ago on another page: the window says it is on, and has no $1 to pay', { skip: needsPage, timeout: 90000 }, async () => {
  const where = await desk('offer-just-paid'); let seen;
  try {
    seen = await open(where); const { page } = seen, box = page.getByRole('dialog', { name: 'Use Rex Desk like its creator.' }), go = box.getByRole('button', { name: 'Unlock full power for $1' });
    await page.getByRole('button', { name: 'Unlock full power for $1' }).click({ timeout: 30000 });
    where.service.offer = { ...where.service.offer, last: { state: 'failed', reason: 'twice', at: new Date().toISOString() } };
    where.service.refuse = { status: 409, code: 'try_again', message: 'Another payment is being checked.' };
    await go.click(); await box.locator('.ofr-said').waitFor();
    assert.match(await box.locator('.ofr-said').innerText(), /You already have it\s+Rex Desk Plus is on for this account\.\s+Nothing more was charged\./); assert.equal(await go.count(), 0);
  } finally { await seen?.close(); await where.close(); }
});

test('the plan page says when the account service is out of reach, and asks again', { skip: needsPage, timeout: 90000 }, async () => {
  const where = await desk('offer-away'); let away = true, seen; where.service.gate = () => away;
  try {
    seen = await open(where); const { page } = seen;
    await page.getByText('Rex Desk could not connect. Check the internet and try again.').waitFor({ timeout: 40000 }); assert.equal(await page.getByText('Kept on this computer only.').count(), 0);
    away = false; await page.locator('.settings-pop').getByRole('button', { name: 'Try again' }).click(); await page.getByRole('button', { name: 'Get Rex Desk Plus' }).waitFor();
  } finally { await seen?.close(); await where.close(); }
});

for (const [lang, words] of [['km', 'ចាប់ពីថ្ងៃទី 24 មករា 2027'], ['ko', '2027년 1월 24일부터']]) test(`the date in the claim window is written in ${lang}`, { skip: needsPage, timeout: 90000 }, async () => {
  const where = await desk(`offer-${lang}`); let seen;
  try {
    seen = await open(where, DEVICES[0].device, chromium, `?lang=${lang}#/devices`); const { page } = seen;
    await page.locator('.dv-buy').click({ timeout: 30000 });
    assert.ok((await page.locator('.ofr-pay').innerText()).includes(words));
  } finally { await seen?.close(); await where.close(); }
});

for (const [timezoneId, lang, words] of [['Asia/Seoul', 'en', '23 January 2027'], ['Asia/Phnom_Penh', 'km', '23 មករា 2027'], ['America/Los_Angeles', 'en', '23 January 2027']]) test(`the day of the bill is the one Stripe names, in ${timezoneId}, and an answer without the prices changes nothing in the window`, { skip: needsPage, timeout: 120000 }, async () => {
  const where = await desk(`offer-day-${lang}`), at = '2027-01-23T22:00:00.000Z'; where.service.offer.nextBill = at; let seen;
  if (timezoneId.startsWith('America')) where.service.offer.nextBill = '2027-01-23T03:00:00.000Z';
  try {
    seen = await open(where, { ...DEVICES[0].device, timezoneId }, chromium, `?lang=${lang}#/devices`); const { page } = seen, box = page.locator('.ofr');
    await page.locator('.dv-buy').click({ timeout: 30000 });
    assert.ok((await page.locator('.ofr-pay').innerText()).includes(words), await page.locator('.ofr-pay').innerText());
    await box.locator('.ofr-go').click(); await box.locator('.ofr-wait').waitFor();
    const offer = where.service.offer, asked = where.service.count('GET /v1/me'); where.service.offer = null;
    for (let i = 0; i < 150 && where.service.count('GET /v1/me') < asked + 2; i++) await page.waitForTimeout(200);
    await page.waitForTimeout(500); assert.equal(await box.locator('.ofr-wait').count(), 1, 'still waiting for the payment');
    const renews = offer.nextBill; where.service.pay(); where.service.paid.renews = renews; where.service.offer.paidAt = new Date(Date.parse(renews) - 31 * 86400000).toISOString();
    await page.locator('.ofr-bill').waitFor({ timeout: 45000 }); assert.ok((await page.locator('.ofr-plan').innerText()).includes(words));
  } finally { await seen?.close(); await where.close(); }
});

// The lines of a text that hold one word alone, for every text of more than one line on the parts given.
const lonely = (page, parts) => page.evaluate(selector => {
  const blocks = new Map(), words = new Intl.Segmenter(document.documentElement.lang || 'en', { granularity: 'word' });
  for (const root of document.querySelectorAll(selector)) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      let block = node.parentElement; while (/^inline$|contents/.test(getComputedStyle(block).display)) block = block.parentElement;
      for (const { index, segment, isWordLike } of words.segment(node.data)) {
        const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + segment.length); const box = range.getBoundingClientRect();
        if (!isWordLike || !box.width) continue;
        if (!blocks.has(block)) blocks.set(block, []); const lines = blocks.get(block), line = lines.find(each => Math.abs(each.y - box.bottom) < 8);
        if (line) line.words.push(segment); else lines.push({ y: box.bottom, words: [segment] });
      }
    }
  }
  return [...blocks.values()].filter(lines => lines.length > 1).flatMap(lines => lines.filter(line => line.words.length === 1).map(line => `${line.words[0]} (in: ${lines.map(each => each.words.join(' ')).join(' / ')})`));
}, parts);
for (const lang of ['en', 'km', 'ko']) test(`on a small phone the claim window scrolls to its last line and its button can be pressed, in ${lang}`, { skip: needsPage, timeout: 150000 }, async () => {
  const where = await desk(`offer-small-${lang}`), release = await webkitTurn(); let seen;
  try {
    seen = await open(where, DEVICES.find(each => each.name === 'phone').device, webkit, `?lang=${lang}#/devices`); const { page } = seen, box = page.locator('.ofr');
    const reach = async name => { for (const size of [{ width: 390, height: 664 }, { width: 360, height: 640 }]) {
      await page.setViewportSize(size); await page.waitForTimeout(200); await box.evaluate(node => { node.scrollTop = node.scrollHeight; }); await page.waitForTimeout(100);
      const at = await box.evaluate(node => { const pay = node.querySelector('.ofr-pay').getBoundingClientRect(), frame = node.getBoundingClientRect(), button = [...node.querySelectorAll('.ofr-pay .ctl')].at(-1), b = button.getBoundingClientRect(), hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { end: pay.bottom <= Math.min(frame.bottom, innerHeight), start: frame.top >= 0, wide: node.scrollWidth <= node.clientWidth, button: button.contains(hit) }; });
      assert.deepEqual(at, { end: true, start: true, wide: true, button: true }, `${name} at ${size.width}x${size.height}`);
      await box.evaluate(node => { node.scrollTop = 0; }); assert.ok(await box.locator('header .ctl').isVisible());
    } };
    await page.locator('.dv-buy').click({ timeout: 30000 }); await page.locator('.ofr-go').waitFor(); await reach('the claim window');
    await page.locator('.ofr-go').click(); await page.locator('.ofr-wait').waitFor(); await reach('waiting');
  } finally { await seen?.close(); release(); await where.close(); }
});

for (const lang of ['en', 'km', 'ko']) test(`on a phone no line of the offer holds one word alone, in ${lang}`, { skip: needsPage, timeout: 150000 }, async () => {
  const where = await desk(`offer-lines-${lang}`), release = await webkitTurn(); let seen;
  const look = async (page, parts, name) => { for (const width of [360, 375, 390, 430]) { await page.setViewportSize({ width, height: 844 }); await page.waitForTimeout(150); assert.deepEqual(await lonely(page, parts), [], `${name} at ${width}`); } };
  try {
    seen = await open(where, DEVICES.find(each => each.name === 'phone').device, webkit, `?lang=${lang}#/devices`); const { page } = seen;
    await page.locator('.dv-buy').waitFor({ timeout: 30000 }); await page.evaluate(() => document.fonts.ready);
    await look(page, '[data-feature="devices"]', 'Devices');
    await page.locator('.dv-buy').click(); await page.locator('.ofr-go').waitFor(); await look(page, '.ofr', 'the claim window');
    await page.locator('.ofr-go').click(); await page.locator('.ofr-wait').waitFor(); await look(page, '.ofr', 'waiting');
    where.service.end('card'); await page.locator('.ofr-said').waitFor({ timeout: 45000 }); await look(page, '.ofr', 'card used');
    await page.setViewportSize({ width: 375, height: 844 });
    assert.deepEqual(await page.locator('.ofr-said span').evaluateAll(lines => lines.map(line => { const range = document.createRange(); range.selectNodeContents(line); return new Set([...range.getClientRects()].map(box => Math.round(box.bottom / 8))).size; })), [1, 1], 'each sentence on its own line');
    await page.locator('.ofr-pay .ctl:not(.main)').click(); await page.locator('.ofr-wait').waitFor(); where.service.pay();
    await page.locator('.ofr-bill').waitFor({ timeout: 45000 }); await look(page, '.settings-pop :is(.pl-done, .pl-card, .st-cloud-account)', 'after paying');
  } finally { await seen?.close(); release(); await where.close(); }
});

test('someone who may not claim it sees the normal price and no offer', { skip: needsPage, timeout: 90000 }, async () => {
  const where = await desk('offer-used'); where.service.offer = { ...where.service.offer, state: 'used' }; let seen;
  try {
    seen = await open(where); const { page } = seen;
    await page.getByRole('button', { name: 'Get Rex Desk Plus' }).waitFor({ timeout: 30000 });
    assert.match(await page.locator('.settings-pop').innerText(), /\$4\.89/);
    assert.equal(await page.getByRole('button', { name: /Unlock full power/ }).count(), 0);
  } finally { await seen?.close(); await where.close(); }
});

const HOUR = 3600000;
function waited(app, { hours, kind = 'approval', by = '' }) {
  const answeredAt = Date.now() - HOUR, base = { title: 'Push the new version?', request: {}, resumeState: 'finished', updatedAt: new Date().toISOString() };
  if (!app.store.get('run', 'main-run')) app.store.put('run', 'main-run', { id: 'main-run', role: 'coordinator', main: true, state: 'finished', provider: 'claude', createdAt: new Date(answeredAt - 9 * HOUR).toISOString(), updatedAt: new Date(answeredAt).toISOString() });
  const id = `ask-${hours}-${kind}-${by}`;
  app.store.put('interaction', id, { ...base, id, runId: 'main-run', kind, state: 'answered', answer: { action: 'accept' }, createdAt: new Date(answeredAt - hours * HOUR).toISOString(), answeredAt: new Date(answeredAt).toISOString(), ...(by ? { answeredBy: by } : {}) });
}

test('the card in the side list names the agent that really waited; its X closes it for good, on every computer', { skip: needsPage, timeout: 120000 }, async () => {
  const where = await desk('offer-card'); let seen;
  waited(where.app, { hours: 3 }); waited(where.app, { hours: 8, by: 'babysit' });
  try {
    seen = await open(where, DEVICES[0].device, chromium, '#/chat'); const { page } = seen, card = page.locator('.ofr-card');
    await card.waitFor({ timeout: 30000 });
    assert.equal((await card.innerText()).replace(/\s+/g, ' ').trim(), 'Rex Agent waited 3 hours for your OK. Next time, say yes from your phone. First month $1. Show me how');
    const place = await card.boundingBox(), tools = await page.locator('.rail-tools').boundingBox(), list = await page.locator('.rail-scroll').boundingBox();
    assert.ok(place.y >= list.y + list.height && place.y + place.height <= tools.y + 1, 'in its own place between the list and the buttons, over nothing');
    await card.getByRole('button', { name: 'Close' }).click(); await card.waitFor({ state: 'detached' });
    for (let i = 0; i < 40 && !where.service.offer.closed; i++) await page.waitForTimeout(50);
    assert.equal(where.service.count('POST /v1/billing/offer/close'), 1);
    await page.reload(); await page.locator('.rail-tools').waitFor(); await page.waitForTimeout(1500);
    assert.equal(await card.count(), 0);
  } finally { await seen?.close(); await where.close(); }
});

test('without a wait the card is the plain one, and Show me how opens the claim window once', { skip: needsPage, timeout: 120000 }, async () => {
  const where = await desk('offer-plain'); let seen;
  try {
    seen = await open(where, DEVICES[0].device, chromium, '#/chat'); const { page } = seen, card = page.locator('.ofr-card');
    await card.waitFor({ timeout: 30000 });
    assert.equal((await card.innerText()).replace(/\s+/g, ' ').trim(), 'Use Rex Desk at full power. First month $1. Show me how');
    await card.getByRole('button', { name: 'Show me how' }).click();
    await page.getByRole('dialog', { name: 'Use Rex Desk like its creator.' }).waitFor();
    assert.equal(await card.count(), 0);
  } finally { await seen?.close(); await where.close(); }
});

test('Devices: the $1 button stands in place of the switch, the normal price for who may not claim it, the switch again on Plus', { skip: needsPage, timeout: 120000 }, async () => {
  const where = await desk('offer-devices'); let seen;
  try {
    seen = await open(where, DEVICES[0].device, chromium, '#/devices'); const { page } = seen, row = page.locator('.dv-relay .dv-row').first(), reload = async () => { await page.reload(); await row.waitFor(); };
    await row.getByRole('button', { name: 'Unlock full power for $1' }).waitFor({ timeout: 30000 });
    assert.match(await page.locator('.dv-relay').innerText(), /Your whole team, in your pocket\.[\s\S]*Press "Unlock full power for \$1" above\./);
    assert.equal(await row.locator('input').count(), 0);
    where.service.offer = { ...where.service.offer, state: 'used' }; await post(where, '/billing/offer/close'); where.service.offer.state = 'used'; await reload();
    assert.match(await page.locator('.dv-guide').innerText(), /Press "Get Plus for \$4\.89 a month" above\./);
    await row.getByRole('button', { name: 'Get Plus for $4.89 a month' }).click();
    await page.getByRole('button', { name: 'Get Rex Desk Plus' }).waitFor();
    where.service.offer = { ...where.service.offer, state: 'full' }; await post(where, '/billing/offer/close'); where.service.offer.state = 'full'; await page.goto('about:blank'); await page.goto(`${where.base}/#/devices`);
    await row.getByText('Rex Desk Plus is full right now').waitFor(); assert.equal(await row.getByRole('button', { name: /\$/ }).count(), 0);
    assert.match(await page.locator('.dv-guide').innerText(), /Rex Desk Plus is full right now\. Try again tomorrow\./); assert.doesNotMatch(await page.locator('.dv-guide').innerText(), /Press "|Get Rex Desk Plus/);
    await row.getByRole('button', { name: 'Try again' }).click(); await row.getByText('Still full. Try again tomorrow.').waitFor();
    where.service.offer.state = 'open'; await post(where, '/billing/offer/close'); where.service.offer.state = 'open';
    await row.getByRole('button', { name: 'Try again' }).click(); await row.getByRole('button', { name: 'Unlock full power for $1' }).waitFor();
    where.service.pay(); await post(where, '/billing/offer/close'); where.service.pay(); await page.goto('about:blank'); await page.goto(`${where.base}/#/devices`);
    await row.locator('input[data-action="dev-phone-relay"]').waitFor({ state: 'attached' });
    assert.equal(await row.getByRole('button').count(), 0);
  } finally { await seen?.close(); await where.close(); }
});
