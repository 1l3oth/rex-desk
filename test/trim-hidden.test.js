import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { Storage } from '../src/storage.js';
import { temporary } from './helpers.js';

const DAY = 86400000, now = Date.parse('2026-12-09T12:00:00Z');
const at = days => new Date(now - days * DAY).toISOString();

test('old hidden work output is trimmed in small batches; every row people see stays', () => {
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
  const first = storage.trimHidden(now, { batch: 10 });
  assert.deepEqual(first, { removed: 10, more: true }, 'one small batch at a time');
  let rounds = 1; while (storage.trimHidden(now, { batch: 10 }).more) rounds += 1;
  assert.ok(rounds <= 3);
  assert.deepEqual(left(), ['agent-operation:0:2', 'dev-output:0:10', 'agent-text:1:400', 'human-message:1:400'], 'raw operations older than 7 days and hidden output older than 30 go; recent ones and all chat rows stay');
});

test('the tick keeps going while there is a backlog, then waits 6 hours', () => {
  const store = new Store(temporary('trim-tick'));
  const add = store.db.prepare('INSERT INTO events (run_id, kind, visible, value, created_at) VALUES (?, ?, ?, ?, ?)');
  for (let index = 0; index < 1500; index++) add.run('r1', 'agent-operation', 0, '{}', at(9));
  const storage = new Storage({ store });
  assert.equal(storage.hiddenTick(now).removed, 1000);
  assert.equal(storage.hiddenTick(now + 60000).removed, 500, 'the next minute takes the rest');
  assert.equal(storage.hiddenTick(now + 120000), null, 'then it waits');
  assert.notEqual(storage.hiddenTick(now + 7 * 3600000), null);
});
