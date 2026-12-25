// What is changed, removed or pressed while a locked cloud copy is made anew, gets another recovery key, or has just turned over.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deskAt, fill, lockIt, pretendAccount } from './fake-account.js';
import { openWithRecovery } from '../src/cloud-key.js';
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });
async function desk(t, names) {
  const account = pretendAccount(), list = [];
  for (const name of names) { const one = await deskAt(t, account, name); if (!list.length) { fill(one.store); one.store.put('setting', 'look', { id: 'look', theme: 'dark' }); await one.cloud.flush(); } list.push(one); }
  for (const one of list) { await one.beat(); await one.cloud.flush(); } return { account, list };
}
const settle = async (list, turns = 3) => { for (let n = 0; n < turns; n++) for (const one of list) { await one.tick(); await one.cloud.flush(); } };
function hold(one, fits) {
  let reached, go; const there = new Promise(r => { reached = r; }), free = new Promise(r => { go = r; }); let done = false;
  one.who.hook = async (when, sqls, url) => { if (done || !fits(when, sqls, url)) return; done = true; reached(); await free; }; return { there, go };
}
const page = table => (when, sqls) => when === 'after' && sqls.some(sql => sql.startsWith(`INSERT INTO ${table}(`) && sql.includes('DO UPDATE')) && sqls.length === 2;
async function newOne(t, account, from) {
  const fresh = await deskAt(t, account, 'New', { open: false }); fresh.cloud.keepCopyKey(from.cloud.copyKey); const place = account.where();
  fresh.cloud.account.save({ token: 'n', user: { id: 'u-1' } }, { url: place.url }); fresh.store.fresh = true; await fresh.cloud.connect({ url: place.url, authToken: place.authToken }); return fresh;
}
const locked = async (t, names) => { const made = await desk(t, names); await (await lockIt(made.list[0])).done; await settle(made.list); assert.equal(made.account.row.locked, true); return made; };

test('one computer: what is changed on it while it makes a new cloud copy is in the new one', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']), stop = hold(a, page('rex_events'));
  await a.switcher.startAgain(); await stop.there; await wait(3);
  a.store.put('task', 'local:1', { id: 'local:1', title: 'Changed meanwhile', status: 'done' }); a.store.put('task', 'local:8', { id: 'local:8', title: 'New meanwhile', status: 'todo' }); a.store.put('setting', 'look', { id: 'look', theme: 'light' });
  await a.cloud.flush(); stop.go(); await a.switcher.going; await settle([a]);
  assert.equal(account.row.no, 2); assert.equal(a.cloud.status().pending, 0); assert.equal(a.cloud.state, 'connected');
  const fresh = await newOne(t, account, a);
  assert.equal(fresh.store.get('task', 'local:1')?.title, 'Changed meanwhile'); assert.equal(fresh.store.get('task', 'local:8')?.title, 'New meanwhile'); assert.equal(fresh.store.get('setting', 'look')?.theme, 'light');
});
test('"Stop and undo" pressed when the account has just turned over: the answer is not that it was undone', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); let undone; account.points['done:changed'] = async () => { delete account.points['done:changed']; undone = a.switcher.undo(); await wait(5); };
  await (await lockIt(a)).done; const answer = await undone; assert.equal(account.row.locked, true); assert.notEqual(answer.ok, true);
});
test('a message removed on another computer while a new copy is made stays away', async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']); const row = a.store.db.prepare('SELECT uid,run_id FROM events WHERE uid IS NOT NULL ORDER BY sequence LIMIT 1').get(); assert.ok(row?.uid);
  const stop = hold(a, page('rex_events')); await a.switcher.startAgain(); await stop.there; await wait(3); b.cloud.removeChatEvent(row.uid, row.run_id); await b.cloud.flush(); stop.go(); await a.switcher.going; await settle([a, b]);
  const there = account.copy.prepare('SELECT deleted FROM rex_chat WHERE uid=?').get(row.uid); assert.equal(Number(there?.deleted), 1);
});
test('the mark is broken right after the turn-over: no word of "locked now" before this computer is in it', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); account.points['done:gone'] = async () => { delete account.points['done:gone']; account.copy.exec("UPDATE rex_records SET value=randomblob(200) WHERE kind='cloud-lock'"); };
  await (await lockIt(a)).done; await settle([a]);
  assert.ok(!a.said.some(text => /is locked now/.test(text))); assert.equal(a.cloud.state, 'error'); assert.equal((await a.switcher.startAgain()).why, 'key');
  // The way out: a new copy with a new key, also while the one that did not open is still kept here.
  await settle([a]); const { ready, key } = await a.switcher.prepare({ again: true }); assert.equal(ready, true); assert.deepEqual(await a.switcher.confirm(key.slice(-4)), { ok: true }); await a.switcher.going; await settle([a]); assert.equal(a.cloud.state, 'connected', a.cloud.error); assert.equal(a.switcher.job, null); assert.equal(account.row.no, 2);
});
test('two make a new copy one after the other with the same keys, the first one wakes up last: nothing only it had is missing', async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']); account.copy.exec("UPDATE rex_records SET value=randomblob(200); UPDATE rex_shared SET value=randomblob(200)");
  await wait(3); b.cloud.ready = false; a.cloud.ready = false; await a.tick(); const stop = hold(a, page('rex_records')); await a.switcher.startAgain(); await stop.there; a.who.down = true; stop.go(); await a.switcher.going;
  a.store.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?)').run('task', 'local:7', JSON.stringify({ id: 'local:7', title: 'Only on Home PC', _v: a.store.stamp() }));
  account.later(6 * 60000); await b.tick(); assert.deepEqual(await b.switcher.startAgain(), { ok: true }); await b.switcher.going; assert.equal(account.row.no, 2, b.lines.join('\n')); a.who.down = false; await settle([a, b]); assert.equal(a.cloud.state, 'connected', a.cloud.error);
  const fresh = await newOne(t, account, b); assert.equal(fresh.store.get('task', 'local:7')?.title, 'Only on Home PC');
});
test('the copy cannot be read: the newest setting stays, also when the other computer still has the old one', async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']); a.store.put('setting', 'look', { id: 'look', theme: 'blue' }); await a.cloud.flush(); await wait(3); for (const one of [a, b]) await one.cloud.pullLatest(); await wait(3);
  a.store.put('setting', 'look', { id: 'look', theme: 'light' }); await a.cloud.flush(); assert.equal(a.cloud.status().pending, 0);
  account.copy.exec("UPDATE rex_records SET value=randomblob(200)"); a.cloud.ready = false; await a.tick();
  assert.deepEqual(await a.switcher.startAgain(), { ok: true }); await a.switcher.going; assert.equal(account.row.no, 2, a.lines.join('\n')); await settle([a]); await settle([b]);
  const fresh = await newOne(t, account, a); await a.cloud.pullLatest();
  assert.equal(fresh.store.get('setting', 'look')?.theme, 'light'); assert.equal(a.store.get('setting', 'look').theme, 'light');
});
// Which of the two keys opens what the account has.
const opens = (account, one, key) => account.row.recovery.map(each => Boolean(openWithRecovery(key, one.cloud.workspace, each)));
const newKey = async one => { const { key } = one.switcher.prepareRecovery(); return { key, answer: await one.switcher.confirmRecovery(key.slice(-4)) }; };
test('a new recovery key whose saving fails on the way: it is said that it goes on, and told when it is done', async t => {
  for (const point of ['recovery', 'recovery:only']) {
    const { account, list: [a] } = await locked(t, ['Home PC']); a.said.length = 0; account.points[point] = async () => { delete account.points[point]; throw new Error('fetch failed'); };
    const { key, answer } = await newKey(a); assert.deepEqual(answer, { ok: true, waits: true }, point); assert.deepEqual(a.said, []); await settle([a]);
    assert.deepEqual(opens(account, a, key), [true], point); assert.deepEqual(a.said, ['Your new recovery key works now. The old one no longer does.'], point);
  }
});
test('a new recovery key the account does not take: only "refused" means that another computer was faster', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']), first = account.row.recovery[0].lock, say = (code, status) => { account.points.recovery = async () => { delete account.points.recovery; throw Object.assign(new Error(code), { code, status }); }; }; a.said.length = 0;
  say('confirm_needed', 403); const { key } = a.switcher.prepareRecovery(); assert.equal((await a.switcher.confirmRecovery(key.slice(-4))).why, 'confirm_needed'); assert.equal(a.cloud.lockHere.nextRecovery, null); assert.equal(account.row.recovery[0].lock, first); assert.deepEqual(a.said, []);
  assert.deepEqual(await a.switcher.confirmRecovery(key.slice(-4)), { ok: true }, 'after the yes the same key is taken'); assert.deepEqual(opens(account, a, key), [true]);
  say('refused', 403); assert.deepEqual((await newKey(a)).answer, { ok: false, why: 'faster' }); assert.deepEqual(opens(account, a, key), [true]); a.said.length = 0;
  say('not_signed_in', 403); assert.deepEqual((await newKey(a)).answer, { ok: true, waits: true }); say('confirm_needed', 403); await settle([a]); assert.deepEqual(a.said, ['The new recovery key was not used. Your old key still works. Throw the new one away.']); assert.deepEqual(opens(account, a, key), [true]);
});
test('files came in and it starts once more: a stop right there forgets nothing', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); let left = 1;
  a.who.hook = async (when, sqls, url) => { if (when === 'before' && left && url === account.row.url && sqls.some(sql => sql.startsWith('CREATE TRIGGER') && sql.includes('_frozen_'))) { left -= 1; account.copy.prepare("INSERT INTO rex_files VALUES(?,'note.txt',2,'aGk=','')").run(a.cloud.workspace); } };
  // It stops between the two: the files are never moved here.
  a.switcher.moveFiles = () => new Promise(() => {}); const started = await lockIt(a); void started.done; for (let n = 0; n < 200 && !a.switcher.job?.restart; n++) await wait(10); assert.equal(a.switcher.job?.restart, true); a.switcher.going = null; await a.die();
  const b = await a.again({ open: false }); b.cloud.account.putFile = async () => {}; await b.cloud.open(); for (let n = 0; n < 6; n++) { await b.switcher.going; await wait(20); await b.tick(); }
  assert.equal(account.row.locked, true, b.said.join()); assert.equal(b.cloud.state, 'connected', b.cloud.error); assert.ok(openWithRecovery(started.key, b.cloud.workspace, account.row.recovery[0]));
});
