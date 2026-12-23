// Publishes Rex Desk to the downloads bucket, each system (Windows, Mac, Linux) on its own.
//   <channel>/latest-<system>.json   the version that system has now; its installed apps read it
//   <channel>/latest.json            worked out from those files, for apps up to 0.0.216 and the download page
//   releases/<version>/              the installers of stable; those of beta are in beta/ there, so one channel never replaces a file the other names
// Usage: node scripts/release-desktop.mjs --files <folder> [--system windows|macos|linux] [--channel stable|beta] [--notes "What changed"] [--out <folder>] [--upload] [--force] [--keep <n>]
//        node scripts/release-desktop.mjs --check --system <system> --version <version> [--channel ...]   may this system still get this version?
//        node scripts/release-desktop.mjs --notes-only --version <version> --notes "..." [--system ...] [--channel ...]
import path from 'node:path';
import os from 'node:os';
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { downloadsUrl, newer, updateFiles, updaters, verifyInstaller } from '../src/updates.js';
import { openBucket } from './release-bucket.mjs';

export const channels = ['stable', 'beta'];
// "files" are the endings of what a system's build makes, all of them needed.
export const systems = {
  windows: { platform: 'win32-x64', files: ['-setup.exe', '.msi', '.zip'] },
  macos: { platform: 'darwin-arm64', files: ['.app.tar.gz', '.dmg'] },
  linux: { platform: 'linux-x64', files: ['.appimage', '.deb'] },
};
const ends = (name, endings) => endings.some(ending => name.toLowerCase().endsWith(ending));
const systemOf = name => Object.keys(systems).find(system => ends(name, systems[system].files));
const known = (value, list, what) => { if (!list.includes(value)) throw new Error(`${what} must be one of: ${list.join(', ')}.`); };
const pointer = (channel, system) => `${channel}/${system ? updateFiles[systems[system].platform] : 'latest.json'}`;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const walk = folder => readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(folder, entry.name)) : [path.join(folder, entry.name)]);
export const systemsIn = files => Object.keys(systems).filter(system => walk(files).some(file => systemOf(path.basename(file)) === system));

export function stageRelease({ files, out, system, channel = 'stable', notes = '', baseUrl = downloadsUrl, privateKey, publicKey, now = new Date() }) {
  known(channel, channels, 'Channel'); known(system, Object.keys(systems), 'System');
  const { platform, files: wanted } = systems[system], found = walk(files).filter(file => systemOf(path.basename(file)) === system);
  for (const ending of wanted) { const count = found.filter(file => ends(file, [ending])).length; if (count !== 1) throw new Error(`Expected one ${system} file ending in ${ending} in ${files}, found ${count}.`); }
  const versions = [...new Set(found.map(file => path.basename(file).match(/_(\d+\.\d+\.\d+)_/)?.[1]))], [version] = versions;
  if (versions.length !== 1 || !version) throw new Error(`The ${system} files do not all name one version: ${found.map(file => path.basename(file)).join(', ')}.`);
  const base = baseUrl.replace(/\/+$/, ''), own = channel === 'stable' ? '' : `${channel}/`, folder = path.join(out, 'releases', version, own);
  mkdirSync(folder, { recursive: true });
  const platforms = {};
  const downloads = found.map(file => {
    const name = path.basename(file).replace(/^Rex[ .]Desk/, 'Rex-Desk').replaceAll(' ', '-'), bytes = readFileSync(file);
    copyFileSync(file, path.join(folder, name));
    const download = { name, url: `${base}/releases/${version}/${own}${name}`, sha256: sha256(bytes), size: bytes.length };
    if (ends(name, [updaters[platform]])) {
      platforms[platform] = { url: download.url, sha256: download.sha256, signature: sign(null, bytes, privateKey).toString('base64') };
      verifyInstaller(bytes, platforms[platform], publicKey);
    }
    return download;
  }).sort((a, b) => a.name.localeCompare(b.name));
  const manifest = { version, channel, system, notes, publishedAt: now.toISOString(), platforms, downloads };
  const file = path.join(out, pointer(channel, system));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(manifest, null, 2));
  return manifest;
}

// An app up to 0.0.216 reads one version for every system and stays as it is when its own system is not in "platforms", so
// only the systems that have the newest version are named there. "downloads" keeps the newest installer of every system.
export function forOlderApps(files) {
  const live = Object.keys(systems).map(system => files[system]).filter(Boolean);
  if (!live.length) return null;
  const version = live.reduce((top, file) => newer(file.version, top) ? file.version : top, live[0].version), out = live.filter(file => file.version === version);
  const platforms = Object.assign({}, ...out.map(file => file.platforms)), { channel, notes, publishedAt } = out[0];
  // The Windows entry is repeated at the top for the apps up to 0.0.2, which read it there.
  return { version, channel, notes, publishedAt, ...platforms['win32-x64'], platforms, downloads: live.flatMap(file => file.downloads).sort((a, b) => a.name.localeCompare(b.name)) };
}

// What a latest.json from before each system had its own file says about one system.
export function partOf(latest, system) {
  const { platform, files } = systems[system], update = latest?.platforms?.[platform];
  return update ? { version: latest.version, channel: latest.channel, system, notes: latest.notes, publishedAt: latest.publishedAt, platforms: { [platform]: update }, downloads: (latest.downloads || []).filter(file => ends(file.name, files)) } : null;
}

const pause = seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000));
// Reads, works out the new text and writes it, again when someone else wrote in between. "change" gives null to leave it.
async function rewrite(bucket, key, change, wait) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const current = bucket.get(key), next = change(current?.value || null);
    if (!next || JSON.stringify(next) === JSON.stringify(current?.value)) return current?.value || null;
    if (bucket.put(key, next, current?.etag)) return next;
    await wait(Math.random() * 3);
  }
  throw new Error(`${key} kept changing while it was being written. Run this job again.`);
}
const readSystems = (bucket, channel) => Object.fromEntries(Object.keys(systems).map(system => [system, bucket.get(pointer(channel, system))?.value || null]));
// Written from the systems' own files, read after latest.json: a system that finishes meanwhile makes this write start over.
const refreshLatest = (bucket, channel, wait) => rewrite(bucket, pointer(channel), () => forOlderApps(readSystems(bucket, channel)), wait);
// The first release after the split: each system's version so far moves from latest.json into its own file, never over one.
function giveOwnFiles(bucket, channel) {
  const latest = bucket.get(pointer(channel))?.value;
  for (const system of Object.keys(systems)) { const part = partOf(latest, system); if (part && !bucket.get(pointer(channel, system))) bucket.put(pointer(channel, system), part); }
}

const fileOf = (manifest, system) => manifest?.platforms?.[systems[system].platform]?.sha256;
// "finish" is the same build again: an earlier try got its file out and stopped before the end.
export function mayRelease(current, next, force = false) {
  if (!current || force || newer(next.version, current.version)) return 'release';
  if (current.version === next.version && fileOf(next, next.system) && fileOf(current, next.system) === fileOf(next, next.system)) return 'finish';
  throw new Error(`${next.system} already has ${current.version} on ${next.channel}, so no installed app would take ${next.version}. ${current.version === next.version ? 'A changed build needs a higher version; the other systems are not affected.' : 'Raise the version.'}`);
}

export async function publishSystem({ bucket, manifest, folder, force = false, wait = pause }) {
  const { channel, system, version } = manifest, key = pointer(channel, system);
  giveOwnFiles(bucket, channel);
  // The installers go first: until the small file names them, no app looks at them, so an upload that stops half way changes nothing.
  if (mayRelease(bucket.get(key)?.value, manifest, force) === 'release') {
    bucket.upload(folder, version);
    await rewrite(bucket, key, current => mayRelease(current, manifest, force) === 'release' ? manifest : null, wait);
  }
  await refreshLatest(bucket, channel, wait);
}

export function withNotes(current, version, notes) {
  if (!String(notes || '').trim()) throw new Error('Release notes are empty. Write what changed.');
  if (!current?.version) throw new Error('The channel has no published version to correct.');
  if (current.version !== version) throw new Error(`The channel ships ${current.version}, not ${version}; only the notes of the current version can be changed.`);
  return { ...current, notes };
}

export async function correctNotes({ bucket, channel, version, notes, system = '', wait = pause }) {
  known(channel, channels, 'Channel'); if (system) known(system, Object.keys(systems), 'System');
  giveOwnFiles(bucket, channel);
  const live = readSystems(bucket, channel), asked = system ? [system] : Object.keys(systems), changed = asked.filter(name => live[name]?.version === version);
  if (!changed.length) withNotes(asked.map(name => live[name]).filter(Boolean).reduce((top, file) => !top || newer(file.version, top.version) ? file : top, null), version, notes);
  for (const name of changed) await rewrite(bucket, pointer(channel, name), current => withNotes(current, version, notes), wait);
  await refreshLatest(bucket, channel, wait);
  return changed;
}

export function versionsToDelete(listed, keep = 3, pinned = []) {
  const versions = [...new Set(listed)].filter(version => /^\d+\.\d+\.\d+$/.test(version)).sort((a, b) => newer(a, b) ? -1 : newer(b, a) ? 1 : 0);
  const kept = new Set([...versions.slice(0, Math.max(1, keep)), ...pinned]);
  return versions.filter(version => !kept.has(version));
}

// Kept whatever its age: every version a system has now, and one with a file from the last day, which may still be on its way out.
export function prune({ bucket, keep, now = Date.now(), say = console.log }) {
  const listed = bucket.list(), fresh = listed.filter(file => !(now - file.at > 24 * 3600 * 1000)).map(file => file.version);
  const live = channels.flatMap(channel => [bucket.get(pointer(channel))?.value, ...Object.values(readSystems(bucket, channel))]).map(file => file?.version).filter(Boolean);
  const gone = versionsToDelete(listed.map(file => file.version), keep, [...live, ...fresh]);
  for (const version of gone) { say(`Deleting old release ${version}`); bucket.remove(version); }
  say(gone.length ? `Deleted ${gone.length} older version(s).` : `Nothing to delete: ${new Set(listed.map(file => file.version)).size} version(s) in the bucket.`);
}

// Null: there is no such file. S3 says 403 for a missing file in a bucket that may not be listed.
const published = async (baseUrl, key) => {
  const response = await fetch(`${baseUrl}/${key}?t=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
  if ([403, 404].includes(response.status)) return null;
  if (!response.ok) throw new Error(`${baseUrl}/${key} answered ${response.status}.`);
  return response.json();
};

// The public address can serve the old file for a few seconds after the upload: look again for up to two minutes.
async function seen(baseUrl, key, right, what) {
  for (let attempt = 0; attempt < 12; attempt++) {
    if (attempt) await pause(10);
    const live = await published(baseUrl, key).catch(() => null);
    if (live && right(live)) return live;
  }
  throw new Error(`${baseUrl}/${key} does not show ${what} after the upload. Check the bucket's public address, then run this job again.`);
}

async function confirm(baseUrl, manifest) {
  const { version, channel, system } = manifest, sha = fileOf(manifest, system);
  const live = await seen(baseUrl, pointer(channel, system), file => fileOf(file, system) === sha, `${system} ${version}`), update = live.platforms[systems[system].platform];
  await seen(baseUrl, pointer(channel), file => file.downloads?.some(download => download.sha256 === sha), `${system} ${version}`);
  const response = await fetch(update.url, { signal: AbortSignal.timeout(15 * 60000) });
  if (!response.ok) throw new Error(`The published installer did not download (${response.status}): ${update.url}`);
  verifyInstaller(Buffer.from(await response.arrayBuffer()), update);
  for (const { url } of live.downloads) if ((await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(60000) })).status !== 200) throw new Error(`A published ${system} file is not reachable: ${url}`);
}

export function readArgs(argv) {
  const strings = ['files', 'system', 'channel', 'notes', 'out', 'version', 'keep'], flags = ['upload', 'force', 'check', 'prune-only', 'notes-only'];
  const { values } = parseArgs({ args: argv, strict: true, allowPositionals: false,
    options: Object.fromEntries([...strings.map(name => [name, { type: 'string' }]), ...flags.map(name => [name, { type: 'boolean' }])]) });
  return values;
}

async function main() {
  const options = readArgs(process.argv.slice(2)), { files, system = '', channel = 'stable', notes = '', version = '' } = options;
  const keep = Number(options.keep) || 3, baseUrl = (process.env.RELEASE_BASE_URL || downloadsUrl).replace(/\/+$/, '');
  known(channel, channels, 'Channel'); if (system) known(system, Object.keys(systems), 'System');
  if (options['prune-only']) return prune({ bucket: openBucket(), keep });
  if (options['notes-only']) {
    const changed = await correctNotes({ bucket: openBucket(), channel, version, notes, system });
    for (const name of changed) await seen(baseUrl, pointer(channel, name), file => file.version === version && file.notes === notes, 'the new notes');
    return console.log(`Notes of Rex Desk ${version} on ${channel} updated for ${changed.join(', ')}.`);
  }
  if (options.check) {
    known(system, Object.keys(systems), 'System');
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Pass --version, like 0.3.0.');
    let live; try { live = await published(baseUrl, pointer(channel, system)) || partOf(await published(baseUrl, pointer(channel)), system); }
    catch (error) { return console.log(`::warning::The version ${system} has now could not be read (${error.message}). It is checked again before anything is uploaded.`); }
    mayRelease(live, { version, channel, system });
    return console.log(`${system} has ${live?.version || 'no version'} on ${channel}; ${version} may go out.`);
  }
  if (!files || !statSync(files).isDirectory()) throw new Error('Pass --files <folder holding the built installers>.');
  const pem = process.env.REX_RELEASE_KEY_PEM || readFileSync(process.env.REX_RELEASE_KEY || path.join(os.homedir(), '.rex-desk', 'release-signing-key.pem'), 'utf8');
  const out = options.out || mkdtempSync(path.join(os.tmpdir(), 'rex-desk-release-')), chosen = system ? [system] : systemsIn(files);
  if (!chosen.length) throw new Error(`No installers in ${files}.`);
  if (options.upload && chosen.length > 1) throw new Error(`Upload one system at a time: pass --system with one of ${chosen.join(', ')}.`);
  for (const name of chosen) {
    const manifest = stageRelease({ files, out, system: name, channel, notes, baseUrl, privateKey: createPrivateKey(pem) });
    console.log(`Staged Rex Desk ${manifest.version} for ${name} (${channel}) in ${out}:\n${manifest.downloads.map(download => `  ${download.name}`).join('\n')}`);
    if (!options.upload) continue;
    const bucket = openBucket();
    await publishSystem({ bucket, manifest, folder: path.join(out, 'releases', manifest.version), force: options.force });
    await confirm(baseUrl, manifest);
    try { prune({ bucket, keep }); } catch (error) { console.log(`Cleanup skipped (the release itself is published): ${error.message}`); }
    console.log(`Published Rex Desk ${manifest.version} for ${name} to ${baseUrl}/${pointer(channel, name)}. Installed apps on ${channel} update within six hours, or at Settings → Updates → Check now.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exit(1); });
