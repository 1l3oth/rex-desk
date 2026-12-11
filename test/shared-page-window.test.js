// L652: shared pages over the carry limit and pages that reload themselves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { PhoneRelay } from '../src/phone-relay.js';
import { relayFrame, readRelayFrame, RELAY_OP } from '../src/phone-relay-frame.js';
import { KEEP_BYTES } from '../src/peer-files.js';

// L652: a page an agent shared must always show, or show a clear card: never a blank window and never raw JSON.
const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const ACCOUNT = 'user-1', RUN = '5d0f3c2a-8b1e-4c6f-9a7d-2e4b6c8d0f12', PAGE = '1796980000000-launch-report.html';
const shots = process.env.REX_SHOT_DIR || '';
// Draws its words with script and reloads itself once, like the real pages agents make.
const pageHtml = (padding = 0) => `<!doctype html><meta charset="utf-8"><title>Launch report</title><body><h1 id="out">Loading</h1><script>
if (location.hash !== '#again') { location.hash = 'again'; location.reload(); } else { document.getElementById('out').textContent = 'Launch report, drawn by its script after a reload'; }
</script><!--${'x'.repeat(padding)}--></body>`;
function fakeSocket() {
  const listeners = {}, socket = { readyState: 1, onSend: () => {}, addEventListener: (name, fn) => { listeners[name] = fn; }, send: frame => socket.onSend(readRelayFrame(frame)), close() {}, emit: (name, event) => listeners[name]?.(event) };
  socket.play = (op, streamId, payload) => socket.emit('message', { data: relayFrame(op, streamId, payload) });
  return socket;
}
function fakeRelay(holders) {
  let next = 0; const streams = new Map(), asked = [];
  for (const [node, socket] of holders) socket.onSend = frame => {
    const stream = streams.get(frame.streamId); if (!stream) return;
    if (frame.op === RELAY_OP.RES) { const head = JSON.parse(frame.payload); stream.head(head); }
    else if (frame.op === RELAY_OP.RES_BODY) { if (frame.payload.length) stream.controller.enqueue(new Uint8Array(frame.payload)); else { stream.controller.close(); streams.delete(frame.streamId); } }
    else if (frame.op === RELAY_OP.ABORT) { stream.controller.error(new Error('aborted')); streams.delete(frame.streamId); }
    void node;
  };
  const fetcher = async (url, { headers = {} } = {}) => {
    const address = new URL(url), [, , , , node] = address.pathname.split('/');
    asked.push({ node, key: address.searchParams.get('key'), range: headers.range || '' });
    if (headers.authorization !== 'Bearer desk-a-token') return new Response('', { status: 401 });
    const socket = holders.get(decodeURIComponent(node)); if (!socket) return new Response('desk offline', { status: 503 });
    const streamId = (next += 2);
    return new Promise(resolve => {
      const stream = {}; let controller;
      const body = new ReadableStream({ start(c) { controller = c; }, cancel() { socket.play(RELAY_OP.ABORT, streamId, Buffer.from('{}')); streams.delete(streamId); } });
      stream.controller = { enqueue: chunk => controller.enqueue(chunk), close: () => controller.close(), error: error => controller.error(error) };
      stream.head = head => { const out = new Headers(); for (const [key, value] of Object.entries(head.headers || {})) out.set(key, String(value)); resolve(new Response([204, 304].includes(head.status) ? null : body, { status: head.status, headers: out })); };
      streams.set(streamId, stream);
      socket.play(RELAY_OP.REQ, streamId, Buffer.from(JSON.stringify({ method: 'GET', path: `/api/peer/file?key=${encodeURIComponent(address.searchParams.get('key'))}`, headers: headers.range ? { range: headers.range } : {}, device: { id: `desk.${address.searchParams.get('from')}`, name: 'A phone' }, account: { id: ACCOUNT }, end: true })));
    });
  };
  return { fetcher, asked };
}

async function framed(base, cookie, src, { phone = false, name = '' } = {}) {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1200, height: 800 } });
    if (cookie) await context.addCookies([{ name: 'rex_session', value: cookie, url: base }]);
    const page = await context.newPage();
    await page.goto(`${base}/offline.html`);
    // The page viewer: a frame in a sandbox with no origin, as in ui/src/components/chat/viewer.tsx.
    await page.evaluate(address => { document.body.innerHTML = ''; const frame = document.createElement('iframe'); frame.sandbox = 'allow-scripts'; frame.src = address; frame.style.cssText = 'border:0;width:100vw;height:100vh'; document.body.append(frame); }, src);
    const frame = page.frameLocator('iframe');
    let text = '';
    for (let i = 0; i < 40 && !/reload|Sign in|opens from Rex Desk/.test(text); i++) { await page.waitForTimeout(250); text = await frame.locator('body').innerText({ timeout: 2000 }).catch(() => ''); }
    if (shots && name) await page.screenshot({ path: path.join(shots, `${name}.png`) });
    return text;
  } finally { await browser.close(); }
}

test('a shared page that reloads itself keeps showing on this computer, and a refused page says what to do instead of raw JSON', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-shared-page-'));
  const memory = process.env.REX_DESK_MEMORY, data = process.env.REX_DATA_DIR; process.env.REX_DESK_MEMORY = path.join(dir, 'memory'); process.env.REX_DATA_DIR = path.join(dir, 'data');
  let app;
  try {
    app = await createApp({ port: 0 });
    const made = await fetch(`${app.address}/api/auth/create`, { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'person@example.com', passphrase: 'correct horse battery' }) });
    assert.equal(made.status, 200);
    const cookie = /rex_session=([^;]+)/.exec(made.headers.get('set-cookie') || '')?.[1]; assert.ok(cookie, 'signed in');
    const folder = path.join(app.store.media('artifacts'), RUN); mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, PAGE), pageHtml());
    app.store.put('artifact', 'page-1', { id: 'page-1', runId: RUN, file: PAGE, title: 'Launch report', type: 'text/html', page: true, createdAt: new Date().toISOString() });

    const first = await fetch(`${app.address}/artifacts/${RUN}/${PAGE}`, { headers: { Cookie: `rex_session=${cookie}` }, redirect: 'manual' });
    assert.equal(first.status, 303, 'a page opens at its keyed address');
    const keyed = first.headers.get('location'); assert.match(keyed, new RegExp(`^/artifacts/k/[\\w-]{32}/${RUN}/${PAGE}$`));
    const again = await fetch(app.address + keyed);
    assert.equal(again.status, 200, 'its address still opens with no sign-in cookie, as a reload in the sandbox sends none'); assert.match(await again.text(), /Launch report/);
    assert.match(again.headers.get('content-security-policy'), /sandbox allow-scripts/);

    const refused = await fetch(`${app.address}/artifacts/${RUN}/${PAGE}`);
    assert.equal(refused.status, 401); assert.match(refused.headers.get('content-type'), /text\/html/);
    const card = await refused.text(); assert.match(card, /This page opens from Rex Desk/); assert.doesNotMatch(card, /"error"|signIn/);
    const wrongKey = await fetch(app.address + keyed.replace(/\/k\/[\w-]{32}\//, `/k/${'A'.repeat(32)}/`));
    assert.equal(wrongKey.status, 401, 'a made-up key opens nothing');
    const otherRun = await fetch(app.address + keyed.replace(RUN, '00000000-0000-0000-0000-000000000000'));
    assert.equal(otherRun.status, 401, 'the key opens only its own run');
    assert.equal((await fetch(`${app.address}/api/state`)).status, 401, 'the API still needs the sign-in');

    for (const phone of [false, true]) {
      const text = await framed(app.address, cookie, `/artifacts/${RUN}/${PAGE}`, { phone, name: `l652-reload-${phone ? 'phone' : 'desktop'}` });
      assert.match(text, /drawn by its script after a reload/, `the page shows after reloading itself (${phone ? 'phone' : 'desktop'})`);
    }
  } finally {
    await app?.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    if (data === undefined) delete process.env.REX_DATA_DIR; else process.env.REX_DATA_DIR = data;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
  }
});

test('a 10.5 MB page shared on the other computer opens here with its script, streamed through the relay, on desktop and phone', { timeout: 180000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-shared-big-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  let deskA, deskB;
  try {
    deskB = await createApp({ dataDirectory: path.join(dir, 'b'), port: 0, requireAccount: false, runnerFactory });
    const folderB = path.join(deskB.store.media('artifacts'), RUN); mkdirSync(folderB, { recursive: true });
    const html = pageHtml(Math.round(10.5 * 1024 * 1024)); writeFileSync(path.join(folderB, PAGE), html);
    assert.ok(Buffer.byteLength(html) > KEEP_BYTES, 'over the carry limit, so it is streamed, not kept');
    const socketB = fakeSocket(), relayB = new PhoneRelay(deskB.desk, { socket: () => socketB, port: () => deskB.server.address().port });
    deskB.desk.phoneRelay = relayB; deskB.desk.net.token = () => 'desk-b-token';
    relayB.save({ enabled: true, askCode: true }); relayB.start(); socketB.emit('open');
    socketB.play(RELAY_OP.WELCOME, 0, Buffer.from(JSON.stringify({ url: 'https://app.rexdesk.dev', account: ACCOUNT })));

    const relay = fakeRelay(new Map([[deskB.store.nodeId, socketB]]));
    deskA = await createApp({ dataDirectory: path.join(dir, 'a'), port: 0, requireAccount: false, runnerFactory, peerFetcher: relay.fetcher });
    deskA.desk.net.token = () => 'desk-a-token';
    deskA.desk.peers.cloudSeen = new Map([[deskB.store.nodeId, { node: deskB.store.nodeId, name: 'Laptop', at: Date.now(), agents: {} }]]);
    deskA.store.put('artifact', 'page-1', { id: 'page-1', runId: RUN, file: PAGE, title: 'Launch report', type: 'text/html', page: true, createdAt: new Date().toISOString() });
    const base = deskA.address || `http://127.0.0.1:${deskA.server.address().port}`;

    const opened = await fetch(`${base}/artifacts/${RUN}/${PAGE}`);
    assert.equal(opened.status, 200); assert.equal(Buffer.byteLength(await opened.text()), Buffer.byteLength(html), 'all of it arrives');
    assert.match(opened.headers.get('content-security-policy'), /sandbox allow-scripts/, 'its script may run, as when it is opened where it was made');
    assert.equal(existsSync(path.join(deskA.store.media('artifacts'), RUN, PAGE)), false, 'streamed, not copied');
    for (const phone of [false, true]) {
      const text = await framed(base, '', `/artifacts/${RUN}/${PAGE}`, { phone, name: `l652-big-${phone ? 'phone' : 'desktop'}` });
      assert.match(text, /drawn by its script/, `the big page shows its words (${phone ? 'phone' : 'desktop'})`);
    }
    // The other computer goes off: a clear card with its name, never a blank window.
    socketB.readyState = 3; deskA.desk.peerFiles.fetcher = async () => new Response('desk offline', { status: 503 });
    const off = await fetch(`${base}/artifacts/${RUN}/${PAGE}`);
    assert.equal(off.status, 404); assert.match(await off.text(), /Laptop, which is offline/);
  } finally {
    await deskA?.close?.(); await deskB?.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
  }
});
