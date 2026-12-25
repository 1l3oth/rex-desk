// What can go wrong while the cloud copy is being locked: a computer that stops, sleeps or comes too late, two at once, and somebody who does not belong to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deskAt, fill, lockIt, pretendAccount } from './fake-account.js';
import { sealRecord } from './locked-cloud.js';
import { titles, until } from './locked-desk.js';
import { copyPrint, copyWord, handProof, newCopyKey, newHandPair, openWithRecovery, recoveryFromLine, sealCopyKey } from '../src/cloud-key.js';

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });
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
  // Each one also sends by itself, a moment after a change.
  for (const one of list) await until(() => !one.cloud.flushing, `${one.name} is still sending`);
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
  await call.lockStart({ id: 'x'.repeat(22), print: copyPrint(key), recovery: { n: 1, lock: 'abc' } }); const { remote } = account.dbs.get(account.row.next);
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
  const v = a.store.stamp(), mark = sealRecord({ copyKey: his, cloud: { workspace } }, 'rex_records', { kind: 'cloud-lock', id: 'main', v }, JSON.stringify({ method: 1 }));
  account.copy.prepare('INSERT INTO rex_records(workspace,kind,id,value,v) VALUES(?,?,?,?,?)').run(workspace, 'cloud-lock', mark.id, mark.value, v);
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
test('two computers want to go on for one that is gone, and one whose key was replaced takes it back instead', async t => {
  for (const replaced of [false, true]) {
    const { account, list } = await desk(t, ['Home PC', 'Laptop', 'Mac'], { events: 250 }), [a, b, c] = list, gate = hold(a, page('rex_events')), started = await lockIt(a); await gate.there; for (const one of [b, c]) await one.tick();
    if (replaced) for (const one of [b, c]) account.dbs.get(account.row.next).remote.prepare('UPDATE rex_keys SET sealed=? WHERE node=?').run(sealCopyKey(newCopyKey(), { deskKey: a.store.key, desk: a.cloud.workspace, node: one.store.nodeId, publicHalf: one.switcher.handPair().public }), one.store.nodeId);
    account.later(11 * MINUTES); await Promise.all([b.tick(), c.tick()]); await Promise.all([b.tick(), c.tick()]); assert.equal(account.row.locked, !replaced, [...b.lines, ...c.lines].join('\n')); gate.go(); await started.done; await whole(account, list, !replaced);
  }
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

const gate = () => { let open; const passed = new Promise(resolve => { open = resolve; }); return { open, passed }; };
test('two calls with one id, the first one comes back after the turn-over: the copy lives, and a name in use is never deleted', async t => {
  const { account, list } = await desk(t), [a] = list, slow = gate(), real = a.cloud.account.lockStart; let late; account.points.started = async () => { delete account.points.started; await slow.passed; };
  a.cloud.account.lockStart = async given => { a.cloud.account.lockStart = real; late = real(given); late.catch(() => {}); throw new Error('fetch failed'); };
  await lockIt(a); await a.switcher.going; await a.tick(); assert.equal(account.row.locked, true); slow.open(); await assert.rejects(late, { code: 'already_locked' });
  account.gone.push({ url: account.row.url, id: 'by hand', was: 'taken_back', goneAt: null }); account.job(); assert.deepEqual(account.alarms, [account.row.url]); await whole(account, list, true);
});
test('a try that is over stays over, also after another one, and its late end does not touch the other one', async t => {
  const { account, list } = await desk(t), [a, b] = list, one = account.calls(a.session), key = newCopyKey(), first = { id: 'first', print: copyPrint(key), recovery: { n: 1, lock: 'x' } };
  await one.lockStart(first); await one.lockUndo('first'); const stop = hold(b, page('rex_events')), started = await lockIt(b); await stop.there; const { id, next } = account.row, guards = data(account.copy);
  await assert.rejects(one.lockStart(first), { code: 'taken_back' }); await one.lockUndo('first'); await assert.rejects(one.lockDone({ id: 'first', word: copyWord(key) }), { code: 'taken_back' }); await a.switcher.thaw('first').catch(() => {});
  assert.equal(account.row.id, id); assert.equal(account.row.next, next); assert.equal(data(account.copy), guards); stop.go(); await started.done; await whole(account, list, true);
});
test('the open copy is opened again only while it still stands still for that same try', async t => {
  const { account, list } = await desk(t, ['Home PC'], { events: 250 }), [a] = list, stop = hold(a, page('rex_events')), started = await lockIt(a); await stop.there; const guards = data(account.copy); let hit = 0;
  a.who.hook = async (when, sqls) => { if (when === 'before' && sqls.some(sql => sql.startsWith('DROP TRIGGER'))) { hit += 1; account.copy.exec("UPDATE rex_workspaces SET lock_id='another'"); } }; const undone = a.switcher.undo(); stop.go(); await started.done; await undone;
  assert.equal(hit, 1); assert.equal(data(account.copy), guards); assert.equal(account.copy.prepare('SELECT lock,lock_id FROM rex_workspaces').get().lock_id, 'another');
});
test('a sign-in that did not stand on the page gets no key for the new copy, and a new copy of an open one is refused', async t => {
  const { account, list } = await desk(t), [a] = list, stop = hold(a, page('rex_events')), started = await lockIt(a); await stop.there;
  await assert.rejects(account.calls(account.signIn('Somebody')).lockStart({ id: account.row.id }), { code: 'not_on_the_page' }); stop.go(); await started.done; await whole(account, list, true);
  const other = await desk(t, ['Home PC']); await assert.rejects(other.account.calls(other.list[0].session).lockStart({ id: 'again', print: 'p', recovery: { n: 1, lock: 'x' }, again: true }), { code: 'not_locked' }); await whole(other.account, other.list, false);
});
test('a new recovery key: the old one opens nothing any more, also when it stops after any of its steps', async t => {
  for (const stop of ['', 'recovery', 'mark', 'recovery:only']) await t.test(stop || 'without a stop', async t => {
    const { account, list } = await desk(t), [a, b] = list, { workspace } = a.cloud, first = await lockIt(a); await first.done; await whole(account, list, true); const old = account.row.recovery[0];
    if (stop === 'mark') a.who.hook = async (when, sqls) => { if (when === 'before' && sqls[0].startsWith('UPDATE rex_records SET value=')) { a.who.down = true; throw new Error('fetch failed'); } }; else if (stop) account.points[stop] = async () => { delete account.points[stop]; a.who.down = true; throw new Error('fetch failed'); };
    const { key } = a.switcher.prepareRecovery(); assert.equal((await a.switcher.confirmRecovery('0000')).why, 'typed'); const done = a.switcher.confirmRecovery(key.slice(-4)); let now = a;
    if (stop) { assert.deepEqual(await done, { ok: true, waits: true }); await a.die(); now = await a.again(); await now.tick(); assert.ok(now.said.some(text => /new recovery key works now/.test(text))); } else assert.deepEqual(await done, { ok: true });
    b.cloud.ready = false; await whole(account, [now, b], true); const line = account.copy.prepare('SELECT kdf,sealed_key FROM rex_workspaces').get(), up = recoveryFromLine(line.kdf, line.sealed_key);
    assert.equal(account.row.recovery.length, 1); for (const lock of [up, account.row.recovery[0], b.cloud.lockHere.recovery]) { assert.ok(openWithRecovery(key, workspace, lock)); assert.equal(openWithRecovery(first.key, workspace, lock), null); }
    await assert.rejects(account.calls(b.session).keepRecovery({ ...old, word: copyWord(b.cloud.copyKey), only: true }), { code: 'older' });
  });
});
test('a new cloud copy from each computer in turn: what was deleted stays away and the newer setting stays, for one that was off for weeks too', async t => {
  for (const maker of [0, 1, 2]) await t.test(`from computer ${maker + 1}`, async t => {
    const { account, list } = await desk(t, ['Home PC', 'Laptop', 'Mac']), [a, b, c] = list; a.store.put('setting', 'look', { id: 'look', theme: 'dark' }); a.store.put('setting', 'old', { id: 'old', theme: 'x' }); await a.cloud.flush(); await (await lockIt(a)).done; await whole(account, list, true);
    for (const one of [b, c]) await one.cloud.pullLatest(); assert.equal(c.store.get('setting', 'look')?.theme, 'dark');
    c.who.down = true; await wait(3); a.store.delete('task', 'local:2'); a.store.delete('setting', 'old'); a.store.put('setting', 'look', { id: 'look', theme: 'light' }); await a.cloud.flush(); await b.pull(); await b.cloud.pullLatest(); assert.ok(!b.store.get('task', 'local:2'));
    if (maker === 2) c.who.down = false; assert.deepEqual(await list[maker].switcher.startAgain(), { ok: true }); await list[maker].switcher.going; assert.equal(account.row.no, 2, list[maker].lines.join('\n')); c.who.down = false; await whole(account, list, true);
    const fresh = await deskAt(t, account, 'New', { open: false }); fresh.cloud.keepCopyKey(a.cloud.copyKey); const place = account.where(); fresh.cloud.account.save({ token: 'n', user: { id: 'u-1' } }, { url: place.url }); fresh.store.fresh = true; await fresh.cloud.connect({ url: place.url, authToken: place.authToken });
    for (const one of [a, fresh]) { assert.ok(!one.store.get('task', 'local:2') && !one.store.get('setting', 'old'), one.name); assert.equal(one.store.get('setting', 'look').theme, 'light', one.name); assert.equal(titles(one.store).length, 2); }
  });
});
test('a desk with a hole in it makes a new cloud copy, or goes into one: nothing is deleted on any other computer', async t => {
  for (const holed of [0, 1]) {
    const { account, list } = await desk(t), [a, b] = list; await (await lockIt(a)).done; await whole(account, list, true); const all = titles(a.store);
    list[holed].store.db.exec("DELETE FROM records WHERE kind='task'"); list[holed].store.rewritten(); await a.switcher.startAgain(); await a.switcher.going; await settle(list); await b.cloud.flush(); await b.pull(); await a.pull(); assert.equal(account.row.no, 2); assert.deepEqual(titles(list[1 - holed].store), all);
  }
});
test('goes into a copy that was made anew and stops right after that: the whole desk is still sent at the next start', async t => {
  const { account, list } = await desk(t), [a, b] = list; await (await lockIt(a)).done; await whole(account, list, true); b.store.event('run-1', 'human-message', { text: 'Only on the laptop' }, true); task(b.store, 5, 'Only on the laptop');
  await b.cloud.flush(); await a.switcher.startAgain(); await a.switcher.going; b.who.hook = async (when, sqls) => { if (when === 'before' && sqls.length > 1) { b.who.down = true; throw new Error('fetch failed'); } }; await b.tick(); await b.tick(); assert.equal(b.cloud.placeHere().resend, true); await b.die();
  const back = await b.again(); await whole(account, [a, back], true); assert.equal(back.cloud.placeHere().resend, false); assert.ok(titles(a.store).includes('Only on the laptop')); assert.equal(account.copy.prepare('SELECT count(*) AS n FROM rex_events').get().n, 3);
});
test('while a new copy is made nothing stands still: what another computer sends meanwhile is there afterwards', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop', 'Mac'], { events: 250 }), [a, b, c] = list; await (await lockIt(a)).done; await whole(account, list, true); const stop = hold(a, page('rex_events')); await a.switcher.startAgain(); await stop.there;
  task(b.store, 5, 'Sent meanwhile'); await b.cloud.flush(); task(a.store, 6, 'Made here meanwhile'); account.later(3 * MINUTES); const { id } = account.row; await assert.rejects(account.calls(c.session).lockStart({ id: 'other', print: 'p', recovery: { n: 1, lock: 'x' }, again: true }), { code: 'already_locking' });
  assert.equal(a.switcher.prepareRecovery().ready, true); assert.equal((await a.switcher.confirmRecovery(a.switcher.pending.key.slice(-4))).why, 'locking'); stop.go(); await a.switcher.going; assert.equal(account.row.id, id); await whole(account, list, true); assert.ok(['Sent meanwhile', 'Made here meanwhile'].every(title => titles(c.store).includes(title)));
});
test('another computer that has waited for 10 minutes can cancel the lock, and a task made meanwhile only waits for its number', async t => {
  const { account, list } = await desk(t), [a, b] = list, stop = hold(a, page('rex_events')), started = await lockIt(a); await stop.there; await b.tick(); assert.deepEqual(await b.switcher.undo(), { ok: false });
  assert.equal(await b.cloud.claimNumber('task', 'local:9', 9), null); task(b.store, 9, 'Meanwhile'); for (let n = 0; n < 6; n++) { account.later(2 * MINUTES); account.copy.exec(`UPDATE rex_workspaces SET lock_at=${n}`); await b.tick(); }
  assert.deepEqual(b.cloud.status().locking, { is: 'other', by: 'Home PC', long: true }); assert.deepEqual(await b.switcher.undo(), { ok: true }); stop.go(); await started.done; await whole(account, list, false); assert.ok(titles(a.store).includes('Meanwhile')); assert.ok(a.said.some(text => text.includes(AWAY)));
});
test('three computers, one of them off with changes that wait: all have the same desk, and each waiting change is there once', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop', 'Mac']), [a, b, c] = list; c.who.down = true; task(c.store, 6, 'Waited on the Mac'); c.store.delete('task', 'local:3'); c.store.event('run-1', 'human-message', { text: 'Said on the Mac' }, true); await c.cloud.flush().catch(() => {}); await c.die();
  const from = account.sent.length; await (await lockIt(a)).done; task(b.store, 5, 'From the laptop'); const back = await c.again(); assert.ok(titles(back.store).includes('Waited on the Mac')); await whole(account, [a, b, back], true);
  assert.deepEqual(titles(a.store).slice().sort(), titles(back.store).slice().sort()); assert.ok(['Waited on the Mac', 'From the laptop'].every(title => titles(a.store).includes(title))); assert.ok(!a.store.get('task', 'local:3'));
  assert.equal(account.copy.prepare('SELECT count(*) AS n FROM rex_events').get().n, 3); const sent = account.sent.slice(from).filter(one => one.who === 'Mac' && one.url === account.row.url && /^INSERT INTO rex_(shared|events|chat)/.test(one.sql)); assert.ok(sent.length < 8, `${sent.length} statements`);
});
test('a new cloud copy with new keys, for a computer without the copy key: the others open it with the key in their own line', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop', 'Mac']), [a, b, c] = list; b.who.down = true; const first = await lockIt(a); await first.done; const { workspace } = a.cloud;
  account.copy.prepare('DELETE FROM rex_keys WHERE node=?').run(b.store.nodeId); task(b.store, 5, 'Only on the laptop'); b.who.down = false; await settle([a, b, c]); assert.equal(b.cloud.copyKey, null); assert.deepEqual(await b.switcher.startAgain(), { ok: false, why: 'key' });
  c.who.down = true; const look = await b.switcher.prepare({ again: true }); assert.equal(look.ready, true); assert.deepEqual(await b.switcher.confirm(look.key.slice(-4)), { ok: true }); await b.switcher.going; assert.equal(account.row.no, 2, b.lines.join('\n')); c.who.down = false;
  await whole(account, [b, a, c], true); assert.ok(titles(a.store).includes('Only on the laptop')); for (const one of [a, c]) assert.ok(one.cloud.copyKey.equals(b.cloud.copyKey), one.name);
  const [lock] = account.row.recovery; assert.equal(lock.n, 2); assert.ok(openWithRecovery(look.key, workspace, lock)); assert.equal(openWithRecovery(first.key, workspace, lock), null);
});
test('the account has a new desk: a computer with the old one sends nothing, loses nothing and says so', async t => {
  const { account, list } = await desk(t), [a, b] = list; await (await lockIt(a)).done; await whole(account, list, true); b.who.down = true; task(b.store, 5, 'Old desk'); const before = titles(b.store), old = account.row.url;
  const other = await desk(t, ['New PC']); await (await lockIt(other.list[0])).done; const now = other.account.row; account.dbs.delete(old); account.dbs.set(now.url, other.account.dbs.get(now.url)); Object.assign(account.row, { url: now.url, print: now.print, recovery: now.recovery, no: 1 }); const held = data(account.copy);
  b.who.down = false; await settle([b], 3); assert.equal(data(account.copy), held); assert.deepEqual(titles(b.store), before); assert.ok(b.cloud.status().pending > 0); assert.deepEqual(b.cloud.status().locking, { is: 'closed' });
});
test('an older, open state of the copy is put back, with and without the marks of standing still: nobody sends open text', async t => {
  for (const frozen of [false, true]) {
    const { account, list } = await desk(t), [a, b] = list, file = path.join(a.directory, 'older.sqlite'), take = () => account.copy.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
    if (!frozen) take(); else { const stop = hold(a, page('rex_events')), started = await lockIt(a); await stop.there; take(); stop.go(); await started.done; } if (!frozen) await (await lockIt(a)).done; await whole(account, list, true);
    const remote = new DatabaseSync(file); t.after(() => remote.close()); account.dbs.get(account.row.url).remote = remote; const from = account.sent.length, tasks = titles(a.store), sent = () => account.sent.slice(from).some(one => JSON.stringify(one.args).includes('Never in the open'));
    // Put there under a computer that is connected: what it still sends is locked. From the next connection on nothing goes in at all.
    task(a.store, 7, 'Never in the open 7'); await settle(list); assert.ok(!sent()); for (const one of list) one.cloud.ready = false; await settle(list); const held = data(remote);
    task(a.store, 8, 'Never in the open 8'); task(b.store, 9, 'Never in the open 9'); await settle(list, 3); assert.equal(data(remote), held); assert.ok(!sent());
    for (const one of list) { assert.match(one.cloud.error, frozen ? /now says something else/ : /does not show its lock/); assert.equal(one.cloud.state, 'error'); assert.ok(one.cloud.status().pending > 0); assert.ok(tasks.every(title => titles(one.store).includes(title))); }
    assert.deepEqual(await a.switcher.startAgain(), { ok: true }); await a.switcher.going; assert.equal(account.row.no, 2, a.lines.join('\n')); await whole(account, list, true); assert.ok([7, 8, 9].every(n => titles(b.store).includes(`Never in the open ${n}`)));
  }
});
test('a row that stands there differently from what was sent is written once more, and when it stays so it is taken back', async t => {
  for (const always of [false, true]) {
    const { account, list } = await desk(t), [a] = list; let spoiled = 0;
    a.who.hook = async (when, sqls, url) => { if (when !== 'after' || url === account.row.url || (spoiled && !always) || !page('rex_chat')(when, sqls)) return; spoiled += 1; const remote = account.dbs.get(url).remote, { uid } = remote.prepare('SELECT uid FROM rex_chat LIMIT 1').get(); remote.prepare('UPDATE rex_chat SET value=? WHERE uid=?').run(Buffer.from('something else'), uid); };
    const started = await lockIt(a); await started.done; a.who.hook = null; assert.equal(spoiled, always ? 2 : 1); await whole(account, list, !always); assert.equal(a.said.some(text => /did not come back the same/.test(text)), always);
    if (!always) for (const row of account.copy.prepare('SELECT * FROM rex_chat').all()) assert.ok(a.cloud.openRow('rex_chat', row));
  }
});
test('one of three pages does not get there: the place does not move on, and the next look goes on from it', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop'], { events: 900 }), [a] = list; let n = 0, places = 0;
  a.who.hook = async (when, sqls) => { if (when === 'before' && page('rex_events')('after', sqls)) { n += 1; if (n === 2) throw new Error('fetch failed'); } if (n && n < 4 && when === 'before' && sqls.some(sql => /SET lock_done=/.test(sql))) places += 1; };
  await (await lockIt(a)).done; assert.equal(places, 0); assert.equal(a.switcher.state.is, 'stopped'); assert.equal(account.row.locked, false); await a.tick(); assert.equal(account.row.locked, true); assert.ok(!a.said.some(text => text.includes(AWAY))); await whole(account, list, true);
  assert.equal(account.copy.prepare('SELECT count(*) AS n FROM rex_events').get().n, 902);
});
test('a new copy that takes long keeps its place at the account', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop'], { events: 900 }), [a, b] = list; await (await lockIt(a)).done; await whole(account, list, true); let turns = 0;
  a.who.hook = async (when, sqls) => { if (!page('rex_events')(when, sqls)) return; turns += 1; account.later(3 * MINUTES); await assert.rejects(account.calls(b.session).lockStart({ id: `other-${turns}`, print: 'p', recovery: { n: 1, lock: 'x' }, again: true }), { code: 'already_locking' }); };
  assert.deepEqual(await a.switcher.startAgain(), { ok: true }); await a.switcher.going; a.who.hook = null; assert.ok(turns > 3, String(turns)); assert.equal(account.row.no, 2, a.lines.join('\n')); await whole(account, list, true);
});
test('taken back: the open copy stands still until the account has said yes, also when the account does not answer', async t => {
  const { account, list } = await desk(t), [a] = list, stop = hold(a, page('rex_events')), started = await lockIt(a); await stop.there; const state = () => Number(account.copy.prepare('SELECT lock FROM rex_workspaces').get().lock), real = a.cloud.account.lockUndo;
  a.cloud.account.lockUndo = async () => { throw new Error('fetch failed'); }; const undone = a.switcher.undo(); stop.go(); await started.done; await undone; assert.equal(state(), 99); assert.ok(account.row.next);
  const seen = []; account.points['undo:read'] = async () => { seen.push(state()); }; a.cloud.account.lockUndo = real; await a.tick(); assert.equal(seen[0], 99); await whole(account, list, false); assert.ok(a.said.some(text => text.includes(AWAY)));
});
