// On Windows each installed version lies whole in versions\<version> beside rex-desk.exe. The installer writes a new one beside the
// others (desktop/src-tauri/windows/hooks.nsh), the window picks the one to start (desktop/src-tauri/src/versions.rs), and the server
// that runs says here that it answered with its desk open, and clears the older ones away.
import { readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { readdir, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NUMBER = /^\d+(?:\.\d+)+$/, LEFT_OVER = /^gone-/;
// How Rex Desk 0.1.8 and older kept their one version.
const OLDER_KIND = new Set(['payload', 'payload.old', 'payload.broken', 'payload.pending']);
const COPY_PARTS = new Set(['app', 'node', 'ready']);
// An installer that has not ended after this long never will.
const WRITING_MS = 24 * 3600000, FIRST_LOOK_MS = 60000, EVERY_MS = 3600000;

// Null where versions have no folders of their own: a checkout, a Mac, Linux, and the older kind.
export function ownPlace({ app = APP_ROOT, program = process.env.REX_DESK_EXE, platform = process.platform } = {}) {
  const own = path.dirname(app), versions = path.dirname(own), install = path.dirname(versions);
  const installed = platform === 'win32' && program && path.basename(versions) === 'versions' && path.relative(install, path.dirname(program)) === '';
  return installed ? { app, own, versions, install, program } : null;
}

const wordIn = file => { try { return readFileSync(file, 'utf8').trim(); } catch { return ''; } };
const isFresh = file => { try { return Date.now() - statSync(file).mtimeMs < WRITING_MS; } catch { return false; } };

// Windows renames a folder only when no program in it runs and nobody has a file of it open. Deleting straight away took the files from
// under a working agent.
export async function dropFolder(folder) {
  const name = path.basename(folder), aside = LEFT_OVER.test(name) ? folder : path.join(path.dirname(folder), `gone-${Date.now()}-${name}`);
  try { if (aside !== folder) renameSync(folder, aside); } catch { return false; }
  await rm(aside, { recursive: true, force: true }).catch(() => { /* the next look takes the rest */ });
  return true;
}

// Rex Desk 0.1.8 and older started agents from a copy of itself in one of these folders. An agent of theirs may still work there, and
// only what looks like such a copy is taken: a project can have a folder of this name.
export async function dropCopies(folders) {
  for (const folder of folders) {
    let dropped = 0;
    for (const name of await readdir(folder).catch(() => [])) {
      if (!NUMBER.test(name) && !LEFT_OVER.test(name)) continue;
      const parts = await readdir(path.join(folder, name)).catch(() => ['']);
      if (parts.every(part => COPY_PARTS.has(part)) && await dropFolder(path.join(folder, name))) dropped += 1;
    }
    if (dropped) await rmdir(folder).catch(() => { /* something else is in it */ });
  }
}

// From now on the window never goes back to the version before this one. Only where the installer keeps the versions: an .msi takes
// away nothing but the files it brought.
export function sayAnswered(place) {
  if (!wordIn(path.join(place.versions, 'current'))) return;
  try { writeFileSync(path.join(place.own, '.rex-desk-answered'), ''); } catch (error) { console.error('this version answered:', error.message); }
}

export async function clearOlder(place) {
  const own = path.basename(place.own), current = wordIn(path.join(place.versions, 'current')), installing = path.join(place.versions, 'installing');
  // Another version is meant to run, so this server is not the one to decide.
  if (current && current !== own) return;
  const written = isFresh(installing) ? wordIn(installing) : '';
  const versions = readdirSync(place.versions).filter(name => LEFT_OVER.test(name) || (NUMBER.test(name) && name !== own && name !== written));
  const older = isFresh(path.join(place.install, 'payload.pending')) ? [] : readdirSync(place.install).filter(name => LEFT_OVER.test(name) || OLDER_KIND.has(name));
  for (const folder of [...versions.map(name => path.join(place.versions, name)), ...older.map(name => path.join(place.install, name))]) await dropFolder(folder);
}

// Looks a minute after the first answer and then every hour, because an agent can work from an older version for a long time.
// opened: whether the desk could be opened. The server answers before that, and a version that cannot open it is one to go back from.
export function keepVersions(server, { place = ownPlace(), firstMs = FIRST_LOOK_MS, everyMs = EVERY_MS, opened = Promise.resolve(true) } = {}) {
  if (!place) return;
  const look = () => { void clearOlder(place).catch(error => console.error('older versions:', error.message)); };
  const answered = new Promise(resolve => { server.once('request', (request, response) => response.once('finish', resolve)); });
  void Promise.all([opened, answered]).then(([open]) => {
    if (!open) return;
    sayAnswered(place);
    setTimeout(look, firstMs).unref(); setInterval(look, everyMs).unref();
  });
}

// A command the person saved can name a script of ours by the folder of a version that is gone by now.
export function inOwnVersion(command, place = ownPlace()) {
  if (!place || !command) return command;
  const start = `${place.install}\\`, at = command.toLowerCase().indexOf(start.toLowerCase());
  if (at < 0) return command;
  const rest = command.slice(at + start.length), older = /^(?:payload|versions\\\d+(?:\.\d+)+)\\app\\/i.exec(rest);
  return older ? `${command.slice(0, at)}${place.app}\\${rest.slice(older[0].length)}` : command;
}
