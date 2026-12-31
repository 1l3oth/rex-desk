import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';
import { temporary } from './helpers.js';

const CARDS = 12;

test('a page card far from the screen is empty, and has its page again when it is seen', async t => {
  const app = await createApp({ dataDirectory: temporary('page-cards'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const { store } = app, folder = path.join(store.media('artifacts'), 'cafe-0001'); mkdirSync(folder, { recursive: true });
  store.saveConfig({ ...store.config(), tourDismissed: true });
  store.put('run', 'cafe-0001', {
    id: 'cafe-0001', role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'finished', createdAt: new Date().toISOString(), taskIds: [],
  });
  for (let n = 1; n <= CARDS; n++) {
    writeFileSync(path.join(folder, `page${n}.html`), `<!doctype html><title>Page ${n}</title><p>Page ${n}</p>`);
    store.put('artifact', `p${n}`, { id: `p${n}`, runId: 'cafe-0001', file: `page${n}.html`, type: 'text/html', page: true, title: `Page ${n}`, createdAt: new Date().toISOString() });
    store.event('cafe-0001', 'agent-text', { text: `Number ${n}\n\n[Open Page ${n}](/artifacts/cafe-0001/page${n}.html)` }, true);
  }
  const browser = await chromium.launch(); t.after(async () => { await browser.close(); await app.close(); });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US', serviceWorkers: 'block' })).newPage();
  await page.goto(`http://127.0.0.1:${app.server.address().port}/#/chat/cafe-0001`);
  const card = n => page.locator(`.md-page-frame[src$="page${n}.html"]`);
  const holds = async (n, words) => {
    const frame = await (await card(n).elementHandle()).contentFrame();
    // Read again and again from here: a frame nobody sees gets no turn of its own.
    let read = null;
    for (let turn = 0; turn < 150 && read !== words; turn++) {
      read = await frame.evaluate(() => document.body?.textContent.trim()).catch(() => null); await page.waitForTimeout(100);
    }
    assert.equal(read, words, `card ${n}`);
  };
  await card(CARDS).waitFor(); await holds(CARDS, `Page ${CARDS}`);
  const before = await page.evaluate(() => history.length);

  // Up past every card, as a person does.
  const feed = await page.locator('#feed').boundingBox(); await page.mouse.move(feed.x + 8, feed.y + feed.height / 2);
  for (let turn = 0; turn < 60 && await page.evaluate(() => document.querySelector('#feed').scrollTop > 0); turn++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(60); }
  await holds(1, 'Page 1'); await holds(CARDS, '');
  await page.locator('#to-end').click();
  await holds(CARDS, `Page ${CARDS}`); await holds(1, '');
  assert.equal(await page.evaluate(() => history.length), before, 'the Back button knows nothing of it');
});
