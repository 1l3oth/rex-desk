// The password of one computer changes, and what the cloud copy has of it: before the copy is locked, while it is being locked, and after.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Accounts, openKey } from '../src/accounts.js';
import { deskAt, fill, lockIt, pretendAccount } from './fake-account.js';
import { WORKSPACE } from './locked-desk.js';
import { temporary } from './helpers.js';

const OLD = 'the old password 1', NEW = 'the new password 2', NEXT = 'the next password 3';
const line = account => JSON.stringify(account.copy.prepare('SELECT * FROM rex_workspaces').all());
async function ready(t) {
  const accounts = new Accounts(temporary('lock-password')), { entry, vaultKey } = accounts.create('lina@example.com', OLD, { id: WORKSPACE }), account = pretendAccount();
  const a = await deskAt(t, account, 'Home PC', { key: vaultKey }); a.store.auth = { name: entry.email, kdf: entry.kdf, sealedKey: entry.sealedKey }; fill(a.store); await a.cloud.flush();
  const opens = passphrase => { try { return openKey(JSON.parse(readFileSync(accounts.file, 'utf8')).workspaces[0], passphrase).equals(vaultKey); } catch { return false; } };
  return { accounts, account, a, vaultKey, opens, change: passphrase => accounts.newPassphrase(entry.id, a.store, passphrase) };
}

test('before the lock the cloud copy gets the new password; once it is locked a change stays on this computer', async t => {
  const { accounts, account, a, vaultKey, opens, change } = await ready(t); await change(NEW); assert.deepEqual([opens(OLD), opens(NEW)], [false, true]);
  const row = account.copy.prepare('SELECT kdf,sealed_key FROM rex_workspaces').get(); assert.ok(openKey({ kdf: JSON.parse(row.kdf), sealedKey: row.sealed_key }, NEW).equals(vaultKey));
  await a.beat(); await (await lockIt(a)).done; assert.equal(a.cloud.lock, 1); const before = line(account); await change(NEXT); assert.deepEqual([opens(NEW), opens(NEXT)], [false, true]);
  a.cloud.ready = false; await a.tick(); await a.cloud.keepLock(); assert.equal(a.cloud.state, 'connected'); assert.equal(line(account), before);
  a.who.down = true; await change(OLD); assert.ok(opens(OLD), 'offline too'); a.who.down = false;
  // The computer went off in the middle of a change from before the lock: the password typed next settles it.
  const entry = accounts.workspaces[0], now = { kdf: entry.kdf, sealedKey: entry.sealedKey }; await change(NEW); entry.coming = { kdf: entry.kdf, sealedKey: entry.sealedKey }; Object.assign(entry, now); accounts.save();
  assert.ok((await accounts.signIn('lina@example.com', NEW)).vaultKey.equals(vaultKey)); assert.equal(entry.coming, undefined); assert.deepEqual([opens(OLD), opens(NEW)], [false, true]); await a.tick(); assert.equal(line(account), before);
});
test('while the copy is being locked, here or on another computer, the password stays and it says why', async t => {
  const { account, a, opens, change } = await ready(t), b = await deskAt(t, account, 'Laptop', { key: a.store.key }); await a.beat(); await b.beat(); const still = async () => { await assert.rejects(change(NEW), { message: 'Your cloud copy is being locked right now, so the password stays as it was. Change it when that is done.' }); assert.deepEqual([opens(OLD), opens(NEW)], [true, false]); };
  let reached, go; const there = new Promise(resolve => { reached = resolve; }), free = new Promise(resolve => { go = resolve; });
  b.who.hook = async (when, sqls) => { if (when === 'after' && sqls.some(sql => /^INSERT INTO rex_events\(/.test(sql) && sql.includes('DO UPDATE'))) { reached(); await free; } };
  const started = await lockIt(b); assert.deepEqual(started.answer, { ok: true }, JSON.stringify(started.look)); await there; const before = line(account); await still(); assert.equal(line(account), before);
  await a.tick(); assert.ok(a.cloud.beingLocked); await still(); b.who.hook = null; go(); await started.done; for (let n = 0; n < 3; n++) await a.tick(); assert.equal(a.cloud.lock, 1); await change(NEW); assert.ok(opens(NEW));
});
