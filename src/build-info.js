import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Only the release workflow writes build-info.json. It hides features meant for official builds; it proves nothing,
// so nothing that needs trust may rest on it.
export function officialBuild(root = appRoot) {
  try { return JSON.parse(readFileSync(path.join(root, 'build-info.json'), 'utf8'))?.official === true; } catch { return false; }
}
