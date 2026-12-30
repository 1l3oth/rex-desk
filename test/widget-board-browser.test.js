import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { activityDesk, openActivity } from './activity-desk.js';

// A widget an agent made, on the board of its chat (ui/src/side/made-frame.tsx): live data, a switch with its question, and what stands
// there when it breaks. That it cannot get out of its frame is in widget-locked-browser.test.js.
// In Edit the widgets sway a little all the time, so a press there does not wait until they stand still (force).
const SHOTS = process.env.BOARD_SHOTS || '', WAIT = 20_000;
const shot = (page, name) => (SHOTS ? page.locator('#side').screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const READINGS = { battery_status: { hasBattery: true, percent: 78, pluggedIn: false, minutesLeft: 192 }, radios: { wifi: true, bluetooth: false } };

const run = work => async () => {
  // As in the window of the app and in every browser: locked frames run apart from the page around them.
  const app = await activityDesk(), browser = await chromium.launch({ args: ['--site-per-process'] }), asked = [];
  // A pretend computer: nothing of the one the test runs on is read or switched.
  const { run: real } = app.desk.computer;
  app.desk.computer.run = async (id, params = {}) => { asked.push([id, params]); if (id === 'wifi') READINGS.radios.wifi = params.on; return { action: id, result: { ...READINGS[id] } }; };
  READINGS.radios.wifi = true;
  try { await work(app, browser, asked); } finally { app.desk.computer.run = real; await browser.close(); await app.close(); }
};
const open = (browser, app, more = {}) => openActivity(browser, app, { tab: '', ...more });
const make = (app, input) => app.desk.widgets.make('app', { wants: [], does: [], ...input }).id;
const inside = (page, id) => page.frameLocator(`.b[data-block="${id}"] iframe`).frameLocator('iframe');
// Presses it with the mouse where it really is: the chat is drawn at nine tenths, which Playwright does not count inside of frames.
async function press(page, id, what) {
  await page.locator(`.b[data-block="${id}"]`).scrollIntoViewIfNeeded();
  const frame = await page.locator(`.b[data-block="${id}"] iframe`).evaluate(node => node.getBoundingClientRect().toJSON());
  const spot = await inside(page, id).locator(what).evaluate(node => { const box = node.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2, wide: innerWidth }; });
  const scale = frame.width / spot.wide; await page.mouse.click(frame.x + spot.x * scale, frame.y + spot.y * scale);
}
const RADIOS = `<button role="switch" id="wifi" aria-checked="false">Wi-Fi</button><p class="mute" id="said"></p><script>
  const wifi = document.getElementById('wifi');
  rex.on(data => { wifi.setAttribute('aria-checked', String(data.radios.wifi === true)); });
  wifi.onclick = async () => { const { ok, why } = await rex.do('wifi', wifi.getAttribute('aria-checked') !== 'true'); document.getElementById('said').textContent = ok ? 'switched' : why; };
</script>`;

test('a widget shows live data in its block, in the look of the page, and takes its place when it was removed', run(async (app, browser) => {
  const page = `<p class="big" id="n" style="margin: 9px 0 11px"></p>
<script>rex.on(data => { document.getElementById("n").textContent = data.battery.percent + "%"; });</script>`;
  const beside = make(app, { title: 'Beside it', page: '<p>It runs</p>' });
  const id = make(app, { title: 'Battery', page, wants: ['battery'] }), { page: tab, errors } = await open(browser, app), block = tab.locator(`.b[data-block="${id}"]`);
  await inside(tab, id).getByText('78%').waitFor({ timeout: WAIT }); await shot(tab, 'battery');
  assert.equal(await block.locator('h3').textContent(), 'Battery'); assert.equal(await block.locator('header .av').count(), 1, 'the face of the agent that made it');
  const [ink, ours] = [await inside(tab, id).locator('#n').evaluate(node => getComputedStyle(node).color), await block.evaluate(node => getComputedStyle(node).color)];
  assert.equal(ink, ours, 'the colour of the page');
  const high = await block.locator('iframe').evaluate(node => node.clientHeight); assert.ok(high >= 58 && high < 90, `as high as what stands in it, with its margins: ${high}`);
  await tab.locator('[data-arrange]').click(); await block.locator('[data-remove]').click({ force: true }); assert.equal(await block.count(), 0);
  await tab.locator('.b-add').click(); await tab.locator(`[data-add="${id}"]`).click(); await inside(tab, id).getByText('78%').waitFor({ timeout: WAIT });
  // The one beside it loads late: what the first one says meanwhile is not for it.
  await tab.route(new RegExp(`/api/widgets/${beside}/page`), async route => { await new Promise(done => setTimeout(done, 1500)); await route.continue(); });
  await tab.reload(); await inside(tab, beside).getByText('It runs').waitFor({ timeout: WAIT });
  assert.deepEqual(errors, []);
}));

test('a switch asks once, works after the yes, and the yes can be taken back', run(async (app, browser, asked) => {
  const id = make(app, { title: 'Wi-Fi', page: RADIOS, wants: ['radios'], does: ['wifi'] }), { page } = await open(browser, app);
  const wifi = inside(page, id).locator('#wifi[aria-checked=true]'), block = page.locator(`.b[data-block="${id}"]`);
  const switched = () => asked.filter(([what]) => what === 'wifi').map(([, params]) => params.on);
  await wifi.waitFor({ timeout: WAIT }); await press(page, id, '#wifi');
  await block.getByText(/^May this widget control Wi-Fi on /).waitFor(); await shot(page, 'question'); assert.deepEqual(switched(), [], 'nothing before the yes');
  await page.waitForTimeout(600); await block.locator('[data-widget-no]').click(); await inside(page, id).getByText('no', { exact: true }).waitFor(); assert.deepEqual(switched(), []);
  await press(page, id, '#wifi'); await page.waitForTimeout(600); await block.locator('[data-widget-yes]').click();
  await inside(page, id).getByText('switched').waitFor(); await inside(page, id).locator('#wifi[aria-checked=false]').waitFor(); assert.deepEqual(switched(), [false]);
  await page.waitForTimeout(500); await press(page, id, '#wifi'); await wifi.waitFor(); assert.deepEqual(switched(), [false, true], 'the second time without a question');
  await page.locator('[data-arrange]').click(); await block.locator('> header').click({ force: true }); await page.locator('.b-menu [data-look]').click();
  await page.locator('[data-take-back]').click();
  await page.locator('[data-take-back]').waitFor({ state: 'detached' }); assert.deepEqual(app.desk.widgets.allowed(id), []);
}));

test('a widget cannot go full screen, not even from a press', run(async (app, browser) => {
  const page = `<button id="full">Full</button><p id="said"></p><script>
    const say = text => { document.getElementById('said').textContent = text; };
    document.getElementById('full').onclick = async event => { try { await event.target.requestFullscreen(); say('went'); } catch { say('stopped'); } };
  </script>`;
  const id = make(app, { title: 'Full', page }), { page: tab } = await open(browser, app); await inside(tab, id).locator('#full').waitFor({ timeout: WAIT }); await press(tab, id, '#full');
  await inside(tab, id).getByText('stopped').waitFor({ timeout: WAIT }); assert.equal(await tab.evaluate(() => document.fullscreenElement), null);
}));

test('what breaks in a widget says so there, and its agent gets the error with one press', run(async (app, browser) => {
  const id = make(app, { title: 'Weather', page: '<p>Sunny</p>\n<script>rex.on(() => { nothing.at.all = 1; });</script>' }), { page } = await open(browser, app), told = [];
  await page.route(/\/api\/runs\/run-app\/(say|resume)$/, route => { told.push(route.request().postDataJSON()); return route.fulfill({ json: {} }); });
  const block = page.locator(`.b[data-block="${id}"]`), broke = block.getByText('Something in this widget broke.'); await broke.waitFor({ timeout: WAIT }); await shot(page, 'broken');
  assert.doesNotMatch(await block.innerText(), /nothing is not defined/, 'the error itself is for the agent');
  assert.equal(await inside(page, id).getByText('Sunny').count(), 1, 'the rest of it stays');
  await block.locator('iframe').evaluate(node => { node.dataset.first = 'yes'; }); await block.locator('[data-widget-again]').click();
  await block.locator('iframe:not([data-first])').waitFor({ state: 'attached' }); await broke.waitFor({ timeout: WAIT }); assert.deepEqual(told, [], 'trying again is no message');
  await block.locator('[data-widget-fix]').click(); await block.getByText('App Agent is on it').waitFor();
  const [{ prompt, text = prompt, pressed }] = told;
  assert.equal(pressed, true, 'its words are not taken for an order of the person');
  assert.match(text, /Please fix the widget "Weather" on the right side\. It says: nothing is not defined/);
  const [wrong] = app.desk.widgets.read('app', id).wentWrong; assert.match(wrong.text, /nothing is not defined/, 'the agent reads it too');
  const says = `<p>Rain</p><button id="plan">Plan</button><script>document.getElementById('plan').onclick = () => rex.write('Plan\\n\\n\\nthe week ' + 'x'.repeat(900));</script>`;
  app.desk.widgets.change('app', { id, page: says }); app.store.emit('change', { kind: 'widget', id });
  await inside(page, id).getByText('Rain').waitFor({ timeout: WAIT }); assert.equal(await block.locator('[data-widget-broken]').count(), 0, 'gone once it is repaired');
  await press(page, id, '#plan'); await page.waitForFunction(() => document.querySelector('#draft').value !== '');
  assert.equal(await page.locator('#draft').inputValue(), `Plan the week ${'x'.repeat(284)}`, 'one short line, so the person sees all of it before they send it');
}));

test('a widget that never ends stops alone: the page stays, and it says so', run(async (app, browser) => {
  const id = make(app, { title: 'Loop', page: '<p>Runs</p><script>rex.on(() => { for (;;) { /* never ends */ } });</script>' });
  const { page } = await open(browser, app), block = page.locator(`.b[data-block="${id}"]`);
  await block.getByText('It stopped answering.').waitFor({ timeout: 40_000 }); await shot(page, 'stopped');
  assert.equal(await page.locator('.b h3').first().textContent(), 'Now'); assert.match(app.desk.widgets.read('app', id).wentWrong[0].text, /stopped answering/);
  await page.reload(); await block.getByText('It stopped answering.').waitFor({ timeout: WAIT }); assert.equal(await block.locator('iframe').count(), 0, 'it does not start by itself again');
}));
