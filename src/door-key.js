import { createHmac, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nativeProgram, runNative } from './native.js';

// In the person's own profile, wherever the desk is. The desktop app looks in the same place: folder() in desktop/src-tauri/src/door.rs.
export function doorFolder(env = process.env, platform = process.platform, home = os.homedir()) {
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Rex Desk Door');
  if (platform === 'darwin') return path.join(env.HOME || home, 'Library', 'Application Support', 'Rex Desk Door');
  return env.XDG_RUNTIME_DIR ? path.join(env.XDG_RUNTIME_DIR, 'rex-desk-door') : path.join(env.HOME || home, '.local', 'state', 'rex-desk-door');
}

const said = (key, what) => createHmac('sha256', key).update(`rexdesk door 1|${what}`).digest('base64url');
export const proofOf = (key, nonce, port, pid) => said(key, `prove|${Buffer.from(nonce).toString('base64url')}|${port}|${pid}`);

const mine = found => found.uid === process.getuid();
function writeOwn(file, key) {
  const folder = path.dirname(file);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const here = lstatSync(folder);
  if (!here.isDirectory() || !mine(here)) throw new Error(`${folder} is not a folder of this person`);
  if (here.mode & 0o077) chmodSync(folder, 0o700);
  if (lstatSync(folder).mode & 0o077) throw new Error(`others can open ${folder}`);
  // A new file under a new name, then moved over: what somebody put there before is never written into.
  const fresh = `${file}.${randomBytes(6).toString('hex')}`;
  try {
    const handle = openSync(fresh, 'wx', 0o600);
    try { writeSync(handle, key); } finally { closeSync(handle); }
    renameSync(fresh, file);
  } catch (error) { rmSync(fresh, { force: true }); throw error; }
  const kept = lstatSync(file);
  if (!kept.isFile() || !mine(kept) || kept.mode & 0o077) { rmSync(file, { force: true }); throw new Error(`others can read ${file}`); }
}

const viaProgram = program => program && (async (file, key) => { await runNative(program, ['--rex-door-key', file], Buffer.from(key)); });

// Made once the server listens, new at every start. The app reads the file; the page gets `page`, which proves nothing about the server.
export async function makeDoorKey({ folder = doorFolder(), port, platform = process.platform, write = platform === 'win32' ? viaProgram(nativeProgram()) : writeOwn, log = console.error }) {
  const none = why => ({ why, page: '', app: '', prove: () => null, close() {} });
  // On Windows only the desktop program can say who may read a file.
  if (!write) return none('no_app');
  const file = path.join(folder, `terminal-${port}.key`);
  let key = randomBytes(32).toString('base64url');
  try { await write(file, key); } catch (error) {
    // An older key left here would make the app wait for a proof that no server can give.
    rmSync(file, { force: true });
    log(`No terminal: the key could not be kept for this person alone (${error.message}).`);
    return none('rights');
  }
  return {
    why: '', page: said(key, 'page'), app: said(key, 'app'),
    prove(nonce) { return key ? { pid: process.pid, proof: proofOf(key, nonce, port, process.pid) } : null; },
    close() {
      const last = key; key = this.page = this.app = '';
      try { if (last && readFileSync(file, 'utf8').trim() === last) rmSync(file); } catch { /* gone, or a newer server's */ }
    },
  };
}
