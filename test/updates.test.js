import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { Updates, newer, verifyInstaller } from '../src/updates.js';
import { temporary } from './helpers.js';

const keys = generateKeyPairSync('ed25519');
const installer = Buffer.from('fake installer bytes');
const update = (bytes = installer, privateKey = keys.privateKey) => ({ url: 'https://example.invalid/setup.exe',
  sha256: createHash('sha256').update(bytes).digest('hex'), signature: sign(null, bytes, privateKey).toString('base64') });
const manifest = (bytes, privateKey) => ({ version: '0.3.0', notes: 'Faster QA checks', ...update(bytes, privateKey), platforms: { 'win32-x64': update(bytes, privateKey) } });
const pointer = url => /\/latest(?:-\w+)?\.json$/.test(url);
const fetcher = (published, bytes = installer) => async url => pointer(url)
  ? new Response(JSON.stringify(published)) : new Response(bytes);

test('versions compare numerically', () => {
  assert.equal(newer('0.10.0', '0.9.9'), true); assert.equal(newer('v0.2.0', '0.2.0'), false); assert.equal(newer('0.2.0', '0.3.0'), false);
});

test('an update is installed only when its checksum and release signature match', () => {
  verifyInstaller(installer, manifest(), keys.publicKey);
  assert.throws(() => verifyInstaller(Buffer.from('tampered'), manifest(), keys.publicKey), /checksum/);
  const stranger = generateKeyPairSync('ed25519');
  assert.throws(() => verifyInstaller(installer, manifest(installer, stranger.privateKey), keys.publicKey), /not signed/);
});

test('the installed app downloads and verifies a newer release, and ignores the same or older version', async () => {
  const data = temporary('updates');
  const updates = new Updates(data, { version: '0.2.0', executable: 'C:/Rex Desk/rex-desk.exe', key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
  const status = await updates.check();
  assert.equal(status.available.version, '0.3.0'); assert.equal(status.ready, true);
  assert.ok(existsSync(path.join(data, 'updates', 'Rex-Desk-0.3.0-setup.exe')));

  const forged = new Updates(temporary('forged'), { version: '0.2.0', executable: 'x', key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest(), Buffer.from('swapped')) });
  const refused = await forged.check();
  assert.equal(refused.ready, false); assert.match(refused.error, /checksum/);

  const current = new Updates(temporary('current'), { version: '0.3.0', executable: 'x', key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
  assert.equal((await current.check()).available, null);
  const source = new Updates(temporary('source'), { version: '', executable: '', fetcher: fetcher(manifest()) });
  assert.equal((await source.check()).supported, false, 'A source checkout never self-updates');
  const linux = new Updates(temporary('linux'), { version: '0.2.0', executable: '/opt/rex-desk', platform: 'linux-x64', fetcher: fetcher(manifest()) });
  assert.equal((await linux.check()).supported, false, 'A computer with no update file published for it never self-updates');
});

test('checking often is cheap: an unchanged release answers 304 and keeps what was found; a failed download is tried again', async () => {
  const seen = [];
  let failNext = true;
  const etagFetcher = async (url, options = {}) => {
    if (!pointer(url)) { if (failNext) { failNext = false; throw new Error('network blip'); } return new Response(installer); }
    seen.push(options.headers?.['If-None-Match'] || '');
    if (options.headers?.['If-None-Match'] === '"v3"') return new Response(null, { status: 304 });
    return new Response(JSON.stringify(manifest()), { headers: { etag: '"v3"' } });
  };
  const updates = new Updates(temporary('etag'), { version: '0.2.0', executable: 'x', key: keys.publicKey, platform: 'win32-x64', fetcher: etagFetcher });
  assert.equal((await updates.check()).ready, false, 'the first download failed');
  assert.equal((await updates.check()).ready, true, 'tried again in full, not skipped as unchanged');
  const again = await updates.check();
  assert.equal(again.ready, true); assert.equal(again.available.version, '0.3.0');
  assert.deepEqual(seen, ['', '', '"v3"']);
});

test('an app asks its own system first; without that file it takes latest.json, and keeps no mark of one for the other', async () => {
  const seen = []; let own = null;
  const updates = new Updates(temporary('own-file'), { version: '0.2.0', executable: 'x', key: keys.publicKey, platform: 'win32-x64', msi: () => false, fetcher: async (url, options = {}) => {
    if (!pointer(url)) return new Response(installer);
    const mine = url.endsWith('/latest-windows.json'), mark = options.headers?.['If-None-Match'] || ''; seen.push(`${mine ? 'own' : 'all'}${mark}`);
    if (mine && own !== 200) return new Response('', { status: own || 404 });
    if (mark === '"m"') return new Response(null, { status: 304 });
    return new Response(JSON.stringify({ ...manifest(), version: mine ? '0.4.0' : '0.3.0' }), { headers: { etag: '"m"' } });
  } });
  assert.equal((await updates.check()).available.version, '0.3.0');
  await updates.check();
  own = 200; assert.equal((await updates.check()).available.version, '0.4.0', 'the mark of latest.json is not sent for the new file');
  own = 500; assert.match((await updates.check()).error, /500/, 'a server in trouble is not a missing file');
  assert.deepEqual(seen, ['own', 'all', 'own', 'all"m"', 'own', 'own"m"']);
});

test('only the newest installer is kept, and an update is not installed without room for it', async () => {
  const { writeFileSync: write, readdirSync: list } = await import('node:fs');
  const data = temporary('cleanup');
  const updates = new Updates(data, { version: '0.2.0', executable: 'C:/Rex Desk/rex-desk.exe', key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
  const { mkdirSync: make } = await import('node:fs'); make(path.join(data, 'updates'), { recursive: true });
  write(path.join(data, 'updates', 'Rex-Desk-0.1.0-setup.exe'), 'old'); write(path.join(data, 'updates', 'Rex-Desk-0.1.5-setup.exe'), 'old');
  assert.equal((await updates.check()).ready, true);
  assert.deepEqual(list(path.join(data, 'updates')).filter(name => name.endsWith('.exe')), ['Rex-Desk-0.3.0-setup.exe']);
  updates.freeSpace = () => 100 * 1024 * 1024;
  await assert.rejects(updates.install(), /Not enough free space to install the update: 100 MB free/);
});

const fakeSpawn = (calls, error) => (file, args, options) => {
  const child = new EventEmitter(); child.pid = 4242; child.unref = () => {};
  calls.push({ file, args, options });
  setImmediate(() => error ? child.emit('error', error) : child.emit('spawn'));
  return child;
};

test('Windows: the server starts the installer itself, detached, over the running copy (no PowerShell, no scheduled task)', async () => {
  const { readFileSync: read, readdirSync: list } = await import('node:fs');
  const data = temporary('install-folder');
  const updates = new Updates(data, { version: '0.2.0', executable: String.raw`D:\Rex Desk\rex-desk.exe`, key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
  assert.equal((await updates.check()).ready, true);
  updates.freeSpace = () => 10 * 2 ** 30;
  const calls = []; updates.spawner = fakeSpawn(calls);
  assert.equal(await updates.install(), 'server');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, path.join(data, 'updates', 'Rex-Desk-0.3.0-setup.exe'));
  assert.deepEqual(calls[0].args, ['/P', '/R', String.raw`/D=D:\Rex Desk`], 'the installer is told the folder of the running copy, and reopens it');
  assert.equal(calls[0].options.detached, true); assert.equal(calls[0].options.windowsVerbatimArguments, true, '/D= must stay unquoted');
  assert.equal(calls[0].options.argv0, `"${calls[0].file}"`, 'the installer path keeps its quotes in the command line');
  assert.equal(calls[0].options.cwd, path.join(data, 'updates'), "it runs from the updates folder, never from Rex Desk's own folder");
  assert.equal(calls[0].options.env.REX_INSTALL_LOG, path.join(data, 'updates', 'install-update.log'), 'the installer writes its steps to the same log');
  assert.equal(calls[0].options.env.REX_INSTALL_LANG, '', 'no language known: the installer goes by Windows');
  const settings = JSON.parse(read(path.join(data, 'updates', 'install-update.json'), 'utf8'));
  assert.equal(settings.app, String.raw`D:\Rex Desk\rex-desk.exe`); assert.equal(settings.version, '0.3.0');
  const files = list(path.join(data, 'updates'));
  assert.ok(!files.some(name => /\.ps1$|\.cmd$|install-now/.test(name)), `no script or leftover request: ${files}`);
  const log = read(path.join(data, 'updates', 'install-update.log'), 'utf8');
  assert.match(log, /server: installing 0\.3\.0/); assert.match(log, /the server started the installer \(process 4242\)/);
});

test('Windows: the installer window speaks the language of Rex Desk, and gets no word it does not know', async () => {
  for (const [language, handed] of [['km', 'km'], ['ko', 'ko'], ['en', 'en'], ['fr" & calc', ''], [undefined, '']]) {
    const updates = new Updates(temporary('install-language'), { version: '0.2.0', executable: String.raw`D:\Rex Desk\rex-desk.exe`, key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
    await updates.check(); updates.freeSpace = () => 10 * 2 ** 30;
    const calls = []; updates.spawner = fakeSpawn(calls);
    await updates.install({ language });
    assert.equal(calls[0].options.env.REX_INSTALL_LANG, handed);
  }
});

test('Windows: when a program kept a file of Rex Desk open, the next start names it and the one thing to do', async () => {
  const { writeFileSync: write, mkdirSync: make } = await import('node:fs');
  const data = temporary('held-install'), folder = path.join(data, 'updates'), installerFile = path.join(folder, 'Rex-Desk-0.3.0-setup.exe');
  make(folder, { recursive: true }); write(installerFile, 'setup');
  write(path.join(folder, 'install-update.json'), JSON.stringify({ version: '0.3.0', installer: installerFile }));
  const stopped = 'x installer: stopped: a file of Rex Desk is still open in another program';
  const after = (...lines) => { write(path.join(folder, 'install-update.log'), ['x server: the server started the installer (process 1)', 'x installer: started, installing into C:\\Rex Desk', ...lines, ''].join('\r\n'));
    return new Updates(data, { version: '0.2.0', executable: 'C:/Rex Desk/rex-desk.exe', key: keys.publicKey, platform: 'win32-x64' }).status().installFailed; };
  let failed = after('x installer: in the way: restart node.exe', 'x installer: in the way: close Paper Notes', stopped);
  assert.equal(failed.why, 'not-installed'); assert.deepEqual(failed.inTheWay, { name: 'Paper Notes', close: true }, 'the last one it saw');
  assert.equal(failed.reason, 'A file of Rex Desk was still open in Paper Notes, so the update stopped. Close Paper Notes, then try again.');
  failed = after('x installer: in the way: restart កម្មវិធី, node.exe', stopped);
  assert.deepEqual(failed.inTheWay, { name: 'កម្មវិធី, node.exe', close: false });
  assert.equal(failed.reason, 'A file of Rex Desk was still open in កម្មវិធី, node.exe, so the update stopped. Restart the computer, then try again.');
  assert.equal(after('x installer: in the way: restart ', stopped).reason, 'A file of Rex Desk was still open in another program, so the update stopped. Restart the computer, then try again.');
  assert.equal(after(stopped).inTheWay, undefined, 'nothing seen in the way: no program is named');
  failed = after('x installer: in the way: close Paper Notes', 'x installer: went on after 40000 ms: C:\\Rex Desk\\payload', 'x installer: stopped: Rex Desk could not write to its install folder, so the update stopped.');
  assert.equal(failed.inTheWay, undefined, 'it stopped for another reason'); assert.match(failed.reason, /^The installer stopped: Rex Desk could not write/);
});

test('Windows: a second install while the first is going is refused, so only one installer starts; a failed start frees it', async () => {
  const data = temporary('install-twice');
  const updates = new Updates(data, { version: '0.2.0', executable: String.raw`D:\Rex Desk\rex-desk.exe`, key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
  assert.equal((await updates.check()).ready, true);
  updates.freeSpace = () => 10 * 2 ** 30;
  const calls = []; updates.spawner = fakeSpawn(calls);
  const [first, second] = await Promise.allSettled([updates.install(), updates.install()]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected'); assert.match(second.reason.message, /already installing/);
  await assert.rejects(updates.install(), /already installing/, 'still refused after the installer started, until this server ends');
  assert.equal(calls.length, 1, 'one installer only');
  const blocked = new Updates(temporary('install-retry'), { version: '0.2.0', executable: String.raw`D:\Rex Desk\rex-desk.exe`, key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
  assert.equal((await blocked.check()).ready, true);
  blocked.freeSpace = () => 10 * 2 ** 30;
  blocked.spawner = fakeSpawn([], Object.assign(new Error('spawn EPERM'), { code: 'EPERM' }));
  await assert.rejects(blocked.install(), /security stopped the installer/);
  blocked.spawner = fakeSpawn([]);
  await blocked.install();
});

test('Windows: an installer the computer refuses to start is told as a security block at once, and any other start error as did not start', async () => {
  const { readFileSync: read } = await import('node:fs');
  const data = temporary('install-blocked');
  const updates = new Updates(data, { version: '0.2.0', executable: String.raw`D:\Rex Desk\rex-desk.exe`, key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
  assert.equal((await updates.check()).ready, true);
  updates.freeSpace = () => 10 * 2 ** 30;
  updates.spawner = fakeSpawn([], Object.assign(new Error('spawn EPERM'), { code: 'EPERM' }));
  await assert.rejects(updates.install(), /^Error: This computer's security stopped the installer, so Rex Desk was not updated\.$/);
  assert.equal(updates.status().installFailed.why, 'blocked', 'the card switches to the blocked view without a restart');
  assert.match(read(path.join(data, 'updates', 'install-update.log'), 'utf8'), /the installer did not start: spawn EPERM/);
  const open = () => new Updates(data, { version: '0.2.0', executable: String.raw`D:\Rex Desk\rex-desk.exe`, key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
  assert.equal(open().status().installFailed.why, 'blocked');
  const other = open(); assert.equal((await other.check()).ready, true); other.freeSpace = () => 10 * 2 ** 30;
  other.spawner = fakeSpawn([], Object.assign(new Error('spawn ENAMETOOLONG'), { code: 'ENAMETOOLONG' }));
  await assert.rejects(other.install(), /^Error: The installer did not start \(spawn ENAMETOOLONG\)\. Press Install manually to run it yourself\.$/);
  assert.equal(open().status().installFailed.why, 'not-started');
  assert.equal(open().status().installFailed.reason, 'The installer did not start. Press Install manually to run it yourself.');
});

test('a full drive is said in plain words: no download without room, and the card gets the reason', async () => {
  const { plainProblem } = await import('../src/updates.js');
  const data = temporary('full-drive');
  const updates = new Updates(data, { version: '0.2.0', executable: 'C:/Rex Desk/rex-desk.exe', key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
  updates.freeSpace = () => 50 * 1024 * 1024;
  const status = await updates.check();
  assert.equal(status.ready, false);
  assert.match(status.error, /Not enough free space to download the update: 50 MB free/);
  assert.match(status.problem, /drive is almost full \(50 MB free\)/);
  assert.equal(status.available.version, '0.3.0', 'the card still knows which version waits');
  updates.freeSpace = () => 10 * 2 ** 30;
  assert.equal((await updates.check()).ready, true);
  assert.equal(updates.status().problem, '');
  updates.startProblem = 'Your data was not moved. The C: drive is full.';
  assert.equal(updates.status().problem, 'Your data was not moved. The C: drive is full.');
  assert.match(plainProblem(Object.assign(new Error('ENOSPC: no space left on device, copyfile'), { code: 'ENOSPC' }), 'C:/Users/x', () => 3 * 1048576), /^The C: drive is full \(3 MB free\)\./);
  assert.equal(plainProblem(new Error('Update download failed (500).'), data), 'Update download failed (500).');
});

test('an update that did not take is told on the next start with only what is known, and the log is written by the server too', async () => {
  const { writeFileSync: write, readFileSync: read, mkdirSync: make } = await import('node:fs');
  const data = temporary('blocked-install'), folder = path.join(data, 'updates'), installerFile = path.join(folder, 'Rex-Desk-0.3.0-setup.exe');
  make(folder, { recursive: true }); write(installerFile, 'setup');
  const settings = version => write(path.join(folder, 'install-update.json'), JSON.stringify({ version, installer: installerFile }));
  const open = version => new Updates(data, { version, executable: 'C:/Rex Desk/rex-desk.exe', key: keys.publicKey, platform: 'win32-x64', fetcher: fetcher(manifest()) });
  settings('0.3.0'); write(path.join(folder, 'install-update.log'), '2026-11-25T10:00:00 server: installing 0.3.0\r\n');
  let failed = open('0.2.0').status().installFailed;
  assert.equal(failed.version, '0.3.0'); assert.equal(failed.installer, installerFile);
  assert.equal(failed.why, 'not-installed'); assert.equal(failed.reason, 'The update did not install. Press Install manually to run the installer yourself.');
  write(path.join(folder, 'install-update.log'), '');
  assert.equal(open('0.2.0').status().installFailed.why, 'not-installed', 'an empty log claims nothing');
  rmSync(path.join(folder, 'install-update.log'));
  assert.equal(open('0.2.0').status().installFailed.why, 'not-installed', 'no log at all claims nothing');
  write(path.join(folder, 'install-update.log'), 'x server: installing 0.3.0\r\nx server: the installer did not start: spawn EPERM\r\n');
  failed = open('0.2.0').status().installFailed;
  assert.equal(failed.why, 'blocked', 'a refused start is a security block'); assert.equal(failed.reason, "This computer's security stopped the installer, so Rex Desk was not updated.");
  write(path.join(folder, 'install-update.log'), 'x server: the server started the installer (process 1)\r\n');
  failed = open('0.2.0').status().installFailed;
  assert.equal(failed.why, 'blocked', 'an installer ended before its first line was stopped by security software'); assert.equal(failed.stopped, '');
  write(path.join(folder, 'install-update.log'), 'x server: the server started the installer (process 1)\r\nx installer: started, installing into C:\\Rex Desk\r\n');
  failed = open('0.2.0').status().installFailed;
  assert.equal(failed.why, 'not-installed', 'an installer that ran is not called blocked');
  assert.equal(failed.reason, 'The update did not install. Press Install manually to run the installer yourself.');
  write(path.join(folder, 'install-update.log'), ['x server: the server started the installer (process 1)', 'x installer: started, installing into C:\\Rex Desk',
    'x installer: could not rename C:\\Rex Desk\\payload to C:\\Rex Desk\\payload.old after 10 tries (Windows error 32)',
    'x installer: stopped: Rex Desk could not move its current version aside (a file in its folder is in use), so the update stopped and the current version stays. Run the update again in a minute.', ''].join('\r\n'));
  failed = open('0.2.0').status().installFailed;
  assert.equal(failed.why, 'not-installed');
  assert.match(failed.stopped, /^Rex Desk could not move its current version aside \(a file in its folder is in use\)/);
  assert.equal(failed.reason, `The installer stopped: ${failed.stopped}`);
  assert.match(failed.log, /Windows error 32/);
  rmSync(installerFile);
  failed = open('0.2.0').status().installFailed;
  assert.equal(failed.why, 'gone'); assert.match(failed.reason, /installer is gone, so the update could not run/); assert.equal(failed.installer, '');
  assert.doesNotMatch(failed.reason, /antivirus/i, 'no cause is guessed');
  assert.equal(open('0.3.0').status().installFailed, null, 'installed: forgotten');
  assert.equal(existsSync(path.join(folder, 'install-update.json')), false);
  settings('0.3.0');
  const updates = open('0.2.0'); assert.ok(updates.status().installFailed);
  assert.equal((await updates.check()).ready, true);
  updates.freeSpace = () => 10 * 2 ** 30; updates.spawner = fakeSpawn([]);
  await updates.install();
  assert.equal(updates.status().installFailed, null);
  assert.match(read(path.join(folder, 'install-update.log'), 'utf8'), /server: installing 0\.3\.0/);
});

test('Linux: an AppImage update swaps the file in one rename beside the old one, closes the app first, and reopens it', async () => {
  const { appImageInstallScript } = await import('../src/updates.js');
  const script = appImageInstallScript({ serverPid: 4242, update: "/home/me/.local/share/Rex Desk/updates/Rex-Desk-0.3.0.appimage", appImage: "/home/me/Apps/it's Rex.AppImage", log: '/tmp/install-update.log' });
  assert.match(script, /kill -0 4242/, 'waits for the server to end');
  assert.ok(script.includes(String.raw`APP='/home/me/Apps/it'\''s Rex.AppImage'`), 'quotes the path safely');
  assert.match(script, /cp '\/home\/me\/\.local\/share\/Rex Desk\/updates\/Rex-Desk-0\.3\.0\.appimage' "\$NEW" && chmod 755 "\$NEW" && mv -f "\$NEW" "\$APP"/);
  assert.match(script, /else rm -f "\$NEW"; echo "Swap failed, kept the old AppImage"/, 'a failed copy keeps the old AppImage');
  assert.match(script, /nohup "\$APP"/, 'opens Rex Desk again either way');
});

test('Windows: a copy from the .msi (Program Files) never runs the per-user installer over itself; IT updates it with the newer .msi', async () => {
  const { Updates, fromMsi } = await import('../src/updates.js');
  const win = (...parts) => path.win32.join('C:\\', ...parts);
  const env = { ProgramFiles: win('Program Files'), 'ProgramFiles(x86)': win('Program Files (x86)') };
  assert.equal(fromMsi(win('Program Files', 'Rex Desk', 'rex-desk.exe'), env), true);
  assert.equal(fromMsi(win('program files', 'Rex Desk', 'rex-desk.exe'), env), true, 'any letter case');
  assert.equal(fromMsi(win('Users', 'me', 'AppData', 'Local', 'Rex Desk', 'rex-desk.exe'), env), false);
  assert.equal(fromMsi(win('Program Files Extra', 'rex-desk.exe'), env), false);
  const data = mkdtempSync(path.join(os.tmpdir(), 'rex-desk-msi-'));
  assert.equal(new Updates(data, { version: '0.1.0', executable: win('Program Files', 'Rex Desk', 'rex-desk.exe'), platform: 'win32-x64', msi: () => true }).status().supported, false);
  assert.equal(new Updates(data, { version: '0.1.0', executable: win('Users', 'me', 'AppData', 'Local', 'Rex Desk', 'rex-desk.exe'), platform: 'win32-x64', msi: () => false }).status().supported, true);
});

// /select takes the quoted path as one word, so it is passed as written; no hidden window.
test('Install manually shows the installer selected in a visible Explorer window, and says so when it cannot open', async () => {
  const { writeFileSync: write, mkdirSync: make } = await import('node:fs');
  const data = temporary('reveal with spaces'), folder = path.join(data, 'updates'), installerFile = path.join(folder, 'Rex Desk_0.3.0_x64-setup.exe');
  make(folder, { recursive: true }); write(installerFile, 'setup');
  write(path.join(folder, 'install-update.json'), JSON.stringify({ version: '0.3.0', installer: installerFile }));
  const open = platform => new Updates(data, { version: '0.2.0', executable: 'C:/Rex Desk/rex-desk.exe', key: keys.publicKey, platform, appImage: '/opt/Rex.AppImage', fetcher: fetcher(manifest()) });
  const windows = open('win32-x64'), calls = []; windows.spawner = fakeSpawn(calls);
  assert.deepEqual(await windows.reveal(), { opened: true, file: installerFile });
  assert.equal(calls[0].file, 'explorer.exe');
  assert.deepEqual(calls[0].args, [`/select,"${installerFile}"`], 'the whole path, spaces and all, in quotes');
  assert.equal(calls[0].options.windowsVerbatimArguments, true, 'passed as written, so the quotes reach Explorer');
  assert.equal(calls[0].options.windowsHide, undefined, 'never a hidden window');
  assert.equal(calls[0].options.detached, true);
  windows.spawner = fakeSpawn([], Object.assign(new Error('spawn explorer.exe ENOENT'), { code: 'ENOENT' }));
  assert.deepEqual(await windows.reveal(), { opened: false, folder: path.resolve(folder) });
  for (const [platform, command] of [['darwin-arm64', 'open'], ['linux-x64', 'xdg-open']]) {
    const other = open(platform), seen = []; other.spawner = fakeSpawn(seen);
    if (!other.state.installFailed) other.state.installFailed = { installer: installerFile };
    await other.reveal();
    assert.equal(seen[0].file, command); assert.deepEqual(seen[0].args, [path.resolve(folder)], `${platform}: the folder, as before`);
  }
  windows.state.installFailed = { installer: path.join(data, 'elsewhere.exe') }; write(path.join(data, 'elsewhere.exe'), 'x');
  assert.throws(() => windows.reveal(), /not in the updates folder/);
});

// The installer runs this command ($$ in NSIS is one $).
const closeCommand = async () => {
  const { readFileSync: read } = await import('node:fs');
  const hooks = read(new URL('../desktop/src-tauri/windows/hooks.nsh', import.meta.url), 'utf8');
  const found = hooks.match(/nsExec::ExecToStack `(powershell\.exe -NoProfile -Command "([^"`]*)")`/);
  assert.ok(found, 'one fixed -Command, run from memory');
  return { hooks, full: found[1].replaceAll('$$', '$'), script: found[2].replaceAll('$$', '$') };
};

test('Windows installer: the folder reaches PowerShell only through REX_INSTALL_DIR, the command fits one NSIS string, and no script file is used', async () => {
  const { hooks, full, script } = await closeCommand();
  assert.ok(full.length < 950, `one NSIS string holds at most 1024 characters, so the command is never cut short (${full.length})`);
  assert.doesNotMatch(script, /INSTDIR|PLUGINSDIR/, String.raw`the path is never inside the script text, so D:\O'Brien\Rex Desk cannot break its quotes`);
  assert.doesNotMatch(hooks, /rex-close\.ps1|-File "|FileWrite \$RexFile `/, 'no script file on disk that could change before PowerShell reads it');
  assert.match(script, /^\$f=\(\[string\]\$env:REX_INSTALL_DIR\)\.Trim\(\);/);
  assert.match(script, /\$p=@\(&\$q\);/); assert.match(script, /\$l=@\(&\$q\);/);
});

test('Windows installer: an empty, unset or drive-root folder stops no program, only the two programs Rex Desk installs match, and each is stopped through its own handle', async () => {
  const { hooks, script } = await closeCommand();
  const block = hooks.slice(hooks.indexOf('StrLen $RexT1 "$INSTDIR"'), hooks.indexOf('nsExec::ExecToStack `powershell.exe'));
  assert.match(block, /\$\{If\} \$RexT1 <= 3/);
  assert.match(block, /SetEnvironmentVariableW\(w "REX_INSTALL_DIR", w "\$INSTDIR\\"\) i \.s'\r?\n\s*Pop \$RexResult\r?\n\s*ReadEnvStr \$RexT2 REX_INSTALL_DIR/);
  assert.match(block, /\$\{If\} \$RexResult == 0\r?\n\s*\$\{OrIf\} \$RexT2 != "\$INSTDIR\\"/);
  assert.match(hooks, /\$\{If\} \$RexOk != ""\r?\n\s*!insertmacro RexNote "skipped closing programs, nothing was stopped: \$RexOk"\r?\n\s*\$\{Else\}\r?\n\s*nsExec::ExecToStack/);
  const list = script.indexOf('Get-CimInstance');
  for (const check of ["-notmatch '^[A-Za-z]:\\\\[^\\\\]'", 'GetFullPath', 'GetPathRoot']) { const at = script.indexOf(check); assert.ok(at > 0 && at < list, check); }
  assert.equal((script.slice(0, list).match(/exit 3/g) || []).length, 3);
  assert.match(script, /\$f\+='\\';\$n='rex-desk\.exe','payload\\node\\node\.exe'\|%\{\$f\+\$_\};\$q=/);
  assert.match(script, /\?\{\$_\.ExecutablePath -and \$n -contains \$_\.ExecutablePath\}/);
  assert.doesNotMatch(script, /StartsWith/, 'no prefix match: an unrelated program in the same folder is never closed');
  assert.doesNotMatch(script, /-like|-Filter|Stop-Process/, 'no wildcard match, and no stop by process ID');
  // A process is held open first (its ID cannot go to another program while the handle is open), checked again under that ID, and Kill uses the same handle.
  assert.match(script, /\$h=\[Diagnostics\.Process\]::GetProcessById\(\$c\.ProcessId\);\$null=\$h\.Handle;if\(@\(&\$q\|\?\{\$_\.ProcessId -eq \$c\.ProcessId\}\)\.Count\)\{\$h\.Kill\(\)\}/);
});

const helperManifest = (bytes = installer) => ({ ...manifest(bytes), platforms: { 'darwin-arm64': update(bytes), 'linux-x64': update(bytes) },
  downloads: [{ name: 'Rex-Desk_0.3.0_aarch64.app.tar.gz', url: 'https://example.invalid/r.app.tar.gz' }, { name: 'Rex-Desk_0.3.0_aarch64.dmg', url: 'https://example.invalid/r.dmg' },
    { name: 'Rex-Desk_0.3.0_amd64.AppImage', url: 'https://example.invalid/r.AppImage' }, { name: 'Rex-Desk_0.3.0_amd64.deb', url: 'https://example.invalid/r.deb' }] });
for (const [platform, executable, manualUrl, helperName] of [
  ['darwin-arm64', '/Applications/Rex Desk.app/Contents/MacOS/rex-desk', 'https://example.invalid/r.dmg', 'mac'],
  ['linux-x64', '/home/me/Apps/Rex.AppImage', 'https://example.invalid/r.AppImage', 'linux']]) {
  test(`${helperName}: an update that did not take says so on the next start, with the helper's reason only when it wrote one`, async () => {
    const { readFileSync: read, writeFileSync: write } = await import('node:fs');
    const data = temporary(`helper-${helperName}`), folder = path.join(data, 'updates');
    const open = version => new Updates(data, { version, executable, appImage: executable, key: keys.publicKey, platform, fetcher: fetcher(helperManifest()) });
    const updates = open('0.2.0'); updates.freeSpace = () => 10 * 2 ** 30;
    const calls = []; updates.spawner = fakeSpawn(calls);
    assert.equal((await updates.check()).ready, true);
    assert.equal(await updates.install(), 'helper');
    assert.equal(calls[0].file, '/bin/sh');
    const settings = JSON.parse(read(path.join(folder, 'install-update.json'), 'utf8'));
    assert.equal(settings.version, '0.3.0'); assert.equal(settings.manual, manualUrl);
    let failed = open('0.2.0').status().installFailed;
    assert.deepEqual([failed.version, failed.why, failed.helper, failed.manual, failed.stopped], ['0.3.0', 'not-installed', helperName, manualUrl, '']);
    assert.equal(failed.reason, 'The update did not install.');
    write(path.join(folder, 'install-update.log'), 'x server: installing 0.3.0\nx server: the installer did not start: spawn EPERM\n');
    assert.equal(open('0.2.0').status().installFailed.why, 'not-installed', 'never the Windows "did not start"');
    const reason = helperName === 'mac' ? 'The downloaded update could not be unpacked or moved into place.' : 'The new AppImage could not replace the old one.';
    write(path.join(folder, 'install-update.log'), `x server: installing 0.3.0\nSwap failed\nhelper: stopped: ${reason}\n`);
    failed = open('0.2.0').status().installFailed;
    assert.equal(failed.stopped, reason); assert.equal(failed.reason, `The update stopped: ${reason}`);
    write(path.join(folder, 'install-update.log'), 'x installer: stopped: something on Windows\n');
    assert.equal(open('0.2.0').status().installFailed.stopped, '');
    assert.equal(open('0.3.0').status().installFailed, null);
    assert.equal(existsSync(path.join(folder, 'install-update.json')), false);
  });
}

const installerWords = async () => (await closeCommand()).hooks.replaceAll('\r\n', '\n');
const part = (hooks, from, to) => { const at = hooks.indexOf(from); assert.ok(at >= 0, from); return hooks.slice(at, hooks.indexOf(to, at)); };

test('Windows installer: it waits two minutes for a program that still has a file open, says so, and ends only what Rex Desk left behind, late', async () => {
  const hooks = await installerWords();
  assert.equal(Number(hooks.match(/!define REX_WAIT_MS (\d+)/)[1]), 120000); assert.equal(Number(hooks.match(/!define REX_END_MS (\d+)/)[1]), 15000);
  const waits = part(hooks, 'Function RexHoldOn\n', 'FunctionEnd');
  assert.match(waits, /GetTickCount/, 'measured, not counted: one try can take seconds on a slow disk');
  assert.match(waits, /\$RexWaited >= \$\{REX_WAIT_MS\}\s*Call RexLook\s*StrCpy \$RexResult fail/, 'one last look, then one last try');
  assert.match(waits, /StrCpy \$RexKind wait\s*Call RexWordsHeld[\s\S]*Push \$RexSay\s*Call RexTell/, 'the window says that it waits, and for whom');
  assert.match(part(hooks, 'Function RexLook\n', 'FunctionEnd'), /\$\{If\} \$RexWaited >= \$\{REX_END_MS\}\s*StrCpy \$RexEnd end/);
  for (const name of ['RexRename', 'RexClearOld', 'RexClearPending']) assert.match(part(hooks, `Function ${name}\n`, 'FunctionEnd'), /Call RexHoldStart[\s\S]*Call RexHoldOn/, name);
});

test('Windows installer: when it has to stop, it says what to do and opens Rex Desk again, after it let go of the folder', async () => {
  const hooks = await installerWords(), stop = part(hooks, '!macro RexStopHeld\n', '!macroend');
  const at = text => { const found = stop.indexOf(text); assert.ok(found >= 0, text); return found; };
  assert.ok(at('Call RexWordsHeld') < at('Call RexTellEnd'));
  assert.ok(at('stopped: a file of Rex Desk is still open in another program') < at('RunAsUser'), 'Rex Desk reads this line when it starts');
  assert.ok(at('ReleaseMutex') < at('RunAsUser') && at('RunAsUser') < stop.lastIndexOf('Abort'), 'Rex Desk puts a half-moved version back at its start, and waits for this lock');
  assert.match(stop, /GetOptions\} \$RexT0 "\/R"/, 'an installer started without a window opens nothing unasked');
  assert.equal(hooks.match(/!insertmacro RexStopHeld/g).length, 3, 'each place where a held file stops it');
});

test('Windows installer: its words about a held file are there in every language of Rex Desk', async () => {
  const hooks = await installerWords(), { readdirSync: list } = await import('node:fs');
  const other = text => /[\u1780-\u17ff\uac00-\ud7a3]/.test(text), texts = text => text.match(/StrCpy \$(?:RexSay\w*|RexTitle|RexSub|RexName) ".+"/g).length;
  for (const name of ['RexWords', 'RexWordsHeld']) {
    const body = part(hooks, `Function ${name}\n`, 'FunctionEnd'), said = body.slice(body.indexOf('  $' + '{If} $RexLang == "km"')).split(/\n {2}\$\{(?:ElseIf|Else)\}/);
    const english = said.at(-1);
    for (const language of list(new URL('../public/i18n/', import.meta.url)).map(file => path.parse(file).name)) {
      const own = said.find(text => text.includes(`$RexLang == "${language}"`) || text.startsWith(` $RexLang == "${language}"`));
      assert.ok(own && other(own), `${name} ${language}`); assert.equal(texts(own), texts(english), `${name} ${language}: as many texts as in English`);
    }
  }
  for (const line of hooks.split('\n')) if (other(line)) assert.doesNotMatch(line, /RexNote|FileWrite/, 'the installer writes its log in the letters of Windows, so other scripts would be lost');
});

test('an installed Rex Desk works outside its own folder, so no program it starts keeps the installer from moving it', async () => {
  const { readFileSync: read } = await import('node:fs');
  const server = read(new URL('../src/server.js', import.meta.url), 'utf8'), start = server.lastIndexOf('process.argv[1] && import.meta.url');
  const leaves = server.indexOf("if (process.platform === 'win32' && process.env.REX_DESK_VERSION) process.chdir(homedir());", start);
  assert.ok(leaves > start && leaves < server.indexOf('await createApp(', start), 'before anything is started');
  assert.match(server, /import \{ homedir \} from 'node:os';/);
});

test('mac and linux helpers write a plain stop reason when they keep the old copy, and nothing when they update', async () => {
  const { macInstallScript, appImageInstallScript } = await import('../src/updates.js');
  const mac = macInstallScript({ serverPid: 1, archive: '/u/Rex.app.tar.gz', app: '/Applications/Rex Desk.app', log: '/u/install-update.log' });
  assert.match(mac, /Cannot write beside \$APP"; echo "helper: stopped: Rex Desk cannot write in the folder it is in\."/);
  assert.match(mac, /Swap failed, kept the old app"; echo "helper: stopped: The new version could not replace the old one\."/);
  assert.match(mac, /Unpack failed, kept the old app"; echo "helper: stopped: The downloaded update could not be unpacked or moved into place\."/);
  assert.match(mac, /echo "Updated \$APP"; else/, 'a good update writes no stop line');
  const linux = appImageInstallScript({ serverPid: 1, update: '/u/R.appimage', appImage: '/a/R.AppImage', log: '/u/l' });
  assert.match(linux, /Swap failed, kept the old AppImage"; echo "helper: stopped: The new AppImage could not replace the old one\."/);
});

test('mac: an app opened from its disk image or a translocated copy is told to move into Applications, and nothing installs', async () => {
  const { macAppNeedsMove } = await import('../src/updates.js');
  assert.equal(macAppNeedsMove('/Volumes/Rex Desk/Rex Desk.app'), true);
  assert.equal(macAppNeedsMove('/private/var/folders/ab/T/AppTranslocation/1234/d/Rex Desk.app'), true);
  assert.equal(macAppNeedsMove('/Applications/Rex Desk.app'), false);
  assert.equal(macAppNeedsMove('/Users/me/Applications/Rex Desk.app'), false);
  const data = temporary('mac-dmg');
  const updates = new Updates(data, { version: '0.2.0', executable: '/Volumes/Rex Desk/Rex Desk.app/Contents/MacOS/rex-desk', key: keys.publicKey, platform: 'darwin-arm64', fetcher: fetcher(helperManifest()) });
  updates.freeSpace = () => 10 * 2 ** 30; const calls = []; updates.spawner = fakeSpawn(calls);
  await updates.check();
  await assert.rejects(() => updates.install(), /Move Rex Desk into your Applications folder, open it from there, then update\./);
  assert.equal(calls.length, 0); assert.equal(existsSync(path.join(data, 'updates', 'install-update.json')), false, 'no record, so no false "did not install" later');
});

test('Windows installer: keeping the install folder uncompressed never walks the old copy file by file', async () => {
  const { hooks } = await closeCommand();
  const compact = hooks.match(/compact\.exe [^`]*/g) || [];
  assert.ok(compact.length, 'the install folder is still cleared');
  for (const line of compact) assert.doesNotMatch(line, /\/s/i, `no recursive pass over payload.old (took 20 s on an update): ${line}`);
  const made = hooks.search(/CreateDirectory "\$INSTDIR.payload"/), cleared = hooks.search(/nsExec::Exec `compact\.exe/);
  assert.ok(made > 0 && made < cleared, 'the new payload folder exists before it is cleared, so its new files are written uncompressed');
});
