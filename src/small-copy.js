import { closeSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverProfiles } from './agents.js';

// Claude Code reads the whole record of a talk at every start: over a gigabyte in an old chat, 20 seconds and more.
// Resumed as a fork it writes a new record with only what is still in use, and the AI gets the same words.
export const COPY_OVER = 40 * 2 ** 20, COPY_GROWN = 4, COPY_AGAIN_MS = 60 * 60000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Many pictures alone can be over the limit: without the growth such a talk would be copied at every turn.
export const grown = (size, afterLast = 0) => size > COPY_OVER && size > COPY_GROWN * afterLast;

// Which chats may start as a copy at all. A copy that failed is not tried again at once.
export function mayCopy(run, at = Date.now()) {
  return (run?.provider || 'claude') === 'claude' && UUID.test(String(run?.sessionId || '')) && !run.locked && !run.sealed && !run.external && !run.inApp?.on && !run.compactTurn && !run.copy
    && !(at - Date.parse(run.copyTriedAt || 0) < COPY_AGAIN_MS);
}

// The record of a talk that was written last, in any account of this computer.
export function talkFile(sessionId, { roots = { home: os.homedir(), appData: process.env.APPDATA || '' }, profiles } = {}) {
  if (!UUID.test(String(sessionId || ''))) return null;
  let found = null;
  for (const item of profiles || discoverProfiles('claude', { roots })) {
    const projects = path.join(item.profile || path.join(roots.home, '.claude'), 'projects');
    let folders = []; try { folders = readdirSync(projects, { withFileTypes: true }); } catch { continue; }
    for (const folder of folders) {
      if (!folder.isDirectory()) continue;
      const file = path.join(projects, folder.name, `${sessionId}.jsonl`), at = statSync(file, { throwIfNoEntry: false });
      if (at && (!found || at.mtimeMs > found.mtimeMs)) found = { file, size: at.size, mtimeMs: at.mtimeMs };
    }
  }
  return found;
}

const answerIn = line => {
  if (!line.includes('"assistant"')) return '';
  try { const row = JSON.parse(line); return row.type === 'assistant' && !row.isSidechain && row.message?.model !== '<synthetic>' && row.message?.id || ''; } catch { return ''; }
};
// The id of the last answer in a record, read from its end: the front can be a gigabyte.
export function lastAnswer(file, { part = 4 * 2 ** 20, most = 64 * 2 ** 20 } = {}) {
  let fd; try { fd = openSync(file, 'r'); } catch { return ''; }
  try {
    let end = fstatSync(fd).size, rest = Buffer.alloc(0); const stop = Math.max(0, end - most);
    while (end > stop) {
      const from = Math.max(stop, end - part), chunk = Buffer.alloc(end - from), read = readSync(fd, chunk, 0, chunk.length, from);
      const whole = Buffer.concat([chunk.subarray(0, read), rest]), cut = from > 0 ? whole.indexOf(10) : -1;
      end = from;
      if (from > 0 && cut < 0) { rest = whole; continue; }
      const lines = whole.subarray(cut + 1).toString('utf8').split('\n');
      for (let at = lines.length - 1; at >= 0; at--) { const id = answerIn(lines[at]); if (id) return id; }
      rest = whole.subarray(0, cut + 1);
    }
    return '';
  } catch { return ''; } finally { closeSync(fd); }
}
// A crash can leave a copy half written. The last answer of the old record is in a whole one; not sure counts as not whole.
export function wholeCopy(oldFile, newFile) {
  const id = lastAnswer(oldFile); if (!id) return false;
  try { return readFileSync(newFile).includes(id); } catch { return false; }
}
