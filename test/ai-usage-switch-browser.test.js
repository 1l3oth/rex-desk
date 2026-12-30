// "Your AIs": tokens are counted while somebody has the page open and never after the switch, the way a person uses it, in three languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';
import { until } from './locked-desk.js';

const shots = process.env.SHOTS_DIR;
let chrome;
test.before(async () => { chrome = await chromium.launch(); });
test.after(async () => { await chrome?.close(); });

const PRICES = { ok: true, json: async () => ({ data: [{ id: 'maker/model-1', pricing: { prompt: '0.000002', completion: '0.00001' } }] }) };
async function yourAis(t, { lang = 'en', viewport = { width: 1440, height: 900 } } = {}) {
  const app = await createApp({ dataDirectory: temporary('usage-switch'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) });
  t.after(() => app.close());
  const { usage } = app.desk, logs = temporary('usage-logs'), folder = path.join(logs, 'D--code-shop'); mkdirSync(folder, { recursive: true });
  usage.roots = [{ path: logs, log: 'claude', ai: 'claude' }]; usage.book.fetcher = async () => PRICES;
  let count = 0;
  const answered = tokens => {
    const id = `m${count += 1}`, message = { id, model: 'model-1', usage: { input_tokens: 0, output_tokens: tokens } };
    appendFileSync(path.join(folder, 'a.jsonl'), `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), sessionId: 's1', cwd: 'D:\\code\\shop', requestId: id, message })}\n`);
  };
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const context = await chrome.newContext({ viewport, deviceScaleFactor: shots ? 1.5 : 1, colorScheme: 'dark' }), errors = []; t.after(() => context.close());
  await context.addInitScript(code => { localStorage.setItem('rex-lang', code); localStorage.setItem('rex-install-guide-seen', '1'); }, lang);
  const page = await context.newPage(); page.setDefaultTimeout(120000); page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  // The accounts of whoever runs this test are not looked at.
  await page.route('**/api/agents?*', route => route.fulfill({ json: {} }));
  const open = () => page.goto(`${app.address}/#/ais`), box = page.locator('.ais-counting [role=switch]');
  return { page, usage, answered, open, box, total: page.locator('.ais-total') };
}

test('opening the page counts, off reads nothing more and stays off, and on counts again', async t => {
  const { page, usage, answered, open, box, total } = await yourAis(t);
  answered(100000); assert.equal(usage.state.at, '', 'nothing was counted before somebody looks');
  await open(); await total.getByText('100K tokens').waitFor(); assert.equal(await box.getAttribute('aria-checked'), 'true');
  await box.click(); await page.getByText('Rex Desk opens no chat files of your AIs. What was counted before stays.').waitFor(); await until(() => !usage.on, 'the desk knows it is off');
  answered(50000); usage.endedAt = 0; const { at } = usage.state;
  await page.reload(); await total.getByText('100K tokens').waitFor(); assert.equal(await box.getAttribute('aria-checked'), 'false');
  assert.equal(usage.running ?? null, null); assert.equal(usage.state.at, at);
  await box.focus(); await page.keyboard.press('Space'); await total.getByText('150K tokens').waitFor(); assert.equal(usage.on, true);
});

test('a change that did not get through puts the switch back and says so', async t => {
  const { page, usage, open, box } = await yourAis(t); await open(); await box.waitFor();
  await page.route('**/api/ai-usage', route => (route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: 'The desk could not save that.' } }) : route.continue()));
  await box.click(); await page.getByText('The desk could not save that.').waitFor(); assert.equal(await box.getAttribute('aria-checked'), 'true'); assert.equal(usage.on, true);
});

const SIZES = { computer: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
for (const [lang, name] of [['en', 'Count tokens on this computer'], ['km', 'រាប់តូខឹនលើកុំព្យូទ័រនេះ'], ['ko', '이 컴퓨터에서 토큰 세기']]) for (const [size, viewport] of Object.entries(SIZES)) {
  test(`its words are whole on a ${size} in ${lang}`, async t => {
    const { page, answered, open } = await yourAis(t, { lang, viewport }), row = page.locator('.ais-counting');
    answered(100000); await open(); await row.waitFor(); await page.locator('.ais-where').waitFor(); assert.match(await row.innerText(), new RegExp(name));
    const place = await row.evaluate(node => {
      const { left, right } = node.getBoundingClientRect();
      return { left, right, whole: [...node.querySelectorAll('span,small')].every(text => text.scrollWidth <= text.clientWidth + 1) };
    });
    assert.ok(place.left >= 0 && place.right <= viewport.width && place.whole, JSON.stringify(place));
    if (!shots) return;
    await row.scrollIntoViewIfNeeded();
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme }); await page.waitForTimeout(900);
      await page.screenshot({ path: path.join(shots, `counting-${size}-${lang}-${colorScheme}.png`) });
    }
  });
}
