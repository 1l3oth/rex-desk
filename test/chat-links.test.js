// L767: the chat info Links list shows every link a chat shared, on the computer that runs it and on another one, not only
// those in the last messages the page or the chat copy holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { linksOf, LINKS_KEEP } from '../src/chat-links.js';

const runnerFactory = () => ({ async start() {}, async interrupt() {}, close() {} });
const RUN = 'e767b000-1b2c-4d3e-8f90-a1b2c3d4e5f6';
const OLD = 'https://example.com/specs/quarter-plan?v=2';

test('a link shared 200 messages back is listed here and on another computer', { timeout: 60000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'rex-chat-links-'));
  const memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  let home, work;
  try {
    home = await createApp({ dataDirectory: path.join(dir, 'home'), port: 0, requireAccount: false, runnerFactory, catchUp: false });
    work = await createApp({ dataDirectory: path.join(dir, 'work'), port: 0, requireAccount: false, runnerFactory, catchUp: false });
    const agent = home.desk.specialists.create({ name: 'Link Keeper', purpose: 'Keeps links' });
    home.store.put('run', RUN, { id: RUN, title: 'Link Keeper', role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', createdAt: new Date().toISOString() });
    home.store.put('specialist', agent.id, { ...home.store.get('specialist', agent.id), runId: RUN });
    home.store.event(RUN, 'human-message', { text: 'Use https://docs.example.org/guide.' }, true);
    home.desk.message(RUN, `The plan is at ${OLD}, and the file at http://127.0.0.1:4317/artifacts/x/y.html stays out.`);
    for (let i = 0; i < 200; i++) home.desk.message(RUN, `Progress note ${i + 1}.`);
    home.desk.peers.copyChat(RUN);

    const page = await (await fetch(`${home.address}/api/runs/${RUN}/messages?limit=100`)).json();
    assert.ok(!page.some(event => String(event.text || event.message || '').includes(OLD)), 'the link is past the page the chat loads');
    const here = await (await fetch(`${home.address}/api/runs/${RUN}/links`)).json();
    assert.deepEqual(here.map(item => [item.url, item.you]), [['https://docs.example.org/guide', true], [OLD, false]], 'every link, in order, without the desk\'s own file');

    const copy = home.store.get('chatcopy', RUN);
    assert.ok(!copy.events.some(event => String(event.text || event.message || '').includes(OLD)), 'the link is past what the copy keeps');
    for (const kind of ['specialist', 'chatcopy']) for (const item of home.store.list(kind)) work.store.put(kind, item.id, { ...item, node: home.store.nodeId });
    const there = await (await fetch(`${work.address}/api/runs/${RUN}/links`)).json();
    assert.deepEqual(there.map(item => item.url), ['https://docs.example.org/guide', OLD], 'the other computer lists them too');
  } finally {
    await home?.close?.(); await work?.close?.();
    if (memory === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = memory;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
  }
});

test('the list keeps each link once, at its first share, and only the newest ones past the cap', () => {
  const events = [
    { kind: 'message', message: 'See https://a.example/x.', createdAt: '1' },
    { kind: 'tool-use', text: 'https://tool.example/hidden' },
    { kind: 'agent-text', text: 'Again https://a.example/x and https://b.example/y', createdAt: '2' }];
  assert.deepEqual(linksOf(events), [{ url: 'https://a.example/x', at: '1', you: false }, { url: 'https://b.example/y', at: '2', you: false }]);
  const many = Array.from({ length: LINKS_KEEP + 5 }, (_, i) => ({ kind: 'message', message: `https://n.example/${i}` }));
  const kept = linksOf(many);
  assert.equal(kept.length, LINKS_KEEP); assert.equal(kept[0].url, 'https://n.example/5');
});
