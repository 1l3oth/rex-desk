// A chat with thousands of hidden rows and few messages held the desk for 43 to 147 seconds on a slow disk: every read of its
// messages read the hidden rows too. The list of messages is filled in the background, in steps, and goes on after a stop.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.js';
import { tidyDatabase } from '../src/db-tidy.js';
import { shownReady } from '../src/shown-rows.js';
import { temporary } from './helpers.js';

const CHATS = ['', 'a-quiet', 'b-long', 'c-none', 'd-last'];
// A desk as 0.0.213 left it: no list, no triggers.
function oldDesk(folder, rows = 6000) {
  const store = new Store(folder), add = store.db.prepare('INSERT INTO events(run_id,kind,visible,value,created_at,uid) VALUES(?,?,?,?,?,?)');
  for (const kind of ['new', 'changed', 'gone']) store.db.exec(`DROP TRIGGER event_shown_${kind}`);
  store.db.exec('DROP TABLE event_shown; DROP TABLE event_shown_state');
  store.transaction(() => { for (let n = 0; n < rows; n++) { const chat = CHATS[n % 5], shown = chat !== 'c-none' && n % 60 < 5; add.run(chat, shown ? 'agent-text' : 'agent-operation', shown ? 1 : 0, JSON.stringify({ text: `Row ${n} https://x.example/${n}` }), new Date(1.79e12 + Math.floor(n / 50)).toISOString(), `x.${n}`); } });
  store.close(); return folder;
}
const plain = (store, chat, limit = 500, after = 0) => store.db.prepare('SELECT sequence FROM events WHERE run_id=? AND visible=1 AND sequence>? ORDER BY sequence DESC LIMIT ?').all(chat, after, limit).map(row => row.sequence).reverse();
const asked = (store, chat, limit = 500, after = 0) => store.events(chat, { visible: true, limit, after }).map(event => event.sequence);
const same = (store, what) => { for (const chat of CHATS) for (const [limit, after] of [[500, 0], [3, 0], [20, 2500]]) assert.deepEqual(asked(store, chat, limit, after), plain(store, chat, limit, after), `${what}: ${chat || 'no chat'}`); };
const quick = { wait: 1, step: 100, rest: 0 };

test('a new desk has the list from its first message', () => {
  const store = new Store(temporary('shown-new')); assert.ok(store.shown.ready('any'));
  store.event('chat', 'agent-operation', { text: 'hidden' }); store.event('chat', 'message', { message: 'shown' }, true);
  assert.deepEqual(store.events('chat', { visible: true }).map(event => event.message), ['shown']); store.close();
});

test('an old desk answers the same before, while and after the list is filled, and reads only the messages after it', async () => {
  const store = new Store(oldDesk(temporary('shown-old'))); assert.equal(store.shown.ready('b-long'), false); same(store, 'before');
  const filling = store.shown.fill({ ...quick, rest: 1 }); let looks = 0;
  const look = setInterval(() => { looks++; store.event('b-long', 'agent-text', { text: `New ${looks}` }, true); store.event('a-quiet', 'agent-operation', { text: 'work' }); same(store, 'while'); }, 5);
  assert.equal(await filling, true); clearInterval(look); assert.ok(looks > 0); assert.ok(CHATS.every(chat => store.shown.ready(chat))); same(store, 'after');
  // Behind the desk's back, the hidden rows get text that can't be read: a read of messages must never meet it.
  store.db.exec("UPDATE events SET value='not json', visible=1 WHERE run_id='c-none'; DELETE FROM event_shown WHERE run_id='c-none'"); assert.deepEqual(asked(store, 'c-none'), []);
  store.close();
});

test('stopped again and again in the middle, it goes on where it was and misses nothing', async () => {
  const folder = oldDesk(temporary('shown-stop')); let stops = 0, last = { run_id: '', sequence: 0 };
  // The chat first, then the place in it, the way SQLite orders them (a text key would put the chat with no id last).
  const behind = state => state.run_id < last.run_id || (state.run_id === last.run_id && Number(state.sequence) < Number(last.sequence));
  for (; stops < 200; stops++) {
    const store = new Store(folder), filling = store.shown.fill({ ...quick, rest: 1 }); let steps = 0;
    const done = await new Promise(resolve => { store.shown.worker?.on('message', state => { assert.ok(state.done || !behind(state), 'never back to an earlier place'); last = state; if (++steps === 3) { store.shown.close(); resolve(false); } }); void filling.then(resolve); });
    store.event('a-quiet', 'agent-text', { text: `Between ${stops}` }, true); same(store, `stop ${stops}`); store.close();
    if (done) break;
  }
  assert.ok(stops > 3, `it was stopped ${stops} times`); const store = new Store(folder); assert.ok(store.shown.ready('d-last')); same(store, 'at the end');
  const listed = store.db.prepare('SELECT count(*) AS n FROM event_shown').get().n, shown = store.db.prepare('SELECT count(*) AS n FROM events WHERE visible=1').get().n; assert.equal(listed, shown); store.close();
});

test('messages that go, come from another computer or move to another chat are right in the list; an older version can use the file', async () => {
  const folder = oldDesk(temporary('shown-change'), 2000); let store = new Store(folder); await store.shown.fill(quick);
  const gone = plain(store, 'b-long')[2]; store.db.prepare('DELETE FROM events WHERE sequence=?').run(gone); assert.ok(!asked(store, 'b-long').includes(gone));
  store.db.prepare("UPDATE events SET run_id='z-new' WHERE run_id='a-quiet'").run(); assert.deepEqual(asked(store, 'z-new'), plain(store, 'z-new')); assert.deepEqual(asked(store, 'a-quiet'), []);
  store.db.prepare('INSERT OR REPLACE INTO events(sequence,run_id,kind,visible,value,created_at) VALUES(?,?,?,?,?,?)').run(gone, 'd-last', 'message', 1, '{"message":"back"}', new Date().toISOString()); same(store, 'changed');
  store.close();
  // An older version writes to the same file without knowing the list.
  const old = new DatabaseSync(path.join(folder, 'desk.sqlite')); const row = old.prepare("INSERT INTO events(run_id,kind,visible,value,created_at) VALUES('d-last','message',1,'{}','2027')").run(); assert.equal(row.changes, 1); assert.equal(old.prepare('SELECT max(sequence) AS top FROM events').get().top, row.lastInsertRowid); old.close();
  // The yearly tidy copies the file: the list and its triggers go with it.
  const tidy = await tidyDatabase(path.join(folder, 'desk.sqlite'), { options: { regroupMb: 0 } }); assert.ok(tidy.compacted, tidy.error);
  store = new Store(folder); assert.ok(shownReady(store.db, 'b-long')); store.event('d-last', 'message', { message: 'after' }, true); same(store, 'after the tidy'); store.close();
});
