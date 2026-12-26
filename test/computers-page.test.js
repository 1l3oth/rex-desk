import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { DEVICES, needsPage, quietRunner, testFolder } from './test-desk.js';

const PHONE = DEVICES.find(item => item.name === 'phone').device;
const LONG = 'The very long name of my office computer x';
const PICTURE = name => `data:image/svg+xml,${encodeURIComponent(readFileSync(new URL(`../ui/src/lib/computers-pictures/${name}.svg`, import.meta.url), 'utf8'))}`;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function bench(run, answer = () => ({ computers: [] })) {
  const { dir, remove } = testFolder('computers-page'), asked = [];
  let app, browser;
  try {
    const accountFetcher = async (url, options = {}) => {
      if (!String(url).endsWith('/v1/computers')) return new Response('{}', { status: 404 });
      asked.push(options.headers?.authorization || ''); const value = answer(app);
      return value ? new Response(JSON.stringify(value)) : new Response('{}', { status: 404 });
    };
    app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner, accountFetcher });
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
    browser = await chromium.launch();
    await run({ app, browser, asked, base: `http://127.0.0.1:${app.server.address().port}` });
  } finally { await browser?.close(); await app?.close?.(); remove(); }
}
async function open({ browser, base }, { here = null, lang = 'en', address = '/', ...device }) {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block', ...device });
  await context.addInitScript(([computer, words]) => {
    localStorage.setItem('rex-tour-done', '1'); localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', words);
    if (computer) window.rexComputer = computer;
  }, [here, lang]);
  await context.route('**/__rd/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Which computer?</h1>' }));
  const page = await context.newPage(); page.on('pageerror', error => assert.fail(error.message));
  await page.goto(`${base}${address}`); await page.locator('.m-bar, .dv').first().waitFor({ state: 'attached', timeout: 60000 });
  // The Khmer letters come a moment later on a busy machine, and the letters used until then are wider.
  await page.evaluate(async () => { document.body.getBoundingClientRect(); await document.fonts.ready; });
  return page;
}
// The place in the layout, so a moving entrance does not change the numbers.
const box = (page, selector) => page.locator(selector).evaluate(item => ({ x: item.offsetLeft, width: item.offsetWidth }));

test('phone: the open computer stands beside "Chats", a long name pushes nothing away, a tap goes to the page', { ...needsPage, timeout: 300000 }, () => bench(async bed => {
  const plain = await open(bed, { ...PHONE, viewport: { width: 390, height: 844 } });
  assert.equal(await plain.locator('.m-computer').count(), 0, 'on the computer itself, or through an older relay, there is no chip');
  // From the right edge of the bar: a border around the panel moves everything by a pixel or two.
  const fromEdge = async (page, action) => { const bar = await box(page, '.m-bar'), item = await box(page, `.m-bar [data-action="${action}"]`); return bar.x + bar.width - item.x; };
  const bell = await fromEdge(plain, 'nt-panel'), more = await fromEdge(plain, 'm-more');
  for (const [width, lang] of [390, 360, 320].flatMap(wide => ['en', 'km', 'ko'].map(words => [wide, words]))) {
    const page = await open(bed, { ...PHONE, viewport: { width, height: 844 }, lang, here: { id: 'node-1', name: LONG, picture: 'cup', photo: 0 } });
    const chip = await box(page, '.m-computer'), nowBell = await box(page, '.m-bar [data-action="nt-panel"]'), nowMore = await box(page, '.m-bar [data-action="m-more"]'), title = await box(page, '.m-bar h2');
    assert.equal(await fromEdge(page, 'nt-panel'), bell, `${lang} ${width}: the bell`); assert.equal(await fromEdge(page, 'm-more'), more, `${lang} ${width}: "..."`);
    assert.ok(nowMore.x + nowMore.width <= width, `${lang} ${width}: "..." stays on the screen`);
    assert.ok(chip.x + chip.width <= nowBell.x && title.x + title.width <= chip.x, `${lang} ${width}: nothing lies on another`);
    assert.ok(await page.locator('.m-computer img').evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
    const [words, room] = await page.locator('.m-bar h2').evaluate(item => { const text = document.createRange(); text.selectNodeContents(item); return [text.getBoundingClientRect().width, item.getBoundingClientRect().width]; });
    assert.ok(words <= room + 0.5 && await page.locator('.m-bar h2').evaluate(item => getComputedStyle(item).textOverflow) === 'clip', `${lang} ${width}: the title is whole`);
    const name = await page.locator('.m-computer span').evaluate(item => item.offsetWidth);
    assert.equal(name, 0, `${lang} ${width}: a name that does not fit is left out`);
    assert.ok((await page.locator('.m-computer').getAttribute('aria-label')).includes(LONG), `${lang} ${width}: the button still says the name`);
    assert.ok(await page.locator('.m-computer svg').evaluate(item => { const arrow = item.getBoundingClientRect(), chip = item.parentElement.getBoundingClientRect(); return arrow.right < chip.right; }), `${lang} ${width}: the arrow is inside`);
    if (process.env.COMPUTERS_SHOTS) await page.screenshot({ path: path.join(process.env.COMPUTERS_SHOTS, `chip-${lang}-${width}.png`), clip: { x: 0, y: 0, width, height: 200 } });
    if (lang === 'en' && width === 390) { await page.locator('.m-computer').click(); await page.waitForURL('**/__rd/'); }
    await page.context().close();
  }
}));

test('phone: a name that fits shows whole, and comes and goes when the phone is turned; its picture is there with it', { ...needsPage, timeout: 120000 }, () => bench(async bed => {
  const page = await open(bed, { ...PHONE, viewport: { width: 390, height: 844 }, here: { id: 'node-1', name: 'Home', picture: 'home', photo: 0 } });
  const name = () => page.locator('.m-computer span').evaluate(item => [item.offsetWidth > 0, item.scrollWidth <= item.clientWidth]);
  assert.deepEqual(await name(), [true, true]);
  assert.equal(await page.locator('.m-computer img').getAttribute('src'), PICTURE('home'), 'nothing to wait for');
  const long = await open(bed, { ...PHONE, viewport: { width: 390, height: 740 }, here: { id: 'node-1', name: LONG, picture: 'home', photo: 0 } });
  const shown = () => long.locator('.m-computer span').isVisible();
  assert.equal(await shown(), false);
  await long.setViewportSize({ width: 740, height: 390 }); await long.locator('.m-computer span').waitFor({ state: 'visible' });
  await long.setViewportSize({ width: 390, height: 740 }); await long.locator('.m-computer span').waitFor({ state: 'hidden' });
}));

test('phone: a name is plain text in the chip', { ...needsPage, timeout: 120000 }, () => bench(async bed => {
  const page = await open(bed, { ...PHONE, here: { id: 'node-1', name: '<img src=x onerror=alert(1)>', picture: 'nothing', photo: 0 } });
  assert.equal(await page.locator('.m-computer span').textContent(), '<img src=x onerror=alert(1)>');
  assert.equal(await page.locator('.m-computer img').count(), 1);
  assert.equal(await page.locator('.m-computer img').getAttribute('src'), PICTURE('laptop'));
}));

test('Devices shows the names and pictures of the account; an account service without them leaves the plain picture', { ...needsPage, timeout: 180000 }, async () => {
  let there = true;
  await bench(async bed => {
    const { app, asked } = bed;
    app.desk.net.token = () => 'account-token';
    app.desk.peers.remember({ id: 'node-2', name: 'Old name', url: 'http://100.1.2.3:4317' });
    const page = await open(bed, { viewport: { width: 1180, height: 800 }, address: '/#/devices' });
    await page.locator('.dv-row .dv-ic img').nth(1).waitFor();
    assert.equal(asked[0], 'Bearer account-token');
    const shown = await page.locator('.dv-row .dv-ic img').evaluateAll(list => list.map(item => item.getAttribute('src')));
    assert.equal(shown[0], PICTURE('rocket')); assert.equal(shown[1], PNG);
    assert.ok(await page.locator('.dv-row .dv-ic img').nth(1).evaluate(async img => { await img.decode(); return img.naturalWidth === 1; }), 'the own photo is allowed by the page');
    assert.ok(await page.getByText('Work computer', { exact: true }).isVisible());
    there = false;
    const old = await open(bed, { viewport: { width: 1180, height: 800 }, address: '/#/devices' });
    await old.getByText('Old name', { exact: true }).waitFor();
    assert.equal(await old.locator('.dv-row .dv-ic img').count(), 0);
  }, app => there && { computers: [{ id: app.desk.peers.self.id, name: 'Home', picture: 'rocket', photo: '' }, { id: 'node-2', name: 'Work computer', picture: 'photo', photo: PNG }] });
});

test('/api/computers asks nothing without a sign-in, and a rename here is told to the relay', () => bench(async ({ app, asked, base }) => {
  app.desk.net.token = () => '';
  assert.deepEqual(await (await fetch(`${base}/api/computers`)).json(), { computers: [] }); assert.equal(asked.length, 0);
  let told = 0; app.desk.phoneRelay.sayName = () => { told++; };
  const answer = await fetch(`${base}/api/peers`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ action: 'rename', name: 'Studio' }) });
  assert.equal(answer.status, 200); assert.equal(told, 1); assert.equal(app.desk.peers.self.name, 'Studio');
}));
