// Removes a folder a little at a time, so the disk stays free for the desk. A link goes as a link: what stands behind it is never opened.
import { chmod, lstat, readdir, rmdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { dropLink } from './link-guard.js';

const AT_ONCE = 20, REST_MS = 15, TRIES = 4, WAIT_MS = 250;
const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const gone = error => error.code === 'ENOENT';

// Windows holds a file for a moment while a virus scan or a program that just ended still has it.
async function stubborn(remove, file) {
  for (let tries = 1; ; tries++) {
    try { await remove(file); return; } catch (error) {
      if (gone(error)) return;
      if (tries >= TRIES) throw error;
      if (error.code === 'EPERM') await chmod(file, 0o666).catch(() => { /* the next try says what is wrong */ });
      await sleep(WAIT_MS);
    }
  }
}

/** Removes `folder` and all in it, except the names in `keep` at its top (then the folder stays too). Ends early, with false, once `stop()` says so. */
export async function removeSlowly(folder, { keep = [], stop = () => false } = {}) {
  let count = 0;
  const empty = async (directory, stays) => {
    const names = await readdir(directory).catch(error => { if (gone(error)) return []; throw error; });
    for (const name of names) {
      if (stays.includes(name)) continue;
      if (stop()) return false;
      if (++count % AT_ONCE === 0) await sleep(REST_MS);
      const item = path.join(directory, name), stat = await lstat(item).catch(error => { if (gone(error)) return null; throw error; });
      if (!stat) continue;
      if (stat.isSymbolicLink()) dropLink(item);
      else if (!stat.isDirectory()) await stubborn(unlink, item);
      else if (!await empty(item, [])) return false;
      else await stubborn(rmdir, item);
    }
    return true;
  };
  const top = await lstat(folder).catch(error => { if (gone(error)) return null; throw error; });
  if (!top) return true;
  if (top.isSymbolicLink()) { dropLink(folder); return true; }
  if (!await empty(folder, keep)) return false;
  if (!keep.length) await stubborn(rmdir, folder);
  return true;
}
