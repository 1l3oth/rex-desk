// A new computer in the real app, from the sign-in to its desk, in front of a locked cloud copy; and a computer of the desk that only lacks the key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { browser as client } from './fake-cloud.js';
import { MAIL_CODE, OWN_CODE } from './fake-door.js';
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

test('the key that came with the sign-in is used for the first look, and later ones are asked for', async t => {
  const at = await newComputer(t), asked = () => at.said.filter(route => route === 'POST /v1/sync/database').length; await at.signIn(); assert.equal(asked(), 1);
  const look = await at.join('look'); assert.deepEqual([look.step, look.offline, asked()], ['ask', undefined, 1]); await at.join('leave');
  const { now } = Date; Date.now = () => now() + 6000; t.after(() => { Date.now = now; }); assert.equal((await at.join('look')).step, 'ask'); assert.equal(asked(), 2);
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
  const { waiting, current, who } = await at.join('open', { passphrase: OWN, staySignedIn: true }); assert.equal(current, null); assert.deepEqual([who, (await at.auth()).who], [{ name: 'Lina', email: LINA }, { name: 'Lina', email: LINA }]); assert.equal(waiting.line, 'Bringing your desk.');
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

test('no computer and no key: the locked copy goes only after "Is it you?", and the new desk waits for its lock', async t => {
  const at = await newComputer(t), { account, who } = at, old = account.row.url; await at.signIn(); at.server.sessions.forEach(one => { one.fresh = false; });
  const refused = await at.post('join/empty'); assert.equal(refused.status, 403); assert.deepEqual([refused.body.code, refused.body.by], ['confirm_needed', ['email']]); assert.ok(account.dbs.has(old), 'nothing is deleted before the answer'); assert.equal((await at.auth()).account.workspace, 'locked');
  assert.deepEqual(await at.join('confirmMail'), { email: LINA }); assert.equal((await at.join('confirm', { mail: '000000' })).code, 'wrong'); assert.ok(account.dbs.has(old)); assert.equal((await at.join('confirm', { mail: OWN_CODE })).ok, true);
  who.down = true; assert.equal((await at.post('join/empty')).body.code, 'unreached'); who.down = false; assert.equal((await at.join('empty')).workspace, 'new'); assert.ok(!account.dbs.has(old)); assert.equal((await at.join('look')).code, 'signed_out', 'there is nothing to come into any more');
  assert.equal((await at.post('create', { email: LINA, passphrase: OWN })).body.current.email, LINA); const { store } = at.app; assert.ok(!store.key.equals(KEY)); assert.notEqual(store.cloud.workspace, WORKSPACE);
  await until(() => store.cloud.ready && store.cloud.offersLock(), 'the new copy is there'); assert.equal((await at.page('/api/state')).body.lockFirst, true); const call = (name, data = {}) => at.page(`/api/lock/${name}`, { method: 'POST', data });
  assert.deepEqual((await at.page('/api/signing/who', { method: 'POST', data: {} })).body, { ok: true }, 'who was asked at the door is not asked again');
  const { body: look } = await call('setup'); assert.equal(look.ready, true, JSON.stringify(look)); assert.equal(look.computers.length >= 1, true); const { body: done } = await call('confirm', { typed: look.key.slice(-4) }); assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal((await at.page('/api/state')).body.lockFirst, undefined); await until(() => store.cloud.lock === 1 && !store.cloud.shut, 'the new copy is locked'); assert.equal(account.row.locked, true);
  // Home PC still has the old desk, and nothing of it goes up or away.
  account.later(200000); await at.home.tick(); assert.equal(at.home.store.get('task', 'local:1').title, `Task 1 ${MARKER}`); assert.equal(account.copy.prepare('SELECT count(*) AS n FROM rex_records WHERE workspace=?').get(WORKSPACE).n, 0);
});

test('somebody else signs in while the locked copy is being deleted: that sign-in is left alone, whenever it comes', async t => {
  for (const point of ['place', 'removed', 'closed', 'opened']) {
    const at = await newComputer(t), { account } = at, old = account.row.url, stranger = client(at.app); at.server.person('tom@example.com'); await at.signIn();
    const other = async () => {
      delete account.points.place; delete account.points.removed; assert.equal((await stranger('/api/auth/door/code', { method: 'POST', data: { email: 'tom@example.com', otp: MAIL_CODE } })).body.email, 'tom@example.com');
      if (point === 'opened') assert.ok((await stranger('/api/auth/create', { method: 'POST', data: { email: 'tom@example.com', passphrase: OWN } })).body.current);
    };
    if (['closed', 'opened'].includes(point)) {
      // The desk came with the recovery key, and then its copy got another key: it never arrived.
      await at.join('key', { key: at.key }); at.who.hook = (when, [sql]) => { if (/FROM rex_(events|chat)/.test(sql)) throw new Error('fetch failed'); }; await at.join('open', { passphrase: OWN }); const { cloud } = at.app.store, { close } = cloud;
      Object.defineProperty(cloud, 'waiting', { value: { is: 'key', line: 'x', why: 'x' } }); if (point === 'closed') cloud.close = async () => { await other(); return close.call(cloud); }; else account.points.place = other;
    } else account.points[point] = other;
    const refused = await at.post('join/empty'); assert.deepEqual([refused.status, refused.body.code], [409, 'signed_out'], point); const { account: found, current } = (await stranger('/api/auth')).body; assert.deepEqual([found?.email, found?.workspace, current?.email], point === 'opened' ? [undefined, undefined, 'tom@example.com'] : ['tom@example.com', 'new', undefined], point);
    assert.equal(account.dbs.has(old), ['place', 'opened'].includes(point), 'before it is deleted, nothing goes');
  }
});

test('a cloud copy that cannot be asked may hold another desk: this one does not go up into it', async t => {
  const at = await newComputer(t, { locked: false }), { account, who, server } = at, tom = server.person('tom@example.com'); tom.sync = false; account.copy.prepare('UPDATE rex_workspaces SET name=?').run('tom@example.com');
  await at.post('door/code', { email: 'tom@example.com', otp: MAIL_CODE }); who.hook = (when, [sql]) => { if (/FROM rex_workspaces WHERE lower/.test(sql)) throw new Error('SERVER_ERROR: Server returned HTTP status 500'); };
  assert.ok((await at.post('create', { email: 'tom@example.com', passphrase: OWN })).body.current); const { store } = at.app, note = () => store.get('meta', 'account-join'); await until(note, 'it has looked'); assert.equal(note().state, 'failed'); assert.doesNotMatch(note().error, /SERVER_ERROR/); assert.equal(store.cloud.enabled, false);
  assert.equal(account.copy.prepare('SELECT count(*) AS n FROM rex_records WHERE workspace=?').get(store.cloud.workspace).n, 0);
  who.hook = null; at.app.lockCalls.reconnect(); await until(() => note().state !== 'failed', 'it has looked again'); assert.equal(note().state, 'other-desk'); assert.equal(store.cloud.enabled, false);
});

test('the new desk was made while the cloud was away: the set-up finds its copy later, and the lock still comes first', async t => {
  const at = await newComputer(t), { who } = at; await at.signIn(); assert.equal((await at.join('empty')).workspace, 'new'); who.down = true; assert.ok((await at.post('create', { email: LINA, passphrase: OWN })).body.current); const { store } = at.app;
  await until(() => store.get('meta', 'account-join')?.state === 'failed', 'the first try has failed'); const setup = async () => (await at.page('/api/lock/setup', { method: 'POST', data: {} })).body;
  assert.equal((await setup()).why, 'not_connected'); assert.equal((await at.page('/api/state')).body.lockFirst, true); who.down = false; let look; await until(async () => { look = await setup(); return look.ready; }, 'the copy is there'); assert.equal((await at.page('/api/state')).body.lockFirst, true); assert.ok(look.key);
});

test('a copy that is not locked any more is not deleted from the door, and a computer that has its desk cannot either', async t => {
  const at = await newComputer(t); await at.signIn(); at.account.row.locked = false; const old = at.account.row.url; assert.deepEqual(await at.join('empty'), { step: 'open' }); assert.ok(at.account.dbs.has(old));
  const two = await newComputer(t); await two.signIn(); await two.join('key', { key: two.key }); await two.join('open', { passphrase: OWN }); await two.arrived(); assert.equal((await two.post('join/empty')).body.code, 'signed_out'); assert.ok(two.account.dbs.has(two.account.row.url));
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
  const at = await shutOut(t), { calls, host, office } = at, { account } = office.cloud; account.was = null; account.saved = null; account.save({ token: 'hers', user: { id: 'lina', email: office.store.auth?.name } }, {}); assert.equal((await calls.knock()).at, '/signin'); assert.equal(calls.knocked, true);
  assert.deepEqual(await calls.run('look'), { step: 'ask', number: '', others: ['Home PC'], desk: true }); await host.look(); await calls.run('look'); await host.look(); await host.answer({ id: host.question.id, yes: true, number: host.question.number }); assert.equal((await calls.run('look')).step, 'same');
  assert.deepEqual(await calls.run('same', { yes: true }), { step: 'done', desk: true }); assert.equal(account.saved.url, at.account.row.url); assert.equal(calls.knocked, false); assert.equal(office.cloud.keyless, false); assert.equal(office.cloud.shut, false); assert.equal(office.switcher.state, null);
  await office.cloud.flush(); await at.home.pull(); assert.equal(at.home.store.get('task', 'local:7').title, 'Written while it was off'); assert.equal(office.store.get('task', 'local:1').title, `Task 1 ${MARKER}`); assert.equal(at.account.sent.filter(one => one.who === 'Office PC' && one.url === at.account.row.url && /INTO rex_records/.test(one.sql) && one.args.length).length < 12, true, 'the desk is not sent as a whole');
  assert.deepEqual(await calls.run('look'), { step: 'done' }, 'nothing to do any more');
});

test('the same with the recovery key, also when the cloud goes away in between', async t => {
  const at = await shutOut(t), { calls, office } = at; let cut = true; office.who.hook = (when, [sql]) => { if (cut && calls.join?.got && /cloud|rex_records/.test(sql)) { cut = false; throw new Error('fetch failed'); } };
  const first = await calls.run('key', { key: at.key }).catch(error => error); if (first instanceof Error) { assert.equal(first.code, 'unreached'); assert.equal(office.cloud.keyless, true); } assert.deepEqual(await calls.run('look'), first instanceof Error ? { step: 'done', desk: true } : { step: 'done' }); assert.equal(office.cloud.keyless, false);
  at.close(); await assert.rejects(calls.run('look'), { code: 'signed_out' });
});

test('the sign-in that came in with the key is noted with the place of the copy, and nobody else who signs in meanwhile', async t => {
  for (const swap of [false, true]) {
    const at = await shutOut(t), { office, calls } = at, { cloud } = office, { account } = cloud; let left = swap;
    account.was = null; account.saved = null; account.save({ token: 'hers', user: { id: 'lina', email: office.store.auth?.name } }, {}); assert.equal(account.saved.url, undefined);
    office.who.hook = (when, [sql]) => { if (left && /FROM rex_records/.test(sql?.sql || sql)) { left = false; account.save({ token: 'his', user: { id: 'tom', email: 'tom@example.com' } }, {}); void office.switcher.turn(); } };
    assert.equal((await calls.run('key', { key: at.key })).step, 'done'); assert.equal(left, false); assert.equal(cloud.connection.url, at.account.row.url);
    assert.deepEqual([account.saved.token, account.saved.url], swap ? ['his', undefined] : ['hers', at.account.row.url]);
  }
});

test('the key stays here when the cloud goes away before the move: the desk goes on later, and only who asked for the key is noted with its copy', async t => {
  for (const [first, then] of [['hers', 'his'], ['', 'hers']]) {
    const at = await shutOut(t), { office, calls } = at, { cloud } = office, { account } = cloud, moveIn = office.switcher.moveIn.bind(office.switcher), sign = token => { account.was = null; account.saved = null; if (token) account.save({ token, user: token === 'his' ? { id: 'tom', email: 'tom@example.com' } : { id: 'lina', email: office.store.auth?.name } }, {}); };
    sign(first); await calls.run('look'); if (!first) sign(then);
    office.switcher.moveIn = async () => { throw new Error('fetch failed'); }; await assert.rejects(calls.run('key', { key: at.key }), { code: 'unreached' }); assert.ok(calls.join.got); office.switcher.moveIn = moveIn; if (first) sign(then);
    assert.equal((await calls.run('look')).step, 'done'); assert.equal(cloud.connection.url, at.account.row.url); assert.equal(cloud.keyless, false);
    assert.deepEqual([account.saved.token, account.saved.url], [then, then === 'hers' ? at.account.row.url : undefined]);
  }
});

test('back to the desk without the key: nothing changed, and the line is gone', async t => {
  const at = await shutOut(t), { calls, office } = at; await calls.knock(); await calls.run('look'); const { join } = calls; assert.deepEqual(await calls.run('leave'), { step: 'done' }); await join.looking; await until(() => !at.account.copy.prepare('SELECT 1 FROM rex_join').get(), 'its line is gone'); assert.equal(calls.knocked, false); assert.equal(office.cloud.keyless, true);
});
