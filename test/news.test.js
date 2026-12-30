import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { FeatureFlags } from '../src/feature-flags.js';
import { News } from '../src/news.js';
import { newsPage, newsRules } from '../src/news-page.js';
import { createApp } from '../src/server.js';
import { Store } from '../src/store.js';
import { becomes } from './becomes.js';
import { temporary } from './helpers.js';
import { newsServer } from './news-world.js';

const WORDS = { en: { title: 'A new chat', text: 'Long chats forget.' }, ko: { title: '새 채팅', text: '잊어요.' } };
const SAMPLE = { id: 'n7', rev: 1, kind: 'guide', sent: '2026-12-29T02:10:00.000Z', from: null, until: null, again: 0, words: WORDS };
const banner = (html, more = {}) => ({ html: typeof html === 'string' ? { en: html } : html, size: 's', place: 'corner', ...more });
function news(label, { token = 'key-1' } = {}) {
  const store = new Store(temporary(`${label}-desk`)), file = path.join(temporary(label), 'news.json'), who = { token };
  const made = new News({ file, storeOf: () => store, tokenOf: () => who.token });
  return { store, file, who, news: made, ids: () => made.list('en').map(each => each.id).join(' ') };
}

test('news: an answer brings, changes and takes away, and one without notices changes nothing', () => {
  const { news: here, file, ids, who } = news('news-answers'); let told = 0; here.onChange(() => { told += 1; });
  assert.equal(here.held('key-1'), ''); assert.equal(here.stamp(), '', 'nothing there: the page has nothing to ask for');
  here.heard('key-1', { out: ['n7', 'n9'], new: [SAMPLE] });
  assert.equal(ids(), 'n7', 'one that is out but never came waits for the next answer'); assert.equal(here.held('key-1'), 'n7.1'); assert.ok(here.stamp());
  const before = readFileSync(file, 'utf8');
  for (const given of [undefined, null, {}, { out: 'n7' }]) here.heard('key-1', given);
  assert.equal(readFileSync(file, 'utf8'), before); assert.equal(told, 1);
  const stamp = here.stamp(); here.heard('key-1', { out: ['n7'], new: [{ ...SAMPLE, rev: 2, words: { en: { title: 'Changed', text: '' } } }] });
  assert.equal(here.list('en')[0].title, 'Changed'); assert.equal(here.held('key-1'), 'n7.2'); assert.notEqual(here.stamp(), stamp);
  const again = new News({ file, tokenOf: () => 'key-1' }); assert.equal(again.list('en')[0].title, 'Changed', 'offline after a new start');
  who.token = 'key-2'; assert.equal(ids(), '', 'somebody else is signed in'); assert.equal(here.held('key-2'), ''); who.token = 'key-1';
  here.heard('key-1', { out: [], new: [] }); assert.equal(ids(), '', 'taken back'); assert.equal(here.stamp(), '');
  writeFileSync(file, 'broken'); assert.deepEqual(new News({ file }).list('en'), []);
});

test('news: only what is known is kept, in the shape the page expects', () => {
  const { news: here } = news('news-shape');
  here.heard('key-1', { out: ['a1', 'b1', 'c1', '../x', '__proto__'], new: [
    { ...SAMPLE, id: 'a1', kind: 'strange', rev: 'x', from: 'never', order: 'do this', banner: banner('<p>Hi</p>', { size: 'huge', place: 'top' }) },
    { ...SAMPLE, id: 'b1', words: { ko: SAMPLE.words.ko } },
    { ...SAMPLE, id: 'c1', sent: '2026-12-30T00:00:00.000Z', banner: banner({ km: '<p>x</p>' }) }, { ...SAMPLE, id: '../x' }, { ...SAMPLE, id: '__proto__' }] });
  const [newest, first, ...none] = here.list('en'); assert.deepEqual(none, []);
  assert.equal(newest.id, 'c1'); assert.equal(newest.banner, null, 'a banner without English is none');
  assert.deepEqual([first.kind, first.rev, first.from, first.order, first.banner], ['news', 0, null, undefined, { size: 'm', place: 'middle' }]);
});

test('news: title, text and banner come in one language, English when one of them is missing', () => {
  const { news: here } = news('news-languages'), words = { ...SAMPLE.words, km: { title: 'ជជែកថ្មី', text: '' } };
  here.heard('key-1', { out: ['n7', 'n8'], new: [{ ...SAMPLE, words, banner: banner({ en: '<p>Hello</p>', km: '<p>សួស្តី</p>' }) }, { ...SAMPLE, id: 'n8' }] });
  const said = lang => here.list(lang).map(each => `${each.id} ${each.lang} ${each.title}`);
  assert.deepEqual(said('km'), ['n7 km ជជែកថ្មី', 'n8 en A new chat']); assert.deepEqual(said('ko'), ['n7 en A new chat', 'n8 ko 새 채팅']); assert.deepEqual(said('fr'), said('en'));
  assert.deepEqual(here.banner('n7', 'km'), { html: '<p>សួស្តី</p>', lang: 'km' }); assert.equal(here.banner('n7', 'ko').lang, 'en'); assert.equal(here.banner('n8', 'en'), null);
});

test('news: what was read or closed on one computer counts on all, and a yes always wins', () => {
  const one = news('news-one'), two = news('news-two'), send = (from, to) => { for (const each of from.store.list('news')) to.store.applyRemote('news', each.id, each); };
  one.store.nodeId = 'computer-one'; two.store.nodeId = 'computer-two';
  for (const { news: here } of [one, two]) here.heard('key-1', { out: ['n7'], new: [{ ...SAMPLE, again: 1 }] });
  assert.deepEqual(one.news.mark('n7', { closed: 0 }), { marked: true }); two.news.mark('n7', { read: true, closed: 9 }); send(one, two); send(two, one);
  for (const { news: here } of [one, two]) {
    const [item] = here.list('en'); assert.equal(item.read, true); assert.equal(item.closedAt, 1, 'never closed for a showing that has not been');
  }
  const marks = () => one.store.list('news').map(each => each._v), before = marks();
  one.news.mark('n7', { read: true, closed: 1 }); assert.deepEqual(marks(), before, 'marked once');
  assert.deepEqual(one.news.mark('gone', { read: true }), { marked: false });
  one.news.heard('key-1', { out: ['n7', 'n8'], new: [{ ...SAMPLE, id: 'n8' }] }); one.news.readAll(); assert.ok(one.news.list('en').every(each => each.read));
});

test('news: all read is what the person can see now, and one that is planned stays new until it was seen', () => {
  const { news: here } = news('news-planned'), from = '2026-12-31T02:00:00.000Z', at = Date.parse(from), read = () => here.list('en').filter(each => each.read).map(each => each.id).join(' ');
  here.heard('key-1', { out: ['n7', 'n8'], new: [SAMPLE, { ...SAMPLE, id: 'n8', sent: '2026-12-28T00:00:00.000Z', from }] });
  here.readAll(at - 1); assert.equal(read(), 'n7'); here.readAll(at); assert.equal(read(), 'n7 n8');
});

test('news: offers stay away while they are switched off, on all computers, and one that is being tried shows', () => {
  const { news: here, store, ids } = news('news-offers'), offer = { ...SAMPLE, id: 'o1', kind: 'offer', sent: '2026-12-28T00:00:00.000Z', banner: banner('<p>$1</p>') };
  here.heard('key-1', { out: ['n7', 'o1', 'o2'], new: [SAMPLE, offer, { ...offer, id: 'o2', sent: '2026-12-27T00:00:00.000Z', trying: true }] });
  assert.equal(ids(), 'n7 o1 o2'); assert.equal(here.offers, true); here.setOffers(false); assert.equal(ids(), 'n7 o2'); assert.equal(here.banner('o1', 'en'), null);
  const there = new Store(temporary('news-offers-there')); there.nodeId = 'there'; const [off] = store.list('news');
  there.applyRemote('news', off.id, off); assert.equal(there.get('news', 'offers').off, true);
  here.setOffers(true); assert.equal(ids(), 'n7 o1 o2');
});

test('news: whatever a banner brings along, only our script runs, only our pictures come, and only https opens', () => {
  const pictures = 'https://api.rexdesk.dev/news/pic/', bad = [
    '<script>alert(1)</script><form action="https://x.example"><input name="a"></form><img src="https://x.example/a.png">',
    '<a href="javascript:alert(1)">a</a><a href="http://rexdesk.app">b</a><a href="rexdesk://open">c</a><p onclick="alert(1)">d</p>',
    `<meta http-equiv="refresh" content="0;url=https://x.example"><img src="${pictures}test-picture-1.png">`,
    '<a href="https://www.producthunt.com/x">e</a></head><script>alert(2)</script>',
  ].join('');
  const page = newsPage({ html: bad, lang: 'km' }, { dark: false, pictures }), body = page.slice(page.indexOf('<body>'));
  assert.equal(page.match(/<script>/g).length, 1);
  assert.doesNotMatch(page, /alert\(|x\.example|<form|<input|"refresh"|onclick|javascript:|rexdesk:\/\//);
  // The page forbids scripts by itself too, from right after ours on.
  assert.ok(page.includes(`</script><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${pictures}">`));
  assert.ok(body.includes(`<img src="${pictures}test-picture-1.png">`));
  assert.deepEqual(body.match(/href="[^"]*"/g), ['href="https://www.producthunt.com/x"']);
  assert.match(page, /<html lang="km">/); assert.match(page, /color-scheme:light/);
  const rules = newsRules(pictures)['Content-Security-Policy'];
  assert.match(rules, /^sandbox allow-scripts; default-src 'none'; script-src 'sha256-[^' ]+'; /);
  assert.ok(rules.includes(`img-src ${pictures};`));
});

test('features: a window that opens asks again, at most once a minute, and only when asking is on', async () => {
  let asked = 0; const flags = new FeatureFlags({ file: path.join(temporary('news-look'), 'f.json'), fetchFlags: async () => { asked += 1; return { flags: {} }; } });
  flags.look(0); assert.equal(asked, 0, 'a test or a stopped desk never asks');
  flags.start(); await flags.running; flags.look(); assert.equal(asked, 1);
  flags.triedAt -= 61000; flags.look(); flags.look(); await flags.running; assert.equal(asked, 2); flags.stop(); flags.look(0); assert.equal(asked, 2);
});

test('news: the app asks with what it has, hands the page a short sign only when there is something, and no agent sees a word', async t => {
  const world = await newsServer(t), more = { accountApi: world.address, flagsEveryMs: 50, runnerFactory: () => ({ run: async () => ({}) }) };
  const app = await createApp({ dataDirectory: temporary('news-app'), port: 0, requireAccount: false, ...more });
  t.after(() => app.close());
  const headers = { 'x-rex-desk': '1', 'content-type': 'application/json' };
  const api = async (route, data) => {
    const answer = await fetch(app.address + route, { method: data ? 'POST' : 'GET', headers, ...(data ? { body: JSON.stringify(data) } : {}) });
    return { status: answer.status, answer, body: answer.headers.get('content-type')?.includes('json') ? await answer.json() : await answer.text() };
  };
  const sign = async () => (await api('/api/state')).body.news;
  await becomes(() => world.asked.length > 0, true, 'the app asks'); assert.equal(world.asked[0], ''); assert.equal(await sign(), '');
  world.put({ id: 'n1', title: 'Pelican launch', html: `<img src="${world.pic('test-picture-1.png')}"><p>Hello</p>` });
  await becomes(async () => Boolean(await sign()), true, 'the sign'); const seen = await sign(), { body } = await api('/api/news?lang=ko');
  assert.equal(body.list[0].title, 'Pelican launch'); assert.equal(body.offers, true);
  assert.doesNotMatch(JSON.stringify(body), /Hello/, 'the HTML goes only to its frame');
  assert.doesNotMatch(JSON.stringify(app.desk.snapshot()), /Pelican/); assert.doesNotMatch(JSON.stringify((await api('/api/state')).body), /Pelican/);
  await becomes(() => world.asked.at(-1), 'n1.1', 'the question names what it holds');
  const page = await api('/api/news/n1/page?lang=en&dark=1'); assert.match(page.body, /<p>Hello<\/p>/);
  assert.ok(page.answer.headers.get('content-security-policy').includes(`img-src ${world.address}/news/pic/`));
  await api('/api/news/n1/mark', { closed: 0 }); assert.equal((await api('/api/news')).body.list[0].closedAt, 0); assert.notEqual(await sign(), seen);
  const strange = [['/api/news/nope/page'], ['/api/news/n1/mark'], ['/api/news/look'], ['/api/news/n1/page', {}], ['/api/news/n1/other', {}]];
  for (const [route, data] of strange) assert.equal((await api(route, data)).status, 404, route);
  assert.equal((await api('/api/news/look', {})).status, 200); world.back('n1'); await becomes(sign, '', 'taken back');
});
