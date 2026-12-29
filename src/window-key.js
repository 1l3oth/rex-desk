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

const keyIn = file => { try { const key = readFileSync(file, 'utf8').trim(); return key.length < 32 ? '' : key; } catch { return ''; } };
const save = (file, key) => { mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); writeFileSync(file, key, { mode: 0o600 }); };

// The key a window of this computer needs for "stay signed in". The installed app keeps it in its own folder, wherever the desk is,
// and leaves none beside the desk. Without the app (a checkout) it stays with the desk.
export function windowKeyOf(dataRoot, { own = process.env.REX_DESK_EXE ? ownFolder() : dataRoot } = {}) {
  const file = path.join(own, 'window.key'), beside = path.join(dataRoot, 'window.key');
  // Asked again after a key was written, and by real path: a desk reached through a link or in other letters can be this very folder.
  const another = () => real(beside) !== '' && real(beside) !== real(file), left = another() ? keyIn(beside) : '';
  let key = keyIn(file);
  // A desk that moved out of the own folder took a copy of the key with it, so the key is made new.
  if (!key || key === left) {
    const next = randomBytes(32).toString('base64url');
    try { save(file, next); key = next; } catch (error) {
      console.error(`Could not write the window key: ${error.message}`);
      // The desktop app looks beside the desk too, so a window stays signed in until the own folder can be written.
      key = left || next;
      if (!left) { try { save(beside, key); } catch { /* this start's key only: windows sign in again after the next one */ } }
      return key;
    }
  }
  if (process.platform !== 'win32') { try { chmodSync(file, 0o600); } catch { /* another's file */ } }
  if (another()) { try { rmSync(beside); } catch (error) { console.error(`Could not remove the older window key: ${error.message}`); } }
  return key;
}
