import { lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { git } from './processes.js';

// git worktree remove and npm ci follow a node_modules link and delete the files behind it, so outside links go first.

const real = file => { try { return realpathSync.native(file); } catch { try { return realpathSync(file); } catch { return path.resolve(file); } } };
const inside = (child, parent) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)); };
const isLink = file => { try { return lstatSync(file).isSymbolicLink(); } catch { return false; } };

// Links whose target is outside the folder; .git is skipped and a real node_modules is checked one level deep.
export function outsideLinks(folder, { depth = 8 } = {}) {
  const root = real(folder), found = [];
  const walk = (directory, level, inModules) => {
    let entries; try { entries = readdirSync(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const item = path.join(directory, entry.name);
      if (entry.isSymbolicLink() || isLink(item)) {
        let target = ''; try { target = real(item); } catch { /* dangling */ }
        if (!target || !inside(target, root)) found.push({ path: item, target });
        continue;
      }
      if (!entry.isDirectory() || entry.name === '.git' || level >= depth) continue;
      if (inModules && !entry.name.startsWith('@')) continue;
      walk(item, level + 1, entry.name === 'node_modules' || (inModules && entry.name.startsWith('@')));
    }
  };
  walk(root, 0, false);
  return found;
}

// rmdir for a junction or folder symlink (never deletes the target), unlink for a file link.
export function dropLink(file) {
  if (!isLink(file)) return false;
  try { rmdirSync(file); } catch { unlinkSync(file); }
  if (isLink(file)) throw new Error(`Could not remove the link ${file}.`);
  return true;
}

// Throws if an outside link is still there, so nothing deletes through it.
export function unlinkOutside(folder) {
  const links = outsideLinks(folder);
  for (const link of links) dropLink(link.path);
  const left = outsideLinks(folder);
  if (left.length) throw new Error(`${left[0].path} still links to ${left[0].target || 'a folder outside'}; not touching ${folder}.`);
  return links;
}

export async function safeRemoveWorktree(repository, folder, { force = false } = {}) {
  unlinkOutside(folder);
  await git(repository, ['worktree', 'remove', ...(force ? ['--force'] : []), folder]);
}

// A node_modules that is a link is removed (never emptied), so the install makes a real folder.
export function prepareForInstall(folder) {
  const removed = [];
  for (const link of outsideLinks(folder)) if (path.basename(link.path).toLowerCase() === 'node_modules') { dropLink(link.path); removed.push(link); }
  return removed;
}
