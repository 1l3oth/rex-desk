import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { Storage } from '../src/storage.js';
import { temporary } from './helpers.js';

const DAY = 86400000, now = Date.parse('2026-12-09T12:00:00Z');
const at = days => new Date(now - days * DAY).toISOString();

test('old hidden work output is trimmed in small batches; every row people see stays', async () => {
  const store = new Store(temporary('trim-hidden'));
  assert.equal(store.db.prepare('PRAGMA auto_vacuum').get().auto_vacuum, 2, 'a new database gives freed space back');
  const add = store.db.prepare('INSERT INTO events (run_id, kind, visible, value, created_at) VALUES (?, ?, ?, ?, ?)');
  for (let index = 0; index < 25; index++) add.run('r1', 'agent-operation', 0, JSON.stringify({ content: 'x'.repeat(2000) }), at(8));
  add.run('r1', 'agent-operation', 0, '{}', at(2));
  add.run('r1', 'dev-output', 0, '{}', at(10));
  add.run('r1', 'dev-output', 0, '{}', at(31));
  add.run('r1', 'agent-text', 1, '{"text":"old answer"}', at(400));
  add.run('r1', 'human-message', 1, '{"text":"old question"}', at(400));
  const storage = new Storage({ store });
  const left = () => store.db.prepare('SELECT kind, visible, created_at FROM events ORDER BY sequence').all().map(row => `${row.kind}:${row.visible}:${Math.round((now - Date.parse(row.created_at)) / DAY)}`);
  const queued = []; store.cloud = { enabled: true, workspace: 'w', enqueue: sql => queued.push(sql), schedule() {} };
  assert.deepEqual(await storage.trimHidden(now, { batch: 10, rest: 1 }), { removed: 26 });
  assert.equal(queued.length, 1, 'the cloud copy is asked once');
  assert.deepEqual(left(), ['agent-operation:0:2', 'dev-output:0:10', 'agent-text:1:400', 'human-message:1:400'], 'raw operations older than 7 days and hidden output older than 30 go; recent ones and all chat rows stay');
  store.close();
});

test('the tick keeps going until nothing is left, lets the desk answer in between, then waits 6 hours', async () => {
  const store = new Store(temporary('trim-tick'));
  const add = store.db.prepare('INSERT INTO events (run_id, kind, visible, value, created_at) VALUES (?, ?, ?, ?, ?)');
  store.transaction(() => { for (let index = 0; index < 1500; index++) add.run('r1', 'agent-operation', 0, JSON.stringify({ content: 'x'.repeat(4000) }), at(9)); });
  const storage = new Storage({ store }); let turns = 0; const timer = setInterval(() => { turns += 1; }, 5);
  const pass = storage.hiddenTick(now, { rest: 5 });
  assert.equal(await storage.hiddenTick(now + 60000), null, 'one pass at a time');
  assert.equal((await pass).removed, 1500); clearInterval(timer);
  assert.ok(turns > 5, 'other work ran in between');
  assert.equal(await storage.hiddenTick(now + 120000), null, 'then it waits');
  assert.deepEqual(await storage.hiddenTick(now + 7 * 3600000), { removed: 0 });
  store.close();
});

test('closing the desk in the middle of a pass ends it and keeps the rest for next time', async () => {
  const folder = temporary('trim-close'), store = new Store(folder);
  const add = store.db.prepare('INSERT INTO events (run_id, kind, visible, value, created_at) VALUES (?, ?, ?, ?, ?)');
  store.transaction(() => { for (let index = 0; index < 600; index++) add.run('r1', 'agent-operation', 0, '{}', at(9)); add.run('r1', 'message', 1, '{}', at(9)); });
  const pass = new Storage({ store }).hiddenTick(now, { batch: 50, rest: 20 });
  await new Promise(resolve => setTimeout(resolve, 300)); store.close(); await pass;
  const again = new Store(folder); await new Storage({ store: again }).hiddenTick(now, { rest: 1 });
  assert.deepEqual(again.db.prepare('SELECT kind FROM events').all().map(row => row.kind), ['message']); again.close();
});
