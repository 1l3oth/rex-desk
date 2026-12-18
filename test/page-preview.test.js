// A page an agent shares reads inline in the chat at message width, in the same sandbox as the full view.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium, webkit, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';
import { webkitTurn } from './webkit-turn.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Report</title><style>body{color:#222;font:16px sans-serif;margin:16px}h1{font-size:20px}</style></head><body><h1>Weekly report</h1>${Array.from({ length: 60 }, (_, i) => `<p>Line ${i + 1} of the report.</p>`).join('')}<script>document.title = 'ran'; try { parent.document.title = 'escaped'; } catch {}</script></body></html>`;
const SHOTS = process.env.PAGE_PREVIEW_SHOTS || '';
const LOOKS = [
  { name: 'desktop-dark', engine: chromium, options: { viewport: { width: 1280, height: 800 } }, theme: 'dark' },
  { name: 'desktop-light', engine: chromium, options: { viewport: { width: 1280, height: 800 } }, theme: 'light' },
  { name: 'android', engine: chromium, options: { ...devices['Pixel 7'] }, theme: 'dark' },
  { name: 'iphone', engine: webkit, options: { ...devices['iPhone 15'] }, theme: 'light', relay: true },
  { name: 'iphone-app', engine: webkit, options: { ...devices['iPhone 15'] }, theme: 'dark', relay: true, app: true },
];
// The phone reaches the desk through the relay; this passes everything through like it does.
function relay(target) {
  const server = http.createServer((request, response) => {
    const upstream = http.request({ host: '127.0.0.1', port: target, method: request.method, path: request.url, headers: request.headers }, reply => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response); });
    upstream.on('error', () => response.destroy());
    request.pipe(upstream);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

test('a shared page shows inline at message width, scrolls inside, cannot reach Rex Desk, and still opens full screen', { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-page-preview-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  try {
    await fetch(`${app.address}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ ...app.store.config(), tourDismissed: true, name: 'Rex' }) });
    const runId = randomUUID();
    app.store.put('run', runId, { id: runId, role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: new Date().toISOString(), taskIds: [] });
    const file = path.join(dir, 'report.html'); writeFileSync(file, PAGE);
    app.desk.shareEvidence(runId, { file, title: 'Weekly report', note: 'What changed this week.', page: true });
    if (SHOTS) mkdirSync(SHOTS, { recursive: true });
    const way = await relay(app.server.address().port);
    for (const look of LOOKS) {
      const release = look.engine === webkit ? await webkitTurn() : () => {};
      const browser = await look.engine.launch();
      try {
        const context = await browser.newContext({ ...look.options, colorScheme: look.theme, serviceWorkers: 'block' });
        await context.addInitScript(({ theme, app }) => {
          localStorage.setItem('rex-desk-theme', theme); localStorage.setItem('rex-install-guide-seen', '1');
          if (!app) return;
          Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true });
          const media = window.matchMedia.bind(window);
          window.matchMedia = query => query.includes('display-mode: standalone') ? { matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : media(query);
        }, { theme: look.theme, app: !!look.app });
        const page = await context.newPage();
        await page.goto(`http://127.0.0.1:${look.relay ? way.port : app.server.address().port}/#/chat/${runId}`);
        const card = page.locator('.md-pagecard').first();
        await card.waitFor({ timeout: 30_000 });
        await card.scrollIntoViewIfNeeded();
        const frame = await (await page.locator('.md-page-frame').first().elementHandle()).contentFrame();
        await frame.waitForSelector('h1', { timeout: 15_000 });
        assert.equal(await page.locator('.md-page-frame').first().getAttribute('sandbox'), 'allow-scripts', `${look.name}: same sandbox as the full view`);
        assert.equal(await frame.evaluate(() => document.title), 'ran', `${look.name}: the page's own script runs`);
        assert.notEqual(await page.title(), 'escaped', `${look.name}: the page cannot reach Rex Desk`);
        const box = await card.boundingBox(), text = await page.locator('.msg:has(.md-pagecard) .md').first().boundingBox();
        assert.ok(box.width >= text.width - 2, `${look.name}: the preview is as wide as the message (${box.width} of ${text.width})`);
        const frameBox = await page.locator('.md-page-frame').first().boundingBox(), screen = page.viewportSize();
        assert.ok(frameBox.height >= 240 && frameBox.height <= 362 && frameBox.height <= screen.height * 0.56, `${look.name}: a fixed preview height (${frameBox.height})`);
        assert.ok(await frame.evaluate(() => document.documentElement.scrollHeight > innerHeight), `${look.name}: the long page scrolls inside the preview`);
        if (SHOTS && look.engine === webkit) await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;left:8px;bottom:8px;z-index:99999;padding:4px 8px;background:#000;color:#fff;font:12px sans-serif">Emulated, not a real iPhone</div>'));
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${look.name}.png`) });
        await page.locator('.md-pagecard .md-page').first().click();
        await page.locator('.page-view').waitFor({ timeout: 10_000 });
        assert.equal((await page.locator('.pv-bar b').textContent()).trim(), 'Weekly report', `${look.name}: Open full screen still opens the page`);
        await context.close();
      } finally { await browser.close(); release(); }
    }
    way.server.close();
  } finally {
    await app.close();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold the folder a moment */ }
  }
});
