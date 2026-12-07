import path from 'node:path';
import { realpathSync } from 'node:fs';
import { freeBytes } from './disk.js';

// Compared by real names: git gives long Windows paths where a temp folder can be short (RUNNER~1).
const real = folder => { try { return realpathSync.native(folder); } catch { return folder; } };
const same = (a, b) => { const left = real(a), right = real(b); return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right; };
export function workFolder(project, dataDirectory, repositories = []) {
  const chosen = project && repositories.find(item => item?.workFolder && item.path && same(path.resolve(item.path), path.resolve(project)));
  if (chosen) return path.resolve(chosen.workFolder);
  if (project) { const resolved = path.resolve(project); return path.join(path.dirname(resolved), `${path.basename(resolved)}-work`); }
  return path.join(path.resolve(dataDirectory), 'work');
}
// The shared runtime copy goes on the drive with the most free space.
export function runtimeFolder(dataDirectory, projects = [], { free = freeBytes, repositories = [] } = {}) {
  const root = folder => path.parse(path.resolve(folder)).root.toLowerCase();
  let best = { folder: path.join(path.resolve(dataDirectory), 'runtime'), left: free(dataDirectory) }, seen = new Set([root(dataDirectory)]);
  for (const project of projects.filter(Boolean)) {
    if (seen.has(root(project))) continue; seen.add(root(project));
    const left = free(project);
    if (Number.isFinite(left) && left > (Number.isFinite(best.left) ? best.left : -1)) best = { folder: path.join(workFolder(project, dataDirectory, repositories), 'runtime'), left };
  }
  return best.folder;
}
