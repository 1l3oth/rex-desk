// The files of a locked cloud copy: hidden names, a key of their own for new ones, and what does not belong is noticed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, utimesSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { MARKER, lockIt } from './fake-account.js';
import { AccountLink } from '../src/rexdesk-account.js';
import { projectFiles } from '../src/file-backup.js';
import { entryBefore, fileKey, openFile, sealFile } from '../src/file-names.js';
import { WORKSPACE } from './locked-desk.js';
import { DAY, FILES, HIDDEN, MINE, backUp, desk, fresh, hidden, keysOf, lock, locked, placeOf, restart, right, save, sent, settle, textAt, upThere, whole } from './names-desk.js';

const PICTURE = `data/uploads/${MARKER}.png`, PLAN = 'data/uploads/plan.pdf', SHOT = 'data/artifacts/run-1/shot.png';
const entryOf = (one, key) => one.store.get('filename', key), rows = (account, sql) => account.copy.prepare(sql).all();
const recheck = async one => { one.cloud.files.recheck = true; await backUp(one); };
const without = (...keys) => Object.fromEntries(Object.entries(FILES).filter(([key]) => !keys.some(start => key.startsWith(start))));

test('after the lock every name is hidden, nothing was sent again, and a new computer gets every file', async t => {
  const { account, list: [a, b] } = await desk(t, ['Home PC', 'Laptop']), before = sent(account).length; assert.equal(before, Object.keys(FILES).length); assert.equal([...account.folder.keys()].filter(name => name.includes(MARKER)).length, 2);
  account.since = account.asked.length; await lock(a, [a, b]); assert.equal(account.row.locked, true); assert.equal(sent(account).length, before, 'nothing is sent again');
  hidden(account); await whole(t, account, a);
});
test('a new and a changed file go up with a key made from the copy key, and the one before goes', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']), fresher = `data/uploads/new ${MARKER}.txt`, before = sent(account).length, now = { ...FILES, [PICTURE]: 'another picture, longer', [fresher]: 'a new one' };
  save(a, PICTURE, now[PICTURE]); save(a, fresher, now[fresher]); await backUp(a); assert.equal(sent(account).length, before + 2);
  const entry = entryOf(a, PICTURE), { bytes } = account.folder.get(MINE + entry.at), own = fileKey(a.cloud.copyKey, entry.at);
  assert.equal(entry.key, own.toString('base64url')); assert.equal(openFile(own, WORKSPACE, entry.at, bytes).toString(), now[PICTURE]); assert.throws(() => a.store.decryptBytes(bytes.toString('base64')), undefined, 'the desk key alone does not open it');
  await whole(t, account, a, now); await backUp(a); await recheck(a); assert.equal(sent(account).length, before + 2, 'and then nothing is sent any more');
  save(a, PICTURE, now[PICTURE]); utimesSync(placeOf(a, PICTURE), 1, 1); await backUp(a); assert.equal(sent(account).length, before + 2, 'the same content is not sent once more'); right(account, a, now);
});
test('without a lock the names, the bytes and the calls are the ones of before, and nothing of the list goes up', async t => {
  const { account, list: [a, b] } = await desk(t, ['Home PC', 'Laptop']); save(a, PLAN, 'the plan, changed'); await backUp(a); await recheck(b);
  assert.deepEqual([...account.folder.keys()].sort(), Object.keys(FILES).map(key => MINE + key).sort()); for (const [name, { bytes }] of account.folder) assert.equal(a.store.decryptBytes(bytes.toString('base64')).toString(), name.endsWith('plan.pdf') ? 'the plan, changed' : FILES[name.slice(MINE.length)]);
  a.store.put('filename', PLAN, { at: 'x', sum: 'y' }); await a.cloud.flush(); assert.equal(rows(account, "SELECT count(*) AS n FROM rex_records WHERE kind='filename'")[0].n, 0);
  const all = await a.cloud.verify(); assert.equal(all.matched, true); assert.equal(rows(account, "SELECT count(*) AS n FROM rex_records WHERE kind='filename'")[0].n, 0);
  assert.equal(account.asked.some(call => call.sums || call.does === 'move'), false); assert.equal(account.sent.some(({ sql }) => sql.includes("'filename'")), false);
});
test('taken back after the list was made: the folder is as before, and nothing of it stays', async t => {
  const { account, list: [a, b] } = await desk(t, ['Home PC', 'Laptop']), all = () => JSON.stringify([...account.folder].map(([name, one]) => [name, one.sum]).sort()), before = all(); let undone;
  account.points['done:read'] = async () => { delete account.points['done:read']; undone = a.switcher.undo(); throw new Error('fetch failed'); };
  await (await lockIt(a)).done; assert.deepEqual(await undone, { ok: true }); await settle([a, b]); assert.equal(account.row.locked, false); assert.equal(all(), before); assert.equal(sent(account, 'move').length, 0);
  for (const one of [a, b]) assert.equal(one.store.db.prepare("SELECT count(*) AS n FROM records WHERE kind='filename'").get().n, 0);
  save(a, PLAN, 'the plan, changed'); await backUp(a); assert.equal(a.store.decryptBytes(account.folder.get(MINE + PLAN).bytes.toString('base64')).toString(), 'the plan, changed');
  // The next try makes its own list.
  account.since = account.asked.length; await lock(a, [a, b]); await whole(t, account, a, { ...FILES, [PLAN]: 'the plan, changed' });
});
test('while the copy is being locked no file goes up, and what waited goes up locked', async t => {
  const { account, list: [a, b] } = await desk(t, ['Home PC', 'Laptop']), before = sent(account).length;
  account.points['done:read'] = async () => { delete account.points['done:read']; for (const one of [a, b]) { save(one, `data/uploads/late from ${one.name}.txt`, one.name); await one.cloud.files.run(); } assert.equal(account.folder.size, before); assert.equal(sent(account).filter(name => name.includes('late from Home PC')).length, 0, 'the computer that locks it does not even try'); assert.equal(a.cloud.files.error || '', ''); };
  account.since = account.asked.length; await lock(a, [a, b]); await whole(t, account, a, { ...FILES, 'data/uploads/late from Home PC.txt': 'Home PC', 'data/uploads/late from Laptop.txt': 'Laptop' });
});
test('a file that came in at the last moment has no entry: its computer sends it again, and the readable one goes', async t => {
  const { account, list: [a, b] } = await desk(t, ['Home PC', 'Laptop']), late = `data/uploads/last ${MARKER}.txt`;
  account.points['done:read'] = async () => { delete account.points['done:read']; save(b, late, 'at the last moment'); account.lie(MINE + late, Buffer.from(b.store.encryptBytes(Buffer.from('at the last moment')), 'base64')); const index = b.cloud.files.index(), { size, mtimeMs } = statSync(placeOf(b, late)); index.files[late] = `${size}:${Math.floor(mtimeMs)}`; b.cloud.files.saveIndex(index); };
  await b.cloud.files.running; account.since = account.asked.length; await lock(a, [a, b]); assert.ok(account.folder.has(MINE + late)); const one = await fresh(t, account, a); await one.cloud.files.running; assert.equal(textAt(one, late), null, 'nobody takes in a file without an entry'); assert.equal(await one.cloud.files.fetchOne(late), false); assert.equal(one.cloud.files.why(late).reason, 'not-in-backup');
  await recheck(b); await settle([a, b]); await whole(t, account, a, { ...FILES, [late]: 'at the last moment' });
});

test('a swapped file from before the lock is noticed, is taken in nowhere, and goes up again from a computer that has it', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']), one = await fresh(t, account, a); await one.cloud.files.running; await one.cloud.files.run();
  const [first, second] = [PLAN, SHOT].map(key => MINE + entryOf(a, key).at), bytes = account.folder.get(first).bytes; account.lie(first, account.folder.get(second).bytes); account.lie(second, bytes);
  for (const key of [PLAN, SHOT]) { rmSync(placeOf(one, key)); assert.equal(await one.cloud.files.fetchOne(key), false); assert.equal(one.cloud.files.why(key).reason, 'changed'); assert.equal(textAt(one, key), null); }
  await recheck(a); right(account, a); for (const key of [PLAN, SHOT]) { assert.equal(await one.cloud.files.fetchOne(key), true); assert.equal(textAt(one, key), FILES[key]); }
});
test('a swapped, changed or older file from after the lock does not open', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']); save(a, PLAN, 'the plan, second'); save(a, SHOT, 'a shot, second'); await backUp(a); const older = { ...entryOf(a, PLAN), ...account.folder.get(MINE + entryOf(a, PLAN).at) };
  save(a, PLAN, 'the plan, the third one'); await backUp(a); const one = await fresh(t, account, a); await one.cloud.files.running; const at = MINE + entryOf(a, PLAN).at, good = account.folder.get(at).bytes, broken = Buffer.from(good); broken[40] ^= 1;
  for (const bytes of [older.bytes, account.folder.get(MINE + entryOf(a, SHOT).at).bytes, broken, sealFile(fileKey(a.cloud.copyKey, entryOf(a, PLAN).at), WORKSPACE, entryOf(a, PLAN).at, Buffer.from('another content under its name')), good.subarray(0, 20), Buffer.alloc(0), Buffer.from(a.store.encryptBytes(Buffer.from('the plan')), 'base64')]) {
    account.lie(at, bytes); rmSync(placeOf(one, PLAN), { force: true }); assert.equal(await one.cloud.files.fetchOne(PLAN), false); assert.equal(one.cloud.files.why(PLAN).reason, 'changed'); assert.equal(textAt(one, PLAN), null);
  }
  account.lie(at, good); assert.equal(await one.cloud.files.fetchOne(PLAN), true); assert.equal(textAt(one, PLAN), 'the plan, the third one');
});
test('an older entry that is put back with its file is not taken in by a computer that knows the newer one', async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']), name = "kind='filename' AND id=?", id = a.cloud.nameUpThere('filename', PLAN), read = () => account.copy.prepare(`SELECT value,v FROM rex_records WHERE ${name}`).get(id), old = read(), file = account.folder.get(MINE + entryOf(a, PLAN).at);
  save(a, PLAN, 'the plan, changed'); await backUp(a); await b.cloud.files.names.get(PLAN); const now = read(), at = MINE + entryOf(a, PLAN).at, good = account.folder.get(at); assert.notEqual(now.v, old.v); const back = one => account.copy.prepare(`UPDATE rex_records SET value=?,v=? WHERE ${name}`).run(one.value, one.v, id);
  back(old); account.lie(MINE + entryBefore(keysOf(a).id, PLAN, file.sum).at, file.bytes);
  for (const one of [a, b]) { rmSync(placeOf(one, PLAN), { force: true }); assert.equal(await one.cloud.files.fetchOne(PLAN), true); assert.equal(textAt(one, PLAN), 'the plan, changed', 'the newer one is still there, and counts'); }
  account.folder.delete(at); for (const one of [a, b]) { rmSync(placeOf(one, PLAN), { force: true }); assert.equal(await one.cloud.files.fetchOne(PLAN), false); assert.equal(textAt(one, PLAN), null); } account.folder.set(at, good); back(now);
});

test('a file that is gone from the folder is sent again, also when its content is the one of its entry', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']); save(a, PLAN, 'the plan, changed'); await backUp(a); const before = sent(account).length; for (const key of [PLAN, SHOT]) account.folder.delete(MINE + entryOf(a, key).at);
  await backUp(a); assert.equal(sent(account).length, before, 'only a look at the folder shows it'); await recheck(a); assert.equal(sent(account).length, before + 2); right(account, a, { ...FILES, [PLAN]: 'the plan, changed' });
});
test('a file from after the lock that is changed in the folder comes back from its computer, and the changed one goes', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']); save(a, PLAN, 'the plan, second'); await backUp(a); const { at } = entryOf(a, PLAN), bad = Buffer.from(account.folder.get(MINE + at).bytes); bad[40] ^= 1; account.lie(MINE + at, bad); const before = sent(account).length;
  await recheck(a); assert.equal(sent(account).length, before + 1); assert.notEqual(entryOf(a, PLAN).at, at); await whole(t, account, a, { ...FILES, [PLAN]: 'the plan, second' });
});
test('the newest version is gone from the folder: a computer with an older one leaves it to the one that has it', async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']); save(b, PLAN, 'the plan'); await backUp(b); save(a, PLAN, 'the plan, second'); await backUp(a); await settle([a, b]); const before = sent(account).length;
  account.folder.delete(MINE + entryOf(a, PLAN).at); await recheck(b); assert.equal(sent(account).length, before, 'the older one does not go up'); await recheck(a); await settle([a, b]); right(account, a, { ...FILES, [PLAN]: 'the plan, second' });
  save(b, PLAN, 'the plan, third'); await backUp(b); await settle([b, a]); right(account, a, { ...FILES, [PLAN]: 'the plan, third' });
});
test('stopped before the new entry was saved, and then no room: the readable file the entry still means stays', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); account.points['files:move'] = () => { throw new Error('fetch failed'); }; account.since = account.asked.length; await (await lockIt(a)).done; await a.cloud.files.running; assert.ok(account.folder.has(MINE + PLAN));
  save(a, PLAN, 'the plan, changed'); const put = a.store.putMany.bind(a.store); a.store.putMany = items => { if (items.some(item => item.kind === 'filename')) { a.who.down = true; throw new Error('fetch failed'); } return put(items); }; await a.cloud.files.run(); await a.die(); save(a, PLAN, 'the plan, changed again');
  account.points['files:put'] = () => { throw Object.assign(new Error('Your cloud space is full.'), { code: 'quota', status: 413 }); }; const now = await restart(a); await now.cloud.files.running; await now.cloud.files.run(); assert.ok(now.cloud.files.index().loose?.[PLAN]);
  const one = await fresh(t, account, now); await one.cloud.files.running; assert.equal(textAt(one, PLAN), 'the plan'); await one.close();
  assert.ok(!now.cloud.files.recheck, 'it is there, so nothing has to be looked for'); for (const point of ['files:move', 'files:put']) delete account.points[point]; now.cloud.files.full = false; now.cloud.files.names.lookAt = 0; await settle([now]); await whole(t, account, now, { ...FILES, [PLAN]: 'the plan, changed again' });
});
test('an entry that waited over a week names a file another computer took for a leftover: the one before stays until it is sent again', async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']), old = MINE + entryOf(a, PLAN).at; b.who.hook = async (when, sqls) => { if (when === 'before' && sqls.some(sql => sql.startsWith('INSERT INTO rex_records'))) throw new Error('not now'); };
  save(b, PLAN, 'from the Laptop'); await b.cloud.files.run(); const { at } = entryOf(b, PLAN); account.later(8 * DAY); save(a, 'data/uploads/new.txt', 'new'); await backUp(a); await recheck(a); assert.equal(account.folder.has(MINE + at), false);
  b.who.hook = null; b.store.db.exec('UPDATE cloud_queue SET held=NULL'); await b.cloud.flush(); await b.cloud.files.run(); assert.ok(account.folder.has(old), 'nothing goes before the new one is there'); await settle([b, a]); right(account, a, { ...FILES, 'data/uploads/new.txt': 'new', [PLAN]: 'from the Laptop' });
  // On no computer any more: it is looked for once, not again and again.
  rmSync(placeOf(b, PLAN)); rmSync(placeOf(a, PLAN), { force: true }); account.folder.delete(MINE + entryOf(b, PLAN).at); const index = b.cloud.files.index(); index.loose = { [PLAN]: [`${at}`] }; b.cloud.files.saveIndex(index); for (let n = 0; n < 3; n++) await backUp(b); const asked = account.asked.length; for (let n = 0; n < 3; n++) await backUp(b); assert.equal(account.asked.length, asked);
});
test('stopped between the copy and the end of a move: it is moved once more, so the account counts it once', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); account.points['files:move:half'] = () => { delete account.points['files:move:half']; throw new Error('fetch failed'); }; account.since = account.asked.length; await (await lockIt(a)).done; await a.cloud.files.running;
  const twice = [...account.folder.keys()].filter(name => !HIDDEN.test(name) && account.folder.has(MINE + entryOf(a, name.slice(MINE.length)).at)); assert.equal(twice.length, 1); a.cloud.files.names.lookAt = 0; await settle([a]); right(account, a); assert.equal(sent(account, 'delete').length, 0); assert.equal(sent(account, 'move').filter(name => name === twice[0]).length, 2);
});
test('a readable file that a computer with an older version sends after the lock goes, and the hidden one stays', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']); save(a, SHOT, 'a shot, second'); await backUp(a); const now = { ...FILES, [SHOT]: 'a shot, second' };
  for (const key of [PICTURE, SHOT]) account.lie(MINE + key, Buffer.from(a.store.encryptBytes(Buffer.from('another one')), 'base64')); await recheck(a); right(account, a, now); await whole(t, account, a, now);
});
test('once every file has its hidden name, no readable one is asked for any more', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']), from = account.asked.length; account.folder.delete(MINE + entryOf(a, PICTURE).at); rmSync(placeOf(a, PICTURE)); assert.equal(await a.cloud.files.fetchOne(PICTURE), false);
  const asked = account.asked.slice(from).filter(call => call.name); assert.ok(asked.length); assert.ok(asked.every(call => HIDDEN.test(call.name)));
});
test('a file that is changed while another computer fetches it arrives as the newer one', async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']); rmSync(placeOf(b, PLAN), { force: true });
  account.points['files:get'] = async () => { delete account.points['files:get']; save(a, PLAN, 'the plan, changed'); await backUp(a); }; assert.equal(await b.cloud.files.fetchOne(PLAN), true); assert.equal(textAt(b, PLAN), 'the plan, changed');
});
test('a file that cannot be fetched: its real name is still sent nowhere', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']); rmSync(placeOf(a, PICTURE)); account.points['files:get'] = () => { throw new Error('fetch failed'); }; assert.equal(await a.cloud.files.fetchOne(PICTURE), false); assert.equal(a.cloud.files.why(PICTURE).reason, 'failed'); hidden(account);
});
test('as long as the new entry is not up there, the file the old one names stays', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); account.points['files:move'] = name => { if (name === MINE + PICTURE) throw new Error('fetch failed'); }; account.since = account.asked.length; await (await lockIt(a)).done; await a.cloud.files.running; delete account.points['files:move'];
  assert.ok(account.folder.has(MINE + PICTURE)); save(a, SHOT, 'a shot, changed'); await backUp(a); a.who.hook = async (when, sqls) => { if (when === 'before' && sqls.some(sql => sql.startsWith('INSERT INTO rex_records'))) throw new Error('not now'); };
  save(a, PICTURE, 'another picture'); save(a, SHOT, 'a shot, changed twice'); for (const key of [PLAN, SHOT]) account.later(DAY * 5), account.lie(`${MINE}data/${key.length}`, Buffer.from('x')); await a.cloud.files.run(); a.cloud.files.recheck = true; await a.cloud.files.run(); assert.ok(a.cloud.status().pending >= 2);
  const one = await fresh(t, account, a); await one.cloud.files.running; assert.equal(textAt(one, PICTURE), FILES[PICTURE]); assert.equal(textAt(one, SHOT), 'a shot, changed'); await one.close();
  a.who.hook = null; for (const name of [...account.folder.keys()]) if (/data\/\d+$/.test(name)) account.folder.delete(name); a.store.db.exec('UPDATE cloud_queue SET held=NULL'); await settle([a]); right(account, a, { ...FILES, [PICTURE]: 'another picture', [SHOT]: 'a shot, changed twice' });
});
test('more files than fit into one call', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC'], {}), many = Object.fromEntries(Array.from({ length: 1100 }, (_, n) => [`data/uploads/${n}.txt`, `file ${n}`])); for (const [key, text] of Object.entries(many)) account.lie(MINE + key, Buffer.from(a.store.encryptBytes(Buffer.from(text)), 'base64'));
  account.since = account.asked.length; await lock(a); right(account, a, many); assert.equal((await a.cloud.files.names.entries()).size, 1100); assert.equal((await a.cloud.files.names.entries(Object.keys(many))).size, 1100);
});

test('an agent taken out of the cloud takes its files along, whatever lies in its folders, and coming back they go up again', async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']), out = without('data/artifacts/run-1/', 'memory/agents/home/app-agent/'), folder = entryOf(a, SHOT).at.split('/').slice(0, 2).join('/'); account.lie(`${MINE}${folder}/${'x'.repeat(43)}.${'y'.repeat(22)}`, Buffer.from('left over'));
  const card = more => ({ ...a.store.get('specialist', 'app-agent'), ...more }); a.store.put('specialist', 'app-agent', card({ noCloud: true })); a.cloud.forget('app-agent'); await backUp(a); right(account, a, out); assert.equal(rows(account, "SELECT count(*) AS n FROM rex_records WHERE kind='filename'")[0].n, Object.keys(out).length);
  a.store.put('specialist', 'app-agent', card({ noCloud: false })); a.store.delete('cloudkept', 'app-agent'); a.cloud.restoreAgent('app-agent'); await a.cloud.files.running; await backUp(a); await settle([a, b]); await whole(t, account, a);
});
test('the files of a project and the files as a whole can be taken out, and what stays is untouched', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']), own = projectFiles(`project:${MARKER.toLowerCase()}`); assert.ok(own.includes(Object.keys(FILES)[4]));
  await a.cloud.files.names.remove(own); await a.cloud.flush(); right(account, a, without(...own));
  account.lie(`${MINE}data/${'s'.repeat(43)}/${'s'.repeat(43)}`, Buffer.from('left over')); a.cloud.setParts({ files: false }); await a.cloud.files.running; await backUp(a); right(account, a, { 'memory/agents/home/app-agent/notes.md': FILES['memory/agents/home/app-agent/notes.md'] });
  a.cloud.setParts({ files: true }); await a.cloud.files.running; await recheck(a); right(account, a);
});
test('another desk that is taken out of the copy takes its files along, and no others', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); for (const name of ['other-desk/data/uploads/a.png', 'other-desk/memory/user.md', 'other-desk-2/data/uploads/b.png']) account.lie(name, Buffer.from('x'));
  await a.switcher.dropDesk('other-desk'); assert.deepEqual([...account.folder.keys()].filter(name => !name.startsWith(MINE)), ['other-desk-2/data/uploads/b.png']); assert.equal([...account.folder.keys()].filter(name => name.startsWith(MINE)).length, Object.keys(FILES).length);
  await a.switcher.dropDesk(WORKSPACE); assert.equal([...account.folder.keys()].filter(name => name.startsWith(MINE)).length, Object.keys(FILES).length);
});

for (const same of [true, false]) test(`a cloud copy made anew ${same ? 'with the same keys' : 'with a new recovery key and copy key'}: no file is sent again, and all of them open`, async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']); save(b, PLAN, 'the plan, from the Laptop'); await backUp(b); const before = sent(account).length, was = a.cloud.copyKey, now = { ...FILES, [PLAN]: 'the plan, from the Laptop' };
  if (same) await a.switcher.startAgain(); else { const look = await a.switcher.prepare({ again: true }); assert.deepEqual(await a.switcher.confirm(look.key.slice(-4)), { ok: true }); } await a.switcher.going; await settle([a, b]); assert.equal(account.row.no, 2); assert.equal(a.cloud.copyKey.equals(was), same);
  assert.equal(sent(account).length, before); await whole(t, account, a, now);
  // The next change goes by the new key, and what is taken out is still found under its old names, also after a stop in the middle.
  save(a, SHOT, 'a shot, changed'); await backUp(a); await settle([a, b]); right(account, a, { ...now, [SHOT]: 'a shot, changed' });
  a.store.put('specialist', 'app-agent', { ...a.store.get('specialist', 'app-agent'), noCloud: true }); account.points['files:delete'] = () => { delete account.points['files:delete']; throw new Error('fetch failed'); }; a.cloud.forget('app-agent'); await a.cloud.files.run(); await a.cloud.flush(); a.cloud.files.error = '';
  await backUp(a); const left = Object.fromEntries(Object.entries(now).filter(([key]) => !/run-1|app-agent/.test(key))); right(account, a, left); await a.cloud.files.names.remove(projectFiles(`project:${MARKER.toLowerCase()}`)); await a.cloud.flush(); right(account, a, { [PICTURE]: FILES[PICTURE], [PLAN]: now[PLAN] });
});
test('a file changed on another computer while a new copy is made is in it', async t => {
  const { account, list: [a, b] } = await locked(t, ['Home PC', 'Laptop']); account.points['done:read'] = async () => { delete account.points['done:read']; save(b, PLAN, 'changed meanwhile'); await b.cloud.files.run(); };
  await a.switcher.startAgain(); await a.switcher.going; await settle([a, b]); assert.equal(account.row.no, 2); await whole(t, account, a, { ...FILES, [PLAN]: 'changed meanwhile' });
});

test('what a computer left behind that is gone for good goes after a week, and nothing that is not known', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']); save(a, PLAN, 'the plan, second'); await backUp(a); const stem = key => MINE + entryOf(a, key).at.split('.')[0], old = [`${stem(PLAN)}.${'o'.repeat(22)}`, `${stem(SHOT)}.${'o'.repeat(22)}`], strange = `${MINE}data/${'s'.repeat(43)}/${'s'.repeat(43)}.${'o'.repeat(22)}`;
  for (const name of [...old, strange]) account.lie(name, Buffer.from('left behind')); await recheck(a); for (const name of [...old, strange]) assert.ok(account.folder.has(name), 'it may still be on its way');
  account.later(6 * DAY); save(a, `data/uploads/six.txt`, 'six'); await backUp(a); await recheck(a); assert.ok(account.folder.has(old[0])); account.later(2 * DAY); const young = `${stem(PLAN)}.${'y'.repeat(22)}`; account.lie(young, Buffer.from('young'));
  await recheck(a); for (const name of old) assert.equal(account.folder.has(name), false); assert.ok(account.folder.has(young)); assert.ok(account.folder.has(strange)); account.folder.delete(young); account.folder.delete(strange); right(account, a, { ...FILES, [PLAN]: 'the plan, second', 'data/uploads/six.txt': 'six' });
});
test('names that could not be changed yet stop nothing else, and are changed later', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']); account.points['files:move'] = () => { throw new Error('fetch failed'); }; account.since = account.asked.length; await (await lockIt(a)).done; await a.cloud.files.running; save(a, PLAN, 'the plan, changed'); await backUp(a);
  assert.ok(account.folder.has(MINE + PICTURE)); assert.equal(upThere(account, a).files[PLAN], 'the plan, changed'); const one = await fresh(t, account, a); await one.cloud.files.running; for (const [key, text] of Object.entries(FILES)) assert.equal(textAt(one, key), key === PLAN ? 'the plan, changed' : text, 'found at its old name'); await one.close();
  assert.equal(a.lines.some(line => line.includes(MARKER)), false); const asked = account.asked.length; await backUp(a); assert.equal(account.asked.length, asked, 'not asked again at once'); delete account.points['files:move']; a.cloud.files.names.lookAt = 0; await backUp(a); await whole(t, account, a, { ...FILES, [PLAN]: 'the plan, changed' });
});
test('without Rex Desk Plus the names are hidden too, and nothing is sent', async t => {
  const { account, list: [a] } = await desk(t, ['Home PC']), before = sent(account).length; a.cloud.space = { paid: false }; account.since = account.asked.length; save(a, PLAN, 'the plan, changed'); await lock(a); right(account, a); assert.equal(sent(account).length, before);
});
test('no room for a file: what went up before it counts, and the one there stays as it is', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']); let n = 0; account.points['files:put'] = () => { n += 1; if (n === 2) throw Object.assign(new Error('Your cloud space is full.'), { code: 'quota', status: 413 }); };
  for (const key of [PLAN, PICTURE]) save(a, key, 'changed, and much longer'); await a.cloud.files.run(); assert.equal(a.cloud.files.full, true); await a.cloud.flush(); const there = upThere(account, a); assert.equal([PLAN, PICTURE].filter(key => there.files[key] === 'changed, and much longer').length, 1); assert.deepEqual(there.left, []);
  delete account.points['files:put']; a.cloud.files.full = false; await backUp(a); right(account, a, { ...FILES, [PLAN]: 'changed, and much longer', [PICTURE]: 'changed, and much longer' });
});
test('one refused file of a locked copy waits, and the others go up', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']); let n = 0, clock = Date.now(); t.mock.method(Date, 'now', () => clock); account.points['files:put'] = () => { n += 1; if (n === 1) throw Object.assign(new Error('The server is busy.'), { status: 503 }); };
  const now = { ...FILES }; for (const key of [PLAN, PICTURE, SHOT]) save(a, key, now[key] = 'changed, and much longer'); await a.cloud.files.run(); await a.cloud.flush(); assert.equal(n, 3); assert.equal(a.cloud.files.error, 'The server is busy.');
  assert.equal(Object.values(upThere(account, a).files).filter(text => text === 'changed, and much longer').length, 2); await a.cloud.files.run(); assert.equal(n, 3, 'not at once'); clock += 6 * 60000; await backUp(a); assert.equal(n, 4, 'only that one'); right(account, a, now);
});
test('a file of a locked copy that gets no answer waits, and the others go up', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']); let n = 0, clock = Date.now(); t.mock.method(Date, 'now', () => clock); account.points['files:put'] = () => { n += 1; if (n === 1) throw Object.assign(new Error('No answer.'), { code: 'no_answer' }); };
  const now = { ...FILES }; for (const key of [PLAN, PICTURE, SHOT]) save(a, key, now[key] = 'changed, and much longer'); await a.cloud.files.run(); await a.cloud.flush(); assert.equal(n, 3); assert.equal(a.cloud.files.error, 'No answer.');
  await a.cloud.files.run(); assert.equal(n, 3); clock += 6 * 60000; await backUp(a); assert.equal(n, 4); right(account, a, now);
});
test('a locked copy stopped before the entries were saved: what went up is not sent again', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']), now = { ...FILES }, { files } = a.cloud, save_ = files.saveIndex.bind(files), before = sent(account).length; let off = false;
  for (const key of [PLAN, PICTURE, SHOT]) save(a, key, now[key] = 'changed, and much longer'); let n = 0; account.points['files:put'] = () => { n += 1; if (n === 3) { off = a.who.down = true; throw new Error('fetch failed'); } };
  files.saveIndex = index => { if (!off) save_(index); }; files.names.keep = async () => {}; await files.run(); assert.equal(n, 3); await a.die(); delete account.points['files:put'];
  const next = await restart(a); await settle([next]); right(account, next, now); assert.equal(sent(account).length - before, 4, 'three, and the third once more');
});
test('signed out while a file goes up: it gets no entry', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']), entry = JSON.stringify(entryOf(a, PLAN)); save(a, PLAN, 'the plan, changed'); const { saved } = a.cloud.account;
  account.points['files:put:done'] = () => { delete account.points['files:put:done']; a.cloud.account.save({ token: 'other', user: { id: 'u-2' } }, { url: saved.url }); }; await a.cloud.files.run(); assert.equal(JSON.stringify(entryOf(a, PLAN)), entry);
});
test('a file deleted here after a stop in the middle of sending leaves nothing behind', async t => {
  const { account, list: [a] } = await locked(t, ['Home PC']), extra = 'data/uploads/extra.txt'; account.points['files:put:done'] = () => { a.who.down = true; throw new Error('fetch failed'); }; save(a, extra, 'soon gone'); await a.cloud.files.run(); assert.equal(upThere(account, a).left.length, 1);
  delete account.points['files:put:done']; await a.die(); rmSync(placeOf(a, extra)); const now = await restart(a); await settle([now]); right(account, now);
});

test('a file opens only with its key, at its place, on its desk, and unchanged', () => {
  const at = `data/${'a'.repeat(43)}/${'b'.repeat(43)}.${'c'.repeat(22)}`, copyKey = randomBytes(32), key = fileKey(copyKey, at), bytes = sealFile(key, WORKSPACE, at, Buffer.from('content')); assert.equal(openFile(key, WORKSPACE, at, bytes).toString(), 'content'); assert.equal(openFile(key, WORKSPACE, at, sealFile(key, WORKSPACE, at, Buffer.alloc(0))).length, 0);
  assert.equal(openFile(fileKey(randomBytes(32), at), WORKSPACE, at, bytes), null); assert.equal(openFile(key, 'another-desk', at, bytes), null); assert.equal(openFile(key, WORKSPACE, `${at.slice(0, -1)}d`, bytes), null); assert.equal(openFile(fileKey(copyKey, `${at.slice(0, -1)}d`), WORKSPACE, at, bytes), null);
  for (const n of [0, 5, 20, bytes.length - 1]) { const other = Buffer.from(bytes); other[n] ^= 1; assert.equal(openFile(key, WORKSPACE, at, other), null); }
  const { id } = { id: randomBytes(32) }, sum = '0'.repeat(32); assert.equal(entryBefore(id, at, sum), null, 'it is hidden already'); assert.equal(entryBefore(id, 'elsewhere/a.png', sum), null); assert.equal(entryBefore(id, 'data/uploads/a.png', 'no-sum'), null);
  const same = ['data/artifacts/run-1/a.png', 'data/artifacts/run-1/deep/b.png', 'data/artifacts/run-2/a.png', 'data/uploads/a.png', 'data/room-images/b.png', 'memory/user.md', 'memory/agents/home/x/a.md', 'memory/agents/home/x.md'].map(name => entryBefore(id, name, sum).at.split('/').slice(0, 2).join('/'));
  assert.equal(same[0], same[1]); assert.equal(same[3], same[4]); assert.equal(same[5], same[7]); assert.equal(new Set(same).size, 5);
});
test('the calls the account gets: the list with sums, page by page, and the new names', async t => {
  const { list: [a] } = await desk(t, ['Home PC'], {}), calls = [], fetcher = async (url, options) => {
    calls.push(`${options.method} ${String(url).replace('https://a.invalid', '')} ${options.body || ''}`); const data = /move/.test(url) ? { files: ['moved'] } : /cursor/.test(url) ? { files: [{ path: 'b' }], cursor: null } : { files: [{ path: 'a' }], cursor: 'x/y+z' }; return { ok: true, status: 200, json: async () => data };
  };
  const link = new AccountLink(a.store, { fetcher, base: 'https://a.invalid' }); link.save({ token: 't', user: { id: 'u' } }, { url: 'x' });
  assert.deepEqual(await link.listFiles({ sums: true }), [{ path: 'a' }, { path: 'b' }]); await link.listFiles(); assert.deepEqual(await link.moveFiles([{ from: 'a', to: 'b', sum: 'c' }]), ['moved']);
  assert.deepEqual(calls.map(call => call.trim()), ['GET /v1/files?sums=1', 'GET /v1/files?sums=1&cursor=x%2Fy%2Bz', 'GET /v1/files', 'GET /v1/files?cursor=x%2Fy%2Bz', 'POST /v1/files/move {"files":[{"from":"a","to":"b","sum":"c"}]}']);
});
