import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';

// Through the phone relay, a desk that drops mid-answer leaves the phone a 200 whose body breaks off, and a reply can come back empty.
// Neither is an empty desk: the open chat, the chat list and the history stay on screen with the "Cannot reach" line, never "That chat is gone".
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DEVICES = [
  { name: 'phone', device: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE } },
  { name: 'desktop', device: { viewport: { width: 1280, height: 800 } } },
];

// A stand-in for the relay between the page and the desk: it passes everything on, or breaks the desk's reads the way a dropped relay does.
function relay(target) {
  const state = { mode: 'pass' };
  const server = http.createServer((request, response) => {
    const read = request.method === 'GET' && (/^\/api\/state\b/.test(request.url) || /^\/api\/runs\/[^/]+\/messages\b/.test(request.url));
    if (read && state.mode === 'cut') { response.writeHead(200, { 'content-type': 'application/json', 'content-length': '40000' }); response.write('{"runs":[{"id":"main-chat","ti'); setTimeout(() => response.socket.destroy(), 50); return; }
    if (read && state.mode === 'empty') { response.writeHead(200, { 'content-type': 'application/json', 'content-length': '0' }); response.end(); return; }
    const upstream = http.request({ host: '127.0.0.1', port: target, method: request.method, path: request.url, headers: request.headers }, reply => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response); });
    upstream.on('error', () => response.destroy());
    request.pipe(upstream);
    response.on('close', () => upstream.destroy());
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, state, port: server.address().port })));
}

for (const mode of ['cut', 'empty', 'blip']) for (const { name, device } of DEVICES) {
  const what = { cut: 'that drops mid-answer keeps the open chat and the list', empty: 'that answers empty keeps the open chat and the list', blip: 'that drops for a few seconds is not seen' }[mode];
  test(`a relay ${what} on the ${name}, never "gone"`, async () => {
    const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-relay-cut-'));
    const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
    const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
    app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
    const at = new Date().toISOString();
    app.store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
    app.store.put('run', 'side-chat', { id: 'side-chat', computer: thisComputer(), title: 'Side work chat', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
    app.store.event('side-chat', 'human-message', { text: 'Hello side chat' }, true);
    app.store.event('side-chat', 'agent-text', { text: 'Side chat reply is here.' }, true);
    const proxy = await relay(app.server.address().port);
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ ...device, serviceWorkers: 'block' });
      await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); });
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${proxy.port}/#/chat/side-chat`);
      await page.waitForFunction(() => document.body.innerText.includes('Side chat reply is here.'), null, { timeout: 20000 });
      if (mode === 'blip') {
        // The desk's line to the relay drops and dials back a few seconds later, as it does a few times a day: the phone rides it out unseen.
        await page.evaluate(() => { const look = () => { if (document.querySelector('.offline') || document.body.innerText.includes('That chat is gone')) window.sawTrouble = true; }; new MutationObserver(look).observe(document.body, { childList: true, subtree: true }); });
        proxy.state.mode = 'cut';
        app.store.event('side-chat', 'agent-text', { text: 'A later reply.' }, true);
        await new Promise(resolve => setTimeout(resolve, 8000));
        proxy.state.mode = 'pass';
        await page.waitForFunction(() => document.body.innerText.includes('A later reply.'), null, { timeout: 20000 });
        assert.equal(await page.evaluate(() => Boolean(window.sawTrouble)), false, 'a short drop shows no line and no gone screen');
        await context.close();
        return;
      }
      proxy.state.mode = mode;
      // A change on the desk makes the page read the desk again, through the broken relay.
      app.store.event('side-chat', 'agent-text', { text: 'A later reply.' }, true);
      await page.waitForFunction(() => document.querySelector('.offline') || document.body.innerText.includes('That chat is gone'), null, { timeout: 30000 });
      if (process.env.RELAY_CUT_SHOT) await page.screenshot({ path: path.join(process.env.RELAY_CUT_SHOT, `${mode}-${name}.png`) });
      const seen = await page.evaluate(() => document.body.innerText);
      assert.ok(!seen.includes('That chat is gone'), 'a broken read is not a gone chat');
      assert.ok(seen.includes('Side chat reply is here.'), 'the history stays on screen');
      assert.ok(seen.includes('Cannot reach your computer'), 'it says the computer is not answering');
      // The relay is back: the next read lands and the line goes.
      proxy.state.mode = 'pass';
      app.store.event('side-chat', 'agent-text', { text: 'Back again.' }, true);
      await page.waitForFunction(() => document.body.innerText.includes('Back again.') && !document.querySelector('.offline'), null, { timeout: 20000 });
      await context.close();
    } finally {
      await browser.close(); proxy.server.closeAllConnections?.(); proxy.server.close(); await app.close?.();
      if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
    }
  });
}
