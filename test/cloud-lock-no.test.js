// When the account says no to the lock: the person hears why, the key that was shown is not needed, and nothing goes on by itself. And who took a try back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deskAt, fill, lockIt, pretendAccount } from './fake-account.js';
import { lockDesk, PASSPHRASE } from './lock-desk.js';
import { titles } from './locked-desk.js';

const HOUR = 3600000, THROW = /Throw that key away/;
async function desk(t, names = ['Home PC', 'Laptop'], events = 0) {
  const account = pretendAccount(), list = []; for (const name of names) { const one = await deskAt(t, account, name); if (!list.length) { fill(one.store); for (let n = 0; n < events; n++) one.store.event('run-1', 'assistant-message', { text: `Line ${n}` }, true); await one.cloud.flush(); } list.push(one); }
  for (const one of list) { await one.beat(); await one.cloud.flush(); } return { account, list };
}
const starts = account => account.log.filter(name => name === 'start').length;
const open = async (account, list) => {
  for (const one of list) { await one.tick(); await one.cloud.flush(); } assert.deepEqual([account.row.locked, account.row.next, account.dbs.size], [false, null, 1]); assert.equal(account.copy.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger'").get().n, 0);
  for (const one of list) { assert.equal(one.cloud.state, 'connected', `${one.name}: ${one.cloud.error}`); assert.equal(one.switcher.job, null); assert.deepEqual(titles(one.store), titles(list[0].store)); }
};
const page = (when, sqls) => when === 'after' && sqls.length === 2 && sqls[1].startsWith('INSERT INTO rex_events(');
// Does this at the first page of the chats, in the middle of the copying.
const inTheMiddle = (one, does) => { let done = false; one.who.hook = async (...given) => { if (!done && page(...given)) { done = true; await does(); } }; };

const NO = { too_big: state => { state.big = true; }, wait: state => { state.wait = 1200; }, needs_plan: state => { state.paid = false; }, not_offered: state => { state.offered = false; } };
for (const [why, says] of Object.entries(NO)) test(`the account says ${why}: that is the answer, and nothing starts or tries again`, async t => {
  const { account, list } = await desk(t), [a] = list; says(account.state); const { answer } = await lockIt(a);
  assert.deepEqual(answer, { ok: false, why, ...(why === 'wait' ? { retryAfter: 1200 } : {}) }); assert.deepEqual([a.switcher.job, a.switcher.state, a.switcher.pending], [null, null, null]);
  const asked = starts(account); for (let n = 0; n < 3; n++) { account.later(HOUR); await a.tick(); } assert.equal(starts(account), asked); assert.deepEqual(a.said, []); await open(account, list);
});
test('there is no cloud copy: that is the answer', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']), look = await a.switcher.prepare(); a.cloud.account.lockStart = async () => { throw Object.assign(new Error('no'), { status: 409, code: 'no_copy' }); };
  assert.deepEqual(await a.switcher.confirm(look.key.slice(-4)), { ok: false, why: 'no_copy' }); assert.equal(a.switcher.job, null); assert.equal(account.row.next, null);
});
test('the first call did not get through, and the next one gets a no: it ends, and the chat says why', async t => {
  const { account, list } = await desk(t), [a] = list; account.points.start = async () => { delete account.points.start; throw new Error('fetch failed'); };
  assert.deepEqual((await lockIt(a)).answer, { ok: true }); assert.equal(a.switcher.state.is, 'stopped'); account.state.big = true; await a.tick();
  assert.equal(a.said.length, 1); assert.match(a.said[0], THROW); assert.match(a.said[0], /too big to be locked right now/); const asked = starts(account); await a.tick(); assert.equal(starts(account), asked); await open(account, list);
});
test('the plan ends in the middle: it is taken back, the desk goes on, and the chat says why', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop'], 700), [a] = list; inTheMiddle(a, () => { account.state.paid = false; a.who.down = true; });
  await (await lockIt(a)).done; assert.ok(account.row.next, 'it has begun'); a.who.down = false; await a.tick();
  assert.equal(a.said.length, 1); assert.match(a.said[0], THROW); assert.match(a.said[0], /Cloud backup needs a plan/); await open(account, list);
});
test('the plan ends when the new copy is whole: it takes its place all the same', async t => {
  const { account, list } = await desk(t), [a] = list; account.points['done:read'] = async () => { delete account.points['done:read']; account.state.paid = false; throw new Error('fetch failed'); };
  await (await lockIt(a)).done; assert.equal(account.row.locked, false); await a.tick(); assert.equal(account.row.locked, true); assert.equal(a.cloud.lock, 1); assert.match(a.said.at(-1), /Your cloud copy is locked now/);
});
test('the plan ends while a new copy of a locked one is made: the one up there stays', async t => {
  const { account, list } = await desk(t), [a] = list; await (await lockIt(a)).done; const { url } = account.row; a.said.length = 0;
  account.points.started = async () => { delete account.points.started; account.state.paid = false; }; assert.deepEqual(await a.switcher.startAgain(), { ok: true }); await a.switcher.going; await a.tick();
  assert.deepEqual([account.row.url, account.row.next, a.switcher.job], [url, null, null]); assert.match(a.said.join('\n'), /The one up there is as before\. Cloud backup needs a plan/);
});
test('too many tries in the middle: it waits as long as it was told, and then goes on by itself', async t => {
  const { account, list } = await desk(t, ['Home PC'], 700), [a] = list; inTheMiddle(a, () => { a.who.down = true; }); await (await lockIt(a)).done; a.who.down = false; account.state.wait = 1200; await a.tick();
  const { is, why, until } = a.cloud.status().locking; assert.deepEqual([is, why, until], ['stopped', 'wait', account.now + 1200000]); assert.ok(a.switcher.job); account.state.wait = 0;
  const asked = starts(account); await a.tick(); assert.equal(starts(account), asked, 'not before that'); account.later(1200001); await a.tick(); assert.equal(account.row.locked, true); assert.equal(a.cloud.lock, 1);
});
test('too many tries in the middle: it can still be taken back at once', async t => {
  const { account, list } = await desk(t, ['Home PC'], 700), [a] = list; inTheMiddle(a, () => { a.who.down = true; }); await (await lockIt(a)).done; a.who.down = false; account.state.wait = 1200; await a.tick(); assert.deepEqual(await a.switcher.undo(), { ok: true }); await open(account, list);
});
test('another computer takes over when the plan is gone: it takes the lock back', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop'], 700), [a, b] = list; inTheMiddle(a, () => { a.who.down = true; }); await (await lockIt(a)).done; await b.tick(); account.state.paid = false;
  for (let n = 0; n < 3; n++) { account.later(11 * 60000); await b.tick(); } assert.deepEqual([account.row.locked, account.row.next, b.cloud.state], [false, null, 'connected']);
});

test('who took a lock back is known on every computer for a day, and the one that did it is not asked about itself', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop'], 700), [a, b] = list, by = one => one.cloud.status().lock.stopped; assert.equal(by(a), undefined);
  inTheMiddle(a, () => account.calls(b.session).lockUndo(account.row.id)); await (await lockIt(a)).done; await a.tick(); account.later(31 * 60000); await b.tick();
  const { at } = account.state.stopped; assert.deepEqual(by(a), { id: b.session.id, name: 'Laptop', at, mine: false, ended: false }); assert.deepEqual(by(b), { id: '', name: 'Laptop', at, mine: true, ended: false });
  // Signed out: the name stays, and there is nothing left to sign out.
  account.sessions.splice(account.sessions.indexOf(b.session), 1); account.later(31 * 60000); await a.tick(); assert.deepEqual(by(a), { id: '', name: 'Laptop', at, mine: false, ended: false });
  account.later(24 * HOUR); assert.equal(by(a), undefined);
});
test('once the copy is locked nobody is named any more', async t => {
  const { account, list } = await desk(t, ['Home PC'], 700), [a] = list; inTheMiddle(a, () => { a.who.down = true; }); await (await lockIt(a)).done; a.who.down = false; assert.deepEqual(await a.switcher.undo(), { ok: true });
  assert.equal(a.cloud.status().lock.stopped.mine, true); await (await lockIt(a)).done; assert.equal(account.row.locked, true); assert.equal(a.cloud.status().lock.stopped, undefined);
});
test('the plan had ended when it was taken back: nobody is asked whether it was them', async t => {
  const { account, list } = await desk(t, ['Home PC', 'Laptop'], 700), [a, b] = list; inTheMiddle(a, () => { account.state.paid = false; a.who.down = true; });
  await (await lockIt(a)).done; a.who.down = false; await a.tick(); assert.deepEqual([a.switcher.stoppedBy.mine, a.switcher.stoppedBy.ended, a.switcher.stoppedBy.id], [true, true, '']);
  await b.switcher.place(); assert.deepEqual([b.switcher.stoppedBy.name, b.switcher.stoppedBy.mine, b.switcher.stoppedBy.ended, b.switcher.stoppedBy.id], ['Home PC', false, true, '']);
  delete account.state.stopped.ended; account.state.stopped.at += 1; await b.switcher.place(); assert.deepEqual([b.switcher.stoppedBy.ended, Boolean(b.switcher.stoppedBy.id)], [false, true], 'an answer without the field asks as before');
});
test('signed out in the middle and in again on the same computer: it is taken back by itself, and the chat says to throw the key away', async t => {
  const made = await lockDesk(t), { lock, account, cloud, who, tick } = made, said = [], onLock = cloud.onLock; let hit = false; cloud.onLock = text => { said.push(text); onLock?.(text); };
  who.hook = async (when, sqls) => { if (!hit && when === 'after' && cloud.switcher.job && sqls.some(sql => /INSERT INTO rex_records/.test(sql))) { hit = true; who.down = true; } };
  await lock('password', { passphrase: PASSPHRASE }); const { body } = await lock('setup'); await lock('confirm', { typed: body.key.slice(-4) }); await cloud.switcher.going; assert.ok(hit && account.row.next, 'it stopped in the middle');
  account.sessions.length = 0; const calls = account.calls(Object.assign(account.signIn('Home PC'), { id: 's-new' })); for (const [call, does] of Object.entries(calls)) cloud.account[call] = async (...given) => does.apply(calls, given);
  who.down = false; cloud.keepKey(account.where().authToken); await cloud.open(); await tick();
  assert.deepEqual([cloud.switcher.job, account.row.next, account.row.locked, cloud.lock], [null, null, false, 0]); assert.equal(said.length, 1); assert.match(said[0], THROW); assert.match(said[0], /signed out and in again/);
  await cloud.flush(); assert.deepEqual([cloud.state, cloud.ready], ['connected', true]);
});
test('the plan ends in the middle and the answer to the take-back is lost: the chat still says why', async t => {
  const { account, list } = await desk(t, ['Home PC'], 700), [a] = list; inTheMiddle(a, () => { a.who.down = true; account.state.paid = false; }); await (await lockIt(a)).done; a.who.down = false;
  account.points['undo:done'] = async () => { delete account.points['undo:done']; throw new Error('fetch failed'); }; await a.tick(); await a.tick();
  assert.equal(account.row.next, null); assert.equal(a.switcher.job, null); assert.match(a.said.join('\n'), /Cloud backup needs a plan/);
});
