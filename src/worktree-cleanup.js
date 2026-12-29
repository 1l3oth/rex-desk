import { execFile } from 'node:child_process';
import { safeRemoveWorktree } from './link-guard.js';
import { existsSync, statSync, rmSync, openSync, closeSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const git = async (cwd, args) => (await run('git', args, { cwd, windowsHide: true, maxBuffer: 16 * 2 ** 20 })).stdout.trim();

export async function worktreeList(repository) {
  const items = [];
  let item = null;
  for (const line of (await git(repository, ['worktree', 'list', '--porcelain'])).split(/\r?\n/)) {
    if (line.startsWith('worktree ')) { item = { path: path.resolve(line.slice(9)) }; items.push(item); }
    else if (item && line.startsWith('branch ')) item.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (item && line.startsWith('HEAD ')) item.head = line.slice(5);
  }
  return items.slice(1);
}
// Cheap Git questions first; the files on disk are looked at last, and only for work that is already merged.
// Ignored folders are named, never walked: listing every file of a node_modules kept a slow disk busy for minutes.
async function canRemove(directory, base) {
  if (!existsSync(directory)) return { ok: false, reason: 'the folder is missing' };
  const head = await git(directory, ['rev-parse', 'HEAD']).catch(() => ''), tip = await git(directory, ['rev-parse', base]).catch(() => '');
  if (!head) return { ok: false, reason: 'not a readable git worktree' };
  if (!tip) return { ok: false, reason: `${base} not found` };
  if (head === tip) return { ok: false, reason: `same commit as ${base}, no work merged yet` };
  const merged = await git(directory, ['merge-base', '--is-ancestor', head, base]).then(() => true, () => false);
  if (!merged) return { ok: false, reason: notMerged(base) };
  const branch = await git(directory, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'HEAD');
  const log = branch === 'HEAD' ? '' : await git(directory, ['reflog', 'show', '--format=%gs', branch]).catch(() => '');
  if (!log.split(/\r?\n/).some(line => /^(commit|merge|cherry-pick|rebase|pull|reset)/.test(line))) return { ok: false, reason: 'no work committed on this branch yet' };
  const dirty = await git(directory, ['--no-optional-locks', 'status', '--porcelain', '--ignored=matching', '--untracked-files=normal']).catch(() => null);
  if (dirty === null) return { ok: false, reason: 'not a readable git worktree' };
  if (dirty) return { ok: false, files: true, reason: dirty.split(/\r?\n/).every(line => line.startsWith('!!')) ? 'has ignored local files' : 'has uncommitted or untracked files' };
  return { ok: true };
}
const notMerged = base => `branch not merged into ${base}`;
async function mergedBranches(repository, base) {
  return new Set((await git(repository, ['for-each-ref', `--merged=${base}`, '--format=%(refname)', 'refs/heads'])).split(/\r?\n/).filter(Boolean));
}
// git worktree remove follows a node_modules junction and deletes the packages it points to: links go first, and it refuses if one remains.
export async function removeWorktree(repository, directory) {
  await safeRemoveWorktree(repository, directory);
}
// A merged worktree with files left in it is looked at again after a week, or once it has a new commit.
export const LOOK_AGAIN_MS = 7 * 24 * 3600000;
export async function removeMerged(repository, candidates, { base = 'origin/master', keep = () => false, clear = () => true, dryRun = false, seen = {}, stop = () => false, now = Date.now() } = {}) {
  const removed = [], kept = [], busy = 'an agent is still working in it';
  const merged = candidates.length ? await mergedBranches(repository, base).catch(() => null) : null;
  for (const item of candidates) {
    if (stop()) return { removed, kept, stopped: true };
    if (await keep(item)) { kept.push({ ...item, reason: busy }); continue; }
    if (merged && item.branch && !merged.has(`refs/heads/${item.branch}`)) { kept.push({ ...item, reason: notMerged(base) }); continue; }
    const last = seen[item.path];
    if (last && last.head === item.head && now - last.at < LOOK_AGAIN_MS) { kept.push({ ...item, reason: last.reason }); continue; }
    delete seen[item.path];
    const check = await canRemove(item.path, base);
    if (!check.ok) { if (check.files) seen[item.path] = { head: item.head, reason: check.reason, at: now }; kept.push({ ...item, reason: check.reason }); continue; }
    if (dryRun) { if (await keep(item)) kept.push({ ...item, reason: busy }); else removed.push(item); continue; }
    const release = takeLock(item.path);
    if (!release) { kept.push({ ...item, reason: 'another cleanup is removing it' }); continue; }
    try {
      if (await keep(item)) { kept.push({ ...item, reason: busy }); continue; }
      if (!await clear(item)) { kept.push({ ...item, reason: 'a terminal is running in it' }); continue; }
      await removeWorktree(repository, item.path); removed.push(item);
    } catch (error) { kept.push({ ...item, reason: String(error.message).split('\n')[0] }); } finally { release(); }
  }
  return { removed, kept };
}
export const lockFile = directory => `${path.resolve(directory)}.removing`;
const STALE_LOCK_MS = 15 * 60000;
export function takeLock(directory) {
  const file = lockFile(directory);
  try { if (Date.now() - statSync(file).mtimeMs > STALE_LOCK_MS) rmSync(file, { force: true }); } catch {}
  try { closeSync(openSync(file, 'wx')); return () => rmSync(file, { force: true }); } catch { return null; }
}
export function lockedFolder(folder) {
  for (let current = path.resolve(folder); ;) {
    if (existsSync(lockFile(current))) return current;
    const parent = path.dirname(current); if (parent === current) return ''; current = parent;
  }
}
export async function waitUnlocked(folders, { timeoutMs = STALE_LOCK_MS, everyMs = 250 } = {}) {
  const until = Date.now() + timeoutMs;
  while (folders.some(folder => folder && lockedFolder(folder)) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, everyMs));
}
export const IDLE_MS = 10 * 60000;
export function busyFolders(runs, { live = () => false, now = Date.now(), idleMs = IDLE_MS } = {}) {
  const ended = ['done', 'failed', 'stopped', 'canceled'];
  const recent = run => now - Math.max(...[run.updatedAt, run.endedAt, run.createdAt].map(at => Date.parse(at || '') || 0)) < idleMs;
  return runs.filter(run => live(run) || !ended.includes(run.state) || recent(run))
    .flatMap(run => [run.worktree, run.cwd, run.projectPath]).filter(Boolean).map(folder => realPath(folder).toLowerCase());
}
export const usedBy = (busy, item) => { const folder = realPath(item.path).toLowerCase(); return busy.some(other => other === folder || inside(folder, other)); };
// Windows writes a folder two ways (8.3 RUNNER~1 or long), so paths are compared in real long form.
export function realPath(folder) {
  const full = path.resolve(folder);
  for (let base = full, rest = ''; ;) {
    try { return path.join(realpathSync.native(base), rest); } catch {}
    const parent = path.dirname(base); if (parent === base) return full;
    rest = path.join(path.basename(base), rest); base = parent;
  }
}
export const inside = (folder, item) => { const relative = path.relative(realPath(folder), realPath(item)); return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative); };
