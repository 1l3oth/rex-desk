import path from 'node:path';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { randomBytes, randomUUID, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';
import { now } from './store.js';
import { createKeychain } from './keychain.js';
import { createDpapi } from './native.js';
import { UPDATE_FIRST } from './cloud-lock.js';

const TRIES = 5, PAUSE_MS = 15 * 60000;
const STILL = 'Your cloud copy is being locked right now, so the password stays as it was. Change it when that is done.';
const CLOUD = 'Your cloud copy could not be reached, so the password stays as it was. Try again when you are online.', HERE = 'The new password could not be saved on this computer, so the old one stays. Check that the disk has room and try again.';
const kdfDefaults = { name: 'scrypt', N: 32768, r: 8, p: 1 };
const deriveKey = (passphrase, kdf) => scryptSync(String(passphrase).normalize('NFKC'), Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 64 * 1024 * 1024 });

export function sealKey(vaultKey, passphrase) {
  const kdf = { ...kdfDefaults, salt: randomBytes(16).toString('base64') }, nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(passphrase, kdf), nonce);
  const sealed = Buffer.concat([cipher.update(vaultKey), cipher.final()]);
  return { kdf, sealedKey: Buffer.concat([nonce, cipher.getAuthTag(), sealed]).toString('base64') };
}

export function openKey({ kdf, sealedKey }, passphrase) {
  if (kdf?.name && kdf.name !== kdfDefaults.name) throw new Error(`${UPDATE_FIRST}.`);
  const data = Buffer.from(sealedKey, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(passphrase, kdf), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  try { return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]); }
  catch { throw Object.assign(new Error('The email or password is wrong.'), { code: 'wrong' }); }
}

export function checkPassphrase(passphrase) {
  if (String(passphrase || '').length < 8) throw new Error('Use a password with 8 or more letters or numbers.');
}
export function cleanEmail(email) {
  const value = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || value.length > 200) throw new Error('Enter a valid email address.');
  return value;
}

// Windows seals it through the app's own program (DPAPI), never PowerShell; a checkout has none, so it cannot stay signed in.
export class Accounts {
  constructor(root, { platform = process.platform, keychain = createKeychain(), dpapi = platform === 'win32' ? createDpapi() : null } = {}) {
    this.platform = platform; this.keychain = keychain; this.dpapi = dpapi;
    this.root = path.resolve(root); this.file = path.join(this.root, 'accounts.json');
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const saved = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : {};
    this.superadmins = (saved.superadmins || []).map(email => String(email).toLowerCase());
    this.workspaces = saved.workspaces || this.legacy();
    this.trusted = saved.trusted || {}; this.waiting = saved.waiting || null;
  }
  legacy() {
    if (!existsSync(path.join(this.root, 'desk.sqlite'))) return [];
    const idFile = path.join(this.root, 'workspace.id');
    return [{ id: existsSync(idFile) ? readFileSync(idFile, 'utf8').trim() : randomUUID(), email: '', dir: '.', createdAt: now() }];
  }
  save() {
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, JSON.stringify({ superadmins: this.superadmins, workspaces: this.workspaces, ...(Object.keys(this.trusted).length ? { trusted: this.trusted } : {}), ...(this.waiting ? { waiting: this.waiting } : {}) }, null, 2), { mode: 0o600 });
    renameSync(temporary, this.file);
  }
  role(email) { return this.superadmins.includes(String(email || '').toLowerCase()) ? 'superadmin' : 'member'; }
  summary() {
    return this.workspaces.map(({ id, email, kdf, createdAt, lastUsedAt, remembered, name, way, aside }) => ({ id, email, claimed: Boolean(kdf), role: this.role(email), staySignedIn: Boolean(remembered), createdAt, lastUsedAt, ...(name ? { name } : {}), ...(way ? { way } : {}), ...(aside ? { aside } : {}) }))
      .sort((left, right) => String(right.lastUsedAt || '').localeCompare(String(left.lastUsedAt || '')));
  }
  find(id) { const entry = this.workspaces.find(item => item.id === id); if (!entry) throw new Error('Account not found.'); return entry; }
  byEmail(email) { const here = this.workspaces.filter(item => item.email === email); return here.find(item => !item.aside) || here[0]; }
  directory(entry) { return path.resolve(this.root, entry.dir); }
  claimAdmin(email) { if (!this.superadmins.length) { this.superadmins.push(email); this.save(); } }
  // key: a desk that comes from another computer has one already. first: what has to be in its folder before anybody can open it.
  create(email, passphrase, { id = randomUUID(), sealed, key = null, aside = false, first = () => {} } = {}) {
    const address = cleanEmail(email), there = this.byEmail(address);
    if (there && !aside) throw new Error('An account with that email already exists on this computer. Sign in instead.');
    if (!sealed) checkPassphrase(passphrase);
    if (there) { this.forget(there.id); there.aside = true; }
    if (this.workspaces.some(item => item.id === id)) throw new Error('This desk is on this computer already. Open it with its own password.');
    const vaultKey = sealed ? openKey(sealed, passphrase) : key || randomBytes(32);
    const entry = { id, email: address, dir: path.join('workspaces', id), createdAt: now(), ...(sealed || sealKey(vaultKey, passphrase)) };
    const directory = this.directory(entry);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(directory, 'workspace.id'), id, { mode: 0o600 }); first(directory);
    this.workspaces.push(entry); this.claimAdmin(address); this.save();
    return { entry, vaultKey };
  }
  async signIn(email, passphrase, { claimId } = {}) {
    const address = cleanEmail(email);
    const entry = this.byEmail(address);
    if (entry) return this.openEntry(entry, passphrase);
    const legacy = claimId && this.workspaces.find(item => item.id === claimId && !item.kdf);
    if (!legacy) throw new Error('There is no account for that email on this computer yet. If you used Rex Desk before (before a reinstall, or on another computer), open it with Restore from backup.');
    checkPassphrase(passphrase);
    const keyFile = path.join(this.directory(legacy), 'vault.key');
    if (!existsSync(keyFile)) throw new Error('This desk has lost its key file. Bring it back from your cloud backup instead.');
    const vaultKey = readFileSync(keyFile);
    Object.assign(legacy, { email: address }, sealKey(vaultKey, passphrase)); this.claimAdmin(address); this.save(); unlinkSync(keyFile);
    return { entry: legacy, vaultKey };
  }
  // A desk set aside by "Start with an empty desk" still opens with its own old password.
  // coming: a new lock whose change was cut off half way. The password typed next says which of the two counts, and its stamp makes the cloud copy follow.
  openEntry(entry, passphrase) {
    const wait = Math.min((entry.waitUntil || 0) - Date.now(), PAUSE_MS);
    if (wait > 0) throw Object.assign(new Error('Too many tries. Wait a little and try again.'), { status: 429, code: 'wait', retryAfter: Math.ceil(wait / 1000) });
    for (const item of [entry, ...this.workspaces.filter(other => other.aside && other.kdf && other.email === entry.email)]) {
      const locks = [{ kdf: item.kdf, sealedKey: item.sealedKey }, ...(item.coming ? [item.coming] : [])];
      for (const lock of locks) {
        let vaultKey; try { vaultKey = openKey(lock, passphrase); } catch (error) { if (error.code !== 'wrong') throw error; continue; }
        if (item.coming) { Object.assign(item, lock === item.coming ? lock : { kdf: { ...lock.kdf, at: item.coming.kdf.at + 1 } }); delete item.coming; this.save(); }
        if (entry.tries || entry.waitUntil) { delete entry.tries; delete entry.waitUntil; this.save(); }
        return { entry: item, vaultKey };
      }
    }
    const tries = (entry.tries || 0) + 1, left = TRIES - tries;
    if (left > 0) { entry.tries = tries; delete entry.waitUntil; } else { delete entry.tries; entry.waitUntil = Date.now() + PAUSE_MS; }
    this.save();
    if (left > 0) throw Object.assign(new Error('The email or password is wrong.'), { code: 'wrong', left });
    throw Object.assign(new Error('Too many tries. Wait a little and try again.'), { status: 429, code: 'wait', retryAfter: PAUSE_MS / 1000 });
  }
  // The desk key stays, only its lock changes: in the cloud copy first, then here. Until both have it, coming holds it here, since the computer may go off in between. Each is read back and opened with the new password before the old lock counts as gone.
  // A locked cloud copy does not have it, so there it changes on this computer alone.
  async newPassphrase(id, store, passphrase) {
    checkPassphrase(passphrase); if (store.cloud.standsStill) throw new Error(STILL);
    const entry = this.find(id), before = { kdf: entry.kdf, sealedKey: entry.sealedKey }, cloud = store.cloud.enabled && !store.cloud.lock ? store.cloud : null, lock = sealKey(store.key, passphrase);
    const check = found => { if (!found || !openKey(found, passphrase).equals(store.key)) throw new Error('Read back, the lock does not open the desk.'); };
    const put = next => { Object.assign(entry, next); store.auth = { ...store.auth, ...next }; for (const old of ['coming', 'tries', 'waitUntil']) delete entry[old]; this.save(); };
    // Stamped newer than the lock that was tried, so a cloud copy that took the new one after all gets the old one back with the next connection.
    const undo = () => { try { put({ kdf: { ...before.kdf, at: lock.kdf.at + 1 }, sealedKey: before.sealedKey }); } catch (error) { console.error(`The old lock could not be written again: ${error.message}`); } };
    lock.kdf.at = Date.now();
    if (cloud) {
      const earlier = entry.coming; let sent = false, trouble = CLOUD;
      try { lock.kdf.at = Math.max(lock.kdf.at, ((await cloud.lockThere())?.kdf.at || 0) + 1); trouble = HERE; entry.coming = lock; this.save(); trouble = CLOUD; sent = true; await cloud.keepLock({ ...store.auth, ...lock }); check(await cloud.lockThere()); }
      catch (error) { entry.coming = earlier; if (sent) undo(); throw new Error(trouble === CLOUD && String(error?.message).includes(UPDATE_FIRST) ? STILL : trouble); }
    }
    try { put(lock); check(JSON.parse(readFileSync(this.file, 'utf8')).workspaces.find(item => item.id === id)); }
    catch { undo(); if (cloud) await cloud.keepLock().catch(() => {}); throw new Error(HERE); }
  }
  know(id, { name, way } = {}) {
    const entry = this.workspaces.find(item => item.id === id); if (!entry) return;
    const next = { name: String(name || entry.name || '').slice(0, 100), way: String(way || entry.way || '') };
    if (next.name === (entry.name || '') && next.way === (entry.way || '')) return;
    Object.assign(entry, next); this.save();
  }
  touch(id) { const entry = this.find(id); entry.lastUsedAt = now(); this.save(); return entry; }
  get canRemember() { return (this.platform === 'win32' && Boolean(this.dpapi)) || this.platform === 'darwin'; }
  get canLock() { return Boolean(this.dpapi) || this.platform === 'darwin'; }
  async lock(name, data) {
    if (this.dpapi) return (await this.dpapi.seal(data)).toString('base64');
    await this.keychain.set(name, data); return 'keychain';
  }
  unlock(name, locked) { return locked === 'keychain' ? this.keychain.get(name) : this.dpapi ? this.dpapi.unseal(Buffer.from(locked, 'base64')) : Promise.reject(new Error('Nothing here can open it.')); }
  async trustOf(email) { const locked = this.trusted[email]; return locked ? String(await this.unlock(`trust:${email}`, locked).catch(() => '')) : ''; }
  async trust(email, key) { if (!this.canLock) return; this.trusted[email] = await this.lock(`trust:${email}`, Buffer.from(key)); this.save(); }
  // The 3 days of someone who lost everything belong to this device. Where nothing can lock the key, the file only this user can read holds it.
  async keepWaiting(value) {
    if (!value) { if (this.waiting) { if (this.waiting.locked === 'keychain') void this.keychain.remove('waiting').catch(() => {}); this.waiting = null; this.save(); } return; }
    const data = Buffer.from(JSON.stringify(value));
    this.waiting = this.canLock ? { locked: await this.lock('waiting', data) } : { open: data.toString('base64') }; this.save();
  }
  async waitingSignIn() {
    if (!this.waiting) return null;
    try { return JSON.parse(String(this.waiting.open ? Buffer.from(this.waiting.open, 'base64') : await this.unlock('waiting', this.waiting.locked))); } catch { return null; }
  }
  async remember(id, vaultKey) {
    const entry = this.find(id);
    if (!this.canRemember) throw new Error(this.platform === 'win32' ? 'Staying signed in needs the installed Rex Desk app.' : 'Staying signed in is available on Windows and macOS.');
    entry.remembered = await this.lock(id, vaultKey);
    this.save();
  }
  forget(id) {
    const entry = this.workspaces.find(item => item.id === id);
    if (!entry?.remembered) return;
    if (entry.remembered === 'keychain') void this.keychain.remove(id).catch(() => {});
    delete entry.remembered; this.save();
  }
  async rememberedSession() {
    const entry = this.workspaces.filter(item => item.remembered).sort((left, right) => String(right.lastUsedAt || '').localeCompare(String(left.lastUsedAt || '')))[0];
    if (!entry) return null;
    if (entry.remembered !== 'keychain' && !this.dpapi) return null;
    const refused = error => entry.remembered === 'keychain' ? error?.missing === true : error?.refused === true;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return { entry, vaultKey: await this.unlock(entry.id, entry.remembered) }; }
      catch (error) { if (refused(error)) { this.forget(entry.id); return null; } }
    }
    return null;
  }
}
