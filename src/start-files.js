import { readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Only a fixed value: the same line twice then means the same as once. PATH="$PATH:..." does not.
const PLAIN = /^(?:export )?[A-Za-z_]\w*=(?:'[^']*'|"[^"$`\\]*"|[\w./:@%+,=-]*)\r?$/;

export function onceEach(text) {
  const lines = text.split('\n'), full = lines.filter(line => line.trim());
  if (new Set(full).size === full.length || !full.every(line => PLAIN.test(line))) return text;
  return lines.filter((line, at) => !line.trim() || lines.lastIndexOf(line) === at).join('\n');
}

// Claude Code puts these files in front of every Bash command, and a start step of a skill adds its line again at each start.
// Rex Desk starts it for every turn: after some 120 turns Windows refuses the command as too long.
export function thinStartFiles(sessionId, profile = '', { home = os.homedir() } = {}) {
  if (!sessionId) return;
  const folder = path.join(profile || path.join(home, '.claude'), 'session-env', sessionId);
  let files = []; try { files = readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isFile() && entry.name.endsWith('.sh')); } catch { return; }
  for (const { name } of files) {
    const file = path.join(folder, name), beside = `${file}.${process.pid}.new`;
    try {
      const bytes = readFileSync(file), text = bytes.toString('utf8'), thin = onceEach(text);
      if (thin === text || !Buffer.from(text).equals(bytes)) continue;
      writeFileSync(beside, thin); renameSync(beside, file);
    } catch { rmSync(beside, { force: true }); }
  }
}
