// A new computer in the real app, from the sign-in to its desk, in front of a locked cloud copy; and a computer of the desk that only lacks the key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { browser as client } from './fake-cloud.js';
import { MAIL_CODE } from './fake-door.js';
import { LINA, newComputer, OWN } from './new-computer.js';
import { deskAt, fill, lockIt, MARKER, pretendAccount } from './fake-account.js';
import { KEY, until, WORKSPACE } from './locked-desk.js';
import { JoinCalls } from '../src/join-calls.js';
import { JoinAnswer } from '../src/cloud-join.js';

const folderOf = at => path.join(at.directory, 'workspaces', WORKSPACE);
const files = folder => readdirSync(folder, { recursive: true }).map(name => path.join(folder, name)).filter(file => statSync(file).isFile());

test('with a yes at home: the number on both, a password for this computer, and the whole desk', async t => {
  const at = await newComputer(t); assert.equal((await at.signIn()).workspace, 'locked'); assert.equal((await at.auth()).account.workspace, 'locked');
  assert.deepEqual(await at.join('look'), { step: 'ask', number: '', others: ['Home PC'] }); assert.deepEqual(await at.join('open', { passphrase: OWN }), { error: 'Your sign-in ended. Sign in again.', code: 'signed_out' }, 'nobody said yes yet');
  const { shown, asks } = await at.yes(); assert.equal(shown.number, asks.number); assert.deepEqual(await at.join('look'), { step: 'same', number: shown.number, by: 'Home PC' }); assert.deepEqual(await at.join('same', { yes: true }), { step: 'in' });
  assert.equal((await at.join('open', { passphrase: 'short' })).error, 'Use a password with 8 or more letters or numbers.'); assert.deepEqual(readdirSync(path.join(at.directory)).includes('workspaces'), false, 'nothing is made with a bad password');
  const opened = await at.join('open', { passphrase: OWN, staySignedIn: true }); assert.equal(opened.waiting?.line || opened.current?.email, opened.waiting ? 'Bringing your desk.' : LINA); await at.arrived();
  const { store } = at.app; assert.equal(store.cloud.workspace, WORKSPACE); assert.ok(store.key.equals(KEY)); assert.equal(store.cloud.lock, 1); assert.equal(store.cloud.shut, false); assert.equal(store.get('task', 'local:2').title, `Task 2 ${MARKER}`); assert.ok(!existsSync(path.join(folderOf(at), 'turso.restore-pending')));
  store.put('task', 'local:9', { id: 'local:9', title: 'From the laptop', status: 'todo' }); await until(async () => { await store.cloud.flush(); await at.home.pull(); return at.home.store.get('task', 'local:9'); }, 'what is written here reaches Home PC'); assert.equal(at.home.store.get('task', 'local:9').title, 'From the laptop');
  assert.deepEqual(at.account.copy.prepare("SELECT count(*) AS n FROM rex_records WHERE typeof(value)<>'blob'").all()[0].n, 0, 'nothing open goes up'); assert.equal((await at.page('/api/state')).status, 200);
});

test('with the recovery key: a mistake while typing, another key, the right one', async t => {
  const at = await newComputer(t); await at.signIn(); assert.deepEqual(await at.join('key', { key: 'RX7K' }), { why: 'typing' });
  const other = await newComputer(t); assert.deepEqual(await at.join('key', { key: other.key }), { why: 'wrong' }); assert.deepEqual(await at.join('key', { key: at.key }), { step: 'in' });
  await at.join('open', { passphrase: OWN }); await at.arrived(); assert.equal(at.app.store.get('memnote', `user::${MARKER}`).name, MARKER);
  await at.post('logout'); assert.equal((await at.signIn()).workspace, 'here'); const { body } = await at.post('login', { email: LINA, passphrase: OWN }); assert.equal(body.current?.email, LINA, JSON.stringify(body));
});

test('no key and no word of the desk is in an answer or stands open in the folder', async t => {
  const at = await newComputer(t), heard = []; const { page } = at; at.page = async (...given) => { const answer = await page(...given); heard.push(JSON.stringify(answer.body)); return answer; };
  await at.signIn(); await at.yes(); await at.join('look'); await at.join('same', { yes: true }); await at.join('open', { passphrase: OWN }); await at.arrived();
  const secrets = [KEY, at.home.cloud.copyKey].flatMap(key => ['base64url', 'base64', 'hex'].map(as => key.toString(as))), kept = files(folderOf(at)).filter(file => !/\.sqlite/.test(file)).map(file => readFileSync(file, 'latin1')).join();
  for (const secret of [...secrets, at.key]) { assert.ok(!heard.join().includes(secret)); assert.ok(!kept.includes(secret)); }
});

test('nobody works in the desk before it has arrived, and it comes although the app stops in between', async t => {
  const at = await newComputer(t); await at.signIn(); await at.join('key', { key: at.key }); at.who.hook = (when, [sql]) => { if (/FROM rex_(events|chat)/.test(sql)) throw new Error('fetch failed'); };
  const { waiting, current } = await at.join('open', { passphrase: OWN, staySignedIn: true }); assert.equal(current, null); assert.equal(waiting.line, 'Bringing your desk.');
  const blocked = await at.page('/api/state'); assert.equal(blocked.status, 401); assert.equal(blocked.body.waiting.line, 'Bringing your desk.'); await at.restart(); assert.ok(existsSync(path.join(folderOf(at), 'turso.restore-pending')));
  assert.equal((await at.signIn()).workspace, 'here'); const again = (await at.post('login', { email: LINA, passphrase: OWN })).body; assert.equal(again.current, null); assert.equal(again.waiting.line, 'Bringing your desk.');
  at.who.hook = null; await at.app.store.cloud.retry(); await at.arrived(); assert.equal(at.app.store.get('task', 'local:3').title, `Task 3 ${MARKER}`);
});

test('the account says locked, so a copy that looks open or has the lock of a password is not taken', async t => {
  const at = await newComputer(t, { locked: false }), { account } = at; account.copy.prepare('UPDATE rex_workspaces SET name=?').run(LINA); assert.equal((await at.signIn()).workspace, 'backup'); await at.post('account-forget');
  account.row.locked = true; account.row.print = 'x'; assert.equal((await at.signIn()).workspace, 'locked'); await at.join('look'); assert.deepEqual(await at.join('key', { key: 'RX7K-29MD' }), { why: 'typing' });
  assert.equal((await at.post('cloud', { account: '1', passphrase: OWN })).status >= 400, true);
});

test('who left, who was told no and who is signed out gets nothing any more', async t => {
  const at = await newComputer(t); await at.signIn(); const { asks } = await at.met(); await at.host.answer({ id: asks.id, yes: false }); assert.deepEqual(await at.join('look'), { step: 'no' }); assert.equal((await at.join('again')).step, 'out');
  const two = await newComputer(t); await two.signIn(); await two.join('key', { key: two.key }); await two.post('door/leave'); assert.equal((await two.join('open', { passphrase: OWN })).code, 'signed_out'); assert.equal((await two.join('look')).code, 'signed_out'); assert.equal(two.app.joins.got, null);
});

test('the desk that is open is only for its own window: not for another one, not for a phone', async t => {
  const at = await newComputer(t); await at.signIn(); await at.join('key', { key: at.key }); await at.join('open', { passphrase: OWN }); await at.arrived(); const { app } = at, stranger = client(app), { cloud } = app.store; Object.defineProperty(cloud, 'keyless', { value: true, configurable: true });
  assert.equal((await at.join('look')).desk, true); for (const call of ['look', 'same', 'key', 'again', 'leave', 'open']) assert.equal((await stranger(`/api/auth/join/${call}`, { method: 'POST', data: {} })).status, 401, call);
  at.server.person('tom@example.com'); await stranger('/api/auth/door/code', { method: 'POST', data: { email: 'tom@example.com', otp: MAIL_CODE } }); assert.equal((await stranger('/api/auth/join/look', { method: 'POST', data: {} })).status, 401, 'also while somebody else signs in');
  assert.equal((await stranger('/api/auth')).body.join, undefined); assert.equal((await at.page('/api/lock/knock', { method: 'POST', data: {} })).body.at, '/signin'); assert.equal((await at.auth()).join, true); assert.equal((await stranger('/api/auth')).body.join, undefined);
});

// Office PC was not opened with this version before the lock, so nobody could give it the key.
async function shutOut(t) {
  const account = pretendAccount(), home = await deskAt(t, account, 'Home PC'); fill(home.store); await home.cloud.flush(); const office = await deskAt(t, account, 'Office PC'); await office.tick(); await home.tick();
  office.session.hand = null; account.copy.prepare('DELETE FROM rex_presence WHERE node=?').run(office.store.nodeId); office.who.down = true; const { key, done } = await lockIt(home); await done; await home.tick(); office.who.down = false;
  office.store.put('task', 'local:7', { id: 'local:7', title: 'Written while it was off', status: 'todo' }); for (let i = 0; i < 4 && !office.cloud.keyless; i++) { account.later(200000); await office.tick(); }
  assert.equal(office.cloud.keyless, true, office.cloud.error); let open = { store: office.store }; const calls = new JoinCalls({ foundOf: () => null, sessionOf: () => open }), host = new JoinAnswer(home.cloud, { now: () => account.now });
  return { account, home, office, key, calls, host, close: () => { open = null; } };
}
test('a computer of the desk without the key keeps its desk, and what waited goes up once', async t => {
  const at = await shutOut(t), { calls, host, office } = at; assert.equal((await calls.knock()).at, '/signin'); assert.equal(calls.knocked, true);
  assert.deepEqual(await calls.run('look'), { step: 'ask', number: '', others: ['Home PC'], desk: true }); await host.look(); await calls.run('look'); await host.look(); await host.answer({ id: host.question.id, yes: true, number: host.question.number }); assert.equal((await calls.run('look')).step, 'same');
  assert.deepEqual(await calls.run('same', { yes: true }), { step: 'done', desk: true }); assert.equal(calls.knocked, false); assert.equal(office.cloud.keyless, false); assert.equal(office.cloud.shut, false); assert.equal(office.switcher.state, null);
  await office.cloud.flush(); await at.home.pull(); assert.equal(at.home.store.get('task', 'local:7').title, 'Written while it was off'); assert.equal(office.store.get('task', 'local:1').title, `Task 1 ${MARKER}`); assert.equal(at.account.sent.filter(one => one.who === 'Office PC' && one.url === at.account.row.url && /INTO rex_records/.test(one.sql) && one.args.length).length < 12, true, 'the desk is not sent as a whole');
  assert.deepEqual(await calls.run('look'), { step: 'done' }, 'nothing to do any more');
});

test('the same with the recovery key, also when the cloud goes away in between', async t => {
  const at = await shutOut(t), { calls, office } = at; let cut = true; office.who.hook = (when, [sql]) => { if (cut && calls.join?.got && /cloud|rex_records/.test(sql)) { cut = false; throw new Error('fetch failed'); } };
  const first = await calls.run('key', { key: at.key }).catch(error => error); if (first instanceof Error) { assert.equal(first.code, 'unreached'); assert.equal(office.cloud.keyless, true); } assert.deepEqual(await calls.run('look'), first instanceof Error ? { step: 'done', desk: true } : { step: 'done' }); assert.equal(office.cloud.keyless, false);
  at.close(); await assert.rejects(calls.run('look'), { code: 'signed_out' });
});

test('back to the desk without the key: nothing changed, and the line is gone', async t => {
  const at = await shutOut(t), { calls, office } = at; await calls.knock(); await calls.run('look'); const { join } = calls; assert.deepEqual(await calls.run('leave'), { step: 'done' }); await join.looking; await until(() => !at.account.copy.prepare('SELECT 1 FROM rex_join').get(), 'its line is gone'); assert.equal(calls.knocked, false); assert.equal(office.cloud.keyless, true);
});
