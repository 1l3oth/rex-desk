// What becomes of the work in a finished clone's folder: open changes go on a branch of their own, commits stay where they stand or go to the
// branch the clone was made from. After this nothing is in the folder that is not on a branch too.
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { copyFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { git } from './processes.js';

const LONG_MS = 30 * 60000;
// A clone's own short-lived branch, as ShadowClones.worktree names it. Any other branch was made on purpose and stays.
const OWN_BRANCH = /^temp\/rex\/.+\/clone-[0-9a-f]{6}$/;
const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null'];
const run = (folder, args, env) => git(folder, args, { limit: LONG_MS, env });
const rows = text => text.split(/\r?\n/).filter(Boolean);
const real = file => { try { return realpathSync.native(file); } catch { return path.resolve(file); } };
const inside = (child, parent) => { const relative = path.relative(parent, child); return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative); };

/** Something only a person can settle: the folder is left as it is. */
export class KeepFolder extends Error {}

const isOwnCopy = folder => { try { return lstatSync(path.join(folder, '.git')).isFile(); } catch { return false; } };

/** The other work folders git has inside this one. */
export async function worktreesIn(folder, shared) {
  const all = rows(await run(shared, ['worktree', 'list', '--porcelain'])).filter(line => line.startsWith('worktree ')).map(line => line.slice(9));
  return all.filter(item => inside(real(item), real(folder)));
}

// A git project inside this one (a submodule) has changes and commits of its own, and they would go with the folder.
async function holdsProject(folder) {
  const entries = (await run(folder, ['ls-files', '--stage', '-z'])).split('\0');
  return entries.some(entry => entry.startsWith('160000 ') && existsSync(path.join(folder, entry.slice(entry.indexOf('\t') + 1), '.git')));
}

/** Where git keeps the project of this folder. Throws KeepFolder where removing the folder would not be safe. */
export async function sharedGit(folder) {
  if (!isOwnCopy(folder)) throw new KeepFolder('it is not a work folder git made');
  const shared = path.resolve(folder, await run(folder, ['rev-parse', '--git-common-dir']));
  const blocks = (await run(shared, ['worktree', 'list', '--porcelain'])).split(/\r?\n\r?\n/);
  // The first one is the project itself, never a folder made for a clone.
  const own = blocks.slice(1).find(block => real(rows(block)[0]?.slice(9) || '') === real(folder));
  if (!own) throw new KeepFolder('git does not know it as a work folder');
  if (rows(own).some(line => /^locked\b/.test(line))) throw new KeepFolder('it is locked in git');
  if ((await worktreesIn(folder, shared)).length) throw new KeepFolder('another work folder stands inside it');
  if (await holdsProject(folder)) throw new KeepFolder('it holds a git project of its own');
  return shared;
}

// The links that were taken out first are no change of the clone, and packages never belong on a branch.
function allBut(folder, links) {
  const top = real(folder), names = ['node_modules', ...links.map(link => path.relative(top, link).replaceAll('\\', '/'))];
  return ['--', '.', ...names.map(name => `:(top,exclude,literal)${name}`)];
}

async function commitArgs(folder) {
  const email = await run(folder, ['config', 'user.email']).catch(() => '');
  return email || process.env.GIT_COMMITTER_EMAIL ? [] : ['-c', 'user.name=Rex Desk', '-c', 'user.email=rex-desk@localhost'];
}

async function snapshot(folder, links) {
  const [from, index] = (await Promise.all(['index', 'rex-saved-index'].map(name => run(folder, ['rev-parse', '--git-path', name])))).map(file => path.resolve(folder, file));
  const env = { GIT_INDEX_FILE: index };
  try {
    await copyFile(from, index);
    await run(folder, ['add', '-A', ...allBut(folder, links)], env);
    return await run(folder, ['write-tree'], env);
  } finally { await rm(index, { force: true }); }
}

/** Puts everything that is not committed on a branch of its own. The folder and its own branch stay as they are, and no check of the project runs. */
export async function saveChanges(folder, links, wanted) {
  const tree = await snapshot(folder, links), head = await run(folder, ['rev-parse', 'HEAD']);
  const other = rows(await run(folder, ['diff-tree', '-r', head, tree])).some(line => line.split(' ')[1] === '160000');
  if (other) throw new KeepFolder('it holds changes in a git project of its own');
  for (let count = 1; ; count++) {
    const name = count === 1 ? wanted : `${wanted}-${count}`;
    const there = await run(folder, ['log', '-1', '--format=%T%n%P', `refs/heads/${name}`, '--']).catch(() => '');
    // A stop right after the branch was made: it is there already.
    if (there && there === `${tree}\n${head}`) return name;
    const taken = await run(folder, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).catch(() => '');
    if (taken) continue;
    const commit = await run(folder, [...await commitArgs(folder), 'commit-tree', tree, '-p', head, '-m', 'Open changes of a finished clone']);
    await run(folder, [...NO_HOOKS, 'branch', '--no-track', name, commit]);
    return name;
  }
}

const branchesWith = async (where, commit, places) => rows(await run(where, ['for-each-ref', `--contains=${commit}`, '--format=%(refname)', ...places]));

/**
 * Settles the work of `folder`. Gives { saved } for a branch with the open changes, { brought } for commits that went to `base`, or { stays } for the
 * branch the commits stand on, with `why` when they could not be brought to `base`.
 */
export async function settleWork(folder, { base, home, links, names, bringBack }) {
  const branch = await run(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '');
  // A person can have told git to leave new files out of this list.
  if (await run(folder, ['status', '--porcelain', '--untracked-files=normal', ...allBut(folder, links)])) return { branch, saved: await saveChanges(folder, links, names.open) };
  // Its own branch, here or pushed under the same name, is no other place.
  const same = ref => Boolean(branch) && (ref === `refs/heads/${branch}` || (ref.startsWith('refs/remotes/') && ref.endsWith(`/${branch}`)));
  const known = (await branchesWith(folder, 'HEAD', ['refs/heads', 'refs/remotes'])).filter(ref => !same(ref));
  if (branch && !OWN_BRANCH.test(branch)) return { branch, stays: branch };
  if (known.length) return { branch, ...(known.includes(`refs/heads/${base}`) ? {} : { stays: known[0].replace(/^refs\/(?:heads|remotes)\//, '') }) };
  if (!branch) { await run(folder, [...NO_HOOKS, 'branch', '--no-track', '--force', names.kept, 'HEAD']); return { branch, stays: names.kept }; }
  if (!base || !home) return { branch, stays: branch };
  const back = await bringBack(folder, base, home);
  return back.ok ? { branch, brought: back.brought } : { branch, stays: branch, why: back.why, files: back.files, detail: back.detail };
}

/** Takes the empty work folder out of git, and the clone's own branch once another branch has all of it. */
export async function forgetFolder(folder, shared, branch) {
  await run(shared, ['worktree', 'remove', '--force', folder]).catch(() => rm(folder, { recursive: true, force: true }));
  if (!branch || !OWN_BRANCH.test(branch)) return;
  const others = (await branchesWith(shared, `refs/heads/${branch}`, ['refs/heads']).catch(() => [])).filter(ref => ref !== `refs/heads/${branch}`);
  if (others.length) await run(shared, ['branch', '-D', branch]).catch(() => { /* another folder works on it, so it stays */ });
}
