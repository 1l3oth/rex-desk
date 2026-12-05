import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { chatFileId } from '../src/peers.js';

// One account on two computers, with a pretend cloud that holds rex_chat and the shared records (docs/design/cross-device-chat.md).
const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-chat-${label}-`));
const waitFor = async predicate => { for (let attempt = 0; attempt < 240; attempt++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('timed out'); };

function account() {
  const hub = { chat: new Map(), shared: new Map() };
  const make = name => {
    const projects = temporary(`${name}-projects`), directory = path.join(projects, 'shop');
    mkdirSync(path.join(directory, '.git'), { recursive: true }); writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop' }));
    const turns = [];
    const desk = new Desk(new Store(temporary(name)), { root: temporary(`${name}-root`), memoryDirectory: temporary(`${name}-memory`),
      runnerFactory: options => ({ start: async prompt => { turns.push(prompt); options.event('session', { sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3' }); options.event('agent-text', { text: `${name} answers` }); }, interrupt: async () => {} }) });
    const store = desk.store;
    store.cloud = {
      ready: true, enabled: true, record(kind, id, value) { if (value?._v) hub.shared.set(`${kind}/${id}`, { kind, id, value, v: value._v }); }, remove() {}, event() {}, schedule() {}, shared() {}, enqueue() {},
      chatEvent(row) {
        if (!store.sharesEvent(row)) return;
        hub.chat.set(row.uid, { uid: row.uid, run_id: row.run_id, kind: row.kind, visible: row.visible, value: row.value, created_at: row.created_at, v: store.stamp(), node: store.nodeId, deleted: 0 });
        store.db.prepare('UPDATE events SET pushed=1 WHERE uid=?').run(row.uid);
      },
      removeChatEvent(uid, runId) { if (store.syncedChat(runId)) hub.chat.set(uid, { uid, run_id: runId, v: store.stamp(), node: store.nodeId, deleted: 1 }); },
      async pullChat(since) { return [...hub.chat.values()].filter(row => row.v > since && row.node !== store.nodeId).sort((a, b) => a.v.localeCompare(b.v)); },
    };
    desk.memory.scan({ roots: [projects] });
    return { desk, store, turns };
  };
  const a = make('a'), b = make('b');
  // Shared records arrive as the cloud brings them (what Peers.pullTurso does).
  const records = (to, from) => to.desk.peers.applyAll([...hub.shared.values()].filter(row => row.value.node !== to.store.nodeId || row.value._v.endsWith(from.store.nodeId)).map(row => ({ kind: row.kind, id: row.id, value: row.value })));
  return { hub, a, b, records };
}
const texts = (store, runId) => store.events(runId, { visible: true }).filter(event => ['human-message', 'agent-text'].includes(event.kind)).map(event => event.text);
const idle = (desk, runId) => waitFor(() => !['starting', 'running', 'queued'].includes(desk.store.get('run', runId)?.state));

test('an agent has one chat on both computers: the whole history arrives, and a message from the other computer shows once', async () => {
  const { a, b, records } = account();
  const dara = a.desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
  await a.desk.specialistTurn(dara.id, { prompt: 'Fix the refund bug' });
  const runId = a.store.get('specialist', dara.id).runId;
  await idle(a.desk, runId);
  // Written before chats were shared: more than the old 160-message copy.
  a.store.importEvents(runId, Array.from({ length: 200 }, (_, index) => ({ kind: 'agent-text', text: `step ${index}`, visible: true })));
  a.desk.peers.pushChats();
  records(b, a);
  await b.desk.peers.pullChats();
  assert.deepEqual(texts(b.store, runId), texts(a.store, runId), 'the home laptop has the whole chat');
  assert.equal(texts(b.store, runId).length, 202);

  a.desk.peers.copyChat(runId); records(b, a);
  const copy = b.desk.peers.chatCopy(runId);
  await b.desk.peers.chatAction(copy, 'say', { text: 'Is it done?' });
  assert.equal(texts(b.store, runId).at(-1), 'Is it done?', 'it shows at once where it was typed');
  records(a, b);
  await a.desk.peers.pullChats();
  await waitFor(() => a.store.list('peercmd').every(item => item.done));
  await idle(a.desk, runId);
  assert.equal(texts(a.store, runId).filter(text => text === 'Is it done?').length, 1, 'once on the computer running the agent');
  assert.ok(a.turns.some(turn => /Is it done\?/.test(turn)), `and the agent got it ${JSON.stringify(a.store.list('peercmd').map(item => item.error))} ${JSON.stringify(a.turns.map(turn => String(turn).slice(-60)))}`);
  await b.desk.peers.pullChats();
  assert.deepEqual(texts(b.store, runId), texts(a.store, runId), 'both computers show the same chat');
  assert.equal(texts(b.store, runId).at(-1), 'a answers');
});

test('the mode picked on the other computer reaches the agent: a Codex chat set to Full access there runs without asking here', async () => {
  const { a, b, records } = account();
  const dara = a.desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
  await a.desk.specialistTurn(dara.id, { prompt: 'Fix the refund bug' });
  const runId = a.store.get('specialist', dara.id).runId;
  await idle(a.desk, runId);
  // As after switching a Claude chat in Auto to Codex: no mode kept, so the agent's computer falls back to its own default.
  a.store.put('run', runId, { ...a.store.get('run', runId), provider: 'codex', permissionMode: '', sessionId: '' });
  // The AI check before a turn reads the real Codex history; it is not what this test is about.
  a.desk.codexThread = () => 'here';
  const modes = [], make = a.desk.runnerFactory;
  a.desk.runnerFactory = options => { modes.push(options.run.permissionMode); return make(options); };
  const send = async input => {
    a.desk.peers.copyChat(runId); records(b, a);
    await b.desk.peers.chatAction(b.desk.peers.chatCopy(runId), 'say', input);
    const before = modes.length;
    records(a, b); await a.desk.peers.pullChats();
    await waitFor(() => modes.length > before); await idle(a.desk, runId);
    return modes.at(-1);
  };
  assert.equal(await send({ text: 'one' }), 'auto', 'nobody picked: the default Auto is Codex Auto-review, which asks only for what its reviewer turns down');
  assert.equal(await send({ text: 'two', provider: 'codex', permissionMode: 'bypassPermissions' }), 'bypassPermissions');
  assert.equal(await send({ text: 'three' }), 'bypassPermissions', 'the chat keeps the pick');
  assert.equal(await send({ text: 'four', provider: 'codex', permissionMode: 'manual' }), 'manual', 'Workspace still asks');
  assert.equal(await send({ text: 'five', provider: 'claude', permissionMode: 'bypassPermissions' }), 'manual', 'a mode picked for another AI is not applied');
});

test('a message that waited more than a day is not acted on late, and the chat says why', async () => {
  const { a, b, records } = account();
  const dara = a.desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
  await a.desk.specialistTurn(dara.id, { prompt: 'Hello' });
  const runId = a.store.get('specialist', dara.id).runId;
  await idle(a.desk, runId);
  a.desk.peers.copyChat(runId); records(b, a);
  await b.desk.peers.chatAction(b.desk.peers.chatCopy(runId), 'say', { text: 'old news' });
  const command = b.store.list('peercmd')[0];
  b.store.put('peercmd', command.id, { ...command, at: new Date(Date.now() - 2 * 86400000).toISOString() });
  records(a, b);
  await waitFor(() => a.store.list('peercmd').every(item => item.done));
  assert.match(a.store.list('peercmd')[0].error, /more than a day/);
  assert.equal(a.turns.length, 1, 'the agent did not get it');
});

test('a chat that went two ways on two computers is flagged, and the person picks the one every computer keeps', async () => {
  for (const keep of ['a', 'b']) {
    const { a, b, records } = account();
    const dara = a.desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
    await a.desk.specialistTurn(dara.id, { prompt: 'Work laptop story' });
    const runId = a.store.get('specialist', dara.id).runId;
    await idle(a.desk, runId);
    records(b, a);
    // Before chats were shared, the home laptop wrote its own messages in the same chat.
    b.store.event(runId, 'human-message', { text: 'Home laptop story' }, true);
    b.store.db.prepare('UPDATE events SET pushed=NULL').run();
    assert.deepEqual(b.desk.chatSplits.detect(), [dara.id], 'the home laptop opens the question');
    await assert.rejects(() => b.desk.peers.chatAction({ id: runId, node: a.store.nodeId, agentId: dara.id }, 'say', { text: 'hi' }), /Pick the one to keep/);
    records(a, b); a.desk.chatSplits.detect();
    a.desk.peers.pushChats();
    assert.equal(a.store.get('chatsplit', dara.id).sides.length, 2, 'the work laptop adds its side');
    records(b, a);
    const split = b.store.get('chatsplit', dara.id);
    assert.ok(split.sides.every(side => side.messages >= 1 && side.lastText));
    const picker = keep === 'a' ? a : b, other = keep === 'a' ? b : a;
    picker.desk.chatSplits.pick(dara.id, picker.store.nodeId);
    records(other, picker); other.desk.chatSplits.settleAll();
    picker.desk.peers.pushChats(); other.desk.peers.pushChats();
    await a.desk.peers.pullChats(); await b.desk.peers.pullChats();
    const kept = keep === 'a' ? 'Work laptop story' : 'Home laptop story', dropped = keep === 'a' ? 'Home laptop story' : 'Work laptop story';
    for (const computer of [a, b]) {
      assert.ok(texts(computer.store, runId).includes(kept), `${keep}: the kept chat is on every computer`);
      assert.ok(!texts(computer.store, runId).includes(dropped), `${keep}: the other one is put away ${computer === a ? 'A' : 'B'} ${JSON.stringify(texts(computer.store, runId))} ${JSON.stringify(computer.store.get('chatsplit', dara.id))}`);
    }
    assert.equal(a.store.get('specialist', dara.id).node, picker.store.nodeId, 'the agent runs where the kept chat is');
  }
});

test('Rex Agent chats stay on their computer', async () => {
  const { a } = account();
  a.store.cloud.event = () => {};
  a.store.put('run', 'main-run', { id: 'main-run', role: 'coordinator', main: true });
  a.store.event('main-run', 'human-message', { text: 'private' }, true);
  assert.equal(a.store.syncedChat('main-run'), false);
  assert.equal(a.store.mainRun('main-run'), true);
});

test('only what the chat shows goes to the cloud: hidden records stay home and never hold up the visible ones', async () => {
  const { hub, a } = account();
  const dara = a.desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
  await a.desk.specialistTurn(dara.id, { prompt: 'Fix the refund bug' });
  const runId = a.store.get('specialist', dara.id).runId;
  await idle(a.desk, runId);
  a.store.importEvents(runId, [
    ...Array.from({ length: 2500 }, (_, index) => ({ kind: 'agent-operation', text: `raw ${index}`, visible: false })),
    { kind: 'agent-text', text: 'after the hidden ones', visible: true },
  ]);
  a.desk.peers.pushChats();
  const sent = [...hub.chat.values()].filter(row => row.run_id === runId);
  assert.ok(sent.every(row => Number(row.visible)), 'No hidden record is uploaded');
  assert.ok(sent.some(row => JSON.parse(row.value).text === 'after the hidden ones'), 'A visible message behind 2,500 hidden ones still goes up');
});

test('a message the computer already has under another id is not added twice', () => {
  const { a } = account();
  const row = { run_id: 'run-x', kind: 'agent-text', visible: 1, value: JSON.stringify({ text: 'same words' }), created_at: '2026-11-19T09:00:00.000Z', deleted: 0 };
  assert.equal(a.store.applyChatEvents([{ ...row, uid: 'one.1' }]), 1);
  assert.equal(a.store.applyChatEvents([{ ...row, uid: 'two.1' }]), 0);
  assert.equal(a.store.db.prepare('SELECT count(*) n FROM events WHERE run_id=?').get('run-x').n, 1);
});

test('a reply whose id another message already uses still arrives, and arriving twice adds it once', () => {
  const { a } = account();
  const mine = { run_id: 'run-old', kind: 'human-message', visible: 1, value: JSON.stringify({ text: 'hi' }), created_at: '2026-11-19T09:35:03.000Z', deleted: 0, uid: 'shared.1000041697' };
  const reply = { run_id: 'run-new', kind: 'agent-text', visible: 1, value: JSON.stringify({ text: 'Hi Rex' }), created_at: '2026-11-19T10:08:50.000Z', deleted: 0, uid: 'shared.1000041697' };
  a.store.applyChatEvents([mine]);
  assert.equal(a.store.applyChatEvents([reply]), 1, 'The reply is not dropped');
  assert.equal(a.store.applyChatEvents([reply]), 0, 'Reading it again adds nothing');
  assert.deepEqual(a.store.db.prepare("SELECT run_id FROM events WHERE uid LIKE 'shared.1000041697%' ORDER BY run_id").all().map(row => row.run_id), ['run-new', 'run-old']);
});

test('a reply written after the other computer read past it still arrives: a clock set back, or a message stamped late', async () => {
  const { hub, a, b, records } = account();
  const dara = a.desk.specialists.create({ name: 'Dara', projectSlug: 'shop' });
  await a.desk.specialistTurn(dara.id, { prompt: 'Fix the refund bug' });
  const runId = a.store.get('specialist', dara.id).runId;
  await idle(a.desk, runId);
  records(b, a); await b.desk.peers.pullChats();
  assert.deepEqual(texts(b.store, runId), texts(a.store, runId));
  // The laptop's clock goes back ten minutes (it woke from sleep and synced its time): its next reply is stamped no lower.
  const realNow = Date.now; Date.now = () => realNow() - 600000;
  try { a.store.event(runId, 'agent-text', { text: 'Fixed after the clock went back.' }, true); } finally { Date.now = realNow; }
  await b.desk.peers.pullChats();
  assert.equal(texts(b.store, runId).at(-1), 'Fixed after the clock went back.', 'a stamp never goes below one already read');
  // A message another computer stamped long before it reached the cloud: the safety look at the last day (every 6 h) brings it in.
  const late = { uid: `${a.store.nodeId}.999.late`, run_id: runId, kind: 'agent-text', visible: 1, value: JSON.stringify({ text: 'Uploaded late.' }), created_at: new Date().toISOString(), v: `${(Date.now() - 3600000).toString(36).padStart(9, '0')}.0000.${a.store.nodeId}`, node: a.store.nodeId, deleted: 0 };
  hub.chat.set(late.uid, late);
  await b.desk.peers.pullChats();
  assert.ok(!texts(b.store, runId).includes('Uploaded late.'), 'the usual two-minute look back does not reach it');
  b.desk.peers.save({ chatDeepAt: Date.now() - 7 * 3600000 });
  await b.desk.peers.pullChats();
  assert.equal(texts(b.store, runId).filter(text => text === 'Uploaded late.').length, 1, 'the look at the last day brings it, once');
  await b.desk.peers.pullChats();
  assert.equal(texts(b.store, runId).filter(text => text === 'Uploaded late.').length, 1);
});

test('a file attached on one computer gets its own copy on the other, and an agent there is given that copy, not the other path (L27)', async () => {
  const { a, b, records } = account();
  const folder = '5b0f5c1e-8d4a-4c55-9a3e-2f7d1c9e4b21', sent = path.join(a.store.media('uploads'), folder, 'bug.png');
  mkdirSync(path.dirname(sent), { recursive: true }); writeFileSync(sent, Buffer.from('picture bytes'));
  a.desk.peers.sharePictures([{ text: `Look at this\n- ${sent}` }]);
  records(b, a);
  const copy = path.join(b.store.media('uploads'), folder, 'bug.png');
  assert.equal(readFileSync(copy, 'utf8'), 'picture bytes', 'saved on the receiving computer as soon as it arrives');
  // The other computer's path (an F: drive this one does not have) becomes this computer's copy in what the agent reads.
  const windows = (...parts) => parts.join(String.fromCharCode(92));
  const other = windows('F:', 'daraboth', 'Rex Desk', 'uploads', folder, 'bug.png');
  assert.equal(b.desk.peers.localFiles(`Look at this\n- ${other}`), `Look at this\n- ${copy}`);
  const gone = `- ${windows('F:', 'nowhere', 'uploads', '0e1d2c3b-4a59-4687-9a8b-7c6d5e4f3a21', 'gone.png')}`;
  assert.equal(b.desk.peers.localFiles(gone), gone, 'a file that never arrived keeps its name');
});

test('the hourly second look at the last day goes on from where its 40 pages stopped until it reaches the newest row', async () => {
  const { b } = account();
  const peers = b.desk.peers, start = Date.now() - 20 * 3600000, stamp = i => `${(start + i * 1000).toString(36).padStart(9, '0')}.0000.other`;
  const rows = Array.from({ length: 20500 }, (_, i) => ({ v: stamp(i) })), asked = [];
  b.store.cloud.pullChat = async since => { asked.push(since); return rows.filter(row => row.v > since).slice(0, 500); };
  b.store.applyChatEvents = list => list.length;
  peers.save({ chatNode: peers.self.id, chatRead: 2, chatAt: stamp(20499), chatDeepAt: 0, chatDeepFrom: '' });
  await peers.pullChats();
  assert.equal(asked.length, 40); assert.equal(peers.settings().chatDeepFrom, stamp(19999), 'the place where it stopped is kept');
  assert.equal(peers.settings().chatDeepAt, 0, 'not done for the hour yet');
  asked.length = 0; await peers.pullChats();
  assert.equal(asked[0], stamp(19999), 'goes on from there, not from a day back');
  assert.ok(peers.settings().chatDeepAt > 0); assert.equal(peers.settings().chatDeepFrom, '', 'done once it reached the newest row');
  asked.length = 0; await peers.pullChats();
  assert.equal(asked.length, 1, 'then the usual short look back');
});

// A note's hint below the read position, read by the real loop (Peers.start) against a stand-in cloud (L88 review).
function hinted(count) {
  const { b } = account(), peers = b.desk.peers, start = Date.now() - 3600000;
  const stamp = i => `${(start + i * 10).toString(36).padStart(9, '0')}.0000.other`;
  const rows = Array.from({ length: count }, (_, i) => ({ uid: `u${i}`, v: stamp(i) })), asked = [], got = new Set();
  b.store.applyChatEvents = list => { for (const row of list) got.add(row.uid); return list.length; };
  peers.save({ chatNode: peers.self.id, chatRead: 2, chatAt: stamp(count - 1), chatSettled: stamp(count - 1), chatDeepAt: Date.now(), chatDeepFrom: '' });
  peers.moreMs = 30; peers.timers.set('chat', Date.now() + 600000); peers.timers.set('turso', Date.now() + 600000);
  return { b, peers, stamp, rows, asked, got, page: since => rows.filter(row => row.v > since).slice(0, 500) };
}

test("a note's hint stays past the page limit: the next look goes on from where it stopped, not from the hint, until the newest row (L88 review)", async () => {
  const { b, peers, stamp, asked, got, page } = hinted(25000);
  b.store.cloud.pullChat = async since => { asked.push(since); return page(since); };
  (peers.due ||= {}).chat = stamp(0);
  peers.start();
  try {
    await waitFor(() => !('chat' in peers.due));
    assert.equal(got.size, 25000, 'every row from the hint on, also past the first 40 pages');
    assert.equal(asked.length, 51, 'no page read twice: 40, then 11 more from where it stopped');
    assert.equal(new Set(asked).size, asked.length);
  } finally { peers.stop(); }
});

test("a note's hint stays while the cloud is not there, and its rows are read once it is back (L88 review)", async () => {
  const { b, peers, stamp, asked, got, page } = hinted(10);
  let down = 2;
  b.store.cloud.pullChat = async since => { asked.push(since); if (down > 0) { down--; return null; } return page(since); };
  (peers.due ||= {}).chat = stamp(2);
  peers.start();
  try {
    await waitFor(() => got.size === 8);
    assert.deepEqual([...got].sort(), ['u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9']);
    assert.ok(asked.length >= 3, 'tried again after each look the cloud did not answer');
    await waitFor(() => !('chat' in peers.due));
  } finally { peers.stop(); }
});

test('more rows than one look reads, all in one millisecond: each look goes on strictly after the last row read, and every row is read once (L88 review)', async () => {
  const { b, peers, asked } = hinted(1);
  const at = (Date.now() - 3600000).toString(36).padStart(9, '0'), version = i => `${at}.${i.toString(36).padStart(4, '0')}.other`;
  const chat = Array.from({ length: 25000 }, (_, i) => ({ uid: `u${i}`, v: version(i) })), shared = Array.from({ length: 25000 }, (_, i) => ({ kind: 'roommsg', id: `m${i}`, deleted: false, value: null, v: version(i) }));
  const applied = { chat: 0, shared: 0 }, seen = { chat: new Set(), shared: new Set() }, sharedAsked = [];
  b.store.cloud.pullChat = async since => { asked.push(since); return chat.filter(row => row.v > since).slice(0, 500); };
  b.store.cloud.pullShared = async since => { sharedAsked.push(since); return shared.filter(row => row.v > since).slice(0, 400); };
  b.store.applyChatEvents = list => { for (const row of list) { applied.chat++; seen.chat.add(row.uid); } return list.length; };
  peers.applyAll = list => { for (const row of list) { applied.shared++; seen.shared.add(row.id); } };
  peers.save({ chatAt: version(24999), chatSettled: version(24999), tursoAt: parseInt(at, 36), tursoNode: peers.self.id, tursoSettled: version(24999) });
  peers.due = { chat: version(0), shared: version(0) };
  peers.start();
  try {
    await waitFor(() => !('chat' in peers.due) && !('shared' in peers.due));
    assert.equal(seen.chat.size, 25000); assert.equal(applied.chat, 25000, 'each chat row once');
    assert.equal(seen.shared.size, 25000); assert.equal(applied.shared, 25000, 'each shared record once');
    assert.equal(new Set(asked).size, asked.length); assert.equal(new Set(sharedAsked).size, sharedAsked.length, 'no page read twice');
  } finally { peers.stop(); }
  // A hint at or past a look's place leaves the place as it is; only one below it rewinds the look, to that hint.
  peers.cursor = { chat: version(20000) }; peers.due = { chat: version(0) };
  peers.hint('chat', version(22000));
  assert.deepEqual([peers.cursor.chat, peers.due.chat], [version(20000), version(0)]);
  peers.hint('chat', version(100));
  assert.equal(peers.cursor.chat, undefined); assert.equal(peers.due.chat, version(100));
});

test('the shared records look says when the cloud did not answer and when it stopped at its page limit (L88 review)', async () => {
  const { b, peers } = hinted(1);
  peers.applyAll = () => {};
  b.store.cloud.pullShared = async () => null;
  assert.equal(await peers.pullTurso(), false, 'not reached: not done');
  let next = Date.now() - 3600000;
  b.store.cloud.pullShared = async () => Array.from({ length: 400 }, () => ({ kind: 'roommsg', id: String(next), deleted: false, value: null, v: `${(next++).toString(36).padStart(9, '0')}.0000.other` }));
  const answer = await peers.pullTurso();
  assert.equal(answer.done, false, 'stopped at 50 pages');
  assert.ok(answer.next, 'with where it stopped');
});

// One look going on after its page limit (an exact place saved), and a note with a newly uploaded row. Through the real loop
// (Peers.start) against a stand-in cloud, for chat and shared records at once. Returns what went wrong, or '' (L88 review).
async function lookAndNote({ outcome, when, where }) {
  const { b } = account(), peers = b.desk.peers, T = Date.now() - 3600000;
  const version = (i, tag = 'other') => `${(T + i).toString(36).padStart(9, '0')}.0000.${tag}`;
  const k = 10, count = outcome === 'page limit' ? k + 1 + 21000 : 60, place = version(k);
  // The new row: below the place, right at it (the note names the place itself), or after the newest row.
  const fresh = where === 'below' ? version(k - 5, 'otherb') : where === 'at' ? version(k, 'otherz') : version(count + 10);
  const hint = where === 'at' ? place : fresh;
  const cloud = {}, seen = {}, first = {};
  for (const part of ['chat', 'shared']) { cloud[part] = Array.from({ length: count }, (_, i) => version(i)); seen[part] = new Set(); first[part] = true; }
  const arrive = part => { if (!cloud[part].includes(fresh)) { cloud[part].push(fresh); cloud[part].sort(); } peers.hint(part, hint); };
  const answer = async (part, since, size) => {
    if (first[part]) {
      first[part] = false;
      if (when === 'during') arrive(part);
      if (outcome === 'failed') throw new Error('fetch failed');
      if (outcome === 'cloud unavailable') return null;
      if (outcome === 'timed out') { await new Promise(resolve => setTimeout(resolve, 900)); return null; }
    }
    const list = cloud[part]; let low = 0, high = list.length;
    while (low < high) { const middle = (low + high) >> 1; if (list[middle] > since) high = middle; else low = middle + 1; }
    return list.slice(low, low + size);
  };
  b.store.cloud.pullChat = async since => (await answer('chat', since, 500))?.map(v => ({ uid: v, v })) ?? null;
  b.store.cloud.pullShared = async since => (await answer('shared', since, 400))?.map(v => ({ kind: 'roommsg', id: v, deleted: false, value: null, v })) ?? null;
  b.store.applyChatEvents = list => { for (const row of list) seen.chat.add(row.v); return list.length; };
  peers.applyAll = list => { for (const row of list) seen.shared.add(row.v); };
  peers.save({ chatNode: peers.self.id, chatRead: 2, chatAt: place, chatSettled: '', chatDeepAt: Date.now(), chatDeepFrom: '', tursoAt: T + k, tursoNode: peers.self.id, tursoSettled: '' });
  peers.cursor = { chat: place, shared: place }; peers.due = { chat: version(0), shared: version(0) };
  peers.moreMs = 20; peers.stepMs = 300; peers.timers.set('chat', Date.now() + 600000); peers.timers.set('turso', Date.now() + 600000);
  if (when === 'before') { arrive('chat'); arrive('shared'); }
  peers.start();
  try {
    const settled = () => ['chat', 'shared'].every(part => !(part in peers.due) && !peers.cursor[part] && !peers.reading?.[part]);
    for (let wait = 0; wait < 600 && !settled(); wait++) await new Promise(resolve => setTimeout(resolve, 25));
    if (!settled()) return 'never finished';
    const missing = ['chat', 'shared'].filter(part => cloud[part].some(v => (v > place || v === fresh) && !seen[part].has(v)));
    return missing.length ? `missed rows in ${missing.join(' and ')}` : '';
  } finally { peers.stop(); }
}

test('every outcome of a look, with a note before or during it below, at or after its place: no row is missed and it finishes, for chat and shared records (L88 review)', async () => {
  const cases = [];
  for (const outcome of ['reached the end', 'page limit', 'failed', 'timed out', 'cloud unavailable'])
    for (const when of ['before', 'during']) for (const where of ['below', 'at', 'after']) cases.push({ outcome, when, where });
  const wrong = [];
  for (let start = 0; start < cases.length; start += 10) {
    const batch = cases.slice(start, start + 10);
    const answers = await Promise.all(batch.map(lookAndNote));
    batch.forEach((item, index) => { if (answers[index]) wrong.push(`${item.outcome}, note ${item.when}, hint ${item.where} the place: ${answers[index]}`); });
  }
  assert.deepEqual(wrong, []);
});

test('a different file already under the same upload name is never given out as the arriving one (L27)', () => {
  const { b } = account();
  const folder = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', mine = path.join(b.store.media('uploads'), folder, 'note.txt');
  mkdirSync(path.dirname(mine), { recursive: true }); writeFileSync(mine, 'my own file');
  const item = { path: `F:/x/uploads/${folder}/note.txt`, name: 'note.txt', data: Buffer.from('their file').toString('base64') };
  const saved = b.desk.peers.saveUpload(item);
  assert.notEqual(saved, mine); assert.equal(readFileSync(saved, 'utf8'), 'their file'); assert.equal(readFileSync(mine, 'utf8'), 'my own file', 'mine is untouched');
  assert.equal(b.desk.peers.saveUpload(item), saved, 'asking again finds the same copy');
  assert.equal(b.desk.peers.saveUpload({ ...item, data: Buffer.from('my own file').toString('base64') }), mine, 'the same bytes use the file already here');
});

test('a path that also exists here is used only when its bytes match what arrived, and a copy that cannot be saved is said so (L27)', () => {
  const { b } = account();
  const folder = '3d4e5f6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a', here = path.join(b.store.media('uploads'), folder, 'same.txt');
  mkdirSync(path.dirname(here), { recursive: true }); writeFileSync(here, 'an older file here');
  b.store.put('chatfile', chatFileId(here), { id: chatFileId(here), path: here, name: 'same.txt', size: 5, data: Buffer.from('fresh').toString('base64') });
  const given = b.desk.peers.localFiles(`- ${here}`).slice(2);
  assert.notEqual(given, here, 'the same path with other bytes is not trusted');
  assert.equal(readFileSync(given, 'utf8'), 'fresh'); assert.equal(readFileSync(here, 'utf8'), 'an older file here');
  // The folder cannot be made here (a file is in its way): the agent is told, not given the other computer's path as if it were fine.
  const blocked = '4e5f6a7b-8c9d-4e0f-9a1b-2c3d4e5f6a7b', other = `F:/x/uploads/${blocked}/gone.txt`;
  writeFileSync(path.join(b.store.media('uploads'), blocked), 'in the way');
  b.store.put('chatfile', chatFileId(other), { id: chatFileId(other), path: other, name: 'gone.txt', size: 5, data: Buffer.from('bytes').toString('base64') });
  const told = b.desk.peers.localFiles(`- ${other}`);
  assert.ok(!told.includes(other) && !told.includes(blocked), 'the path is never handed out when no copy was saved');
  assert.match(told, /^- gone\.txt \(this file came from the other computer but could not be saved on this one: [A-Z]+\)$/);
});

test('a file in a message from another computer is never taken from a path that exists here while its bytes are still coming', async () => {
  const { b } = account();
  const folder = '5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c', here = path.join(b.store.media('uploads'), folder, 'report.txt');
  mkdirSync(path.dirname(here), { recursive: true }); writeFileSync(here, 'unrelated bytes here');
  const notYet = await b.desk.peers.arrivedFiles(`Look\n- ${here}`, { wait: 60, step: 20, remote: true });
  assert.ok(!notYet.includes(here), 'the path here is not handed out by name');
  assert.equal(notYet, 'Look\n- report.txt (this file did not arrive from the other computer; it is not on this one)');
  // The bytes come during the wait: the agent gets a copy holding them, and the file here stays as it was.
  const waiting = b.desk.peers.arrivedFiles(`- ${here}`, { wait: 3000, step: 20, remote: true });
  setTimeout(() => b.store.put('chatfile', chatFileId(here), { id: chatFileId(here), path: here, name: 'report.txt', size: 6, data: Buffer.from('theirs').toString('base64') }), 100);
  const given = (await waiting).slice(2);
  assert.equal(readFileSync(given, 'utf8'), 'theirs'); assert.equal(readFileSync(here, 'utf8'), 'unrelated bytes here');
});

test('an agent waits for a file attached on the other computer before it starts, and is told when one never came (L27)', async () => {
  const { a, b, records } = account();
  const folder = '7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f', sent = path.join(a.store.media('uploads'), folder, 'late.png');
  mkdirSync(path.dirname(sent), { recursive: true }); writeFileSync(sent, Buffer.from('late bytes'));
  const windows = (...parts) => parts.join(String.fromCharCode(92));
  const other = windows('F:', 'daraboth', 'Rex Desk', 'uploads', folder, 'late.png'), copy = path.join(b.store.media('uploads'), folder, 'late.png');
  // The message is here, its file comes a moment later.
  const waiting = b.desk.peers.arrivedFiles(`Look\n- ${other}`, { wait: 3000, step: 20 });
  setTimeout(() => { a.desk.peers.sharePictures([{ text: `Look\n- ${sent}` }]); records(b, a); }, 100);
  assert.equal(await waiting, `Look\n- ${copy}`, 'started only once the file was here, with the local copy');
  const gone = windows('F:', 'nowhere', 'uploads', '0e1d2c3b-4a59-4687-9a8b-7c6d5e4f3a21', 'gone.png');
  assert.equal(await b.desk.peers.arrivedFiles(`- ${gone}`, { wait: 60, step: 20 }), `- ${gone} (this file did not arrive from the other computer)`);
});
