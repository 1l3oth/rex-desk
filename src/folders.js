import { copyFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MOVED = 'moved-to.txt', PENDING = 'move-pending.json';
export const MEDIA_FOLDERS = ['artifacts', 'uploads', 'room-images'];
// Development (npm start, port 4318) is kept apart from the real app: own home folder and no cloud unless REX_DEV_CLOUD=1.
export const development = (env = process.env) => !env.NODE_TEST_CONTEXT
  && Number(env.PORT || (env.REX_DESK_VERSION || env.REX_RESTART_AFTER ? 4317 : 4318)) !== 4317;

// Pointer files live outside the moving folders; development keeps them in ~/.rexdesk-dev.
export const pointerHome = (home = os.homedir(), env = process.env) => path.join(home, development(env) ? '.rexdesk-dev' : '.rexdesk');
const readLine = file => { try { return readFileSync(file, 'utf8').split(/\r?\n/)[0].replace(/^\uFEFF/, '').trim(); } catch { return ''; } };
const inside = (child, parent) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)); };
// Nearest existing parent is used: the target of a move is often not made yet.
export const freeOn = folder => { let at = path.resolve(folder); while (!existsSync(at) && path.dirname(at) !== at) at = path.dirname(at); try { const disk = statfsSync(at); return Number(disk.bavail) * Number(disk.bsize); } catch { return Infinity; } };
const drive = folder => { const resolved = path.resolve(folder); return /^[a-z]:/i.test(resolved) ? resolved.slice(0, 2).toUpperCase() : resolved; };
const mb = bytes => Math.max(0, Math.round(bytes / 1048576));
// Room kept free on the drive after a move, so the database still has space to grow and Windows keeps working.
const MOVE_SPARE = 200 * 1048576;
const holdsWorkspace = folder => existsSync(path.join(folder, 'desk.sqlite')) || existsSync(path.join(folder, 'accounts.json'));

export function memoryFolder(env = process.env, home = os.homedir()) {
  if (env.REX_DESK_MEMORY) return path.resolve(env.REX_DESK_MEMORY);
  const moved = readLine(path.join(pointerHome(home, env), 'memory-folder.txt'));
  return path.resolve(moved && existsSync(moved) ? moved : pointerHome(home, env));
}

// Must be absolute, outside the folder being moved, and empty or missing, so a move never mixes into something else.
export function checkTarget(from, to) {
  if (!to || !path.isAbsolute(to)) throw new Error('Pick a full folder path, like C:\\Users\\you\\Rex Desk.');
  const target = path.resolve(to), source = path.resolve(from);
  if (target.toLowerCase() === source.toLowerCase()) throw new Error('That is already where it is.');
  if (inside(target, source)) throw new Error('The new folder cannot be inside the current one.');
  if (inside(source, target)) throw new Error('The new folder cannot hold the current one.');
  if (existsSync(target) && (!statSync(target).isDirectory() || readdirSync(target).length)) throw new Error('Pick an empty folder, or a new folder name. That one already has files in it.');
  return target;
}

// Not cpSync: its native code ended the whole server on Windows (exit 0xC0000409). Checks room first: ENOSPC left a half copy.
export async function copyAll(from, to, skip = () => false, progress = () => {}, free = freeOn) {
  const files = [], folders = [];
  const walk = (folder, relative) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const source = path.join(folder, entry.name), name = path.join(relative, entry.name);
      if (skip(source)) continue;
      if (entry.isDirectory()) { folders.push(name); walk(source, name); } else if (entry.isFile()) files.push(name);
    }
  };
  walk(from, '');
  const size = files.reduce((sum, name) => { try { return sum + statSync(path.join(from, name)).size; } catch { return sum; } }, 0), left = free(to);
  if (left < size + MOVE_SPARE) throw new Error(`Not enough free space on the ${drive(to)} drive: your data needs ${mb(size + MOVE_SPARE)} MB and ${mb(left)} MB is free. Free some space or pick another drive. Nothing was moved.`);
  mkdirSync(to, { recursive: true });
  for (const folder of folders) mkdirSync(path.join(to, folder), { recursive: true });
  for (let index = 0; index < files.length; index++) {
    // Copied in the background (not copyFileSync), so the server still answers while a large database file copies.
    await copyFile(path.join(from, files[index]), path.join(to, files[index]), constants.COPYFILE_EXCL);
    if (index % 20 === 0) progress(index, files.length);
  }
  const missing = files.filter(name => { try { return statSync(path.join(to, name)).size !== statSync(path.join(from, name)).size; } catch { return true; } });
  if (missing.length) throw new Error(`The copy is missing ${missing.length} files (for example ${missing[0]}), so nothing was moved.`);
  progress(files.length, files.length);
}

// A compressed database on a hard disk reads so slowly Rex Desk stopped answering; moved data is kept uncompressed (best effort).
export async function uncompress(folder, platform = process.platform) {
  if (platform !== 'win32') return;
  await new Promise(resolve => execFile('compact.exe', ['/u', '/s', '/i', '/q'], { cwd: folder, windowsHide: true, timeout: 600000 }, () => resolve()));
}

// People pick a folder like Documents, not an empty one: a non-empty pick gets a named folder inside it.
const settle = (to, name) => { const target = path.resolve(String(to || '')); return path.isAbsolute(String(to || '')) && existsSync(target) && statSync(target).isDirectory() && readdirSync(target).length ? path.join(target, name) : to; };

export function planDataMove(dataRoot, to) {
  const target = checkTarget(dataRoot, settle(to, 'Rex Desk'));
  writeFileSync(path.join(dataRoot, PENDING), JSON.stringify({ to: target, at: new Date().toISOString() }));
  return target;
}

// Runs before the database opens; any failure keeps the old folder so Rex Desk always opens.
export async function followDataMove(dataRoot, { home = os.homedir(), waitForOld = async () => {}, log = () => {}, progress = () => {} } = {}) {
  const moved = readLine(path.join(dataRoot, MOVED));
  if (moved && holdsWorkspace(moved)) return moved;
  const pendingFile = path.join(dataRoot, PENDING);
  if (!existsSync(pendingFile)) return dataRoot;
  let plan; try { plan = JSON.parse(readFileSync(pendingFile, 'utf8')); } catch { rmSync(pendingFile, { force: true }); return dataRoot; }
  let copying = null;
  try {
    // A move that stopped the server partway (twice) is given up, so Rex Desk opens from the old folder instead of never opening.
    const tries = Number(plan.tries) || 0;
    if (tries >= 2) throw new Error('Rex Desk stopped while moving the data, so it stays in the old folder. Empty the new folder and try again.');
    writeFileSync(pendingFile, JSON.stringify({ ...plan, tries: tries + 1 }));
    await waitForOld();
    const target = checkTarget(dataRoot, plan.to);
    // Copy goes to a staging folder this move owns; only it is removed on failure, and the target is published once whole.
    copying = path.join(path.dirname(target), `${path.basename(target)}.moving-${process.pid}-${Date.now()}`);
    await copyAll(dataRoot, copying, source => [PENDING, 'runtime.lock'].includes(path.basename(source)) && path.dirname(source) === dataRoot, progress);
    await uncompress(copying);
    if (existsSync(target)) rmdirSync(target); // only an empty folder goes (rmdir refuses one that now holds files, which fails the move)
    renameSync(copying, target); copying = null;
    writeFileSync(path.join(dataRoot, MOVED), target);
    mkdirSync(pointerHome(home), { recursive: true }); writeFileSync(path.join(pointerHome(home), 'data-folder.txt'), target);
    rmSync(pendingFile, { force: true });
    log(`Moved Rex Desk data from ${dataRoot} to ${target}. The old folder is kept as a backup.`);
    return target;
  } catch (error) {
    // The half-made copy is removed so it does not hold the space (only this move's own staging folder).
    const message = error?.code === 'ENOSPC' || /ENOSPC/.test(String(error?.message)) ? `The ${drive(plan.to)} drive ran out of space while moving your data (${mb(freeOn(plan.to))} MB free). Free some space or pick another drive. Your data stays in the old folder.` : error.message;
    if (copying) { try { rmSync(copying, { recursive: true, force: true }); } catch { /* best effort */ } }
    writeFileSync(pendingFile.replace(/\.json$/, '.failed.json'), JSON.stringify({ ...plan, error: message }));
    rmSync(pendingFile, { force: true });
    log(`Could not move Rex Desk data: ${message}`);
    return dataRoot;
  }
}

export function planMemoryMove(to, { env = process.env, home = os.homedir() } = {}) {
  if (env.REX_DESK_MEMORY) throw new Error('The memory folder is set by REX_DESK_MEMORY on this computer, so it cannot be moved here.');
  const from = memoryFolder(env, home), target = checkTarget(from, settle(to, 'Rex Desk memory'));
  mkdirSync(pointerHome(home, env), { recursive: true });
  writeFileSync(path.join(pointerHome(home, env), 'memory-move.json'), JSON.stringify({ from, to: target, at: new Date().toISOString() }));
  return target;
}

export async function followMemoryMove({ env = process.env, home = os.homedir(), log = () => {} } = {}) {
  const file = path.join(pointerHome(home, env), 'memory-move.json');
  if (env.REX_DESK_MEMORY || !existsSync(file)) return memoryFolder(env, home);
  try {
    const plan = JSON.parse(readFileSync(file, 'utf8')), target = checkTarget(plan.from, plan.to);
    // Moving out of ~/.rexdesk leaves the small pointer files behind; they are not memory.
    const pointers = new Set(['memory-move.json', 'memory-folder.txt', 'data-folder.txt']);
    await copyAll(plan.from, target, source => pointers.has(path.basename(source)) && path.dirname(source) === plan.from);
    writeFileSync(path.join(pointerHome(home, env), 'memory-folder.txt'), target);
    log(`Moved the AI memory from ${plan.from} to ${target}. The old folder is kept as a backup.`);
  } catch (error) { log(`Could not move the AI memory: ${error.message}`); }
  rmSync(file, { force: true });
  return memoryFolder(env, home);
}

// A file is never lost: the old folder is deleted only once every file in it is in the new place.
export async function moveMedia(store, to) {
  to = settle(to, 'Rex Desk');
  const from = store.filesFolder(), target = path.resolve(String(to || ''));
  if (!to || !path.isAbsolute(String(to))) throw new Error('Pick a full folder path.');
  if (target.toLowerCase() === path.resolve(from).toLowerCase()) throw new Error('That is already where it is.');
  if (inside(target, store.directory) && target.toLowerCase() !== store.directory.toLowerCase()) throw new Error('Pick a folder outside Rex Desk\'s data folder.');
  // A new place inside a moving folder would be deleted with it; an old folder inside the new one would copy into itself.
  for (const folder of MEDIA_FOLDERS) {
    const old = path.join(from, folder), next = path.join(target, folder);
    if (inside(target, old)) throw new Error(`That folder is inside the ${folder} folder being moved, so it would be removed with it. Pick a folder outside ${from}. Nothing was moved.`);
    if (inside(old, next)) throw new Error(`The files would be copied into themselves there. Pick a folder outside ${from}. Nothing was moved.`);
  }
  for (const folder of MEDIA_FOLDERS) if (existsSync(path.join(target, folder)) && readdirSync(path.join(target, folder)).length) throw new Error(`That folder already has a ${folder} folder with files in it. Pick another one.`);
  mkdirSync(target, { recursive: true });
  for (const folder of MEDIA_FOLDERS) if (existsSync(path.join(from, folder))) await copyAll(path.join(from, folder), path.join(target, folder));
  store.setFilesFolder(target);
  for (const folder of MEDIA_FOLDERS) {
    const old = path.join(from, folder), next = path.join(target, folder);
    if (!existsSync(old)) continue;
    // Set aside first, so nothing new lands in it; a file open elsewhere keeps the old folder where it is (its files still come over).
    let aside = old; try { const moved = `${old}.moved-${Date.now()}`; renameSync(old, moved); aside = moved; } catch { /* kept in place */ }
    try {
      catchUp(aside, next);
      if (aside !== old && sameFiles(aside, next)) rmSync(aside, { recursive: true, force: true });
    } catch { /* the old copy stays: harmless, and nothing is lost */ }
    // Files written to the old place after the switch are brought over too.
    if (aside !== old && existsSync(old)) { try { catchUp(old, next); } catch { /* stays where it is */ } }
  }
  return target;
}
function catchUp(from, to) {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) { mkdirSync(target, { recursive: true }); catchUp(source, target); continue; }
    if (!entry.isFile()) continue;
    const here = statSync(source), there = (() => { try { return statSync(target); } catch { return null; } })();
    if (!there || (there.size !== here.size && here.mtimeMs > there.mtimeMs)) copyFileSync(source, target);
  }
}
function sameFiles(from, to) {
  return readdirSync(from, { withFileTypes: true }).every(entry => {
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) return existsSync(target) && sameFiles(source, target);
    if (!entry.isFile()) return true;
    try { return statSync(target).size === statSync(source).size; } catch { return false; }
  });
}

export function folderStatus({ dataRoot, store, memory }) {
  const pending = (() => { try { return JSON.parse(readFileSync(path.join(dataRoot, PENDING), 'utf8')).to; } catch { return ''; } })();
  const failed = (() => { try { return JSON.parse(readFileSync(path.join(dataRoot, 'move-pending.failed.json'), 'utf8')).error; } catch { return ''; } })();
  const memoryPending = (() => { try { return JSON.parse(readFileSync(path.join(pointerHome(), 'memory-move.json'), 'utf8')).to; } catch { return ''; } })();
  return { data: dataRoot, dataPending: pending, dataFailed: failed, memory, memoryPending, files: store.filesFolder(),
    filesInData: store.filesFolder() === store.directory };
}
