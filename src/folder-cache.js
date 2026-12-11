import { statSync } from 'node:fs';

// Reading every skill folder costs thousands of file reads (one computer has 735 skills). Done again for each agent start and each
// Tools panel, on a disk busy right after an update, it froze the server for minutes. A folder's reading is kept until an entry
// is added or removed there (the folder's own time changes) or a few minutes pass, so an edited description still shows soon.
const cache = new Map();
const stamp = folder => { try { return statSync(folder).mtimeMs; } catch { return -1; } };
export function cachedRead(key, folder, read, { ttl = 5 * 60000, now = Date.now() } = {}) {
  const mtime = stamp(folder), hit = cache.get(key);
  if (hit && hit.mtime === mtime && now - hit.at < ttl) return hit.value;
  const value = read(); cache.set(key, { mtime, at: now, value }); return value;
}
export const forgetReads = () => cache.clear();
