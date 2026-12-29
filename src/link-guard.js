import { lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { git } from './processes.js';

// git worktree remove and npm ci follow a node_modules link and delete the files behind it, so outside links go first.

const real = file => { try { return realpathSync.native(file); } catch { try { return realpathSync(file); } catch { return path.resolve(file); } } };
const inside = (child, parent) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)); };
const isLink = file => { try { return lstatSync(file).isSymbolicLink(); } catch { return false; } };

// Asks for each folder's entries and for each entry whether it is a link, so the same search reads at once or in the background.
function* search(folder, depth) {
  const root = real(folder), found = [], open = [{ directory: root, level: 0, inModules: false }];
  while (open.length) {
    const { directory, level, inModules } = open.shift();
    for (const entry of yield { list: directory }) {
      const item = path.join(directory, entry.name), scope = inModules && entry.name.startsWith('@');
      if (entry.isSymbolicLink() || (yield { link: item })) {
        const target = real(item);
        if (!inside(target, root)) found.push({ path: item, target });
      } else if (entry.isDirectory() && entry.name !== '.git' && level < depth && (!inModules || scope)) {
        open.push({ directory: item, level: level + 1, inModules: scope || entry.name === 'node_modules' });
      }
    }
  }
  return found;
}
export function outsideLinks(folder, { depth = 8 } = {}) {
  const steps = search(folder, depth), entries = directory => { try { return readdirSync(directory, { withFileTypes: true }); } catch { return []; } };
  let step = steps.next();
  while (!step.done) step = steps.next(step.value.list ? entries(step.value.list) : isLink(step.value.link));
  return step.value;
}
/** The same, while the desk goes on answering: a slow disk takes seconds for a whole project. */
export async function findOutsideLinks(folder, { depth = 8 } = {}) {
  const steps = search(folder, depth);
  let step = steps.next();
  while (!step.done) {
    const { list, link } = step.value;
    step = steps.next(list ? await readdir(list, { withFileTypes: true }).catch(() => []) : await lstat(link).then(stat => stat.isSymbolicLink(), () => false));
  }
  return step.value;
}

export function dropLink(file) {
  if (!isLink(file)) return false;
  try { rmdirSync(file); } catch { unlinkSync(file); }
  if (isLink(file)) throw new Error(`Could not remove the link ${file}.`);
  return true;
}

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

export function prepareForInstall(folder) {
  const removed = [];
  for (const link of outsideLinks(folder)) if (path.basename(link.path).toLowerCase() === 'node_modules') { dropLink(link.path); removed.push(link); }
  return removed;
}
