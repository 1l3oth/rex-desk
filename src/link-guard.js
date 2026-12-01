import { lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { git } from './processes.js';

// A worktree can hold a link (a Windows junction or a symlink) to a folder somewhere else, most often node_modules linked to
// the main checkout's shared packages. Two things then delete what the link points to, not the link:
// - git worktree remove (with --force even more so) walks into the link and deletes the files behind it;
// - npm ci (and npm install) first empty node_modules, through the link, then install into the shared folder.
// Both emptied D:\dev\products\rex-desk\node_modules on 12-01. Everything Rex Desk does to a worktree goes through here: links
// that leave the worktree are removed first (the link only, never what it points to), and removal is refused if one is left.

const real = file => { try { return realpathSync.native(file); } catch { try { return realpathSync(file); } catch { return path.resolve(file); } } };
const inside = (child, parent) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)); };
const isLink = file => { try { return lstatSync(file).isSymbolicLink(); } catch { return false; } };

// Links in the folder whose target is outside it. The folder is walked without following any link; .git is skipped, and a
// real node_modules is looked into one level deep (and its @scope folders), which is where package links live.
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

// Removes the link itself: a junction or a folder symlink with rmdir (it never deletes what it points to), a file link with unlink.
export function dropLink(file) {
  if (!isLink(file)) return false;
  try { rmdirSync(file); } catch { unlinkSync(file); }
  if (isLink(file)) throw new Error(`Could not remove the link ${file}.`);
  return true;
}

// Takes every outside link out of the folder; returns what went. Throws when one is still there, so nothing deletes through it.
export function unlinkOutside(folder) {
  const links = outsideLinks(folder);
  for (const link of links) dropLink(link.path);
  const left = outsideLinks(folder);
  if (left.length) throw new Error(`${left[0].path} still links to ${left[0].target || 'a folder outside'}; not touching ${folder}.`);
  return links;
}

// The one safe way to remove a worktree: its outside links go first, then git removes it. force is passed on only after that.
export async function safeRemoveWorktree(repository, folder, { force = false } = {}) {
  unlinkOutside(folder);
  await git(repository, ['worktree', 'remove', ...(force ? ['--force'] : []), folder]);
}

// Before a setup command (npm ci, pnpm install) runs in a worktree: a node_modules that is a link is replaced by nothing (the
// link is removed, never emptied), so the install makes the worktree a real folder of its own. Returns the links it removed.
export function prepareForInstall(folder) {
  const removed = [];
  for (const link of outsideLinks(folder)) if (path.basename(link.path).toLowerCase() === 'node_modules') { dropLink(link.path); removed.push(link); }
  return removed;
}
