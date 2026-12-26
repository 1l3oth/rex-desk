// The door of the sign-in page (public/door): where it stands in every window, and that the words never depend on its pictures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { roomFor } from '../public/door/door.js';

const file = path => fileURLToPath(new URL(`../public${path}`, import.meta.url)), TYPES = { js: 'text/javascript', css: 'text/css', webp: 'image/webp' };
const PAGE = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/door/door.css"><style>
body{margin:0;font:16px/1.5 sans-serif}main{position:relative;z-index:1;min-height:100vh}main[data-look=beside]{display:grid;align-content:center}main[data-look=beside] .door-words{width:384px;margin-left:var(--left);zoom:var(--zoom)}main[data-look=above]{display:flex;flex-direction:column}main[data-look=above] .under{margin-top:auto}main[data-look=above] .door-words{width:min(440px,100% - 40px);margin:var(--top) auto 0}input,button{display:block;width:100%;height:54px;margin-top:12px}h1{margin:0;font-size:29px}p{margin:8px 0 0}</style>
<div class="door-room"></div><main><div class="door-words"><h1>Enter the code we sent</h1><p>It went to lina@example.com and works for 10 minutes.</p><form><input name="code" aria-label="Code"><button>Continue</button></form><p>Send a new code</p><p>Change email</p></div><div class="under">English</div></main>
<script type="module">import { keepFit, mountDoor } from '/door/door.js';
window.door = mountDoor(document.querySelector('.door-room'), { base: '/door/v1/' }); window.page = keepFit(door, { wall: document.querySelector('main'), words: document.querySelector('.door-words'), under: document.querySelector('.under') }); void door.to(0, 0); window.started = true;</script>`;

async function bench(t) {
  const server = createServer((request, response) => {
    const path = request.url.split('?')[0]; if (path === '/') return response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
    if (!/^\/door\/[\w/.-]+$/.test(path) || path.includes('..') || !existsSync(file(path))) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': TYPES[path.split('.').pop()], 'cache-control': 'max-age=3600' }).end(readFileSync(file(path)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const chrome = await chromium.launch(); t.after(async () => { await chrome.close(); server.close(); });
  return async ({ width = 1440, height = 900, block, slow = 0, motion, before } = {}) => {
    const context = await chrome.newContext({ viewport: { width, height }, reducedMotion: motion }), page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message)); if (before) await context.addInitScript(before);
    if (block) await page.route(block, route => route.abort()); if (slow) await page.route('**/*.webp', async route => { await new Promise(resolve => setTimeout(resolve, slow)); await route.continue().catch(() => {}); });
    await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.waitForFunction(() => window.started);
    const to = (angle, light = 1) => page.evaluate(async ([angle, light]) => { const began = performance.now(); await window.door.to(angle, light); return { ms: performance.now() - began, angle: window.door.angle, light: window.door.light, there: document.querySelector('.door-room').dataset.door === 'there' }; }, [angle, light]);
    return { page, to, end: async () => { assert.deepEqual(errors, []); await context.close(); } };
  };
}

test('the words stand beside the door in a wide window and under it in a narrow one, and the choice never flips back', () => {
  const look = (width, height, form = 420) => roomFor({ width, height, form }).look;
  for (const [width, height] of [[1440, 900], [1280, 680], [1100, 686], [1024, 768], [1920, 1030], [3440, 1380], [844, 390]]) assert.equal(look(width, height), 'beside', `${width} x ${height}`);
  for (const [width, height] of [[390, 664], [375, 547], [480, 480], [640, 480], [768, 1024], [960, 1040], [900, 800]]) assert.equal(look(width, height), 'above', `${width} x ${height}`);
  for (let width = 320; width <= 2600; width += 40) for (let height = 300; height <= 1500; height += 40) for (const form of [260, 380, 520, 700]) {
    // Under the door the words are wider, so a little lower.
    const forms = { beside: form, above: form - 48 }; let now = 'beside', last = ''; for (let at = 0; at < 4; at++) { last = now; now = roomFor({ width, height, form: forms[now] }).look; } assert.equal(now, last, `${width} x ${height}, words ${form}`);
    const where = roomFor({ width, height, form }), picture = where.look === 'beside' ? 1400 : 1240; assert.ok(where.x <= 0.5 && where.x + picture * where.scale >= width - 0.5, `the wall fills ${width} x ${height}`);
    if (where.look === 'beside') assert.ok(where.left + 384 * where.zoom <= width, `the words end inside ${width} x ${height}`);
  }
});

test('when the words miss the window by a few points, the strip of wall over the door goes, not the end of the page', () => {
  const at = under => roomFor({ width: 390, height: 664, form: 480, under }), fits = at(50), tight = at(70), long = at(90);
  assert.equal(fits.y, 0); assert.equal(tight.top + 480 + 70, 664, 'nothing to scroll'); assert.ok(tight.y < 0 && tight.y >= -70 * tight.scale, `the picture goes up by ${-tight.y}`);
  assert.ok(tight.y + 378 * tight.scale <= tight.top, 'the door ends above the words'); assert.equal(long.y, 0, 'a really long page scrolls, with the whole door');
});
test('while a phone\'s keyboard is open the door slides up only as far as the field needs it', () => {
  for (const [width, height, form] of [[390, 364, 230], [390, 364, 330], [375, 300, 270], [375, 300, 420]]) {
    const at = roomFor({ width, height, form, typing: true }), without = roomFor({ width, height, form });
    assert.ok(at.top >= 0 && (at.top + form <= height || at.top === 0), `${width} x ${height}: the words begin at ${at.top}`); assert.ok(at.top <= without.top); assert.ok(at.y <= 0);
    assert.ok(at.y + (378 * at.scale) <= at.top, 'the door ends above the words');
  }
  assert.deepEqual(roomFor({ width: 390, height: 664, form: 380, typing: true }), roomFor({ width: 390, height: 664, form: 380 }), 'nothing moves while there is room');
});

test('the words never wait for a picture: none comes, only small ones come, a slow line, less motion, a page nobody looks at', async t => {
  const open = await bench(t); let at = await open({ block: '**/*.webp' }), end = await at.to(14); assert.equal(end.angle, 14); assert.equal(end.there, false); assert.ok(end.ms < 3400, `${end.ms}`);
  assert.equal(await at.page.evaluate(() => [...document.querySelectorAll('.door-sharp')].every(each => getComputedStyle(each).opacity === '0')), true, 'no broken picture'); await at.end();
  at = await open({ block: '**/sharp/*' }); end = await at.to(40); assert.deepEqual([end.angle, end.there], [40, true]); await at.end();
  at = await open({ slow: 700 }); end = await at.to(78); assert.equal(end.angle, 78); await at.page.waitForFunction(() => document.querySelector('.door-room').dataset.door === 'there' && document.querySelector('.door-letter').style.opacity === '0'); await at.end();
  at = await open({ motion: 'reduce' }); end = await at.to(40); assert.equal(end.angle, 40); assert.ok(end.ms < 1200, `${end.ms}`); await at.page.waitForFunction(() => !document.querySelector('.door-was')); await at.end();
  at = await open(); await at.page.evaluate(() => { window.requestAnimationFrame = () => 1; }); end = await at.to(78); assert.equal(end.angle, 78); await at.end();
});

test('fast typing, a window made small in the middle of a swing, and a letter in every script', async t => {
  const open = await bench(t), at = await open(); await at.page.waitForFunction(() => document.querySelector('.door-room').dataset.door === 'there');
  await at.page.evaluate(() => { for (let digits = 1; digits <= 6; digits++) void window.door.to(0, digits / 6 * 0.92); }); assert.deepEqual((({ angle, light }) => [angle, light])(await at.to(14)), [14, 1], 'the last word counts');
  await at.page.evaluate(() => { void window.door.to(78, 1); }); await at.page.setViewportSize({ width: 600, height: 900 });
  await at.page.waitForFunction(() => document.querySelector('main').dataset.look === 'above' && document.querySelector('.door-plate').dataset.look === 'above' && window.door.angle === 78 && document.querySelector('.door-room').dataset.door === 'there');
  assert.equal(await at.page.evaluate(() => { const box = document.querySelector('.door-words').getBoundingClientRect(), plate = document.querySelector('.door-plate').getBoundingClientRect(); return plate.top + 375 * (plate.width / 1240) <= box.top; }), true, 'the words are under the door');
  assert.deepEqual(await at.page.evaluate(() => ['lina', ' រតនា', '김민준', 'ßa', '👩‍💻 x', ''].map(name => { window.door.letter(name); return document.querySelector('.door-letter').textContent; })), ['L', 'រ', '김', 'S', '👩', '']); await at.end();
});

test('on a long page the door scrolls with the words, so they never slide over it', async t => {
  const open = await bench(t); for (const [width, height] of [[390, 664], [960, 1040]]) { const short = await open({ width, height }); assert.equal(await short.page.evaluate(() => document.documentElement.scrollHeight - innerHeight), 0, `a page that fits ${width} x ${height} does not scroll`); await short.end(); }
  const at = await open({ width: 375, height: 547 }); await at.page.evaluate(() => { const more = document.createElement('div'); more.style.height = '500px'; document.querySelector('.door-words').append(more); window.page.fit(); });
  const gap = () => at.page.evaluate(() => { const plate = document.querySelector('.door-plate').getBoundingClientRect(); return document.querySelector('.door-words').getBoundingClientRect().top - (plate.top + 375 * (plate.width / 1240)); });
  await at.page.waitForTimeout(700); const before = await gap(); assert.ok(before >= 0, `${before}`); await at.page.evaluate(() => scrollTo(0, 300)); assert.equal(await at.page.evaluate(() => scrollY), 300); assert.ok(Math.abs(await gap() - before) < 1); await at.end();
});

test('words that are lower beside the door than above it do not send it round and round', async t => {
  const open = await bench(t), at = await open({ width: 960, height: 900 });
  await at.page.addStyleTag({ content: 'main[data-look=above] .door-words{height:900px}main[data-look=beside] .door-words{height:720px}' });
  assert.match(await at.page.evaluate(() => { try { window.page.fit(); return document.querySelector('main').dataset.look; } catch (error) { return error.message; } }), /^(above|beside)$/); await at.end();
});

// Runs in the page: window.keyboard(height) leaves that much of the window free, 0 closes it again.
const before = () => { let left = 0; const view = Object.defineProperties(new EventTarget(), { scale: { value: 1 }, height: { get: () => left || innerHeight } }); Object.defineProperty(window, 'visualViewport', { value: view }); window.keyboard = height => { left = height; view.dispatchEvent(new Event('resize')); }; };

test('the keyboard opens on a phone: title, field and button stay in sight, and everything comes back when it closes', async t => {
  const open = await bench(t);
  for (const [width, height, left] of [[390, 664, 364], [375, 547, 300]]) {
    const at = await open({ width, height, before }), box = selector => at.page.evaluate(selector => { const { top, bottom } = document.querySelector(selector).getBoundingClientRect(); return [top, bottom]; }, selector), rest = await box('h1');
    await at.page.locator('input').focus(); await at.page.evaluate(left => window.keyboard(left), left);
    const [top] = await box('h1'), [, bottom] = await box('button'); assert.ok(top >= 0 && bottom <= left, `${width}: title at ${top}, button to ${bottom} of ${left}`); assert.ok(top < rest[0]);
    await at.page.waitForFunction(() => { const plate = document.querySelector('.door-plate').getBoundingClientRect(); return plate.top + 375 * (plate.width / 1240) <= document.querySelector('h1').getBoundingClientRect().top; }, null, { timeout: 5000 });
    await at.page.evaluate(() => { document.activeElement.blur(); window.keyboard(0); }); assert.deepEqual(await box('h1'), rest); await at.end();
  }
});

test('a page that was scrolled when the keyboard opens shows the title and the door again', async t => {
  const open = await bench(t);
  const at = await open({ width: 390, height: 664, before }); await at.page.evaluate(() => { const more = document.createElement('div'); more.style.height = '500px'; document.querySelector('.under').append(more); }); await at.page.locator('input').focus();
  assert.equal(await at.page.evaluate(() => { scrollTo(0, 260); return scrollY; }), 260); await at.page.evaluate(() => window.keyboard(364));
  const [top, bottom, y] = await at.page.evaluate(() => [document.querySelector('h1').getBoundingClientRect().top, document.querySelector('button').getBoundingClientRect().bottom, scrollY]); assert.equal(y, 0); assert.ok(top > 60 && bottom <= 364, `title at ${top}, button to ${bottom}`); await at.end();
});

test('from one screen to the next the door and the title stay where they are, however long the words are', async t => {
  const open = await bench(t), { page, end: close } = await open({ width: 390, height: 664 });
  const top = () => page.evaluate(() => new Promise(done => { requestAnimationFrame(() => requestAnimationFrame(() => done([Math.round(document.querySelector('h1').getBoundingClientRect().top), document.documentElement.scrollHeight]))); }));
  await page.evaluate(async () => { const { keepFit } = await import('/door/door.js'); window.page.stop(); window.page = keepFit(window.door, { wall: document.querySelector('main'), words: document.querySelector('.door-words'), under: document.querySelector('.under'), steady: 380 }); });
  const [first] = await top(), plate = () => page.evaluate(() => document.querySelector('.door-plate').style.transform), stood = await plate(); await page.evaluate(() => { document.querySelector('form').insertAdjacentHTML('afterend', '<p id="bad">That code is not right. 4 tries left.</p>'); }); assert.equal((await top())[0], first, 'a mistake on the screen');
  await page.evaluate(() => { document.querySelector('h1').textContent = 'Code'; document.querySelector('p').remove(); }); assert.equal((await top())[0], first, 'a shorter question');
  await page.evaluate(() => { document.querySelector('#bad').innerHTML = 'long '.repeat(180); }); const [long, end] = await top(); assert.equal(long, first, 'a long one'); assert.ok(end > 664, 'and the page scrolls');
  await page.evaluate(() => { document.querySelector('#bad').remove(); document.querySelector('form').remove(); }); const [short, high] = await top(); assert.equal(short, first, 'nothing to fill in'); assert.equal(high, 664); assert.equal(await plate(), stood); await close();
  for (const form of [200, 700]) assert.equal(roomFor({ width: 375, height: 547, form, steady: 420, under: 56 }).top, 150, 'a low window: the door keeps its strip, the words go on below');
});
