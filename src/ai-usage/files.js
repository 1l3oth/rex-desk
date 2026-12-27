import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

const DAY_MS = 86400000;

// The log of the chat whose helper wrote this one.
const chatOf = file => file.replace(/[\\/]subagents[\\/].*$/, '.jsonl');

// Every log below these folders, each once: accounts often share one folder through a link. Those of the last day come first, and of
// one day the small ones: a chat of months can have a log of more than a gigabyte. Helpers come right after their chat, which knows the account.
export async function logFiles(roots, now = Date.now()) {
  const seen = new Set(), files = [];
  const once = async folder => { const real = await realpath(folder); const key = process.platform === 'win32' ? real.toLowerCase() : real; return seen.has(key) ? '' : (seen.add(key), real); };
  const walk = async (folder, root, name) => {
    let here, entries; try { here = await once(folder); entries = here && await readdir(here, { withFileTypes: true }); } catch { return; }
    if (!here) return;
    for (const entry of entries) {
      const full = path.join(here, entry.name), top = name || entry.name;
      if (entry.name.endsWith('.jsonl')) { try { const { size, mtimeMs } = await stat(full); files.push({ path: full, size, at: mtimeMs, folder: top, log: root.log, ai: root.ai, pay: root.pay || '' }); } catch { /* gone or moved meanwhile */ } }
      else if (entry.isDirectory() || entry.isSymbolicLink()) await walk(full, root, top);
    }
  };
  for (const root of roots) await walk(root.path, root, '');
  const chats = new Map(files.map(file => [file.path, file])), age = file => Math.max(0, Math.floor((now - file.at) / DAY_MS));
  for (const file of files) { const chat = chats.get(chatOf(file.path)) || file; file.helper = chat !== file || chatOf(file.path) !== file.path; file.order = [age(chat), chat.size, chat.path, file.helper ? 1 : 0]; }
  const compare = (left, right) => { for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1; return 0; };
  return files.sort((left, right) => compare(left.order, right.order));
}
