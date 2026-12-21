// L765: the chat info lists (Media, Files) of a chat that runs on another computer show every file the chat shared,
// not only those still in the last messages its copy carries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/server.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const RUN = 'e765b000-1b2c-4d3e-8f90-a1b2c3d4e5f6';

test('a chat copy carries what the chat shared, and the other computer lists it even after many later messages', { timeout: 60000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-shared-copy-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  let home, work;
  try {
    home = await createApp({ dataDirectory: path.join(dir, 'home'), port: 0, requireAccount: false, runnerFactory, catchUp: false });
    work = await createApp({ dataDirectory: path.join(dir, 'work'), port: 0, requireAccount: false, runnerFactory, catchUp: false });
    const agent = home.desk.specialists.create({ name: 'Deck Maker', purpose: 'Makes slide decks' });
    home.store.put('run', RUN, { id: RUN, title: 'Deck Maker', role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', createdAt: new Date().toISOString() });
    home.store.put('specialist', agent.id, { ...home.store.get('specialist', agent.id), runId: RUN });
    const deck = path.join(dir, 'deck.html'), chart = path.join(dir, 'chart.png');
    writeFileSync(deck, '<!doctype html><title>Deck</title><h1>Deck</h1>'); writeFileSync(chart, Buffer.from('89504e470d0a1a0a', 'hex'));
    home.desk.shareEvidence(RUN, { file: deck, title: 'Quarter review deck', page: true });
    home.desk.shareEvidence(RUN, { file: chart, title: 'Sign-up chart' });
    for (let i = 0; i < 200; i++) home.desk.message(RUN, `Progress note ${i + 1}.`);
    home.desk.peers.copyChat(RUN);
    // A long chat is read by a worker the first time; the copy is made when it is in.
    for (let n = 0; n < 500 && !home.store.get('chatcopy', RUN); n++) await new Promise(resolve => setTimeout(resolve, 20));

    const copy = home.store.get('chatcopy', RUN);
    assert.ok(!copy.events.some(event => /artifacts\//.test(event.text || '')), 'the sharing messages are past what the copy keeps');
    assert.deepEqual(copy.shared.map(item => item.title).sort(), ['Quarter review deck', 'Sign-up chart'], 'the copy names both shared files');
    assert.ok(copy.shared.every(item => !('data' in item) && !('runId' in item)), 'names only, never the file');

    // What sync carries to the other computer.
    for (const kind of ['specialist', 'chatcopy']) for (const item of home.store.list(kind)) work.store.put(kind, item.id, { ...item, node: home.store.nodeId });
    const state = await (await fetch(`${work.address}/api/state`)).json();
    const listed = state.artifacts.filter(item => item.runId === RUN);
    assert.equal(listed.length, 2, 'the other computer lists both');
    assert.ok(listed.find(item => item.page && /deck\.html$/.test(item.file)), 'the deck is listed as a page');
    assert.ok(listed.every(item => item.remote === home.store.nodeId), 'they say which computer holds them');

    // On the computer that runs the chat, its own records are listed once, not again from a copy.
    const own = (await (await fetch(`${home.address}/api/state`)).json()).artifacts.filter(item => item.runId === RUN);
    assert.equal(own.length, 2);
  } finally {
    await home?.close?.(); await work?.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
  }
});

test('a chat copied before this change is copied once more, so its shared list arrives without a new message', { timeout: 60000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-shared-copy-old-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  let home;
  try {
    home = await createApp({ dataDirectory: path.join(dir, 'home'), port: 0, requireAccount: false, runnerFactory, catchUp: false });
    const agent = home.desk.specialists.create({ name: 'Deck Maker', purpose: 'Makes slide decks' });
    home.store.put('run', RUN, { id: RUN, title: 'Deck Maker', role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', createdAt: new Date().toISOString() });
    const deck = path.join(dir, 'deck.html'); writeFileSync(deck, '<!doctype html><title>Deck</title>');
    home.desk.shareEvidence(RUN, { file: deck, title: 'Quarter review deck', page: true });
    home.desk.peers.copyChat(RUN);
    // As an older Rex Desk left it: a copy without the list and a mark in the old form.
    const copy = home.store.get('chatcopy', RUN); delete copy.shared; home.store.put('chatcopy', RUN, copy);
    const mark = home.store.get('copymark', RUN); home.store.put('copymark', RUN, { ...mark, key: mark.key.replace(/^s\d\|/, '').replace(/\|\d+$/, ''), hash: 'old' });
    home.desk.peers.copied = new Map();
    home.desk.peers.copyChat(RUN, home.store.list('artifact'));
    assert.equal(home.store.get('chatcopy', RUN).shared?.length, 1, 'the startup sweep fills in the list');
  } finally {
    await home?.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
  }
});
