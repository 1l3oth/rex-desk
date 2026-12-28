// Two things at the same moment while the cloud copy is locked, made anew or taken back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deskAt, fill, lockIt, pretendAccount } from './fake-account.js';
const wait = ms => new Promise(r => { setTimeout(r, ms); });
const look = (one, theme) => one.store.put('setting', 'look', { id: 'look', theme }), theme = one => one.store.get('setting', 'look')?.theme;
async function desk(t, names) { const account = pretendAccount(), list = []; for (const name of names) { const one = await deskAt(t, account, name); if (!list.length) { fill(one.store); look(one, 'dark'); await one.cloud.flush(); } list.push(one); } for (const one of list) { await one.beat(); await one.cloud.flush(); } return { account, list }; }
const settle = async (list, turns = 3) => { for (let n = 0; n < turns; n++) for (const one of list) { await one.tick(); await one.cloud.flush(); } };
const locked = async (t, names) => { const made = await desk(t, names); await (await lockIt(made.list[0])).done; await settle(made.list); assert.equal(made.account.row.locked, true); return made; };
async function newOne(t, account, from) { const fresh = await deskAt(t, account, 'New', { open: false }); fresh.cloud.keepCopyKey(from.cloud.copyKey); const place = account.where(); fresh.cloud.account.save({ token: 'n', user: { id: 'u-1' } }, { url: place.url }); fresh.store.fresh = true; await fresh.cloud.connect({ url: place.url, authToken: place.authToken }); return fresh; }
const fileComes = (account, a) => { let left = 1; a.who.hook = async (when, sqls, url) => { if (when === 'before' && left && url === account.row.url && sqls.some(sql => sql.startsWith('CREATE TRIGGER') && sql.includes('_frozen_'))) { left -= 1; account.copy.prepare("INSERT INTO rex_files VALUES(?,'note.txt',2,'aGk=','')").run(a.cloud.workspace); } }; a.cloud.account.putFile = async () => {}; };
const unmark = account => account.copy.exec("DROP TRIGGER rex_records_locked_delete; DELETE FROM rex_records WHERE kind='cloud-lock'");

test('Stop and undo while a try is taken back for a file: it stops', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); fileComes(account, a); let undone; account.points['undo:changed'] = async () => { delete account.points['undo:changed']; undone = a.switcher.undo(); await wait(5); };
  await (await lockIt(a)).done; assert.deepEqual(await undone, { ok: true }); for (let n = 0; n < 5; n++) { await a.switcher.going; await wait(20); await a.tick(); }  assert.equal(account.row.locked, false);
});
test('undo while the files are moved for the second try, and right after the second try began', async t => {
  for (const at of ['files', 'begun']) { const { account, list: [a] } = await desk(t, ['Home PC']); fileComes(account, a); let undone; const move = a.switcher.moveFiles.bind(a.switcher); a.switcher.moveFiles = async () => { if (at === 'files' && a.switcher.job?.restart) { undone = a.switcher.undo(); await wait(5); } return move(); };
    let starts = 0; account.points.started = async () => { if (++starts && at === 'begun' && a.switcher.job?.tries === 1 && !undone) { undone = a.switcher.undo(); await wait(5); } };
    await (await lockIt(a)).done; for (let n = 0; n < 6; n++) { await a.switcher.going; await wait(20); await a.tick(); }  assert.equal(account.row.locked, false); assert.equal(a.cloud.state, 'connected'); assert.equal(a.said.length, 1); }
});
test('a file of an old backup that is refused: the copy is not locked without it, and it is once the file went', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); for (const name of ['a.txt', 'b.txt']) account.copy.prepare("INSERT INTO rex_files VALUES(?,?,2,'aGk=','')").run(a.cloud.workspace, name);
  const rows = () => account.copy.prepare('SELECT path FROM rex_files').all().map(row => row.path); account.points['files:put'] = name => { if (name.endsWith('/a.txt')) throw Object.assign(new Error('The server is busy.'), { status: 503 }); };
  await assert.rejects(lockIt(a), /The server is busy/); assert.equal(account.row.locked, false); assert.deepEqual(rows(), ['a.txt']); delete account.points['files:put'];
  await (await lockIt(a)).done; assert.equal(account.row.locked, true, 'it does not wait for the next turn of the file');
});
test('an earlier change that waited does not win over a later one', async t => {
  for (const how of ['line', 'no mark']) { const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']); for (const one of [a, b]) await one.cloud.pullLatest();
    if (how === 'line') a.who.down = true; else { unmark(account); a.cloud.ready = false; await a.tick(); } await wait(3); look(a, 'earlier'); await a.cloud.flush().catch(() => {}); await wait(5); look(b, 'later'); await b.cloud.flush(); a.who.down = false;
    if (how === 'no mark') { assert.deepEqual(await a.switcher.startAgain(), { ok: true }); await a.switcher.going; } await settle([a, b]); const fresh = await newOne(t, account, a); await a.cloud.pullLatest(); await b.cloud.pullLatest();  assert.deepEqual([theme(fresh), theme(a), theme(b)], ['later', 'later', 'later'], how); }
});
test('a new recovery key still waits, then a new copy with another new key is made: which key is he told to throw away?', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']); a.said.length = 0; account.points.recovery = async () => { throw new Error('fetch failed'); };
  const first = a.switcher.prepareRecovery().key; await a.switcher.confirmRecovery(first.slice(-4)); const { key } = await a.switcher.prepare({ again: true }); await a.switcher.confirm(key.slice(-4)); await a.switcher.going; delete account.points.recovery; await settle([a]);
   assert.ok(!a.said.at(-1).includes('you just saved away'));
});
test('the clock of another computer was a month ahead: the change made after that stays in a new copy', async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']); const real = Date.now; b.store.stampAt = real() + 30 * 86400000; look(b, 'month ahead'); await b.cloud.flush(); await a.cloud.pullLatest(); assert.equal(theme(a), 'month ahead'); b.store.stampAt = 0; await wait(3); look(a, 'after that'); await a.cloud.flush(); assert.equal(theme(await newOne(t, account, a)), 'after that');
  await a.switcher.startAgain(); await a.switcher.going; await settle([a, b]); const fresh = await newOne(t, account, a);  assert.equal(theme(fresh), 'after that');
});
test('stuck: off and on again, still says so; the mark is right again: it moves in by itself', async t => {
  const { account, list: [a, b] } = await desk(t, ['Home PC', 'Laptop']); let good; account.points['done:gone'] = async () => { delete account.points['done:gone']; good = account.copy.prepare("SELECT value FROM rex_records WHERE kind='cloud-lock'").get().value; account.copy.exec("UPDATE rex_records SET value=randomblob(200) WHERE kind='cloud-lock'"); };
  await (await lockIt(a)).done; a.store.put('task', 'local:5', { id: 'local:5', title: 'Typed while stuck', status: 'todo' }); await a.die(); const now = await a.again(); await settle([now, b]); 
  now.who.down = true; await now.tick(); now.who.down = false; await now.tick();  account.copy.prepare("UPDATE rex_records SET value=? WHERE kind='cloud-lock'").run(good); for (const one of [now, b]) one.switcher.asked = -Infinity; await settle([now, b], 4);  await b.pull(); assert.equal(now.cloud.state, 'connected'); assert.ok(b.store.get('task', 'local:5'));
});
test('restart job at the next start: without a line, and when the account wants "Is it you?" again', async t => {
  for (const how of ['no line', 'confirm']) { const { account, list: [a] } = await desk(t, ['Home PC']); fileComes(account, a); a.switcher.moveFiles = () => new Promise(() => {}); void (await lockIt(a)).done; for (let n = 0; n < 200 && !a.switcher.job?.restart; n++) await wait(10); a.switcher.going = null; await a.die();
    if (how === 'confirm') a.session.fresh = false; const now = await a.again({ open: false }); now.cloud.account.putFile = async () => {}; if (how === 'no line') now.who.down = true; await now.cloud.open(); for (let n = 0; n < 3; n++) { await now.switcher.going; await now.tick(); await wait(10); } 
    now.who.down = false; for (let n = 0; n < 5; n++) { await now.switcher.going; await now.tick(); await wait(20); }  assert.equal(now.cloud.state, 'connected'); assert.equal(now.said.length, 1); assert.equal(now.said[0].includes('Throw that key away'), !account.row.locked); }
});
