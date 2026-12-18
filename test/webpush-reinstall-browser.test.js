import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createECDH } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { webkit, devices } from 'playwright';
import { createApp } from '../src/server.js';
import { webkitTurn } from './webkit-turn.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const keys = () => ({ p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') });
const KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

// The phone reaches the desk through the relay, which gives up after 30 s; this one passes everything through like it.
function relay(target) {
  const server = http.createServer((request, response) => {
    const upstream = http.request({ host: '127.0.0.1', port: target, method: request.method, path: request.url, headers: request.headers }, reply => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response); });
    upstream.setTimeout(30000, () => { upstream.destroy(); response.writeHead(504); response.end('desk did not answer'); });
    upstream.on('error', () => response.destroy());
    request.pipe(upstream);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

test('iPhone: a reinstalled Home Screen app opens on Chats and asks to turn notifications on there; the tap subscribes and saves this phone (Orbit c74d5fbc)', { timeout: 150000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-wp-reinstall-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, catchUp: false, runnerFactory });
  const { store, desk } = app;
  store.saveConfig({ ...store.config(), tourDismissed: true });
  desk.specialists.ensureMain();
  const saved = [], push = desk.notifier.webPush;
  push.token = () => 'desk-key';
  push.call = async (method, pathname, body) => {
    if (pathname === '/v1/push/key') return { publicKey: KEY };
    if (pathname === '/v1/push/phones' && method === 'POST') { saved.push(body); return { id: 'new-iphone', name: body.name }; }
    if (pathname === '/v1/push/phones') return { phones: [{ id: 'old-iphone', name: 'iPhone', keys: keys() }, ...(saved.length ? [{ id: 'new-iphone', name: 'iPhone', keys: keys() }] : [])] };
    if (pathname === '/v1/push/send') return { sent: ['new-iphone'], gone: [], failed: [] };
    return {};
  };
  const way = await relay(app.server.address().port);
  let release, browser;
  try {
    release = await webkitTurn(); browser = await webkit.launch();
    const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'en-US', serviceWorkers: 'block' });
    // A fresh install: Home Screen app, nothing stored, permission not asked yet, no subscription on this phone.
    await context.addInitScript(key => {
      localStorage.setItem('rex-install-guide-seen', '1'); localStorage.setItem('rex-lang', 'en');
      const media = window.matchMedia.bind(window);
      window.matchMedia = query => query.includes('standalone') ? { matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : media(query);
      window.__asked = 0;
      window.Notification = class { static permission = 'default'; static async requestPermission() { window.__asked++; window.Notification.permission = 'granted'; return 'granted'; } };
      window.PushManager = class {};
      const pushManager = { sub: null, async getSubscription() { return this.sub; }, async subscribe() { this.sub = { toJSON: () => ({ endpoint: 'https://web.push.apple.com/new', keys: { p256dh: key, auth: 'YXV0aA' } }) }; return this.sub; } };
      Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve({ pushManager }), getRegistration: async () => ({ pushManager }), register: async () => ({ pushManager }), addEventListener() {}, removeEventListener() {} } });
    }, KEY);
    const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${way.port}/`);
    const card = page.locator('.rail-scroll > [data-wp-card]');
    await card.waitFor({ timeout: 30000 });
    assert.match(await card.innerText(), /Get notified on this iPhone/);
    assert.equal(await page.evaluate(() => window.__asked), 0, 'nothing is asked before the tap');
    const fit = await card.evaluate(element => { const box = element.getBoundingClientRect(); return { left: box.left, right: box.right, width: innerWidth }; });
    assert.ok(fit.left >= 8 && fit.right <= fit.width - 8, `the card sits inside the list margins: ${JSON.stringify(fit)}`);
    await card.getByRole('button', { name: 'Turn on' }).click();
    await card.getByText('On for this phone').waitFor({ timeout: 20000 });
    assert.equal(await page.evaluate(() => window.__asked), 1, 'the tap asked once');
    assert.equal(saved.length, 1); assert.equal(saved[0].endpoint, 'https://web.push.apple.com/new'); assert.equal(saved[0].name, 'iPhone');
    assert.equal(await page.evaluate(() => localStorage.getItem('rex-webpush-phone')), 'new-iphone');
    if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, 'reinstall-iphone.png') });
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser?.close(); release?.(); way.server.closeAllConnections?.(); way.server.close(); await app.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the desk may still hold a file a moment */ }
  }
});
