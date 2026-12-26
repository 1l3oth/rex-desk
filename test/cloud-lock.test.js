// A locked cloud copy: a computer opens it and goes on with it, and a copy that is not locked is used as before. Writing into one: cloud-write.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { temporary } from './helpers.js';
import { accountApp, browser } from './fake-cloud.js';
import { cloudKey, idKey, openEntry, openRecord, withId } from '../src/cloud-lock.js';
import { COPY, lockCopy, nameUpThere, presenceLocked, sayLocked, sealEntry, sealRecord, writeLocked } from './locked-cloud.js';
import { KEY, LINE, NO_KEY, NO_MARK, WORKSPACE, authToken, cloud, computer, lockedDesk, store2, titles, until, url } from './locked-desk.js';

test('an entry opens only as itself: at its place, for its desk, unchanged', () => {
  const key = cloudKey(COPY), row = { kind: 'task', id: 'local:1', v: '1' }, sealed = sealEntry(key, 'rex_records', WORKSPACE, row, '{"title":"Hi"}');
  const open = (table, workspace, place, value = sealed, by = key) => openEntry(by, table, workspace, place, value);
  assert.equal(open('rex_records', WORKSPACE, row), '{"title":"Hi"}'); assert.equal(open('rex_records', WORKSPACE, row, new Uint8Array(sealed).buffer), '{"title":"Hi"}', 'as the cloud client gives bytes');
  for (const place of [{ ...row, id: 'local:2' }, { ...row, kind: 'pin' }, { ...row, v: '2' }]) assert.equal(open('rex_records', WORKSPACE, place), null);
  assert.equal(open('rex_shared', WORKSPACE, row), null); assert.equal(open('rex_records', 'another-desk', row), null); assert.equal(open('rex_records', WORKSPACE, row, sealed, COPY), null, 'the copy key itself opens nothing'); assert.equal(open('rex_records', WORKSPACE, row, sealed, cloudKey(KEY)), null, 'nor does the desk key');
  for (let at = 0; at < sealed.length; at++) { const changed = Buffer.from(sealed); changed[at] ^= 1; assert.equal(open('rex_records', WORKSPACE, row, changed), null, `byte ${at}`); }
  for (const value of ['{"title":"Hi"}', null, Buffer.alloc(0), sealed.subarray(0, 20), sealed.subarray(0, -1)]) assert.equal(open('rex_records', WORKSPACE, row, value), null);
  assert.notDeepEqual(sealEntry(key, 'rex_records', WORKSPACE, row, 'x'), sealEntry(key, 'rex_records', WORKSPACE, row, 'x'), 'a fresh number every time');
  const chat = { uid: 'u', v: '1', run_id: 'r', kind: 'human-message', visible: 1, created_at: 'now', deleted: 0 }, said = sealEntry(key, 'rex_chat', WORKSPACE, chat, 'x');
  for (const [name, value] of Object.entries({ uid: 'w', v: '2', run_id: 's', kind: 'k', visible: 0, created_at: 'then', deleted: 1 })) assert.equal(open('rex_chat', WORKSPACE, { ...chat, [name]: value }, said), null, name);
});

test('a record opens with its real id, and only under the name made from it', () => {
  const store = { key: KEY, cloud: { workspace: WORKSPACE } }, keys = { entry: cloudKey(COPY), id: idKey(COPY) }, row = { kind: 'memnote', id: 'user::a "b"\nc', v: '1' }, sealed = sealRecord(store, 'rex_records', row, '{"body":"x"}');
  assert.deepEqual(openRecord(keys, 'rex_records', WORKSPACE, { ...row, ...sealed }), { id: row.id, value: '{"body":"x"}' }); assert.equal(openRecord(keys, 'rex_records', WORKSPACE, { ...row, value: sealed.value }), null);
  for (const text of ['{"body":"x"}', '', 'no line', withId('another', 'x'), '5\nx']) assert.equal(openRecord(keys, 'rex_records', WORKSPACE, { ...row, id: sealed.id, value: sealEntry(keys.entry, 'rex_records', WORKSPACE, { ...row, id: sealed.id }, text) }), null, text);
});

test('200 typical entries take less room locked than open', t => {
  const key = cloudKey(COPY), say = n => Array.from({ length: n }, (_, i) => ['the', 'build', 'passed', 'after', 'your', 'change', 'and', 'every', 'test', 'is', 'green', 'now', 'please', 'look', 'again'][(i * 7 + n * 3 + (i >> 2)) % 15]).join(' ');
  const all = Array.from({ length: 200 }, (_, n) => JSON.stringify(n % 2 ? { text: say(4 + (n * 13) % 80) } : { id: `local:${n}`, title: say(6), description: say((n * 11) % 90), status: 'todo', createdAt: '2027-01-01T00:00:00.000Z', node: WORKSPACE, _v: `0m${n}.0001.${WORKSPACE}` }));
  const open = all.reduce((sum, text) => sum + Buffer.byteLength(text), 0), locked = all.reduce((sum, text, n) => sum + sealEntry(key, 'rex_records', WORKSPACE, { kind: 'task', id: `local:${n}`, v: '1' }, text).length, 0);
  t.diagnostic(`open ${open} bytes, locked ${locked} bytes`); assert.ok(locked < open);
});

test('a second computer opens a locked copy with the copy key and shows the same chats, tasks and notes', async t => {
  const at = cloud(), passphrase = 'a good long passphrase', data = { url, authToken, email: 'owner@example.com', passphrase };
  const home = await accountApp(temporary('lock-home'), { cloudClientFactory: at.clientFactory, ownDatabase: true }), atHome = browser(home); let source, chats;
  try {
    await atHome('/api/auth/create', { method: 'POST', data });
    home.store.put('task', 'local:home', { id: 'local:home', title: 'Made at home', active: true }); home.store.put('memnote', 'user::likes', { id: 'user::likes', name: 'Likes', body: 'Short answers', version: 1 });
    home.store.put('run', 'run-1', { id: 'run-1', state: 'finished', role: 'agent' }); home.store.event('run-1', 'human-message', { text: 'Build the page' }, true);
    assert.equal((await atHome('/api/database/connect', { method: 'POST', data })).body.state, 'connected');
    chats = home.store.events('run-1').map(event => event.text); source = store2(home.store);
  } finally { await home.close(); }
  lockCopy(at.remote, source);
  const work = await accountApp(temporary('lock-work'), { cloudClientFactory: at.clientFactory, ownDatabase: true }), atWork = browser(work);
  try {
    assert.match((await atWork('/api/auth/cloud', { method: 'POST', data: { ...data, passphrase: 'wrong passphrase' } })).body.error, /password is wrong/);
    const opened = await atWork('/api/auth/cloud', { method: 'POST', data }); assert.equal(opened.status, 200, opened.body.error); assert.deepEqual([work.store.cloud.status().error, work.store.get('task', 'local:home')], [NO_KEY, undefined], 'the password alone does not open it');
    work.store.cloud.keepCopyKey(COPY); await work.store.cloud.retry();
    assert.equal(work.store.get('task', 'local:home').title, 'Made at home'); assert.equal(work.store.get('memnote', 'user::likes').body, 'Short answers'); assert.deepEqual(work.store.events('run-1').map(event => event.text), chats);
    assert.deepEqual([work.store.cloud.status().state, work.store.cloud.status().error], ['connected', '']);
    work.store.put('task', 'local:work', { id: 'local:work', title: 'Made at work' }); await work.store.cloud.flush();
  } finally { await work.close(); }
  assert.ok(at.remote.prepare("SELECT 1 FROM rex_records WHERE kind='task' AND id=?").get(nameUpThere(source, 'task', 'local:work'))); assert.doesNotMatch(at.all(), /Made at/, 'only locked');
});

test('a computer that was there before reads on: what is new, removed, said, and who is there', async t => {
  const { at, b, source, reopen } = await lockedDesk(t, { second: true }); at.sent.length = 0;
  writeLocked(at.remote, source, 'task', 'local:1', { id: 'local:1', title: 'Task 1, changed', status: 'done', node: source.nodeId, _v: source.stamp() });
  writeLocked(at.remote, source, 'config', 'other', { word: 'new' }, { shared: false });
  const again = await reopen(b), { store } = again;
  assert.deepEqual([store.get('task', 'local:1').title, store.get('config', 'other').word, again.cloud.status().error], ['Task 1, changed', 'new', '']);
  writeLocked(at.remote, source, 'task', 'local:2', null, { deleted: true }); writeLocked(at.remote, source, 'pin', 'pin-1', { id: 'pin-1', agentId: 'app-agent', text: 'Keep the footer', node: source.nodeId, _v: source.stamp() });
  await again.pull(); assert.deepEqual([titles(store), store.get('pin', 'pin-1').text], [['Task 1, changed', 'Task 3'], 'Keep the footer']);
  writeLocked(at.remote, source, 'peercmd', 'cmd-1', { id: 'cmd-1', target: store.nodeId, node: source.nodeId, _v: source.stamp() }); assert.deepEqual((await again.cloud.pullCommands('')).map(row => row.value.id), ['cmd-1']);
  sayLocked(at.remote, source, { uid: 'x.1', run_id: 'run-1' }, '{"text":"One more"}'); sayLocked(at.remote, source, { uid: 'x.2', run_id: 'run-1' }, '{"text":"Not this"}'); sayLocked(at.remote, source, { uid: 'x.2', run_id: 'run-1', deleted: 1 }, '');
  const rows = await again.cloud.pullChat(''); store.applyChatEvents(rows); assert.deepEqual(store.events('run-1').map(event => event.text).filter(text => /One more|Not this/.test(text)), ['One more']);
  presenceLocked(at.remote, source, 'Home', { 'app-agent': { state: 'idle' } }); assert.deepEqual((await again.cloud.presence('Work', {})).map(row => [row.name, row.agents]), [['Home', { 'app-agent': { state: 'idle' } }]]);
  assert.equal(await again.cloud.claimNumber('task', 'local:9'), 1); assert.deepEqual(again.lines, []);
});

test('a change made here without a network waits on the computer, also over a restart, and what others do meanwhile does not undo it', async t => {
  const { at, b, source, reopen } = await lockedDesk(t, { second: true }); let one = await reopen(b); const before = at.all(); at.state.down = true;
  one.store.put('task', 'local:mine', { id: 'local:mine', title: 'Mine' }); one.store.put('task', 'local:3', { ...one.store.get('task', 'local:3'), title: 'Task 3, by me' }); one.store.delete('task', 'local:2'); one.store.deleteMany('pin', ['pin-1']); one.store.put('config', 'mine', { word: 'mine' });
  one.store.event('run-1', 'human-message', { text: 'Said here' }, true);
  const waiting = one.cloud.status().pending; assert.ok(waiting >= 5); await one.cloud.flush(); await one.cloud.retry();
  assert.deepEqual([one.cloud.status().pending, one.cloud.status().state, at.all() === before], [waiting, 'offline', true]);
  writeLocked(at.remote, source, 'config', 'mine', { word: 'theirs' }, { shared: false });
  await one.close(); one = await reopen(b); assert.equal(one.cloud.status().pending, waiting, 'still all there'); at.state.down = false; await one.cloud.retry(); await one.pull();
  assert.deepEqual([titles(one.store), one.store.get('pin', 'pin-1'), one.store.get('config', 'mine').word], [['Mine', 'Task 1', 'Task 3, by me'], undefined, 'mine']);
  assert.ok(one.store.events('run-1').some(event => event.text === 'Said here')); assert.deepEqual([one.cloud.status().pending, one.cloud.status().state], [0, 'connected']);
  assert.equal((await one.cloud.verify()).matched, true); assert.doesNotMatch(at.all(), /Said here|by me/);
});

test('wrong entries are counted and stay out, and the rest comes in', async t => {
  const { at, b, source, reopen } = await lockedDesk(t, { second: true }), { remote } = at, key = cloudKey(COPY);
  await (await reopen(b)).close(); // it has seen the lock
  const up = id => nameUpThere(source, 'task', id), value = id => remote.prepare("SELECT value FROM rex_records WHERE kind='task' AND id=?").get(up(id)).value, set = (id, bytes) => remote.prepare("UPDATE rex_records SET value=? WHERE kind='task' AND id=?").run(bytes, up(id));
  for (const n of [4, 5, 6]) writeLocked(remote, source, 'task', `local:${n}`, { id: `local:${n}`, title: `Task ${n}`, node: source.nodeId, _v: source.stamp() });
  const [one, two] = [value('local:1'), value('local:2')]; set('local:1', two); set('local:2', one); // swapped
  const changed = Buffer.from(value('local:3')); changed[40] ^= 1; set('local:3', changed);
  set('local:4', sealEntry(key, 'rex_records', 'another-desk', { kind: 'task', id: up('local:4'), v: remote.prepare('SELECT v FROM rex_records WHERE id=?').get(up('local:4')).v }, withId('local:4', '{"id":"local:4","title":"Foreign"}')));
  for (const { name } of remote.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all()) remote.exec(`DROP TRIGGER ${name}`);
  set('local:5', JSON.stringify({ id: 'local:5', title: 'Open one', _v: source.stamp() })); // not locked at all
  assert.equal(remote.prepare('UPDATE rex_shared SET v=? WHERE id=?').run(source.stamp(), up('local:6')).changes, 1);
  remote.prepare("UPDATE rex_shared SET deleted=1, value='' , v=? WHERE id=?").run(source.stamp(), up('local:3')); // removed by hand
  const again = await reopen(b); assert.deepEqual(titles(again.store), ['Task 1', 'Task 2', 'Task 3', 'Task 6']);
  assert.equal(again.lines.length, 2); assert.match(again.lines[0], /Cloud copy: 5 entries could not be opened and stayed out\.$/); assert.doesNotMatch(again.lines[0], /task|local|Open one/i);
  await again.pull(); assert.ok(again.store.get('task', 'local:3'), 'an open removal removes nothing'); assert.match(again.lines[1], /Cloud copy: 1 entry could/); assert.match(again.lines[2], /Cloud copy: 1 entry could/);
  const count = again.lines.length; await again.pull(); assert.equal(again.lines.length, count, 'said once');
});

test('a new computer with entries that all fail says so and starts no empty desk', async t => {
  const { at } = await lockedDesk(t), other = await computer(t, at, { copyKey: Buffer.alloc(32, 9) });
  assert.deepEqual([other.cloud.status().error, other.cloud.ready, other.store.fresh], [NO_KEY, false, true]);
});

test('the desk key alone opens nothing: without the copy key a computer sends nothing and says so, and with it the desk comes', async t => {
  const { at } = await lockedDesk(t), before = at.all(), one = await computer(t, at, { copyKey: null });
  one.store.put('task', 'local:mine', { id: 'local:mine', title: 'Mine' }); await one.cloud.retry(); await one.cloud.flush();
  assert.deepEqual([one.cloud.status().error, one.cloud.ready, one.store.get('task', 'local:1'), at.all() === before], [NO_KEY, false, undefined, true]);
  // The mark entry alone is enough to see that there is a lock.
  at.remote.exec('UPDATE rex_workspaces SET lock=NULL'); await one.cloud.retry(); assert.deepEqual([one.cloud.status().error, one.cloud.ready], [NO_KEY, false]); at.remote.exec('UPDATE rex_workspaces SET lock=1');
  one.cloud.keepCopyKey(COPY); await one.cloud.retry(); assert.deepEqual([one.cloud.status().error, one.cloud.ready, one.store.get('task', 'local:1').title], ['', true, 'Task 1']);
  const { readFileSync } = await import('node:fs'), kept = readFileSync(path.join(one.directory, 'turso.locked'), 'utf8'); assert.doesNotMatch(kept, new RegExp(COPY.toString('base64url').slice(0, 20))); assert.doesNotMatch(kept, new RegExp(COPY.toString('base64').slice(0, 20)));
});

test('a method it does not know: it says so, goes on here, and changes nothing up there', async t => {
  const { at, b, reopen } = await lockedDesk(t, { second: true, options: { method: 2 } }), before = at.all(), one = await reopen(b);
  assert.deepEqual([one.cloud.status().error, one.cloud.ready, titles(one.store)], [LINE, false, ['Task 1', 'Task 2', 'Task 3']]);
  one.store.put('task', 'local:mine', { id: 'local:mine', title: 'Mine' }); at.sent.length = 0; await one.cloud.retry(); await one.cloud.flush();
  assert.deepEqual([at.all() === before, one.cloud.status().pending > 0, at.sent], [true, true, ['SELECT lock FROM rex_workspaces WHERE workspace=?']]);
  await one.close(); at.remote.exec('UPDATE rex_workspaces SET lock=1'); assert.equal((await reopen(b)).cloud.ready, false, 'the locked entry says it, whatever the number says');
});

test('seen locked once, the copy never counts as open again', async t => {
  const { at, b, reopen } = await lockedDesk(t, { second: true }); let one = await reopen(b); await one.close();
  for (const { name } of at.remote.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all()) at.remote.exec(`DROP TRIGGER ${name}`);
  at.remote.exec("UPDATE rex_workspaces SET lock=NULL; DELETE FROM rex_records WHERE kind='cloud-lock'"); at.remote.prepare('INSERT INTO rex_records(workspace,kind,id,value) VALUES(?,?,?,?)').run(WORKSPACE, 'task', 'local:open', '{"id":"local:open","title":"Open one"}');
  const before = at.all(); one = await reopen(b); one.store.put('task', 'local:mine', { id: 'local:mine', title: 'Mine' }); await one.cloud.flush();
  assert.deepEqual([one.cloud.status().error, one.store.get('task', 'local:open'), at.all() === before], [`${NO_MARK} 1 entry could not be opened and stayed out.`, undefined, true]);
  await one.cloud.disconnect(); await one.cloud.connect({ url: 'https://desk.example.invalid', authToken }); assert.deepEqual([one.cloud.status().error.startsWith(NO_MARK), at.all() === before], [true, true], 'also after it was disconnected');
  // A new computer that never saw the mark notices by the entries.
  const fresh = await computer(t, at); assert.deepEqual([fresh.cloud.status().error.startsWith(NO_MARK), titles(fresh.store)], [true, ['Task 1', 'Task 2', 'Task 3']]);
});

test('the copy is locked while another computer is connected: its next change or look notices, and nothing is lost', async t => {
  // The last one: nothing up there refuses, and the entries themselves tell.
  for (const how of ['change', 'look', 'start']) {
    const at = cloud(), a = await computer(t, at), b = await computer(t, at); a.store.put('task', 'local:1', { id: 'local:1', title: 'Task 1' }); await a.cloud.flush(); await b.pull(); await b.cloud.flush();
    lockCopy(at.remote, a.store, { guards: how !== 'start' }); const source = store2(a.store); writeLocked(at.remote, source, 'task', 'local:2', { id: 'local:2', title: 'Task 2', node: source.nodeId, _v: source.stamp() });
    const before = at.all();
    if (how === 'change') { b.store.put('task', 'local:mine', { id: 'local:mine', title: 'Mine' }); await b.cloud.flush(); } else await assert.rejects(how === 'look' ? b.cloud.pullShared('') : b.cloud.pullLatest(), /Update Rex Desk/);
    await until(() => b.cloud.lock && b.cloud.status().state === 'connected', 'it did not notice'); await b.cloud.opening; await b.pull();
    assert.deepEqual([titles(b.store), at.all() === before, b.cloud.status().pending], [how === 'change' ? ['Mine', 'Task 1', 'Task 2'] : ['Task 1', 'Task 2'], how !== 'change', 0], how); assert.doesNotMatch(at.all(), /Mine/);
    await a.close(); await b.close();
  }
});

test('no network while the copy is locked: it tries again later and reads on', async t => {
  const { at, b, reopen } = await lockedDesk(t, { second: true }); at.state.down = true; const one = await reopen(b); assert.equal(one.cloud.ready, false);
  at.state.down = false; await one.cloud.retry(); assert.deepEqual([one.cloud.status().state, one.cloud.status().error], ['connected', '']); at.state.down = true; await assert.rejects(one.pull()); at.state.down = false; await one.pull(); assert.equal(titles(one.store).length, 3);
});

test('a desk whose copy is not locked asks for nothing new and keeps no mark', async t => {
  const at = cloud(), a = await computer(t, at, { copyKey: null }); a.store.put('task', 'local:1', { id: 'local:1', title: 'Task 1' }); await a.cloud.flush(); await a.cloud.pullLatest(); await a.cloud.pullShared(''); await a.cloud.pullChat(''); await a.cloud.presence('A', {}); await a.cloud.verify();
  assert.deepEqual(at.sent.filter(sql => /\block\b|typeof|TRIGGER|kind,id,v,value FROM rex_records/i.test(sql)), []); assert.deepEqual([a.cloud.status().state, existsSync(path.join(a.directory, 'turso.locked'))], ['connected', false]);
  assert.ok(!at.remote.prepare('PRAGMA table_info(rex_records)').all().some(column => column.name === 'v'));
});
