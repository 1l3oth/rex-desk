import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { webkit, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { thisComputer } from '../src/store.js';
import { webkitTurn } from './webkit-turn.js';

// Over the phone relay a busy desk is megabytes, and on an iPhone it took longer than the page's 20 s limit to come in. The limit
// cut the read off part way every time, so Safari and the home-screen app never showed a chat. The limit is now only for the desk
// to start answering: a desk that answers at once and takes 24 s to arrive still opens, in WebKit on an iPhone.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const SLOW_MS = 24000;

function slowRelay(target) {
  const server = http.createServer((request, response) => {
    const upstream = http.request({ host: '127.0.0.1', port: target, method: request.method, path: request.url, headers: request.headers }, reply => {
      if (!(request.method === 'GET' && /^\/api\/state\b/.test(request.url) && reply.statusCode === 200)) { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response); return; }
      const parts = []; reply.on('data', chunk => parts.push(chunk));
      reply.on('end', () => {
        // The answer starts at once and comes in slowly, as a big desk does on a phone line.
        const body = Buffer.concat(parts), steps = 24, size = Math.ceil(body.length / steps);
        response.writeHead(200, reply.headers);
        let at = 0; const timer = setInterval(() => {
          if (response.destroyed) return clearInterval(timer);
          response.write(body.subarray(at, at + size)); at += size;
          if (at >= body.length) { clearInterval(timer); response.end(); }
        }, SLOW_MS / steps);
      });
    });
    upstream.on('error', () => response.destroy());
    request.pipe(upstream);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

test('an iPhone in WebKit opens the chats when the desk comes in slower than 20 s over the relay', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-relay-slow-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory });
  app.store.saveConfig({ ...app.store.config(), tourDismissed: true });
  const at = new Date().toISOString();
  app.store.put('run', 'main-chat', { id: 'main-chat', role: 'coordinator', main: true, computer: thisComputer(), title: 'Rex Agent', provider: 'claude', state: 'completed', createdAt: at, taskIds: [] });
  app.store.event('main-chat', 'human-message', { text: 'Hello Rex' }, true);
  app.store.event('main-chat', 'agent-text', { text: 'Main chat reply is here.' }, true);
  const relay = await slowRelay(app.server.address().port);
  let release, browser;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
    await context.addInitScript(() => { localStorage.setItem('rex-install-guide-seen', '1'); });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${relay.port}/#/chat`);
    // A phone starts on its chat list: the list must come, then the chat opens from it.
    const listed = await page.waitForFunction(() => !document.body.innerText.includes('Opening Rex Desk') && document.body.innerText.includes('Rex Agent'), null, { timeout: 60000 }).then(() => true, () => false);
    const text = await page.evaluate(() => document.body.innerText.slice(0, 300));
    assert.ok(listed, `the chat list opens after a slow desk read; the page showed: ${JSON.stringify(text)}`);
    await page.getByText('Rex Agent', { exact: true }).first().click();
    await page.waitForFunction(() => document.body.innerText.includes('Main chat reply is here.'), null, { timeout: 20000 });
    assert.ok(!(await page.evaluate(() => document.body.innerText)).includes('That chat is gone'));
    await context.close();
  } finally {
    await browser?.close(); release?.(); relay.server.closeAllConnections?.(); relay.server.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
  }
});
