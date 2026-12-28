import path from 'node:path';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync, statfsSync } from 'node:fs';
import os from 'node:os';

const INSTALL_ROOM = 500 * 1024 * 1024;
export const freeSpace = folder => { try { const disk = statfsSync(folder); return Number(disk.bavail) * Number(disk.bsize); } catch { return Infinity; } };
const driveOf = folder => { const resolved = path.resolve(String(folder || '.')); return /^[a-z]:/i.test(resolved) ? resolved.slice(0, 2).toUpperCase() : resolved; };
const mb = bytes => Math.max(0, Math.round(bytes / 1048576));
export function plainProblem(error, folder, free = freeSpace) {
  const message = String(error?.message || error || '');
  if (error?.code === 'ENOSPC' || /ENOSPC|no space left/i.test(message)) { const left = folder ? free(folder) : Infinity; return `The ${driveOf(folder)} drive is full${Number.isFinite(left) ? ` (${mb(left)} MB free)` : ''}. Free some space, then try again.`; }
  return message;
}
import { spawn } from 'node:child_process';
import { selectCommand } from './open-default.js';

const releaseKeys = ['MCowBQYDK2VwAyEAJmCa3mqqjlD4lVjyGWHafrS3Sye2kdJDtyPJ1WndQtw=', 'MCowBQYDK2VwAyEA6MpHcyNjV9KlhtbrEsVhnAh+xCmlLoOXY0bJduoeXjk=']
  .map(key => createPublicKey(`-----BEGIN PUBLIC KEY-----
${key}
-----END PUBLIC KEY-----`));
export const downloadsUrl = 'https://downloads.rexdesk.dev';
// Each system has its own file, so it gets a version as soon as that system's build is out. latest.json is for older apps.
export const updateFiles = { 'win32-x64': 'latest-windows.json', 'darwin-arm64': 'latest-macos.json', 'linux-x64': 'latest-linux.json' };
const manifestUrls = platform => process.env.REX_UPDATE_MANIFEST ? [process.env.REX_UPDATE_MANIFEST] : [updateFiles[platform], 'latest.json'].map(name => `${downloadsUrl}/${process.env.REX_UPDATE_CHANNEL || 'stable'}/${name}`);

export function newer(candidate, current) {
  const parts = value => String(value || '').replace(/^v/, '').split('.').map(part => Number.parseInt(part, 10) || 0);
  const [a, b] = [parts(candidate), parts(current)];
  for (let index = 0; index < Math.max(a.length, b.length); index++) if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) > (b[index] || 0);
  return false;
}
const SECURITY = /EPERM|EACCES|UNKNOWN|blocked|policy|virus|denied/i;
const BLOCKED = "This computer's security stopped the installer, so Rex Desk was not updated.";
export function verifyInstaller(bytes, manifest, key = releaseKeys) {
  if (createHash('sha256').update(bytes).digest('hex') !== manifest.sha256) throw new Error('The downloaded update does not match its published checksum.');
  if (![key].flat().some(trusted => verify(null, bytes, trusted, Buffer.from(manifest.signature || '', 'base64')))) throw new Error('The downloaded update is not signed by the Rex Desk release key.');
}

// Keys are Node's platform and processor names, as in "platforms" of an update file; suffixes are lower case.
const manualDownloads = { 'darwin-arm64': '.dmg', 'linux-x64': '.appimage' };
// A Mac app run from a disk image or App Translocation cannot replace itself: it must be moved into Applications first.
export const macAppNeedsMove = app => /^\/Volumes\//.test(String(app || '')) || /\/AppTranslocation\//.test(String(app || ''));
export const updaters = { 'win32-x64': '-setup.exe', 'darwin-arm64': '.app.tar.gz', 'linux-x64': '.appimage' };
const appImageOf = (env = process.env) => String(env.APPIMAGE || '');
export const fromMsi = (executable, env = process.env) => {
  const file = path.win32.resolve(String(executable || '')).toLowerCase();
  return [env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)']].filter(Boolean).some(folder => file.startsWith(path.win32.resolve(folder).toLowerCase() + path.win32.sep));
};

const quoted = value => `'${String(value).replaceAll("'", `'\\''`)}'`;
export function macInstallScript({ serverPid, archive, app, log }) {
  return `#!/bin/sh
exec >${quoted(log)} 2>&1
APP=${quoted(app)}
tries=0; while kill -0 ${Number(serverPid)} 2>/dev/null && [ $tries -lt 120 ]; do sleep 0.5; tries=$((tries+1)); done
pkill -f "$APP/Contents/" ; sleep 2
WORK=$(mktemp -d "$(dirname "$APP")/.rex-desk-update.XXXXXX") || { echo "Cannot write beside $APP"; echo "helper: stopped: Rex Desk cannot write in the folder it is in."; open "$APP"; exit 1; }
if tar -xzf ${quoted(archive)} -C "$WORK" && NEW=$(find "$WORK" -maxdepth 1 -name '*.app' | head -1) && [ -n "$NEW" ] && mv "$APP" "$WORK/old" ; then
  if mv "$NEW" "$APP"; then xattr -cr "$APP" 2>/dev/null; echo "Updated $APP"; else mv "$WORK/old" "$APP"; echo "Swap failed, kept the old app"; echo "helper: stopped: The new version could not replace the old one."; fi
else echo "Unpack failed, kept the old app"; echo "helper: stopped: The downloaded update could not be unpacked or moved into place."; fi
rm -rf "$WORK"
open "$APP"
`;
}

export function appImageInstallScript({ serverPid, update, appImage, log }) {
  return `#!/bin/sh
exec >${quoted(log)} 2>&1
APP=${quoted(appImage)}
tries=0; while kill -0 ${Number(serverPid)} 2>/dev/null && [ $tries -lt 120 ]; do sleep 0.5; tries=$((tries+1)); done
pkill -f "$APP" ; sleep 2
NEW="$APP.new"
if cp ${quoted(update)} "$NEW" && chmod 755 "$NEW" && mv -f "$NEW" "$APP"; then echo "Updated $APP"; else rm -f "$NEW"; echo "Swap failed, kept the old AppImage"; echo "helper: stopped: The new AppImage could not replace the old one."; fi
nohup "$APP" >/dev/null 2>&1 &
`;
}

export class Updates {
  constructor(dataDirectory, { fetcher = fetch, version = process.env.REX_DESK_VERSION, executable = process.env.REX_DESK_EXE, key = releaseKeys, platform = `${process.platform}-${process.arch}`, appImage = appImageOf(), msi = fromMsi } = {}) {
    // On Linux only an AppImage updates itself, and the file to swap is the AppImage, not the program inside its mount.
    if (platform.startsWith('linux')) { executable = appImage || ''; if (!appImage) platform = `${platform}-deb`; }
    if (platform.startsWith('win32') && executable && msi(executable)) platform = `${platform}-msi`;
    Object.assign(this, { fetcher, version, executable, key, platform, directory: path.join(dataDirectory, 'updates') });
    this.state = { supported: Boolean(version && executable && updaters[platform]), current: version || '', checkedAt: '', available: null, ready: false, error: '', installFailed: null };
    this.state.installFailed = this.lastInstall();
  }
  lastInstall() {
    if (!this.state.supported) return null;
    const settingsFile = path.join(this.directory, 'install-update.json');
    let settings; try { settings = JSON.parse(readFileSync(settingsFile, 'utf8')); } catch { return null; }
    if (!settings?.version || !newer(settings.version, this.version)) { rmSync(settingsFile, { force: true }); return null; }
    let log = ''; try { log = readFileSync(path.join(this.directory, 'install-update.log'), 'utf8'); } catch {}
    const installer = String(settings.installer || ''), gone = !installer || !existsSync(installer);
    const helper = !this.platform.startsWith('win32'), mark = helper ? 'helper: stopped: ' : 'installer: stopped: ';
    const stopped = (log.match(new RegExp(`${mark}(.+)`, 'g')) || []).at(-1)?.slice(mark.length).trim() || '';
    // Security software either refuses the start or ends the installer before its first line: both leave no installer line.
    const refused = new RegExp(`server: the installer did not start: .*(?:${SECURITY.source})`, 'i').test(log), vanished = /server: the server started the installer/.test(log) && !/ installer: /.test(log);
    // Which program still had a file open: the last such line counts only when that is why the installer stopped.
    const held = /^a file of Rex Desk is still open/.test(stopped) ? (log.match(/ installer: in the way: (?:close|restart).*/g) || ['']).at(-1).match(/in the way: (close|restart) ?(.*)$/) : null;
    const inTheWay = held ? { name: held[2].trim().slice(0, 120), close: held[1] === 'close' } : null;
    const why = gone ? 'gone' : helper || stopped ? 'not-installed' : refused || vanished ? 'blocked' : /server: the installer did not start:/.test(log) ? 'not-started' : 'not-installed';
    const manual = helper && /^https:\/\//.test(String(settings.manual || '')) ? String(settings.manual) : '';
    const heldReason = inTheWay && `A file of Rex Desk was still open in ${inTheWay.name || 'another program'}, so the update stopped. ${inTheWay.close ? `Close ${inTheWay.name}` : 'Restart the computer'}, then try again.`;
    const reason = why === 'gone' ? 'The downloaded installer is gone, so the update could not run. Check for updates to download it again.'
      : why === 'blocked' ? BLOCKED
      : why === 'not-started' ? 'The installer did not start. Press Install manually to run it yourself.'
        : heldReason || (stopped ? `The installer stopped: ${stopped}` : 'The update did not install. Press Install manually to run the installer yourself.');
    if (helper) return { version: String(settings.version), why: manual ? 'not-installed' : why, reason: stopped ? `The update stopped: ${stopped}` : 'The update did not install.', stopped, helper: this.platform.startsWith('darwin') ? 'mac' : 'linux', manual, installer: gone ? '' : installer, log: log.trim().split(/\r?\n/).slice(-6).join('\n') };
    return { version: String(settings.version), why, reason, stopped, ...(inTheWay ? { inTheWay } : {}), installer: gone ? '' : installer, log: log.trim().split(/\r?\n/).slice(-6).join('\n') };
  }
  note(text) { try { mkdirSync(this.directory, { recursive: true }); appendFileSync(path.join(this.directory, 'install-update.log'), `${new Date().toISOString().slice(0, 19)} server: ${text}\r\n`); } catch {} }
  status() {
    const free = (this.freeSpace || freeSpace)(existsSync(this.directory) ? this.directory : path.dirname(this.directory));
    const disk = this.state.supported && free < INSTALL_ROOM ? `The ${driveOf(this.directory)} drive is almost full (${mb(free)} MB free). Rex Desk needs 500 MB to update. Free some space, then try again.` : '';
    return { ...this.state, problem: this.startProblem || disk || (/free space|drive is full/i.test(this.state.error) ? this.state.error : '') };
  }
  async check() {
    if (!this.state.supported || this.checking) return this.status();
    this.checking = true;
    try {
      // Asked with the last answer's ETag: while nothing is new the bucket answers 304 with no body, so checking often is cheap.
      let response, address;
      for (address of manifestUrls(this.platform)) {
        const headers = this.etag && this.etagOf === address && this.state.checkedAt ? { 'If-None-Match': this.etag } : {};
        response = await this.fetcher(address, { redirect: 'follow', signal: AbortSignal.timeout(20000), headers });
        // S3 says 403 for a missing file in a bucket that may not be listed.
        if (![403, 404].includes(response.status)) break;
      }
      if (response.status === 304) { Object.assign(this.state, { checkedAt: new Date().toISOString(), error: '' }); return this.status(); }
      const etag = response.headers?.get?.('etag') || ''; this.etag = ''; this.etagOf = address;
      if (response.status === 404) { Object.assign(this.state, { checkedAt: new Date().toISOString(), available: null, error: '' }); return this.status(); }
      if (!response.ok) throw new Error(`Update check failed (${response.status}).`);
      const manifest = await response.json();
      Object.assign(this.state, { checkedAt: new Date().toISOString(), error: '' });
      if (!newer(manifest.version, this.version)) { Object.assign(this.state, { available: null, ready: false }); this.etag = etag; return this.status(); }
      const update = manifest.platforms?.[this.platform];
      if (!update) { Object.assign(this.state, { available: null, ready: false }); return this.status(); }
      this.state.available = { version: manifest.version, notes: String(manifest.notes || '').slice(0, 4000), publishedAt: manifest.publishedAt || '' };
      const ending = manualDownloads[this.platform], manual = ending && (manifest.downloads || []).find(item => String(item?.name || '').toLowerCase().endsWith(ending) && /^https:\/\//.test(String(item?.url || '')));
      if (manual) this.state.available.manual = String(manual.url);
      await this.download(manifest.version, update);
      this.etag = etag;
    } catch (error) { this.state.error = plainProblem(error, this.directory, this.freeSpace || freeSpace); }
    finally { this.checking = false; }
    return this.status();
  }
  async download(version, update) {
    const file = path.join(this.directory, `Rex-Desk-${String(version).replace(/[^0-9.]/g, '')}${updaters[this.platform]}`);
    if (this.file === file && this.state.ready) return;
    mkdirSync(this.directory, { recursive: true });
    for (const name of readdirSync(this.directory)) if (/^Rex-Desk-.+-setup\.exe$|^Rex-Desk-.+\.app\.tar\.gz$|^Rex-Desk-.+\.appimage$/i.test(name) && path.join(this.directory, name) !== file) rmSync(path.join(this.directory, name), { force: true });
    let bytes = existsSync(file) ? readFileSync(file) : null;
    if (!bytes) {
      const free = (this.freeSpace || freeSpace)(this.directory), need = Math.max(INSTALL_ROOM, 2 * (Number(update.size) || 0));
      if (free < need) throw new Error(`Not enough free space to download the update: ${mb(free)} MB free on the ${driveOf(this.directory)} drive, and it needs ${mb(need)} MB. Free some space and Rex Desk tries again by itself.`);
      const response = await this.fetcher(update.url, { redirect: 'follow', signal: AbortSignal.timeout(15 * 60000) });
      if (!response.ok) throw new Error(`Update download failed (${response.status}).`);
      const total = Number(response.headers?.get?.('content-length')) || 0, parts = [];
      this.state.downloading = { version, received: 0, total };
      try {
        if (response.body?.getReader) {
          const reader = response.body.getReader();
          for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(Buffer.from(value)); this.state.downloading = { version, received: this.state.downloading.received + value.length, total }; this.onProgress?.(); }
          bytes = Buffer.concat(parts);
        } else bytes = Buffer.from(await response.arrayBuffer());
      } finally { this.state.downloading = null; }
    }
    try { verifyInstaller(bytes, update, this.key); } catch (error) { rmSync(file, { force: true }); throw error; }
    try { writeFileSync(file, bytes); } catch (error) { rmSync(file, { force: true }); throw new Error(plainProblem(error, this.directory, this.freeSpace || freeSpace)); } this.file = file; this.state.ready = true;
  }
  // The installer is started detached by this server, never through a PowerShell/Task Scheduler helper (Kaspersky blocked it).
  async install({ language = '' } = {}) {
    if (this.installing) throw new Error('The update is already installing. Rex Desk restarts by itself when it is done.');
    this.installing = true; this.language = ['en', 'km', 'ko'].includes(language) ? language : '';
    try { return await this.startInstall(); } catch (error) { this.installing = false; throw error; }
  }
  async startInstall() {
    if (!this.state.ready || !this.file) throw new Error('No checked update is ready yet.');
    for (const folder of [os.tmpdir(), this.executable ? path.dirname(this.executable) : ''].filter(Boolean)) {
      const free = (this.freeSpace || freeSpace)(folder);
      if (free < INSTALL_ROOM) throw new Error(`Not enough free space to install the update: ${mb(free)} MB free on the ${driveOf(folder)} drive, and it needs 500 MB. Free some space, then press Update now again.`);
    }
    this.state.installFailed = null;
    rmSync(path.join(this.directory, 'install-update.log'), { force: true });
    const version = this.state.available?.version || '';
    this.note(`installing ${version} from ${this.file}`);
    if (this.platform.startsWith('darwin')) {
      // The executable is "Rex Desk.app/Contents/MacOS/rex-desk"; the app is the folder three levels up.
      const app = path.posix.resolve(this.executable, '../../..');
      if (macAppNeedsMove(app)) throw new Error('Rex Desk is running from the disk image or a temporary copy, so it cannot update itself. Move Rex Desk into your Applications folder, open it from there, then update.');
      this.remember(version, app);
      const helper = path.join(this.directory, 'install-update.sh');
      writeFileSync(helper, macInstallScript({ serverPid: process.pid, archive: this.file, app, log: path.join(this.directory, 'install-update.log') }));
      const child = (this.spawner || spawn)('/bin/sh', [helper], { detached: true, stdio: 'ignore' }); child.on?.('error', error => this.note(`the installer did not start: ${error.message}`)); child.unref();
      return 'helper';
    }
    if (this.platform.startsWith('linux')) {
      this.remember(version, this.executable);
      const helper = path.join(this.directory, 'install-update.sh');
      writeFileSync(helper, appImageInstallScript({ serverPid: process.pid, update: this.file, appImage: this.executable, log: path.join(this.directory, 'install-update.log') }));
      const child = (this.spawner || spawn)('/bin/sh', [helper], { detached: true, stdio: 'ignore' }); child.on?.('error', error => this.note(`the installer did not start: ${error.message}`)); child.unref();
      return 'helper';
    }
    const folder = path.dirname(this.executable);
    writeFileSync(path.join(this.directory, 'install-update.json'), JSON.stringify({ version, installer: this.file, app: this.executable, at: new Date().toISOString() }));
    await this.launch(folder);
    return 'server';
  }
  remember(version, app) {
    const manual = this.state.available?.manual || '';
    writeFileSync(path.join(this.directory, 'install-update.json'), JSON.stringify({ version, installer: this.file, app, at: new Date().toISOString(), ...(manual ? { manual } : {}) }));
  }
  reveal() {
    const file = this.state.installFailed?.installer || this.file || '', folder = path.resolve(this.directory);
    this.note('the person opened the installer folder to install by hand');
    if (!file || !existsSync(file) || path.dirname(path.resolve(file)) !== folder) throw new Error('The installer is not in the updates folder any more. Check for updates to download it again.');
    const windows = this.platform.startsWith('win32');
    if (windows && /["\r\n]/.test(file)) return Promise.resolve({ opened: false, folder });
    const [command, args, options] = windows ? selectCommand(path.resolve(file), { platform: 'win32' })
      : [this.platform.startsWith('darwin') ? 'open' : 'xdg-open', [folder], {}];
    return new Promise(resolve => {
      let child;
      const failed = error => { this.note(`the installer folder did not open: ${error?.message || error}`); resolve({ opened: false, folder }); };
      try { child = (this.spawner || spawn)(command, args, { ...options, detached: true, stdio: 'ignore' }); } catch (error) { failed(error); return; }
      child.once('error', failed);
      child.once('spawn', () => { child.unref(); resolve({ opened: true, file }); });
    });
  }
  // NSIS reads /D= only as the last, unquoted word, so the installer path is quoted by hand (argv0).
  launch(folder) {
    return new Promise((resolve, reject) => {
      let child;
      const failed = error => { const reason = plainProblem(error, this.directory, this.freeSpace || freeSpace); this.note(`the installer did not start: ${reason}`);
        if (SECURITY.test(`${error?.code || ''} ${reason}`)) { this.state.installFailed = { version: this.state.available?.version || '', why: 'blocked', reason: BLOCKED, stopped: '', installer: this.file, log: '' }; reject(new Error(BLOCKED)); return; }
        reject(new Error(`The installer did not start (${reason}). Press Install manually to run it yourself.`)); };
      // Runs from the updates folder: a program working in Rex Desk's own folder keeps it from being renamed.
      try { child = (this.spawner || spawn)(this.file, ['/P', '/R', `/D=${folder}`], { cwd: this.directory, env: { ...process.env, REX_INSTALL_LOG: path.join(this.directory, 'install-update.log'), REX_INSTALL_LANG: this.language || '' }, detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: true, argv0: `"${this.file}"` }); }
      catch (error) { failed(error); return; }
      child.once('error', failed);
      child.once('spawn', () => { this.note(`the server started the installer (process ${child.pid})`); child.unref(); resolve(); });
    });
  }
}
