// Cloudflare R2 or AWS S3; both speak the S3 API.
// Usage: node scripts/release-desktop.mjs --files <folder> [--channel stable|beta] [--notes "What changed"] [--out <folder>] [--upload] [--force] [--keep <n>]
import path from 'node:path';
import os from 'node:os';
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { downloadsUrl, newer, updaters, verifyInstaller } from '../src/updates.js';

export const channels = ['stable', 'beta'];
const installerTypes = /\.(exe|msi|zip|dmg|tar\.gz|deb|AppImage)$/i;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const walk = folder => readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(folder, entry.name)) : [path.join(folder, entry.name)]);

export function stageRelease({ files, out, channel = 'stable', notes = '', baseUrl = downloadsUrl, privateKey, publicKey, now = new Date() }) {
  if (!channels.includes(channel)) throw new Error(`Channel must be one of: ${channels.join(', ')}.`);
  const found = walk(files).filter(file => installerTypes.test(file));
  const setups = found.filter(file => /-setup\.exe$/i.test(file));
  if (setups.length !== 1) throw new Error(`Expected one Windows installer (*-setup.exe) in ${files}, found ${setups.length}.`);
  const version = path.basename(setups[0]).match(/_(\d+\.\d+\.\d+)_/)?.[1];
  if (!version) throw new Error(`No version in the installer name ${path.basename(setups[0])}.`);
  const base = baseUrl.replace(/\/+$/, ''), folder = path.join(out, 'releases', version);
  mkdirSync(folder, { recursive: true });
  const platforms = {};
  const downloads = found.map(file => {
    const name = path.basename(file).replace(/^Rex[ .]Desk/, 'Rex-Desk').replaceAll(' ', '-'), bytes = readFileSync(file);
    copyFileSync(file, path.join(folder, name));
    const download = { name, url: `${base}/releases/${version}/${name}`, sha256: sha256(bytes), size: bytes.length };
    const platform = Object.keys(updaters).find(key => name.toLowerCase().endsWith(updaters[key]));
    if (platform) {
      platforms[platform] = { url: download.url, sha256: download.sha256, signature: sign(null, bytes, privateKey).toString('base64') };
      verifyInstaller(bytes, platforms[platform], publicKey);
    }
    return download;
  }).sort((a, b) => a.name.localeCompare(b.name));
  // The Windows entry is repeated at the top for the apps up to 0.0.2, which read it there.
  const manifest = { version, channel, notes, publishedAt: now.toISOString(), ...platforms['win32-x64'], platforms, downloads };
  mkdirSync(path.join(out, channel), { recursive: true });
  writeFileSync(path.join(out, channel, 'latest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

export function withNotes(current, version, notes) {
  if (!String(notes || '').trim()) throw new Error('Release notes are empty. Write what changed.');
  if (!current?.version) throw new Error('The channel has no published latest.json to correct.');
  if (current.version !== version) throw new Error(`The channel ships ${current.version}, not ${version}; only the notes of the current version can be changed.`);
  return { ...current, notes };
}

export function versionsToDelete(listed, keep = 3, pinned = []) {
  const versions = [...new Set(listed)].filter(version => /^\d+\.\d+\.\d+$/.test(version)).sort((a, b) => newer(a, b) ? -1 : newer(b, a) ? 1 : 0);
  const kept = new Set([...versions.slice(0, Math.max(1, keep)), ...pinned]);
  return versions.filter(version => !kept.has(version));
}

const published = async (baseUrl, channel) => {
  const response = await fetch(`${baseUrl}/${channel}/latest.json?t=${Date.now()}`, { signal: AbortSignal.timeout(20000) }).catch(() => null);
  return response?.ok ? response.json() : null;
};

function awsFor() {
  const bucket = process.env.RELEASE_S3_BUCKET;
  if (!bucket) throw new Error('Set RELEASE_S3_BUCKET (and AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY; RELEASE_S3_ENDPOINT for R2) to upload.');
  const endpoint = process.env.RELEASE_S3_ENDPOINT ? ['--endpoint-url', process.env.RELEASE_S3_ENDPOINT] : [];
  // R2 has one region called "auto" and rejects the extra checksums newer AWS CLIs send by default.
  // Each installer goes up in one piece: R2 now and then loses a part of a file sent in parallel pieces, and the whole upload fails.
  const settings = path.join(mkdtempSync(path.join(os.tmpdir(), 'rex-desk-aws-')), 'config');
  writeFileSync(settings, ['[default]', 's3 =', '  multipart_threshold = 4GB', ''].join('\n'));
  const env = { ...process.env, AWS_CONFIG_FILE: settings, AWS_DEFAULT_REGION: process.env.RELEASE_S3_REGION || process.env.AWS_DEFAULT_REGION || 'auto',
    AWS_REQUEST_CHECKSUM_CALCULATION: 'when_required', AWS_RESPONSE_CHECKSUM_VALIDATION: 'when_required' };
  const aws = (args, capture = false) => execFileSync('aws', ['s3', ...args, ...endpoint], { stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', env, encoding: 'utf8' });
  return { aws, bucket };
}

function upload(out, manifest) {
  const { aws, bucket } = awsFor();
  aws(['cp', path.join(out, 'releases', manifest.version), `s3://${bucket}/releases/${manifest.version}`, '--recursive', '--cache-control', 'public, max-age=31536000, immutable']);
  aws(['cp', path.join(out, manifest.channel, 'latest.json'), `s3://${bucket}/${manifest.channel}/latest.json`, '--content-type', 'application/json', '--cache-control', 'no-cache']);
}

async function prune(baseUrl, keep) {
  const { aws, bucket } = awsFor();
  const listed = aws(['ls', `s3://${bucket}/releases/`], true).split(/\r?\n/).map(line => line.match(/PRE\s+(\S+?)\/?\s*$/)?.[1]).filter(Boolean);
  const pinned = (await Promise.all(channels.map(channel => published(baseUrl, channel)))).map(item => item?.version).filter(Boolean);
  const gone = versionsToDelete(listed, keep, pinned);
  for (const version of gone) { console.log(`Deleting old release ${version}`); aws(['rm', `s3://${bucket}/releases/${version}/`, '--recursive']); }
  console.log(gone.length ? `Kept the newest ${keep}; deleted ${gone.length} older version(s).` : `Nothing to delete: ${new Set(listed).size} version(s) in the bucket.`);
}

async function confirm(baseUrl, manifest) {
  // The public address can serve the old pointer for a few seconds after the upload: look again for up to two minutes.
  let live = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    live = await published(baseUrl, manifest.channel);
    if (live?.version === manifest.version) break;
    await new Promise(resolve => setTimeout(resolve, 10000));
  }
  if (live?.version !== manifest.version) throw new Error(`${baseUrl}/${manifest.channel}/latest.json does not show ${manifest.version} after the upload. Check the bucket's public address.`);
  const response = await fetch(live.url, { signal: AbortSignal.timeout(15 * 60000) });
  if (!response.ok) throw new Error(`The published installer did not download (${response.status}): ${live.url}`);
  verifyInstaller(Buffer.from(await response.arrayBuffer()), live);
  for (const [platform, update] of Object.entries(live.platforms)) if ((await fetch(update.url, { method: 'HEAD' })).status !== 200) throw new Error(`The published ${platform} update is not reachable: ${update.url}`);
}

async function correctNotes(baseUrl, channel, version, notes) {
  if (!channels.includes(channel)) throw new Error(`Channel must be one of: ${channels.join(', ')}.`);
  const manifest = withNotes(await published(baseUrl, channel), version, notes);
  const { aws, bucket } = awsFor(), file = path.join(mkdtempSync(path.join(os.tmpdir(), 'rex-desk-notes-')), 'latest.json');
  writeFileSync(file, JSON.stringify(manifest, null, 2));
  aws(['cp', file, `s3://${bucket}/${channel}/latest.json`, '--content-type', 'application/json', '--cache-control', 'no-cache']);
  for (let attempt = 0; attempt < 12; attempt++) {
    const live = await published(baseUrl, channel);
    if (live?.version === version && live.notes === notes) { console.log(`Notes of Rex Desk ${version} on ${channel} updated.`); return; }
    await new Promise(resolve => setTimeout(resolve, 10000));
  }
  throw new Error(`${baseUrl}/${channel}/latest.json does not show the new notes after the upload.`);
}

export function readArgs(argv) {
  const strings = ['files', 'channel', 'notes', 'out', 'version', 'keep'], flags = ['upload', 'force', 'prune-only', 'notes-only'];
  const { values } = parseArgs({ args: argv, strict: true, allowPositionals: false,
    options: Object.fromEntries([...strings.map(name => [name, { type: 'string' }]), ...flags.map(name => [name, { type: 'boolean' }])]) });
  return values;
}

async function main() {
  const options = readArgs(process.argv.slice(2)), value = name => options[name.slice(2)] || '', args = { includes: name => options[name.slice(2)] === true };
  const keep = Number(value('--keep')) || 3, baseUrl = (process.env.RELEASE_BASE_URL || downloadsUrl).replace(/\/+$/, '');
  if (args.includes('--prune-only')) return prune(baseUrl, keep);
  if (args.includes('--notes-only')) return correctNotes(baseUrl, value('--channel') || 'stable', value('--version'), value('--notes'));
  const files = value('--files'), channel = value('--channel') || 'stable';
  if (!files || !statSync(files).isDirectory()) throw new Error('Pass --files <folder holding the built installers>.');
  const pem = process.env.REX_RELEASE_KEY_PEM || readFileSync(process.env.REX_RELEASE_KEY || path.join(os.homedir(), '.rex-desk', 'release-signing-key.pem'), 'utf8');
  const out = value('--out') || mkdtempSync(path.join(os.tmpdir(), 'rex-desk-release-'));
  const manifest = stageRelease({ files, out, channel, notes: value('--notes'), baseUrl, privateKey: createPrivateKey(pem) });
  console.log(`Staged Rex Desk ${manifest.version} (${channel}) in ${out}:\n${manifest.downloads.map(download => `  ${download.name}`).join('\n')}`);
  if (!args.includes('--upload')) return;
  const current = await published(baseUrl, channel);
  if (current && !newer(manifest.version, current.version) && !args.includes('--force')) throw new Error(`${channel} already has ${current.version}; ${manifest.version} is not newer, so no installed app would take it. Raise the version.`);
  upload(out, manifest);
  await confirm(baseUrl, manifest);
  await prune(baseUrl, keep).catch(error => console.log(`Cleanup skipped (the release itself is published): ${error.message}`));
  console.log(`Published Rex Desk ${manifest.version} to ${baseUrl}/${channel}/latest.json. Installed apps on ${channel} update within six hours, or at Settings → Updates → Check now.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exit(1); });
