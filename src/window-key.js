import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

// Rex Desk's own folder in the person's profile. The desktop app looks in the same place: data_home in desktop/src-tauri/src/main.rs.
export function ownFolder(env = process.env, platform = process.platform, home = os.homedir()) {
  const base = platform === 'win32' ? env.APPDATA || path.join(home, 'AppData', 'Roaming')
    : platform === 'darwin' ? path.join(env.HOME || home, 'Library', 'Application Support')
      : env.XDG_DATA_HOME || path.join(env.HOME || home, '.local', 'share');
  return path.join(base, 'Rex Desk');
}

const real = file => { try { return realpathSync.native(file); } catch { return ''; } };

// The key a window of this computer needs for "stay signed in". The installed app keeps it in its own folder, wherever the desk is,
// and leaves none beside the desk. Without the app (a checkout) it stays with the desk.
export function windowKeyOf(dataRoot, { own = process.env.REX_DESK_EXE ? ownFolder() : dataRoot } = {}) {
  const file = path.join(own, 'window.key'), beside = path.join(dataRoot, 'window.key');
  let key = '';
  try { key = readFileSync(file, 'utf8').trim(); } catch { /* made below */ }
  if (key.length < 32) {
    key = randomBytes(32).toString('base64url');
    try { mkdirSync(own, { recursive: true, mode: 0o700 }); writeFileSync(file, key, { mode: 0o600 }); } catch (error) { console.error(`Could not write the window key: ${error.message}`); }
  }
  if (process.platform !== 'win32') { try { chmodSync(file, 0o600); } catch { /* another's file, or not written */ } }
  // Compared by real path: a desk reached through a link or in other letters can be this very folder.
  if (real(beside) && real(beside) !== real(file)) { try { rmSync(beside); } catch (error) { console.error(`Could not remove the older window key: ${error.message}`); } }
  return key;
}
