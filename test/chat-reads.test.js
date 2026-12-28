// L1053: a change in a chat reads only what is new. A copy used to read the whole chat again and held the server for 46 seconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { Store } from '../src/store.js';
import { allChatLinks, chatLinks, linksOf } from '../src/chat-links.js';
import { TAIL } from '../src/chat-reads.js';
import { temporary } from './helpers.js';

const RUN = 'e767b000-1b2c-4d3e-8f90-a1b2c3d4e5f6';
const waitFor = async (look, what, ms = 15000) => { for (const until = Date.now() + ms; Date.now() < until;) { const found = look(); if (found) return found; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`Waited for ${what}`); };
// The list worked out from every message, as it was before: what the kept list has to match.
const whole = (store, runId = RUN) => linksOf(store.db.prepare('SELECT kind, value, created_at FROM events WHERE run_id=? AND visible=1 ORDER BY sequence').all(runId).map(row => ({ ...JSON.parse(row.value), kind: row.kind, createdAt: row.created_at })));
const tailOf = (store, runId = RUN) => store.events(runId, { visible: true, limit: TAIL });

test('copying a chat never reads its old messages again', async t => {
  const app = await createApp({ dataDirectory: temporary('chat-reads'), port: 0, requireAccount: false, catchUp: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) }), { store, desk } = app;
  t.after(() => app.close());
  const agent = desk.specialists.create({ name: 'Links', purpose: 'Keeps links' });
  store.put('run', RUN, { id: RUN, role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: RUN });
  for (let n = 0; n < 700; n++) store.event(RUN, 'message', { message: `Note ${n} https://old.example/${n}` }, true);
  desk.peers.copyChat(RUN);
  const first = await waitFor(() => store.get('chatcopy', RUN), 'the copy of a long chat');
  assert.deepEqual(first.links, whole(store)); assert.equal(first.links.length, 300); assert.equal(first.events.at(-1).message, 'Note 699 https://old.example/699');
  // Changed behind the desk's back: only a copy that reads the old messages again would show it.
  store.db.prepare("UPDATE events SET value=? WHERE run_id=?").run(JSON.stringify({ message: 'READ AGAIN https://again.example/x' }), RUN);
  store.event(RUN, 'human-message', { text: 'And https://new.example/one' }, true);
  desk.peers.copyChat(RUN);
  const second = store.get('chatcopy', RUN);
  assert.equal(second.links.at(-1).url, 'https://new.example/one', 'the new link is there at once');
  assert.doesNotMatch(JSON.stringify(second), /READ AGAIN|again\.example/, 'no old message was read');
  assert.equal(second.links.length, 300); assert.equal(second.events.length, first.events.length);
});

test('the kept links and last messages always match a full read, whatever adds or removes messages, also after a restart', async () => {
  const folder = temporary('chat-reads-match'); let store = new Store(folder), seed = 7;
  const random = most => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % most; };
  const text = () => `Say ${random(1000)}${random(3) ? '' : ` https://a.example/${random(12)}, then https://b.example/${random(12)}`}${random(9) ? '' : ' http://127.0.0.1:4317/api/x'}`;
  const check = async what => {
    assert.deepEqual(await allChatLinks(store, RUN), whole(store), `${what}: links`);
    const kept = store.chats.tail(RUN) || await new Promise(resolve => { store.chats.tail(RUN, () => resolve(store.chats.tail(RUN))); });
    assert.deepEqual(kept.map(event => event.uid), tailOf(store).map(event => event.uid), `${what}: last messages`); assert.deepEqual(kept.at(-1), tailOf(store).at(-1));
  };
  for (let n = 0; n < 900; n++) store.event(RUN, ['human-message', 'message', 'agent-text', 'agent-tool'][random(4)], { text: text() }, random(4) > 0);
  await check('a long chat');
  for (let round = 0; round < 120; round++) {
    const pick = random(7), rows = store.db.prepare('SELECT * FROM events WHERE run_id=? AND visible=1 ORDER BY sequence').all(RUN), row = rows[random(rows.length)];
    if (pick < 3) store.event(RUN, ['human-message', 'message', 'agent-text'][pick], { text: text() }, true);
    else if (pick === 3) { const own = rows.filter(item => item.kind === 'human-message'); store.unsendEvent(RUN, own[random(own.length)].sequence); }
    else if (pick === 4) store.applyChatEvents([{ ...row, deleted: 1 }]);
    else if (pick === 5) store.applyChatEvents([{ uid: `other.${round}`, run_id: RUN, kind: 'message', visible: 1, value: JSON.stringify({ text: text() }), created_at: new Date(Date.now() - random(9) * 60000).toISOString(), deleted: 0 }]);
    else assert.throws(() => store.transaction(() => { store.db.prepare('DELETE FROM events WHERE run_id=?').run(RUN); throw new Error('not kept'); }), /not kept/);
    if (random(3)) await check(`round ${round}`);
    if (round % 25 === 24) {
      // A message can go while its links are saved and nothing has looked since: the saved list must not bring it back.
      const linked = store.db.prepare("SELECT uid FROM events WHERE run_id=? AND visible=1 AND value LIKE '%a.example%' ORDER BY sequence LIMIT 1").get(RUN);
      if (linked) store.applyChatEvents([{ uid: linked.uid, run_id: RUN, deleted: 1 }]);
      store.close(); store = new Store(folder); await check(`restart after round ${round}`);
    }
  }
  assert.ok(store.get('chatlinks', RUN), 'the found links are saved'); assert.equal(store.isPrivate('chatlinks', { id: RUN }), true, 'and stay on this computer');
  store.close();
});

test('a message taken back while the first read is under way does not come back with it', async () => {
  const store = new Store(temporary('chat-reads-race'));
  for (let n = 0; n < 1500; n++) store.event(RUN, 'human-message', { text: `https://r.example/${n}` }, true);
  const got = new Promise(resolve => { assert.equal(chatLinks(store, RUN, resolve), null, 'a long chat is read by the worker'); });
  store.unsendEvent(RUN, store.db.prepare('SELECT max(sequence) AS top FROM events').get().top);
  await got; const links = await allChatLinks(store, RUN);
  assert.deepEqual(links, whole(store)); assert.ok(!links.some(link => link.url.endsWith('/1499')));
  // Closing in the middle of a read lets go of the file and answers whoever waits.
  store.delete('chatlinks', RUN); store.chats.clear(); const waiting = allChatLinks(store, RUN); store.close(); await assert.rejects(waiting, /could not be read/);
});

test('a message taken back after the worker read it, before its answer is used, stays gone', async () => {
  const store = new Store(temporary('chat-reads-late'));
  for (let n = 0; n < 600; n++) store.event(RUN, 'human-message', { text: `https://l.example/${n}` }, true);
  for (const what of ['links', 'tail']) {
    const { answered } = store.chats; let late = 0;
    // The answer is in, with the message in it; the message goes at that very moment.
    store.chats.answered = answer => { if (!late++) store.unsendEvent(RUN, store.db.prepare('SELECT max(sequence) AS top FROM events').get().top); return answered.call(store.chats, answer); };
    if (what === 'links') assert.deepEqual(await allChatLinks(store, RUN), whole(store));
    else { await new Promise(resolve => { store.chats.tail(RUN, resolve); }); let kept; while (!(kept = store.chats.tail(RUN))) await new Promise(resolve => setTimeout(resolve, 20)); assert.deepEqual(kept.map(event => event.uid), tailOf(store).map(event => event.uid)); }
    assert.ok(late > 0); store.chats.answered = answered;
  }
  store.close();
});

test('the list of work is not worked out again when nothing it shows changed', async t => {
  const app = await createApp({ dataDirectory: temporary('work-kept'), port: 0, requireAccount: false, catchUp: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) }), { store, desk } = app;
  t.after(() => app.close());
  store.put('run', RUN, { id: RUN, role: 'specialist', state: 'running', createdAt: new Date().toISOString() });
  store.put('team-task', 'one', { id: 'one', title: 'Fix it', workerId: 'w', workerName: 'Dev', managerId: 'm', managerName: 'Boss', state: 'working', runId: RUN, createdAt: new Date().toISOString() });
  let built = 0; const { build } = desk.reports; desk.reports.build = at => { built += 1; return build.call(desk.reports, at); };
  assert.equal(desk.snapshot().work[0].state, 'working'); const start = built;
  store.event('another-chat', 'agent-text', { text: 'Hello' }, true); store.put('chatcopy', 'other', { id: 'other', events: [] }); desk.snapshot();
  assert.equal(built, start, 'a message in another chat leaves it alone');
  store.event(RUN, 'agent-text', { text: 'Reading the code.' }, true); assert.equal(desk.snapshot().work[0].line, 'Reading the code.');
  store.put('interaction', 'ask', { id: 'ask', runId: RUN, state: 'pending', kind: 'question', createdAt: new Date().toISOString() }); assert.equal(desk.snapshot().work[0].state, 'waiting');
  store.put('team-task', 'one', { ...store.get('team-task', 'one'), state: 'done', answer: 'Done.', endedAt: new Date().toISOString() });
  store.put('interaction', 'ask', { ...store.get('interaction', 'ask'), state: 'answered' }); assert.equal(desk.snapshot().work[0].state, 'done');
});

test('working out the list of work does not look up the chat and the task of every job of the day', async t => {
  const app = await createApp({ dataDirectory: temporary('work-reads'), port: 0, requireAccount: false, catchUp: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) }), { store, desk } = app;
  t.after(() => app.close());
  const createdAt = new Date().toISOString(), many = (kind, make) => store.putMany(Array.from({ length: 300 }, (_, n) => ({ kind, id: `${kind}${n}`, value: { id: `${kind}${n}`, createdAt, ...make(n) } })));
  many('run', () => ({ role: 'worker', state: 'finished' })); many('task', n => ({ local: true, title: `Task ${n}`, status: 'done' }));
  many('team-task', n => ({ title: `Job ${n}`, workerId: 'w', workerName: 'Dev', managerId: 'm', managerName: 'Boss', state: 'done', answer: 'Done.', endedAt: createdAt, runId: `run${n}`, deskTaskId: `task${n}` }));
  desk.reports.build(Date.now()); let lookups = 0; const { text } = store; store.text = (...of) => { lookups += 1; return text.apply(store, of); };
  assert.equal(desk.reports.build(Date.now()).length, 60); assert.ok(lookups < 20, `${lookups} lookups for 300 jobs`);
});
