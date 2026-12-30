import path from 'node:path';
import { realpathSync } from 'node:fs';

// Compared by real names: git gives long Windows paths where a temp folder can be short (RUNNER~1).
const real = folder => { try { return realpathSync.native(folder); } catch { return folder; } };
const same = (a, b) => { const left = real(a), right = real(b); return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right; };
export function workFolder(project, dataDirectory, repositories = []) {
  const chosen = project && repositories.find(item => item?.workFolder && item.path && same(path.resolve(item.path), path.resolve(project)));
  if (chosen) return path.resolve(chosen.workFolder);
  if (project) { const resolved = path.resolve(project); return path.join(path.dirname(resolved), `${path.basename(resolved)}-work`); }
  return path.join(path.resolve(dataDirectory), 'work');
}
// Where Rex Desk 0.1.8 and older kept the copy of itself it started agents from: in its data, or beside a project on a roomier drive.
export function copyFolders(dataDirectory, repositories = []) {
  const data = path.resolve(dataDirectory), projects = repositories.filter(item => item?.path);
  return [path.join(data, 'runtime'), path.join(data, 'runtime.gone'), ...projects.map(item => path.join(workFolder(item.path, data, repositories), 'runtime'))];
}
