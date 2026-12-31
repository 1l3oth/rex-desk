// The files of some folders, looked through beside the other work: every step waits, so nothing else stands still.
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const FILE_LIMIT = 25 * 1024 * 1024, AT_ONCE = 8;
// A folder that did not change is not read again. A file written over in its place does not change its folder, so all are read again now and then.
const REST = 60000, AGAIN = 10 * 60000;
const SKIP = new Set(['node_modules', '.git', '.cache', 'cache', 'worktrees', 'tmp', 'temp', '__pycache__', '.venv', 'venv', 'dist', 'build']);
// What a browser keeps for itself: its whole profile folder, and the folders in it when only a part is left.
const BROWSER = new Set(['leveldb', 'local storage', 'session storage', 'service worker', 'shared_proto_db', 'crashpad', 'code cache', 'gpucache']);
const BESIDE = ['Local Storage', 'Session Storage', 'History', 'Favicons', 'Top Sites'];
const isProfile = names => names.has('Local State') || (names.has('Preferences') && BESIDE.some(name => names.has(name)));
const PASSING = /\.(tmp|lock)$/i;

async function statsOf(files) {
  const all = [];
  for (let from = 0; from < files.length; from += AT_ONCE) all.push(...await Promise.all(files.slice(from, from + AT_ONCE).map(file => stat(file).catch(() => null))));
  return all;
}

export class FileWalk {
  constructor() { this.folders = new Map(); this.readAt = 0; }
  // roots: { prefix, directory, only }. enter(key): may this folder go in? Gives { key, file, stamp, at }; at: when the file came here or was last changed.
  async look(roots, { enter = () => true, stop = () => false } = {}) {
    const now = Date.now(), fresh = now < this.readAt || now - this.readAt >= AGAIN, known = fresh ? new Map() : this.folders, seen = new Map(), found = [];
    for (const root of roots) {
      const left = [''];
      while (left.length) {
        const inside = left.pop(), directory = path.join(root.directory, inside), folder = await this.folder(directory, known.get(directory), root.only, now);
        if (stop()) throw new Error('The cloud copy was closed.');
        if (!folder) continue;
        seen.set(directory, folder);
        for (const name of folder.folders) if (enter(`${root.prefix}${inside}${name}/`)) left.push(`${inside}${name}/`);
        for (const { name, stamp, at } of folder.files) found.push({ key: `${root.prefix}${inside}${name}`, file: path.join(directory, name), stamp, at });
      }
    }
    this.folders = seen; if (fresh) this.readAt = now;
    return found;
  }
  // Null when the folder cannot be read.
  async folder(directory, known, only, now) {
    try {
      const { mtimeMs: changed } = await stat(directory); if (known?.rests && known.changed === changed) return known;
      const entries = await readdir(directory, { withFileTypes: true });
      if (isProfile(new Set(entries.map(entry => entry.name)))) return { changed, rests: changed < now - REST, folders: [], files: [] };
      const folders = entries.filter(entry => entry.isDirectory()).map(entry => entry.name).filter(name => !SKIP.has(name.toLowerCase()) && !BROWSER.has(name.toLowerCase()));
      const names = entries.filter(entry => entry.isFile() && !PASSING.test(entry.name) && (!only || only.test(entry.name))).map(entry => entry.name);
      const stats = await statsOf(names.map(name => path.join(directory, name))), files = []; let newest = changed;
      for (const [index, info] of stats.entries()) {
        // Gone or still being written when it was looked at: this folder is read again the next time.
        newest = info ? Math.max(newest, info.mtimeMs) : Infinity; if (!info || info.size > FILE_LIMIT) continue;
        files.push({ name: names[index], stamp: `${info.size}:${Math.floor(info.mtimeMs)}`, at: Math.max(info.mtimeMs, info.birthtimeMs) });
      }
      return { changed, rests: newest < now - REST, folders, files };
    } catch { return null; }
  }
}
