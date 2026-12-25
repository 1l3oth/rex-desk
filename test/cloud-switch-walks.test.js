// What can go wrong while the cloud copy is being locked: a computer that stops, sleeps or comes too late, two at once, and somebody who does not belong to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { deskAt, fill, lockIt, pretendAccount } from './fake-account.js';
import { titles } from './locked-desk.js';
import { copyPrint, copyWord, handProof, newCopyKey, newHandPair, sealCopyKey } from '../src/cloud-key.js';

const MINUTES = 60000, AWAY = 'Throw that key away', DATA = ['rex_records', 'rex_shared', 'rex_chat', 'rex_events', 'rex_numbers'];
const task = (store, n, title) => store.put('task', `local:${n}`, { id: `local:${n}`, title, status: 'todo' });
const data = remote => JSON.stringify([DATA.map(table => remote.prepare(`SELECT * FROM ${table} ORDER BY 1,2,3`).all()), remote.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all().length]);
async function desk(t, names = ['Home PC', 'Laptop'], { events = 0 } = {}) {
  const account = pretendAccount(), list = []; for (const name of names) { const one = await deskAt(t, account, name); if (!list.length) { fill(one.store); for (let n = 0; n < events; n++) one.store.event('run-1', 'assistant-message', { text: `Line ${n}` }, true); await one.cloud.flush(); } list.push(one); }
  for (const one of list) { await one.beat(); await one.cloud.flush(); } return { account, list };
}
const settle = async (list, turns = 2) => { for (let n = 0; n < turns; n++) for (const one of list) await one.tick(); };
// Exactly one whole copy, all computers on it, all with the same tasks.
async function whole(account, list, locked = null) {
  await settle(list); for (const one of list) await one.cloud.flush(); for (const one of list) { await one.pull(); await one.cloud.flush(); } account.job();
  assert.equal(account.dbs.size, 1, `databases left: ${account.dbs.size}`); if (locked !== null) assert.equal(account.row.locked, locked);
  for (const one of list) { assert.equal(one.cloud.state, 'connected', `${one.name}: ${one.cloud.error}`); assert.equal(one.cloud.connection.url, account.row.url); assert.equal(Boolean(one.cloud.lock), account.row.locked); assert.equal(one.cloud.status().pending, 0, `${one.name}: ${JSON.stringify(one.store.db.prepare('SELECT * FROM cloud_queue').all())}`); assert.equal(one.switcher.job, null); assert.deepEqual(titles(one.store), titles(list[0].store)); }
  if (account.row.locked) for (const table of ['rex_records', 'rex_shared', 'rex_chat', 'rex_events']) assert.equal(account.copy.prepare(`SELECT count(*) AS n FROM ${table} WHERE typeof(value)<>'blob'`).get().n, 0);
  else assert.equal(account.copy.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger'").get().n, 0);
}
// Holds a computer still at the first statement that fits, until it is let go.
function hold(one, fits) {
  let reached, go; const there = new Promise(resolve => { reached = resolve; }), free = new Promise(resolve => { go = resolve; }); let done = false;
  one.who.hook = async (when, sqls, url) => { if (done || !fits(when, sqls, url)) return; done = true; reached(); await free; }; return { there, go };
}
const page = table => (when, sqls) => when === 'after' && sqls.some(sql => sql.startsWith(`INSERT INTO ${table}(`) && sql.includes('DO UPDATE')) && sqls.length === 2;

test('taken back while the account looks at the two copies: the open one stays, and nothing is turned over', async t => {
  const { account, list } = await desk(t), [a, b] = list; account.points['done:looked'] = async () => { delete account.points['done:looked']; await account.calls(b.session).lockUndo(account.row.id); };
  const { done } = await lockIt(a); await done; await whole(account, list, false); assert.ok(a.said.some(text => text.includes(AWAY)));
});
test('turned over while another computer takes it back: it hears that it is locked and moves in', async t => {
  const { account, list } = await desk(t), [a, b] = list; let undone;
  account.points['undo:read'] = async () => { delete account.points['undo:read']; gate.go(); await started.done; };
  const gate = hold(a, (when, sqls) => when === 'after' && sqls.some(sql => /SET lock=1 WHERE/.test(sql))), started = await lockIt(a); await gate.there;
  undone = account.calls(b.session).lockUndo(account.row.id); await assert.rejects(undone, { code: 'already_locked' }); await whole(account, list, true);
});
test('the first computer sleeps, another one takes it back, all write on: the first one stops before any other call, and nothing is lost', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop'], { events: 250 }), [a, b] = list, gate = hold(a, page('rex_events')), started = await lockIt(a); await gate.there;
  const next = account.row.next; account.dbs.get(next).remote.exec('DELETE FROM rex_keys'); task(b.store, 9, 'Written meanwhile'); await b.cloud.flush(); await b.tick();
  assert.equal(b.cloud.error, 'Home PC is locking your cloud copy. Your changes wait here until it is done.'); assert.deepEqual(b.cloud.status().locking, { is: 'other', by: 'Home PC' });
  account.later(11 * MINUTES); await b.tick(); await b.tick(); assert.equal(account.row.next, null); assert.equal(b.cloud.state, 'connected', b.cloud.error); task(b.store, 8, 'And another'); await b.cloud.flush();
  const from = account.sent.length; gate.go(); await started.done; assert.equal(account.sent.slice(from).filter(one => one.who === 'Home PC' && one.url === next && /INSERT|UPDATE/.test(one.sql)).length, 0);
  await whole(account, list, false); assert.ok(titles(a.store).includes('Written meanwhile') && titles(a.store).includes('And another')); assert.ok(a.said.some(text => text.includes(AWAY)));
});
test('the second of three pages never arrives and the computer stops: whole after the next start', async t => {
  const { account, list } = await desk(t, ['Home PC'], { events: 900 }), [a] = list; let pages = 0;
  a.who.hook = async (when, sqls) => { if (when === 'before' && page('rex_events')('after', sqls) && ++pages === 2) { a.who.down = true; throw new Error('fetch failed'); } };
  await (await lockIt(a)).done; assert.equal(account.row.locked, false); await a.die(); const back = await a.again(); await whole(account, [back], true);
  assert.equal(account.copy.prepare('SELECT count(*) AS n FROM rex_events').get().n, 902); assert.equal(back.said.filter(text => /locked now/.test(text)).length, 1);
});
test('a copy of rubbish next to an open one that never stood still is not taken', async t => {
  const { account, list } = await desk(t), session = account.signIn('Somebody'), call = account.calls(session), key = newCopyKey();
  await call.lockStart({ id: 'x'.repeat(22), print: copyPrint(key), recovery: '1.abc' }); const { remote } = account.dbs.get(account.row.next);
  for (const { sql } of account.copy.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name LIKE 'rex%'").all()) remote.exec(sql);
  remote.exec("ALTER TABLE rex_workspaces ADD COLUMN lock INTEGER; ALTER TABLE rex_workspaces ADD COLUMN lock_id TEXT; INSERT INTO rex_records VALUES('d','cloud-lock','x',x'01')"); remote.prepare("INSERT INTO rex_workspaces VALUES('d','','','','',1,?)").run('x'.repeat(22));
  await assert.rejects(call.lockDone({ id: 'x'.repeat(22), word: copyWord(key) }), { code: 'not_locked', why: 'old_open' }); await assert.rejects(call.lockDone({ id: 'x'.repeat(22), word: copyWord(newCopyKey()) }), { code: 'not_locked' });
  account.later(8 * 24 * 60 * MINUTES); account.job(); await whole(account, list, false);
});
test('a new cloud copy from this computer when the one up there cannot be used: all computers end on the same desk', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop', 'Mac']), [a, b, c] = list; await (await lockIt(a)).done; await settle(list); await whole(account, list, true);
  account.copy.exec("DROP TRIGGER rex_records_locked_delete; DELETE FROM rex_records WHERE kind='cloud-lock'"); a.cloud.ready = false; await a.tick(); assert.match(a.cloud.error, /does not show its lock/);
  task(b.store, 7, 'Sent by the laptop'); await b.cloud.flush(); c.who.down = true; task(c.store, 6, 'Waited on the Mac'); await c.cloud.flush().catch(() => {});
  assert.deepEqual(await a.switcher.startAgain(), { ok: true }); await a.switcher.going; assert.equal(account.row.no, 2, a.lines.join('\n')); c.who.down = false;
  await whole(account, list, true); assert.ok(titles(a.store).includes('Sent by the laptop') && titles(a.store).includes('Waited on the Mac')); assert.equal(account.copy.prepare('SELECT count(*) AS n FROM rex_chat').get().n, 2);
});
test('a hand key told by somebody else under the name of a computer: no key is made', async t => {
  const { account, list } = await desk(t), [a, b] = list; assert.equal((await a.switcher.check()).ready, true); const thief = newHandPair(), other = account.signIn('Somebody'), call = account.calls(other), { workspace } = a.cloud;
  await call.tellHandKey({ desk: workspace, node: b.store.nodeId, key: thief.public, proof: handProof(a.store.key, workspace, b.store.nodeId, thief.public) });
  let look = await a.switcher.prepare(); assert.equal(look.ready, false); assert.equal(look.why, 'sign_in'); assert.equal(look.twice[0].signIns.length, 2); assert.equal(look.key, undefined);
  await call.tellHandKey({ desk: workspace, node: 'nobody', key: thief.public, proof: handProof(a.store.key, workspace, 'nobody', thief.public) }); look = await a.switcher.check(); assert.equal(look.ready, false); assert.equal(look.stray.length, 1);
  // Without the right proof it is nobody's. One that comes after the page was shown changes the list, and the key that was shown opens nothing.
  await call.tellHandKey({ desk: workspace, node: b.store.nodeId, key: thief.public, proof: 'x' }); look = await a.switcher.prepare(); assert.equal(look.ready, true);
  await call.tellHandKey({ desk: workspace, node: b.store.nodeId, key: thief.public, proof: handProof(a.store.key, workspace, b.store.nodeId, thief.public) }); assert.equal((await a.switcher.confirm(look.key.slice(-4))).why, 'changed'); assert.equal(account.row.next, null); assert.equal(account.dbs.size, 1);
});
test('the key of a computer and the mark were replaced while it was off: it takes nothing, sends nothing and says so', async t => {
  const { account, list } = await desk(t), [a, b] = list; b.who.down = true; await (await lockIt(a)).done; const his = newCopyKey(), { workspace } = a.cloud, { public: half } = b.switcher.handPair();
  account.copy.prepare('UPDATE rex_keys SET sealed=? WHERE node=?').run(sealCopyKey(his, { deskKey: a.store.key, desk: workspace, node: b.store.nodeId, publicHalf: half }), b.store.nodeId);
  task(b.store, 5, 'Stays here'); b.who.down = false; const from = account.sent.length; await b.tick(); await b.tick();
  assert.equal(b.cloud.error, 'This computer cannot open your cloud copy. Your desk is safe here, and nothing is sent.'); assert.equal(b.cloud.copyKey, null); assert.ok(b.cloud.status().pending > 0); assert.deepEqual(b.cloud.status().locking, { is: 'closed' });
  assert.equal(account.sent.slice(from).some(one => one.who === 'Laptop' && one.url === account.row.url && !/^SELECT/.test(one.sql)), false);
});

test('two people with two keys at once: one key opens, the other one is told', async t => {
  const { account, list } = await desk(t), [a, b] = list, one = await a.switcher.prepare(), two = await b.switcher.prepare();
  const answers = await Promise.all([a.switcher.confirm(one.key.slice(-4)), b.switcher.confirm(two.key.slice(-4))]); assert.deepEqual(answers.map(each => each.ok).sort(), [false, true]); assert.equal(answers.find(each => !each.ok).why, 'faster');
  await a.switcher.going; await b.switcher.going; await whole(account, list, true);
});
test('nothing opens before the last 4 signs were typed right', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); const look = await a.switcher.prepare(); assert.equal((await a.switcher.confirm('0000')).why, 'typed'); assert.equal(account.dbs.size, 1); a.switcher.forget(); assert.equal((await a.switcher.confirm(look.key.slice(-4))).why, 'gone');
});
test('another computer goes on for one that is gone, and is stopped by nothing when that one wakes up', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop'], { events: 250 }), [a, b] = list, gate = hold(a, page('rex_events')), started = await lockIt(a); await gate.there;
  await b.cloud.presence('Laptop', []).catch(() => {}); await b.tick(); account.later(11 * MINUTES); await b.tick(); await b.tick(); assert.equal(account.row.locked, true, b.lines.join('\n')); gate.go(); await started.done; await whole(account, list, true);
});
test('files that came in are moved and it starts once more; when they keep coming it is taken back by itself', async t => {
  for (const [times, locked] of [[1, true], [9, false]]) {
    const { account, list } = await desk(t), [a] = list, moved = []; let left = times; a.cloud.account.putFile = async key => { moved.push(key); };
    a.who.hook = async (when, sqls, url) => { if (when === 'before' && left && url === account.row.url && sqls.some(sql => /_frozen_/.test(sql) && /^CREATE/.test(sql))) { left -= 1; account.copy.prepare("INSERT INTO rex_files VALUES(?,'note.txt',2,'aGk=','')").run(a.cloud.workspace); } };
    await lockIt(a); for (let n = 0; n < 12; n++) { await a.switcher.going; await new Promise(resolve => { setTimeout(resolve, 20); }); } await whole(account, list, locked); assert.ok(moved.length >= 1); assert.equal(a.said.some(text => text.includes(AWAY)), !locked);
  }
});
test('a count that stays wrong is taken back by itself, and everybody works on', async t => {
  const { account, list } = await desk(t), [a] = list; const before = data(account.copy);
  a.who.hook = async (when, sqls, url) => { if (when === 'after' && url === account.row.next && sqls.some(sql => sql.startsWith('UPDATE rex_workspaces SET lock_done=?'))) { const { remote } = account.dbs.get(url); remote.exec("DROP TRIGGER IF EXISTS rex_chat_locked_delete; DELETE FROM rex_chat"); } };
  await (await lockIt(a)).done; assert.equal(data(account.copy), before); a.who.hook = null; await whole(account, list, false); assert.ok(a.said.some(text => text.includes(AWAY) && /not the same/.test(text)));
});
test('99 put back on a finished copy: nothing is locked, taken back or sent', async t => {
  const { account, list } = await desk(t), [a, b] = list; await (await lockIt(a)).done; await whole(account, list, true);
  account.copy.exec("UPDATE rex_workspaces SET lock=99, lock_id='old', lock_by='x'"); task(b.store, 5, 'Waits'); b.cloud.ready = false; const before = data(account.copy); await b.tick(); account.later(20 * MINUTES); await b.tick(); await b.tick();
  assert.equal(b.cloud.error, 'Your cloud copy was locked already and now says something else. Nothing is sent, and your changes wait on this computer.'); assert.equal(data(account.copy), before); assert.ok(b.cloud.status().pending > 0);
});
test('stops between the line in its database and any of the files: the next start puts them right, and nothing is sent twice', async t => {
  for (const kept of [['turso.connection', 'rexdesk.account', 'turso.migrated', 'turso.locked'], ['rexdesk.account', 'turso.migrated'], ['turso.migrated']]) {
    const { account, list } = await desk(t), [a] = list, files = new Map(['turso.connection', 'rexdesk.account', 'turso.migrated', 'turso.locked'].map(name => { const file = path.join(a.directory, name); try { return [file, readFileSync(file)]; } catch { return [file, null]; } }));
    await (await lockIt(a)).done; await a.die(); for (const [file, bytes] of files) if (kept.includes(path.basename(file))) { if (bytes) writeFileSync(file, bytes); else rmSync(file, { force: true }); }
    const rows = account.copy.prepare('SELECT count(*) AS n FROM rex_events').get().n, from = account.sent.length, back = await a.again(); assert.equal(back.cloud.account.saved.url, account.row.url); await whole(account, [back, list[1]], true);
    assert.equal(account.copy.prepare('SELECT count(*) AS n FROM rex_events').get().n, rows); assert.equal(account.sent.slice(from).filter(one => one.who === 'Home PC' && /^INSERT INTO rex_(records|events)/.test(one.sql)).length, 0);
  }
});

// Every end of a try against every other one, stopped at each of its steps.
test('taking back, turning over and the 7 days, in every order and stopped at every point: always exactly one whole copy', async t => {
  const steps = { undo: ['undo:read', 'undo:changed', 'undo:done'], done: ['done:read', 'done:looked', 'done:changed', 'done:keys', 'done:gone'] };
  for (const [first, names] of Object.entries(steps)) for (const point of names) for (const other of [first === 'undo' ? 'done' : 'undo', 'week', 'crash']) await t.test(`${point}, then ${other}`, async t => {
    const { account, list } = await desk(t, ['Home PC']), [a] = list, call = account.calls(a.session); let word, id; const real = a.cloud.account.lockDone; a.cloud.account.lockDone = async given => { ({ word, id } = given); throw new Error('fetch failed'); };
    const before = data(account.copy); await (await lockIt(a)).done; assert.ok(word); const does = { undo: () => call.lockUndo(id), done: () => call.lockDone({ id, word }), week: async () => { account.later(8 * 24 * 60 * MINUTES); account.job(); }, crash: async () => { throw new Error('the server stopped'); } };
    account.points[point] = async () => { delete account.points[point]; await does[other](); }; await does[first]().catch(() => {}); a.cloud.account.lockDone = real;
    await whole(account, list); if (!account.row.locked) assert.equal(data(account.copy), before);
  });
});

// One name for each thing a computer or the account does on the way, so that every one is a place to stop at.
const nameOf = (when, sqls, url, account) => `${when} ${url === account.row.url ? 'old' : 'new'} ${sqls.at(-1).replace(/\s+/g, ' ').slice(0, 60)} ${sqls.length}`;
async function places(t) { const { account, list: [a] } = await desk(t, ['Home PC']), names = new Set(); a.who.hook = async (when, sqls, url) => { if (a.switcher.job) names.add(nameOf(when, sqls, url, account)); }; await (await lockIt(a)).done; assert.equal(account.row.locked, true); return [...names]; }
test('stops at any place on the way: the next start ends it as if nothing had happened', async t => {
  for (const place of await places(t)) await t.test(place, async t => {
    const { account, list: [a] } = await desk(t, ['Home PC']); let hit = false;
    a.who.hook = async (when, sqls, url) => { if (!hit && a.switcher.job && nameOf(when, sqls, url, account) === place) { hit = true; a.who.down = true; throw new Error('fetch failed'); } };
    await (await lockIt(a)).done; await a.die(); const back = await a.again(); await whole(account, [back], true); assert.equal(titles(back.store).length, 3);
  });
});
test('taken back at any place on the way: the open copy is as before, and the key is to be thrown away', async t => {
  for (const place of await places(t)) await t.test(place, async t => {
    const { account, list: [a] } = await desk(t, ['Home PC']), before = data(account.copy); let hit = null;
    a.who.hook = async (when, sqls, url) => { if (!hit && a.switcher.job && nameOf(when, sqls, url, account) === place) hit = a.switcher.undo(); };
    await (await lockIt(a)).done; await hit; if (!account.row.locked) { assert.equal(data(account.copy), before); assert.ok(a.said.some(text => text.includes(AWAY))); } await whole(account, [a]);
  });
});
