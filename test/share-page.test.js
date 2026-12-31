import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { readyPage } from '../src/share-page.js';
import { knockWords } from '../src/share-words.js';
import { temporary } from './helpers.js';
import { until } from './locked-desk.js';
import { picture } from './news-world.js';
import { quietRunner } from './test-desk.js';
import { shareServer, sharesHere, signIn } from './share-world.js';

const RUN = '0a1b2c3d-0000-4000-8000-000000000001', FILE = '1700000000000-trip.html';
const PAGE = '<!doctype html><title>Trip</title><style>body{background:url(boat.png)}</style><h1>3 days in Siem Reap</h1><img src="boat.png"><img src="https://example.org/far.png">';
const DOTTED = ['sk', 'ant', 'api03', 'Zx81'.repeat(8)].join('-'); // Made up, and put together here so no search for keys stops at this file.

test('pictures beside the page go into it, every other address stays as it is', () => {
  const folder = temporary('share-pictures'); writeFileSync(path.join(folder, 'boat.png'), picture(4, 4)); writeFileSync(path.join(folder, 'two words.webp'), 'webp');
  const go = html => readyPage(html, { folder, run: RUN }), png = `data:image/png;base64,${picture(4, 4).toString('base64')}`;
  assert.equal(go('<img src="boat.png">'), `<img src="${png}">`);
  assert.equal(go("<img src='./boat.png?1'>"), `<img src='${png}'>`); assert.equal(go('<img src=boat.png alt=x>'), `<img src=${png} alt=x>`);
  assert.equal(go('<p style="background:url(boat.png)">'), `<p style="background:url(${png})">`); assert.match(go('<img src="two%20words.webp">'), /data:image\/webp/);
  assert.equal(go('<img srcset="boat.png 1x, boat.png 2x">'), `<img srcset="${png} 1x, ${png} 2x">`);
  assert.equal(go(`<img src="/artifacts/k/${'a'.repeat(32)}/${RUN}/boat.png">`), `<img src="${png}">`);
  assert.equal(go("<script>shot.src='boat.png'</script>"), `<script>shot.src='${png}'</script>`);
  for (const same of ['<img src="https://example.org/boat.png">', '<img src="../boat.png">', '<img src="..\\boat.png">', '<img src="C:/boat.png">', `<img src="/artifacts/${RUN.replace('1b', '1c')}/boat.png">`, '<img src="gone.png">', '<p>He said "boat.png" is nice</p>', '<a href="notes.html">x</a>']) assert.equal(go(same), same);
});

test('a page with a key or a password in it goes nowhere, also when it is hidden in signs or in a picture of text', () => {
  const folder = temporary('share-secrets'); writeFileSync(path.join(folder, 'drawing.svg'), `<svg><text>${DOTTED}</text></svg>`);
  const stops = (html, secrets = []) => assert.throws(() => readyPage(html, { folder, run: RUN, secrets }), error => error.code === 'holds_key' && !error.message.includes(DOTTED), html);
  stops(`<p>${DOTTED}</p>`); stops(`<script>const at="${DOTTED}"</script>`);
  stops('<b>Password:</b> sunshine-22'); stops('<img src="drawing.svg">'); stops('<p>blue lantern 77</p>', ['blue-lantern-77']);
  stops(`<p>${Array.from(DOTTED, sign => `&#${sign.codePointAt(0)};`).join('')}</p>`); stops(`<img src="data:image/png;base64,AAAA"> ${DOTTED}`);
  const drawn = Buffer.from('AKIA'.repeat(400)).toString('base64');
  for (const fine of ['<p>How to choose a good password</p>', `<img src="data:image/png;base64,${drawn}">`]) assert.equal(readyPage(fine, { folder, run: RUN }), fine);
});

test('a page made to be slow to read does not hold anything up', () => {
  for (const slow of ['<'.repeat(500000), '="'.repeat(500000), '<script '.repeat(100000), 'url('.repeat(200000), 'src="'.repeat(200000), 'srcset="'.repeat(100000), ' '.repeat(1000000)]) {
    const from = performance.now(); readyPage(slow, { folder: '.', run: RUN }); const took = performance.now() - from; assert.ok(took < 5000, `${slow.slice(0, 9)} took ${Math.round(took)} ms`);
  }
});

test('too big, with or without its pictures', () => {
  const folder = temporary('share-big'); writeFileSync(path.join(folder, 'huge.png'), Buffer.alloc(4 * 1024 * 1024));
  assert.throws(() => readyPage('<img src="huge.png">', { folder, run: RUN }), { code: 'too_big' }); assert.throws(() => readyPage('x'.repeat(5242881), { folder, run: RUN }), { code: 'too_big' });
  assert.equal(readyPage('x'.repeat(5242880), { folder, run: RUN }).length, 5242880);
});

async function desk(t, { on = true, sign = true } = {}) {
  const world = await shareServer(t); world.on = on;
  const app = await createApp({ dataDirectory: temporary('shares'), port: 0, requireAccount: false, runnerFactory: () => quietRunner(), ...sharesHere(world) });
  t.after(() => app.close());
  const folder = path.join(app.store.media('artifacts'), RUN); mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, FILE), PAGE); writeFileSync(path.join(folder, 'boat.png'), picture(4, 4));
  if (sign) signIn(app);
  const headers = { 'x-rex-desk': '1', 'content-type': 'application/json' };
  const call = async (method, way = '', data) => {
    const answer = await fetch(`${app.address}/api/shares${way}`, { method, headers, ...(data ? { body: JSON.stringify(data) } : {}) });
    return { status: answer.status, ...await answer.json() };
  };
  const state = async () => (await fetch(`${app.address}/api/state`, { headers: { 'x-rex-desk': '1' } })).json();
  if (on && sign) await until(async () => (await state()).flags.share_pages === true, 'switched on');
  return { app, world, call, state, folder, make: more => call('POST', '', { run: RUN, file: FILE, title: '3 days in Siem Reap', people: 2, days: 7, ...more }) };
}

test('from the press to the door: made, two come in, the third knocks, is let in, and it is stopped', async t => {
  const { app, world, call, state, make } = await desk(t), { share } = await make();
  assert.deepEqual([share.people, share.state, share.source], [2, 'open', { run: RUN, file: FILE }]);
  const page = world.pages.get(share.id); assert.equal((page.match(/data:image\/png/g) || []).length, 2); assert.match(page, /https:\/\/example\.org\/far\.png/); assert.ok(!page.includes('boat.png'));
  assert.equal(world.comes(share).in, true); assert.equal(world.comes(share, 'laptop', 'KR').in, true);
  const third = world.comes(share, 'tablet', 'FR'); assert.equal(third.in, false); assert.equal(third.page, ''); third.knock();
  app.desk.shares.askedAt = 0; await call('GET', '?open'); const seen = (await state()).shares[0]; assert.equal(seen.count, 2); assert.equal(seen.knocks[0].device, 'tablet');
  const bell = () => app.store.list('notice').filter(one => one.kind === 'knock'); assert.equal(bell().length, 1); assert.equal(bell()[0].title, 'A 3rd person wants in');
  assert.deepEqual(bell()[0].visitor, { nth: 3, device: 'tablet', country: 'FR' });
  app.desk.shares.askedAt = 0; await call('GET'); assert.equal(bell().length, 1, 'the same knock rings once');
  const after = await call('POST', `/${share.id}/let-in`, { knock: seen.knocks[0].id }); assert.equal(after.share.people, 3); assert.equal(after.share.count, 3); assert.equal(bell()[0].read, true);

  world.comes(share, 'phone', 'KH').knock(); await app.desk.shares.look(0); const [fourth] = (await state()).shares[0].knocks; assert.equal(bell().length, 2);
  assert.deepEqual((await call('POST', `/${share.id}/keep-out`, { knock: fourth.id })).share.id, share.id); assert.deepEqual((await state()).shares[0].knocks, []);
  assert.equal(world.shares[0].knocks.length, 1, 'the server was told nothing'); assert.equal((await call('POST', `/${share.id}/keep-out`, { knock: fourth.id })).code, 'gone');
  await app.desk.shares.look(0); assert.deepEqual((await state()).shares[0].knocks, [], 'it stays away'); assert.ok(bell().every(one => one.read)); assert.equal(bell().length, 2);
  world.comes(share, 'laptop', 'KR').knock(); await app.desk.shares.look(0); assert.equal((await state()).shares[0].knocks.length, 1, 'the next one knocks as ever');

  assert.equal((await call('DELETE', `/${share.id}`)).share.state, 'stopped'); assert.deepEqual((await state()).shares, []); assert.equal(world.pages.size, 0);
});

test('what cannot go out says why, and nothing leaves the computer', async t => {
  const { world, make, folder } = await desk(t), posts = () => world.calls.filter(one => one.startsWith('POST')).length;
  writeFileSync(path.join(folder, 'key.html'), `<p>${DOTTED}</p>`); writeFileSync(path.join(folder, 'ask.html'), '<input type="password">');
  assert.equal((await make({ file: 'key.html' })).code, 'holds_key');
  for (const file of ['gone.html', '../secret.html', 'boat.png']) assert.equal((await make({ file })).code, 'not_here'); assert.equal((await make({ run: '..' })).code, 'not_here');
  for (const wrong of [{ people: 0 }, { people: 51 }, { people: 'all' }, { days: 2 }]) assert.equal((await make(wrong)).status, 400); assert.equal(posts(), 0);
  assert.equal((await make({ file: 'ask.html' })).code, 'asks_password'); world.down = true; assert.equal((await make()).code, 'offline'); world.down = false;
  assert.equal((await make({ people: null })).share.people, null);
});

test('it asks only while a link is open, and never without an account or the switch', async t => {
  const { app, world, call, make } = await desk(t); await call('GET'); await app.desk.shares.look(0); assert.deepEqual(world.calls, []);
  const { share } = await make(); await app.desk.shares.look(0);
  assert.equal(world.calls.filter(one => one.startsWith('GET')).length, 1); await app.desk.shares.look(); assert.equal(world.calls.length, 2, 'not twice within seconds');
  await call('DELETE', `/${share.id}`); const before = world.calls.length; await app.desk.shares.look(0); assert.equal(world.calls.length, before);
  for (const less of [{ on: false }, { sign: false }]) {
    const other = await desk(t, less); assert.equal((await other.make()).code, 'share_off');
    assert.equal((await other.state()).shares, null); assert.deepEqual(other.world.calls, []);
  }
});

test('a link made while an older answer is on its way stays', async t => {
  const { app, make } = await desk(t), { shares } = app.desk, { api } = shares; await make({ title: 'First page' }); let go;
  shares.api = (...given) => (given[0] === 'GET' ? new Promise(done => { go = () => done({ shares: [] }); }) : api(...given));
  const asked = shares.look(0); await make({ title: 'Second page' }); go(); await asked; assert.equal(shares.view().length, 2);
});

test('the words at the door, in the notice too', () => {
  const says = (nth, device = 'phone', country = 'KH') => Object.values(knockWords({ nth, device, country })).join('. ');
  assert.equal(says(6), 'A 6th person wants in. Phone in Cambodia'); assert.equal(says(11, 'laptop', 'XX'), 'An 11th person wants in. Laptop');
  assert.deepEqual([2, 3, 8, 21].map(nth => says(nth).slice(0, 7)), ['A 2nd p', 'A 3rd p', 'An 8th ', 'A 21st ']);
});
