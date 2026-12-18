// A page or file an agent shared can be saved, on the computer that made it and on another of the person's computers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { markdown } from '../ui/src/lib/markdown.ts';
import { fakeRelay, fakeSocket } from './helpers.js';
import { PhoneRelay } from '../src/phone-relay.js';
import { RELAY_OP } from '../src/phone-relay-frame.js';
import { KEEP_BYTES } from '../src/peer-files.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const ACCOUNT = 'user-1', RUN = '7a1e2f3c-4b5d-4e6f-8a9b-0c1d2e3f4a5b';
const DECK = '1796980000000-분기 보고서.html', BIG = '1796980000001-big-deck.html', LOG = 'run-output.log';
const deck = `<!doctype html><meta charset="utf-8"><title>Quarter deck</title><h1>Quarter deck</h1>`;
const saved = response => /attachment/.test(response.headers.get('content-disposition') || '');

test('a shared page in a chat reply has a Download link next to it that asks the server for the file itself', () => {
  const html = markdown(`[Quarter deck](/artifacts/${RUN}/deck.html)`);
  assert.match(html, /<button type="button" class="md-page" data-page-open="\/artifacts\/[^"]+\/deck\.html" title="Open full screen">/);
  assert.match(html, new RegExp(`<a class="md-page-dl" href="/artifacts/${RUN}/deck\\.html\\?download=1" download title="Download" aria-label="Download"></a>`));
});

test('a shared page shows inline in the same sandbox as the full view, and its title cannot break out of the frame', () => {
  const html = markdown(`[Deck" onload="alert(1)](/artifacts/${RUN}/deck.html)`);
  const frames = html.match(/<iframe [^>]*>/g) || [];
  assert.equal(frames.length, 1);
  assert.match(frames[0], /^<iframe class="md-page-frame" sandbox="allow-scripts" loading="lazy" src="\/artifacts\/[^"]+\/deck\.html" title="Preview of Deck&quot; onload=&quot;alert\(1\)">$/);
  assert.doesNotMatch(html, /allow-same-origin/);
  assert.equal(markdown('[Notes](/artifacts/x/notes.txt)').includes('<iframe'), false, 'only pages get a preview');
});

test('Download saves the real page, with a Korean name, here and on another computer through the relay, small or streamed', { timeout: 60000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-shared-dl-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  let deskA, deskB;
  try {
    deskB = await createApp({ dataDirectory: path.join(dir, 'b'), port: 0, requireAccount: false, runnerFactory });
    const folderB = path.join(deskB.store.media('artifacts'), RUN); mkdirSync(folderB, { recursive: true });
    const big = `${deck}<!--${'x'.repeat(KEEP_BYTES + 1024)}-->`;
    writeFileSync(path.join(folderB, DECK), deck); writeFileSync(path.join(folderB, BIG), big); writeFileSync(path.join(folderB, LOG), 'step 1 ok\n');
    const records = [{ id: 'deck', file: DECK, type: 'text/html', page: true }, { id: 'big', file: BIG, type: 'text/html', page: true }, { id: 'log', file: LOG, type: 'text/plain' }]
      .map(item => ({ ...item, runId: RUN, title: item.file, createdAt: new Date().toISOString() }));
    for (const item of records) deskB.store.put('artifact', item.id, item);
    const baseB = deskB.address || `http://127.0.0.1:${deskB.server.address().port}`;

    // On the computer that made it.
    const here = await fetch(`${baseB}/artifacts/${RUN}/${encodeURIComponent(DECK)}?download=1`, { redirect: 'manual' });
    assert.equal(here.status, 200, 'a download is not sent to the page viewer address'); assert.ok(saved(here), 'saved as a file, not shown');
    assert.match(here.headers.get('content-disposition'), new RegExp(`filename\\*=UTF-8''${encodeURIComponent('분기 보고서.html').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), 'the Korean name is kept, without the time stamp in front');
    assert.equal(await here.text(), deck, 'the real page');
    const viewed = await fetch(`${baseB}/artifacts/${RUN}/${encodeURIComponent(DECK)}`, { redirect: 'manual' });
    assert.equal(viewed.status, 303, 'without ?download it still opens in the viewer');

    // On another of the person's computers, through the relay.
    const socketB = fakeSocket(), relayB = new PhoneRelay(deskB.desk, { socket: () => socketB, port: () => deskB.server.address().port });
    deskB.desk.phoneRelay = relayB; deskB.desk.net.token = () => 'desk-b-token';
    relayB.save({ enabled: true, askCode: true }); relayB.start(); socketB.emit('open');
    socketB.play(RELAY_OP.WELCOME, 0, Buffer.from(JSON.stringify({ url: 'https://app.rexdesk.dev', account: ACCOUNT })));
    const relay = fakeRelay(new Map([[deskB.store.nodeId, socketB]]));
    deskA = await createApp({ dataDirectory: path.join(dir, 'a'), port: 0, requireAccount: false, runnerFactory, peerFetcher: relay.fetcher });
    deskA.desk.net.token = () => 'desk-a-token';
    deskA.desk.peers.cloudSeen = new Map([[deskB.store.nodeId, { node: deskB.store.nodeId, name: 'Home PC', at: Date.now(), agents: {} }]]);
    for (const item of records) deskA.store.put('artifact', item.id, item);
    const baseA = deskA.address || `http://127.0.0.1:${deskA.server.address().port}`;

    for (const [file, body] of [[DECK, deck], [BIG, big], [LOG, 'step 1 ok\n']]) {
      const there = await fetch(`${baseA}/artifacts/${RUN}/${encodeURIComponent(file)}?download=1`, { redirect: 'manual' });
      assert.equal(there.status, 200, `${file} comes from the other computer`); assert.ok(saved(there), `${file} is saved as a file`);
      assert.match(there.headers.get('content-disposition'), new RegExp(`filename\\*=UTF-8''${encodeURIComponent(file.replace(/^\d{10,}-/, '')).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), `${file} keeps its name`);
      assert.equal(await there.text(), body, `${file} arrives whole`);
    }
  } finally {
    await deskA?.close?.(); await deskB?.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
  }
});
