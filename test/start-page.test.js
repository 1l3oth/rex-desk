import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

// The start page and the program both used to open the desk again after a freeze. When the server froze a second time in
// between, the program later reloaded a window the person was already working in.
test('the start page opens the desk itself only when the program did not put it there with a note', async () => {
  const html = readFileSync(new URL('../desktop/loading/index.html', import.meta.url), 'utf8');
  const browser = await chromium.launch();
  try {
    const open = async note => {
      const page = await browser.newPage(); let asked = 0;
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.hostname === 'start.test' && url.pathname === '/index.html') return route.fulfill({ contentType: 'text/html', body: html });
        if (url.pathname === '/api/boot') { asked++; return route.fulfill({ json: {} }); }
        return url.port === '4999' ? route.fulfill({ contentType: 'text/html', body: '<p>desk</p>' }) : route.fulfill({ status: 404, body: '' });
      });
      page.setDefaultTimeout(8000);
      await page.addInitScript(() => { window.__REX_PORT = 4999; window.__TAURI_INTERNALS__ = { invoke: async () => '' }; });
      await page.goto(`http://start.test/index.html${note}`);
      await page.waitForURL('http://127.0.0.1:4999/', { timeout: note ? 5000 : 20_000 }).catch(() => {});
      return { page, at: () => page.url(), asked: () => asked };
    };
    assert.equal((await open('')).at(), 'http://127.0.0.1:4999/', 'at the first start it opens the desk');
    for (const note of ['?busy=1', '?down=1']) {
      const { page, at } = await open(note);
      assert.equal(at(), `http://start.test/index.html${note}`, `with ${note} it leaves that to the program`);
      await page.locator('#restart').click();
      await page.waitForTimeout(800);
      assert.equal(at(), `http://start.test/index.html${note}`, 'also after Restart');
      assert.match(await page.locator('body').innerText(), /Rex Desk is back/);
    }
  } finally { await browser.close(); }
});
