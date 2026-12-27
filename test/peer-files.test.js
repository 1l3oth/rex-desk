import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { fakeRelay, fakeSocket } from './helpers.js';
import { PhoneRelay } from '../src/phone-relay.js';
import { RELAY_OP } from '../src/phone-relay-frame.js';
import { PEER_FILE_MAX } from '../src/peer-files.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const ACCOUNT = 'user-1', RUN = '96246b25-cf97-4d17-a70b-9b3e290bf160', VIDEO = '1795570251060-stanford-agents.mp4', PICTURE = '1795570000000-cover.png';
const REAL = 'D:\\Rex Desk\\artifacts\\96246b25-cf97-4d17-a70b-9b3e290bf160\\1795570251060-stanford-agents.mp4';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('a 40 MB video and a picture made on the other computer open here through the relay, and the reason shows when they cannot', { timeout: 180000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-peer-files-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  let deskA, deskB, browser;
  try {
    deskB = await createApp({ dataDirectory: path.join(dir, 'b'), port: 0, requireAccount: false, runnerFactory });
    deskB.store.saveConfig({ ...deskB.store.config(), tourDismissed: true });
    const folderB = path.join(deskB.store.media('artifacts'), RUN); mkdirSync(folderB, { recursive: true });
    const video = path.join(folderB, VIDEO);
    if (existsSync(REAL)) copyFileSync(REAL, video); else writeFileSync(video, randomBytes(40 * 1024 * 1024));
    const picture = randomBytes(300 * 1024); writeFileSync(path.join(folderB, PICTURE), picture);
    const videoBytes = readFileSync(video), size = videoBytes.length;
    assert.ok(size > 25 * 1024 * 1024, 'the video is over the cloud backup limit, like the real one');
    const socketB = fakeSocket(), relayB = new PhoneRelay(deskB.desk, { socket: () => socketB, port: () => deskB.server.address().port });
    deskB.desk.phoneRelay = relayB; deskB.desk.net.token = () => 'desk-b-token';
    relayB.save({ enabled: true }); relayB.start(); socketB.emit('open');
    socketB.play(RELAY_OP.WELCOME, 0, Buffer.from(JSON.stringify({ url: 'https://app.rexdesk.dev', account: ACCOUNT })));
    assert.equal(relayB.view().state, 'online');

    const relay = fakeRelay(new Map([[deskB.store.nodeId, socketB]]));
    deskA = await createApp({ dataDirectory: path.join(dir, 'a'), port: 0, requireAccount: false, runnerFactory, peerFetcher: relay.fetcher });
    deskA.store.saveConfig({ ...deskA.store.config(), tourDismissed: true });
    deskA.desk.net.token = () => 'desk-a-token';
    deskA.desk.peers.cloudSeen = new Map([[deskB.store.nodeId, { node: deskB.store.nodeId, name: 'Rex Laptop', at: Date.now(), agents: {} }]]);
    deskA.store.put('artifact', 'video-1', { id: 'video-1', runId: RUN, file: VIDEO, title: 'Stanford free AI agents course', type: 'video/mp4', createdAt: new Date().toISOString() });
    const base = deskA.address || `http://127.0.0.1:${deskA.server.address().port}`, localVideo = path.join(deskA.store.media('artifacts'), RUN, VIDEO);
    assert.equal(existsSync(localVideo), false);

    const thumb = await fetch(`${base}/artifacts/${RUN}/${PICTURE}`);
    assert.equal(thumb.status, 200); assert.equal(sha(Buffer.from(await thumb.arrayBuffer())), sha(picture));
    assert.ok(existsSync(path.join(deskA.store.media('artifacts'), RUN, PICTURE)), 'the thumbnail is kept on this computer');

    const first = await fetch(`${base}/artifacts/${RUN}/${VIDEO}`, { headers: { range: 'bytes=0-1023' } });
    assert.equal(first.status, 206); assert.equal(first.headers.get('content-range'), `bytes 0-1023/${size}`);
    assert.equal(sha(Buffer.from(await first.arrayBuffer())), sha(videoBytes.subarray(0, 1024)));
    const middle = Math.floor(size / 2), seek = await fetch(`${base}/artifacts/${RUN}/${VIDEO}`, { headers: { range: `bytes=${middle}-${middle + 65535}` } });
    assert.equal(seek.status, 206); assert.equal(sha(Buffer.from(await seek.arrayBuffer())), sha(videoBytes.subarray(middle, middle + 65536)));
    const whole = await fetch(`${base}/artifacts/${RUN}/${VIDEO}`);
    assert.equal(whole.status, 200); assert.equal(Number(whole.headers.get('content-length')), size);
    assert.equal(sha(Buffer.from(await whole.arrayBuffer())), sha(videoBytes), 'all 40 MB arrive unchanged');
    assert.equal(existsSync(localVideo), false, 'a big video is streamed, not copied to this computer');

    const opened = await (await fetch(`${base}/api/files/open?path=${encodeURIComponent(`/artifacts/${RUN}/${VIDEO}`)}`)).json();
    assert.equal(opened.kind, 'video'); assert.equal(opened.size, size); assert.equal(opened.remote, true);
    const raw = await fetch(`${base}/api/files/raw?path=${encodeURIComponent(opened.path)}`, { headers: { range: 'bytes=100-199' } });
    assert.equal(raw.status, 206); assert.equal(sha(Buffer.from(await raw.arrayBuffer())), sha(videoBytes.subarray(100, 200)));

    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, bypassCSP: true })).newPage();
    await page.goto(`${base}/`);
    await page.waitForFunction(() => document.querySelector('#draft, .composer, main'), null, { timeout: 20000 });
    await page.evaluate(file => { const link = document.createElement('a'); link.dataset.fileOpen = file; link.href = file; link.id = 'open-l112'; link.textContent = 'video'; document.body.append(link); }, `/artifacts/${RUN}/${VIDEO}`);
    await page.locator('#open-l112').click();
    const player = page.locator('.fw-media video');
    await player.waitFor({ state: 'attached', timeout: 20000 });
    const played = await player.evaluate(async element => {
      element.muted = true;
      await new Promise((resolve, reject) => { if (element.readyState >= 1) resolve(); element.addEventListener('loadedmetadata', resolve, { once: true }); element.addEventListener('error', () => reject(new Error(`video error ${element.error?.code}`)), { once: true }); setTimeout(() => reject(new Error('no metadata')), 30000); });
      element.currentTime = Math.min(30, element.duration / 2);
      await new Promise(resolve => { element.addEventListener('seeked', resolve, { once: true }); setTimeout(resolve, 15000); });
      return { duration: element.duration, at: element.currentTime, width: element.videoWidth, ready: element.readyState };
    }).catch(error => ({ error: error.message }));
    if (existsSync(REAL)) {
      assert.ok(!played.error, played.error); assert.ok(played.duration > 60, `the real 1:33 video reports its length (${played.duration})`);
      assert.ok(played.width > 0 && played.ready >= 1, 'a frame is there after seeking');
    }
    await page.screenshot({ path: path.join(process.env.REX_SHOT_DIR || dir, 'l112-phone-video.png') });

    socketB.readyState = 3; const offline = fakeRelay(new Map());
    deskA.desk.peerFiles.fetcher = offline.fetcher;
    const other = `${RUN}/1795570300000-other.mp4`;
    const gone = await fetch(`${base}/api/files/open?path=${encodeURIComponent(`/artifacts/${other}`)}`);
    const said = (await gone.json()).error;
    assert.match(said, /on Rex Laptop, which is offline/);
    const page404 = await fetch(`${base}/artifacts/${other}`);
    assert.equal(page404.status, 404); assert.match(await page404.text(), /which is offline/);
    // Download asks for the file itself: the reason comes as words the app shows, never as a page the window would drop silently (L824).
    const download404 = await fetch(`${base}/artifacts/${other}?download=1`);
    assert.equal(download404.status, 404); assert.match(download404.headers.get('content-type'), /json/);
    const why = await download404.json();
    assert.equal(why.title, 'This file is on your other computer.'); assert.match(why.body, /on Rex Laptop, which is offline/);
    assert.equal(why.reason, 'offline'); assert.equal(why.holder, 'Rex Laptop'); assert.equal(why.retry, false, 'a computer that is off is not worth a Try again');

    deskA.desk.peerFiles.fetcher = async () => new Response('x', { status: 206, headers: { 'content-range': `bytes 0-0/${PEER_FILE_MAX + 1}` } });
    const huge = await (await fetch(`${base}/api/files/open?path=${encodeURIComponent(`/artifacts/${RUN}/1795570400000-huge.mp4`)}`)).json();
    assert.match(huge.error, /too large to open from another computer/);

    const phoneAsk = await fetch(`${deskB.address || `http://127.0.0.1:${deskB.server.address().port}`}/api/peer/file?key=${encodeURIComponent(`data/artifacts/${RUN}/${PICTURE}`)}`, { headers: { 'x-rex-relay': relayB.secret, 'x-rex-relay-device': 'abc123', 'x-rex-relay-account': ACCOUNT } });
    assert.equal(phoneAsk.status, 403);
    const otherAccount = await fetch(`${deskB.address || `http://127.0.0.1:${deskB.server.address().port}`}/api/peer/file?key=${encodeURIComponent(`data/artifacts/${RUN}/${PICTURE}`)}`, { headers: { 'x-rex-relay': relayB.secret, 'x-rex-relay-device': 'desk.someone', 'x-rex-relay-account': 'user-2' } });
    assert.notEqual(otherAccount.status, 200);
    const escape = await fetch(`${deskB.address || `http://127.0.0.1:${deskB.server.address().port}`}/api/peer/file?key=${encodeURIComponent('data/artifacts/../desk.sqlite')}`, { headers: { 'x-rex-relay': relayB.secret, 'x-rex-relay-device': 'desk.node-a', 'x-rex-relay-account': ACCOUNT } });
    assert.equal(escape.status, 404);
  } finally {
    await browser?.close(); await deskA?.close?.(); await deskB?.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { }
  }
});

test('without Rex Desk Plus no file is asked from another computer, and the note says where it is', async () => {
  const { PeerFiles } = await import('../src/peer-files.js');
  let called = 0;
  const desk = { store: { nodeId: 'me', get: () => null, cloud: { files: { plus: () => false } } }, net: { token: () => 'session' }, peers: { settings: () => ({ peers: [{ id: 'other' }] }) } };
  const peers = new PeerFiles(desk, { fetcher: async () => { called += 1; return { status: 200, headers: new Headers() }; } });
  assert.equal(await peers.ask('data/artifacts/run-1/shot.png'), null);
  assert.equal(called, 0, 'no call');
  assert.match(peers.say('data/artifacts/run-1/shot.png', 'shot.png'), /shot\.png is on another computer/);
});

test('the note tells apart a computer that is off, one that is on but did not answer, a broken link, a phone link turned off and a removed file', async () => {
  const { PeerFiles, RETRY_REASONS } = await import('../src/peer-files.js');
  const { evidenceId } = await import('../src/peers.js');
  const key = 'data/artifacts/run-1/1797298173709-deck.html', hint = evidenceId('run-1', '1797298173709-deck.html');
  const records = { [`chatfile:${hint}`]: { node: 'work' } };
  const desk = { store: { nodeId: 'me', get: (kind, id) => records[`${kind}:${id}`] || null }, net: { token: () => 'session' }, peers: { settings: () => ({ peers: [] }), cloudSeen: new Map([['work', { name: 'Work PC' }], ['spare', { name: 'Spare' }]]), lastHeard: () => 0 } };
  const answer = (byNode) => async url => { const node = new URL(url).pathname.split('/')[4], got = byNode[node]; if (got instanceof Error) throw got; return new Response('', { status: got }); };
  const reason = async byNode => { const peers = new PeerFiles(desk, { fetcher: answer(byNode) }); assert.equal(await peers.ask(key), null); return { ...peers.why(key), text: peers.say(key) }; };

  const off = await reason({ work: 503, spare: 404 });
  assert.equal(off.reason, 'offline'); assert.match(off.text, /deck\.html is on Work PC, which is offline/);
  const silent = await reason({ work: 504, spare: 404 });
  assert.equal(silent.reason, 'no-answer'); assert.match(silent.text, /^Work PC is on, but it did not send deck\.html in time/);
  const broken = await reason({ work: new Error('fetch failed'), spare: 404 });
  assert.equal(broken.reason, 'failed'); assert.match(broken.text, /^Work PC is on, but the link to it failed/);
  const phones = await reason({ work: 403, spare: 404 });
  assert.equal(phones.reason, 'phones-off'); assert.match(phones.text, /Work PC has its phone link turned off/);
  const removed = await reason({ work: 404, spare: 404 });
  assert.equal(removed.reason, 'deleted'); assert.match(removed.text, /deck\.html is no longer on Work PC: it was removed there/);
  delete records[`chatfile:${hint}`];
  assert.equal((await reason({ work: 404, spare: 404 })).reason, 'not-found', 'without knowing which computer made it, a 404 is not called removed');
  assert.deepEqual(RETRY_REASONS, ['no-answer', 'failed']);
});
