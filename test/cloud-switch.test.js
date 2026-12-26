// Locking the cloud copy of a desk, from the first look to the last computer that moved in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MARKER, deskAt, fill, lockIt, pretendAccount } from './fake-account.js';
import { titles } from './locked-desk.js';
import { openWithRecovery } from '../src/cloud-key.js';

// Everything in a database as bytes, free pages too.
const bytesOf = remote => Buffer.from(remote.serialize ? remote.serialize() : JSON.stringify(remote.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(({ name }) => remote.prepare(`SELECT * FROM ${name}`).all().map(row => Object.values(row).map(value => (value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : value))))), 'latin1');

test('the copy is locked: no word can be read in it, the open one is gone, and both computers have the same desk', async t => {
  const account = pretendAccount(), home = `Home ${MARKER}`, a = await deskAt(t, account, home); fill(a.store); await a.cloud.flush();
  const b = await deskAt(t, account, 'Laptop'); await a.beat(); await b.beat(); await a.cloud.flush();
  await a.cloud.claimTaken('task', [{ id: 'local:1', number: 1 }]);
  const before = account.row.url, tasks = titles(a.store); assert.ok(bytesOf(account.copy).includes(MARKER));
  const locked = await lockIt(a); assert.deepEqual(locked.answer, { ok: true }, JSON.stringify(locked)); await locked.done;
  assert.equal(account.row.locked, true, a.lines.join('\n')); assert.equal(account.dbs.has(before), false); assert.equal(account.dbs.size, 1);
  assert.equal(bytesOf(account.copy).includes(MARKER), false);
  // Never, at no moment: so no older state of it has the word either.
  assert.equal(account.sent.some(one => one.url === account.row.url && Buffer.concat(one.args.map(arg => (arg instanceof Uint8Array ? Buffer.from(arg) : Buffer.from(String(arg))))).includes(MARKER)), false);
  assert.equal(a.cloud.state, 'connected'); assert.equal(a.cloud.lock, 1); assert.equal(a.cloud.connection.url, account.row.url); assert.equal(a.cloud.account.saved.url, account.row.url); assert.equal(a.switcher.job, null);
  assert.ok(openWithRecovery(locked.key, a.cloud.workspace, account.row.recovery[0]).deskKey.equals(a.store.key));
  // The other one wrote something while the copy was gone.
  b.store.put('task', 'local:4', { id: 'local:4', title: 'From the laptop', status: 'todo' }); await b.cloud.flush(); await b.tick(); await b.tick();
  assert.equal(b.cloud.state, 'connected', b.cloud.error); assert.equal(b.cloud.lock, 1); assert.equal(b.cloud.connection.url, account.row.url);
  await b.cloud.flush(); await a.pull(); assert.deepEqual(titles(a.store), [...tasks, 'From the laptop'].sort()); assert.deepEqual(titles(b.store), titles(a.store));
  assert.deepEqual([...await a.cloud.numberOwners('task')], [[1, 'local:1']]);
  assert.equal(b.said.length, 0); assert.match(a.said.join(), /locked now/);
});
