import path from 'node:path';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { randomBytes, randomUUID, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';
import { now } from './store.js';
import { createKeychain } from './keychain.js';
import { createDpapi } from './native.js';

const kdfDefaults = { name: 'scrypt', N: 32768, r: 8, p: 1 };
const deriveKey = (passphrase, kdf) => scryptSync(String(passphrase).normalize('NFKC'), Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 64 * 1024 * 1024 });

export function sealKey(vaultKey, passphrase) {
  const kdf = { ...kdfDefaults, salt: randomBytes(16).toString('base64') }, nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(passphrase, kdf), nonce);
  const sealed = Buffer.concat([cipher.update(vaultKey), cipher.final()]);
  return { kdf, sealedKey: Buffer.concat([nonce, cipher.getAuthTag(), sealed]).toString('base64') };
}

export function openKey({ kdf, sealedKey }, passphrase) {
  const data = Buffer.from(sealedKey, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(passphrase, kdf), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  try { return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]); }
  catch { throw new Error('The email or password is wrong.'); }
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
  }
  legacy() {
    if (!existsSync(path.join(this.root, 'desk.sqlite'))) return [];
    const idFile = path.join(this.root, 'workspace.id');
    return [{ id: existsSync(idFile) ? readFileSync(idFile, 'utf8').trim() : randomUUID(), email: '', dir: '.', createdAt: now() }];
  }
  save() {
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, JSON.stringify({ superadmins: this.superadmins, workspaces: this.workspaces }, null, 2), { mode: 0o600 });
    renameSync(temporary, this.file);
  }
  role(email) { return this.superadmins.includes(String(email || '').toLowerCase()) ? 'superadmin' : 'member'; }
  summary() {
    return this.workspaces.map(({ id, email, kdf, createdAt, lastUsedAt, remembered }) => ({ id, email, claimed: Boolean(kdf), role: this.role(email), staySignedIn: Boolean(remembered), createdAt, lastUsedAt }))
      .sort((left, right) => String(right.lastUsedAt || '').localeCompare(String(left.lastUsedAt || '')));
  }
  find(id) { const entry = this.workspaces.find(item => item.id === id); if (!entry) throw new Error('Account not found.'); return entry; }
  byEmail(email) { return this.workspaces.find(item => item.email === email); }
  directory(entry) { return path.resolve(this.root, entry.dir); }
  claimAdmin(email) { if (!this.superadmins.length) { this.superadmins.push(email); this.save(); } }
  create(email, passphrase, { id = randomUUID(), sealed } = {}) {
    const address = cleanEmail(email);
    if (this.byEmail(address)) throw new Error('An account with that email already exists on this computer. Sign in instead.');
    if (!sealed) checkPassphrase(passphrase);
    const vaultKey = sealed ? openKey(sealed, passphrase) : randomBytes(32);
    const entry = { id, email: address, dir: path.join('workspaces', id), createdAt: now(), ...(sealed || sealKey(vaultKey, passphrase)) };
    const directory = this.directory(entry);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(directory, 'workspace.id'), id, { mode: 0o600 });
    this.workspaces.push(entry); this.claimAdmin(address); this.save();
    return { entry, vaultKey };
  }
  async signIn(email, passphrase, { claimId } = {}) {
    const address = cleanEmail(email);
    const entry = this.byEmail(address);
    if (entry) return { entry, vaultKey: openKey(entry, passphrase) };
    const legacy = claimId && this.workspaces.find(item => item.id === claimId && !item.kdf);
    if (!legacy) throw new Error('There is no account for that email on this computer yet. If you used Rex Desk before (before a reinstall, or on another computer), open it with Restore from backup.');
    checkPassphrase(passphrase);
    const keyFile = path.join(this.directory(legacy), 'vault.key');
    if (!existsSync(keyFile)) throw new Error('This desk has lost its key file. Bring it back from your cloud backup instead.');
    const vaultKey = readFileSync(keyFile);
    Object.assign(legacy, { email: address }, sealKey(vaultKey, passphrase)); this.claimAdmin(address); this.save(); unlinkSync(keyFile);
    return { entry: legacy, vaultKey };
  }
  touch(id) { const entry = this.find(id); entry.lastUsedAt = now(); this.save(); return entry; }
  get canRemember() { return (this.platform === 'win32' && Boolean(this.dpapi)) || this.platform === 'darwin'; }
  async remember(id, vaultKey) {
    const entry = this.find(id);
    if (!this.canRemember) throw new Error(this.platform === 'win32' ? 'Staying signed in needs the installed Rex Desk app.' : 'Staying signed in is available on Windows and macOS.');
    if (this.platform === 'darwin') { await this.keychain.set(id, vaultKey); entry.remembered = 'keychain'; }
    else entry.remembered = (await this.dpapi.seal(vaultKey)).toString('base64');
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
    // A checkout has no program: keep the choice for the installed app.
    if (entry.remembered !== 'keychain' && !this.dpapi) return null;
    // Only an OS refusal forgets the key; a slow program start or a locked Keychain is retried.
    const refused = error => entry.remembered === 'keychain' ? error?.missing === true : error?.refused === true;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return { entry, vaultKey: entry.remembered === 'keychain' ? await this.keychain.get(entry.id) : await this.dpapi.unseal(Buffer.from(entry.remembered, 'base64')) }; }
      catch (error) { if (refused(error)) { this.forget(entry.id); return null; } }
    }
    return null;
  }
}
