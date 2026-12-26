// A new computer comes into a desk with a locked cloud copy: the protocol of src/cloud-join.js between two computers, and somebody who holds the database in between.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { deskAt, fill, lockIt, pretendAccount } from './fake-account.js';
import { KEY, WORKSPACE } from './locked-desk.js';
import { JOIN_TABLE, JoinAnswer, JoinAsk, commitmentOf, handOver, numberOf } from '../src/cloud-join.js';
import { copyPrint, newCopyKey, newHandPair, newRecoveryKey } from '../src/cloud-key.js';

const ended = () => Object.assign(new Error('The account said signed_out.'), { status: 401, code: 'signed_out' });
// Home PC has the desk and locks its copy. signIns: who is signed in to the account, as our server lists them.
async function locked(t, { second = false } = {}) {
  const account = pretendAccount(), home = await deskAt(t, account, 'Home PC'); fill(home.store); await home.cloud.flush();
  const office = second ? await deskAt(t, account, 'Office PC') : null; if (office) { await office.tick(); await home.tick(); }
  const { key, answer, done } = await lockIt(home); assert.equal(answer.ok, true); await done; await home.tick(); if (office) await office.tick();
  assert.equal(home.cloud.lock, 1); const out = [];
  const calls = session => { const own = account.calls(session), there = () => { if (!account.sessions.includes(session)) throw ended(); };
    return { place: async () => { there(); return own.place(); }, key: async () => { there(); return own.key(); }, async computers() { there(); return (await own.computers()).map(one => ({ ...one, kind: 'computer', what: 'Rex Desk on Windows' })); },
      async signOutDevice(id) { there(); if (account.offline) throw new Error('fetch failed'); out.push(id); const at = account.sessions.findIndex(one => one.id === id); if (at >= 0) account.sessions.splice(at, 1); } }; };
  const answers = (one, more) => { Object.assign(one.cloud.account, calls(one.session)); const asked = [], join = new JoinAnswer(one.cloud, { now: () => account.now, onAsk: asks => asked.push(asks), ...more }); return Object.assign(join, { asked }); };
  const asks = (name = 'Laptop', more = {}) => { const session = account.signIn(name), who = { name, down: false }; const join = new JoinAsk({ account: calls(session), clientFor: at => account.clientFactory(who)(at), ...more }); t.after(() => join.stop()); return Object.assign(join, { session, who }); };
  return { account, home, office, key, out, answers, asks, get copy() { return account.copy; }, lines: () => account.copy.prepare('SELECT * FROM rex_join ORDER BY at,id').all(), later: ms => { account.later(ms); account.copy.prepare('UPDATE rex_join SET at=at-?').run(ms); } };
}
// Up to the question on the old computer.
async function met(guest, host) { await guest.look(); await host.look(); await guest.look(); await host.look(); return host.question; }

test('a yes on the computer at home: the same number on both, asked on both sides, then the keys', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks();
  assert.deepEqual(await guest.look(), { step: 'ask', number: '', others: ['Home PC'] }, 'no number before the other one has answered'); assert.equal(host.question, null);
  await host.look(); const shown = await guest.look(); assert.match(shown.number, /^\d{3} \d{3}$/); assert.equal(shown.by, 'Home PC'); assert.equal(host.question, null, 'not before the new one has shown its key');
  await host.look(); const { number, name, kind, place, id } = host.question; assert.deepEqual({ number, name, kind, place }, { number: shown.number, name: 'Rex Desk on Windows', kind: 'computer', place: 'Phnom Penh' });
  assert.equal((await guest.look()).step, 'ask'); assert.deepEqual(await host.answer({ id, yes: true, number }), { ok: true }); assert.equal(host.question, null);
  assert.deepEqual(await guest.look(), { step: 'same', number: shown.number, by: 'Home PC' }); assert.equal(guest.got, null, 'nothing is opened before the person says it was them');
  assert.deepEqual(await guest.same(true), { step: 'in' }); const { got } = guest;
  assert.equal(got.desk, WORKSPACE); assert.ok(got.deskKey.equals(KEY)); assert.ok(got.copyKey.equals(at.home.cloud.copyKey)); assert.equal(got.recovery.lock, at.home.cloud.lockHere.recovery.lock); assert.equal(got.url, at.account.row.url); assert.ok(got.authToken);
  assert.deepEqual(at.lines(), [], 'the line goes'); assert.deepEqual(host.asked.map(Boolean), [true, false]);
});

test('nothing that was handed over can be read out of the copy, also not by whoever sees the line at every step', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(), seen = []; const look = () => seen.push(JSON.stringify(at.lines()));
  await guest.look(); look(); await host.look(); look(); await guest.look(); look(); await host.look(); await host.answer({ id: host.question.id, yes: true, number: host.question.number }); look();
  for (const secret of [KEY, at.home.cloud.copyKey]) for (const as of ['base64url', 'base64', 'hex']) assert.ok(!seen.join().includes(secret.toString(as)));
  assert.doesNotMatch(seen.join(), /Laptop|Windows|Phnom/, 'no name and no place of the one who asks');
});

test('"Did you press it?" no: nothing is taken over, and the next try has a new number', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(), first = await met(guest, host); await host.answer({ id: first.id, yes: true, number: first.number }); await guest.look();
  assert.equal((await guest.same(false)).said, 'stopped'); assert.equal(guest.got, null); assert.deepEqual(at.lines(), []); assert.equal((await guest.same(true)).step, 'ask', 'too late for a yes');
  const next = await met(guest, host); assert.notEqual(next.id, first.id); assert.notEqual(next.number, first.number);
});

test('"Not my computer": that sign-in ends on the server too, also when our server cannot be reached at that moment', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(), asks = await met(guest, host);
  at.account.offline = true; assert.deepEqual(await host.answer({ id: asks.id, yes: false }), { ok: true, out: false }); assert.equal(host.question, null);
  assert.deepEqual(await guest.look(), { step: 'no' }); assert.equal((await guest.look()).step, 'no'); assert.deepEqual(at.out, []);
  const again = at.answers(at.home); await again.look(); assert.deepEqual(at.out, [], 'still away'); at.account.offline = false; await again.look(); assert.deepEqual(at.out, [guest.session.id]); await again.look(); assert.equal(at.out.length, 1, 'once');
  assert.equal((await guest.again()).step, 'out');
});

test('nobody there: the page waits, a line lives ten minutes and then gives way to a new one', async t => {
  const at = await locked(t), guest = at.asks(); await guest.look(); const [first] = at.lines(); for (let i = 0; i < 3; i++) assert.equal((await guest.look()).number, ''); assert.equal(at.lines().length, 1);
  at.later(9 * 60000); await guest.look(); assert.equal(at.lines()[0].id, first.id); at.later(61000); await guest.look(); assert.equal(at.lines().length, 1); assert.notEqual(at.lines()[0].id, first.id);
  const host = at.answers(at.home); assert.ok(await met(guest, host), 'a computer that is turned on later');
});

test('an old line, and one that nobody shows up for any more, get no question', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(); await guest.look(); at.later(10 * 60000 + 1000); await host.look(); assert.deepEqual([host.question, at.lines()], [null, []]);
  await guest.look(); await host.look(); assert.ok(at.lines()[0].host_key); at.later(61000); await host.look(); assert.deepEqual(at.lines(), [], 'the page was closed: the next one does not wait ten minutes');
  const next = await met(guest, host); at.later(10 * 60000 + 1000); assert.equal(host.question, null, 'a question that stands open for ten minutes counts no more');
  await assert.rejects(host.answer({ id: next.id, yes: true, number: next.number }), { code: 'not_found' });
});

test('a key put in the place of the new one: no question', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(); await guest.look(); await host.look(); await guest.look();
  at.copy.prepare('UPDATE rex_join SET guest_key=?').run(newHandPair().public); await host.look(); assert.equal(host.question, null); assert.deepEqual(at.lines(), []);
});

test('a line replaced from the start by somebody in between: the two numbers differ, and the wrong one is refused', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(); await guest.look(); const [mine] = at.lines(), evil = newHandPair(), once = randomBytes(16).toString('base64url'), line = { desk: WORKSPACE, id: mine.id, device: mine.device, key: evil.public, once };
  at.copy.prepare('UPDATE rex_join SET commitment=?').run(commitmentOf(line)); await host.look(); const { host_key: theirs } = at.lines()[0]; const second = newHandPair();
  at.copy.prepare('UPDATE rex_join SET host_key=?').run(second.public); const shown = await guest.look(); assert.match(shown.number, /\d/);
  at.copy.prepare('UPDATE rex_join SET host_key=?,guest_key=?,once=?').run(theirs, evil.public, once); await host.look();
  assert.equal(host.question.number.replace(' ', ''), numberOf(line, theirs)); assert.notEqual(host.question.number, shown.number);
  await assert.rejects(host.answer({ id: mine.id, yes: true, number: shown.number }), { code: 'not_found' }); assert.equal(at.lines()[0].sealed, null);
});

test('a yes that nobody pressed: also when the person takes it for real, a desk of a stranger is not taken over', async t => {
  const at = await locked(t), guest = at.asks(); await guest.look(); const [{ id }] = at.lines(), evil = newHandPair();
  at.copy.prepare("UPDATE rex_join SET host_key=?,host_node='x'").run(evil.public); const shown = await guest.look(); assert.equal(shown.by, '', 'no name for a computer our server does not know');
  const row = at.lines()[0], line = { desk: WORKSPACE, id, device: row.device, key: row.guest_key, once: row.once };
  for (const known of [false, true]) {
    const copyKey = known ? at.home.cloud.copyKey : newCopyKey();
    if (known) { at.account.row.print = copyPrint(newCopyKey()); await guest.look(); const [next] = at.lines(); at.copy.prepare("UPDATE rex_join SET host_key=?,host_node='x'").run(evil.public); await guest.look(); Object.assign(line, { id: next.id, key: at.lines()[0].guest_key, once: at.lines()[0].once }); }
    at.copy.prepare("UPDATE rex_join SET answer='yes',sealed=?").run(handOver(evil, line, { deskKey: randomBytes(32), copyKey })); assert.equal((await guest.look()).step, 'same');
    assert.equal((await guest.same(true)).said, 'broken'); assert.equal(guest.got, null);
  }
});

test('rubbish in the line after the yes opens nothing', async t => {
  for (const change of ["sealed='AAAA'", "sealed=sealed||'AA'", "sealed=substr(sealed,1,40)"]) { const at = await locked(t), host = at.answers(at.home), guest = at.asks(), asks = await met(guest, host); await host.answer({ id: asks.id, yes: true, number: asks.number }); at.copy.exec(`UPDATE rex_join SET ${change}`); await guest.look(); assert.equal((await guest.same(true)).said, 'broken', change); }
});

test('a sign-in our server does not have, a phone, or this computer itself: no question', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(); await guest.look(); await host.look(); await guest.look(); at.account.sessions.pop(); await host.look(); assert.equal(host.question, null); assert.deepEqual(at.lines(), []);
  const own = at.asks('Second window'); Object.assign(own.session, { id: at.home.session.id }); at.account.sessions.splice(1); await own.look(); await host.look(); await own.look(); await host.look(); assert.equal(host.question, null);
  const phone = at.asks('Phone'), list = host.account.computers; host.account.computers = async () => (await list()).map(one => ({ ...one, kind: one.id === phone.session.id ? 'phone' : one.kind })); assert.equal(await met(phone, host), null);
});

test('signed out between the question and the yes: nothing is handed over', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(), asks = await met(guest, host); at.account.sessions.pop();
  await assert.rejects(host.answer({ id: asks.id, yes: true, number: asks.number }), { code: 'not_found' }); assert.deepEqual(at.lines(), []); assert.equal(host.question, null);
});

test('a second one waits its turn, and a line put next to the first one takes its question away', async t => {
  const at = await locked(t), host = at.answers(at.home), one = at.asks('Laptop'), two = at.asks('Tablet PC'); await one.look(); assert.equal((await two.look()).busy, true); assert.equal(at.lines().length, 1);
  const asks = await met(one, host); assert.equal((await two.look()).busy, true); await host.answer({ id: asks.id, yes: true, number: asks.number }); await one.look(); await one.same(true);
  const next = await met(two, host); assert.ok(next); at.copy.prepare("INSERT INTO rex_join(id,workspace,device,commitment,at) VALUES('aaaaaaaaaaaaaaaaaaaaaa',?,'s-9','c',unixepoch()*1000)").run(WORKSPACE); await host.look(); assert.equal(host.question, null);
});

test('a thousand lines at once: five keys, no question, and quiet again after ten minutes', async t => {
  const at = await locked(t), host = at.answers(at.home); at.copy.exec(JOIN_TABLE); const put = at.copy.prepare('INSERT INTO rex_join(id,workspace,device,commitment,at) VALUES(?,?,?,?,unixepoch()*1000)'); for (let i = 0; i < 1000; i++) put.run(`line-${String(i).padStart(18, '0')}`, WORKSPACE, 's-1', 'c');
  for (let i = 0; i < 4; i++) await host.look(); assert.equal(at.lines().filter(row => row.host_key).length, 5); assert.equal(host.question, null);
  at.copy.exec('DELETE FROM rex_join'); const guest = at.asks(); assert.equal(await met(guest, host), null, 'lines that vanished count too'); at.later(10 * 60000 + 1000); assert.ok(await met(guest, host));
});

test('one line after the other: the sixth in ten minutes gets no key', async t => {
  // This one does not count its own tries.
  const at = await locked(t), host = at.answers(at.home), guest = at.asks('Laptop', { tries: { get at() { return []; }, set at(_more) {} } }); for (let i = 0; i < 5; i++) { assert.ok(await met(guest, host), `try ${i + 1}`); await guest.leave(); await host.look(); }
  assert.equal(await met(guest, host), null); assert.equal(at.lines()[0].host_key, null); at.later(10 * 60000 + 1000); assert.ok(await met(guest, host));
});

test('six tries in ten minutes: the page says how long to wait instead of asking for nothing', async t => {
  const { account, asks } = await locked(t); let time = Date.now(); const tries = { at: [] }, one = asks('Laptop', { now: () => time, tries }); await one.look();
  for (let i = 0; i < 4; i++) { time += 1000; assert.equal((await one.again()).step, 'ask'); }
  const { step, until } = await one.again(); assert.equal(step, 'many'); assert.equal(until, tries.at[0] + 10 * 60000); assert.equal(account.copy.prepare('SELECT count(*) AS n FROM rex_join').get().n, 0);
  const next = asks('Laptop', { now: () => time, tries }); assert.equal((await next.look()).step, 'many', 'also after going away and coming back'); time = until + 1; assert.equal((await one.look()).step, 'ask');
});

test('two computers at home: one takes the line, the other one keeps still; after a restart the line makes room', async t => {
  const at = await locked(t, { second: true }), home = at.answers(at.home), office = at.answers(at.office), guest = at.asks(); assert.equal(at.office.cloud.lock, 1); await guest.look(); await Promise.all([home.look(), office.look()]); assert.match((await guest.look()).by, /^(Home|Office) PC$/);
  await home.look(); await office.look(); assert.equal([home.question, office.question].filter(Boolean).length, 1);
  const [line] = at.lines(), mine = line.host_node === at.home.store.nodeId ? at.home : at.office, fresh = at.answers(mine); await fresh.look(); assert.deepEqual(at.lines(), []); assert.ok(await met(guest, fresh));
});

test('only a computer that can use the copy answers', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(); await guest.look(); for (const [name, value] of [['proven', false], ['ready', false]]) { const was = at.home.cloud[name]; at.home.cloud[name] = value; await host.look(); assert.equal(at.lines()[0].host_key, null, name); at.home.cloud[name] = was; } assert.ok(await met(guest, host));
});

test('the recovery key: from the copy and from our server, not with a typing mistake and not another one', async t => {
  const at = await locked(t); assert.deepEqual(await at.asks().withKey(at.key.replace(/.$/, sign => (sign === '0' ? '1' : '0'))), { why: 'typing' }); assert.deepEqual(await at.asks().withKey(newRecoveryKey()), { why: 'wrong' });
  const good = async (name, typed = at.key) => { const guest = at.asks(name); assert.deepEqual(await guest.withKey(typed), { step: 'in' }, name); assert.ok(guest.got.deskKey.equals(KEY)); assert.ok(guest.got.copyKey.equals(at.home.cloud.copyKey)); };
  await good('plain'); await good('small letters', at.key.toLowerCase().replaceAll('-', ' ')); const { recovery } = at.account.row; at.account.row.recovery = []; await good('only in the copy');
  at.account.row.recovery = recovery; at.copy.exec("UPDATE rex_workspaces SET kdf='{}',sealed_key='x'"); await good('rubbish in the copy');
});

test('an old copy put back in the place of this one is not taken, with the key and with a yes', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(), asks = await met(guest, host); await host.answer({ id: asks.id, yes: true, number: asks.number }); await guest.look();
  at.copy.exec('DROP TRIGGER rex_records_locked_delete'); at.copy.exec("DELETE FROM rex_records WHERE kind='cloud-lock'"); assert.equal((await guest.same(true)).said, 'broken'); assert.deepEqual(await guest.withKey(at.key), { why: 'wrong' });
});

test('a computer that has the desk takes only a copy key that comes with the same desk', async t => {
  const at = await locked(t), host = at.answers(at.home), same = at.asks('Laptop', { desk: WORKSPACE, deskKey: KEY }); let asks = await met(same, host); await host.answer({ id: asks.id, yes: true, number: asks.number }); await same.look(); assert.equal((await same.same(true)).step, 'in');
  const other = at.asks('Laptop', { desk: WORKSPACE, deskKey: Buffer.alloc(32, 9) }); asks = await met(other, host); await host.answer({ id: asks.id, yes: true, number: asks.number }); await other.look(); assert.equal((await other.same(true)).said, 'broken'); assert.deepEqual(await other.withKey(at.key), { why: 'wrong' });
});

test('offline in between, and the page closed: it goes on, or takes its line along', async t => {
  const at = await locked(t), host = at.answers(at.home), guest = at.asks(); guest.who.down = true; assert.equal((await guest.look()).offline, true); guest.who.down = false; await guest.look(); await host.look(); guest.who.down = true; assert.equal((await guest.look()).offline, true); guest.who.down = false; await guest.look(); await host.look(); assert.ok(host.question);
  await guest.stop(); assert.deepEqual(at.lines(), []); await host.look(); assert.equal(host.question, null);
});

test('a copy that is not locked, or a sign-in that ended, is said as such', async t => {
  const account = pretendAccount(), home = await deskAt(t, account, 'Home PC'); fill(home.store); await home.cloud.flush(); const session = account.signIn('Laptop'), own = account.calls(session), guest = new JoinAsk({ account: { place: own.place, key: own.key, computers: own.computers }, clientFor: account.clientFactory({ name: 'Laptop' }) });
  assert.deepEqual(await guest.look(), { step: 'open' }); assert.throws(() => account.copy.prepare('SELECT 1 FROM rex_join'), /no such table/, 'an open copy is left as it is');
  const at = await locked(t), late = at.asks(); at.account.sessions.pop(); assert.deepEqual(await late.look(), { step: 'out' });
});
