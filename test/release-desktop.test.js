import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, statSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { Updates } from '../src/updates.js';
import { correctNotes, forOlderApps, prune, publishSystem, readArgs, stageRelease, systems, systemsIn, withNotes } from '../scripts/release-desktop.mjs';
import { openBucket } from '../scripts/release-bucket.mjs';
import { temporary } from './helpers.js';

const keys = generateKeyPairSync('ed25519');
const base = 'https://downloads.example';
// What the build of each system makes; "build" tells two builds of one version apart.
const built = ({ version = '0.3.0', build = '', only = ['windows', 'macos', 'linux'] } = {}) => {
  const files = temporary('built'), names = {
    windows: [`Rex Desk_${version}_x64-setup.exe`, `Rex Desk_${version}_x64_en-US.msi`, `Rex.Desk_${version}_x64-portable.zip`],
    macos: [`Rex Desk_${version}_aarch64.dmg`, `Rex Desk_${version}_aarch64.app.tar.gz`],
    linux: [`Rex Desk_${version}_amd64.deb`, `Rex Desk_${version}_amd64.AppImage`, `Rex Desk_${version}_amd64.deb.asc`],
  };
  for (const system of only) { mkdirSync(path.join(files, system)); for (const name of names[system]) writeFileSync(path.join(files, system, name), `${name}${build}`); }
  return files;
};
const stage = (system, { version, build, only, files = built({ version, build, only }), ...options } = {}) => {
  const out = temporary('staged'), manifest = stageRelease({ files, out, system, baseUrl: `${base}/`, privateKey: keys.privateKey, publicKey: keys.publicKey, ...options });
  return { out, manifest, folder: path.join(out, 'releases', manifest.version) };
};

// The bucket in memory, with the one promise the release needs from it: a write over a copy that has changed is refused.
class Bucket {
  files = new Map(); writes = []; count = 0; now = Date.now();
  get(key) { const file = this.files.get(key); return file ? { value: JSON.parse(file.body), etag: file.etag } : null; }
  put(key, value, etag) {
    if (this.files.get(key)?.etag !== etag) return false;
    this.files.set(key, { body: JSON.stringify(value), etag: `"${++this.count}"` }); this.writes.push(key); return true;
  }
  upload(folder, version) { for (const name of readdirSync(folder, { recursive: true }).map(name => name.replaceAll('\\', '/')).filter(name => statSync(path.join(folder, name)).isFile())) this.files.set(`releases/${version}/${name}`, { body: readFileSync(path.join(folder, name)), at: this.now }); }
  list() { return [...this.files].filter(([key]) => key.startsWith('releases/')).map(([key, file]) => ({ version: key.split('/')[1], at: file.at })); }
  remove(version) { for (const key of [...this.files.keys()]) if (key.startsWith(`releases/${version}/`)) this.files.delete(key); }
  version(system) { return this.get(`stable/latest-${system}.json`)?.value.version; }
  get latest() { return this.get('stable/latest.json')?.value; }
}
const wait = async () => {};
const publish = (bucket, system, options = {}) => publishSystem({ bucket, wait, ...stage(system, options) });
const everything = async (bucket, version) => { for (const system of ['windows', 'macos', 'linux']) await publish(bucket, system, { version, notes: `Notes of ${version}` }); };
// The bucket as releases up to 0.0.216 left it: one latest.json that names all three systems.
const before = async version => { const bucket = new Bucket(); await everything(bucket, version); for (const system of Object.keys(systems)) bucket.files.delete(`stable/latest-${system}.json`); return bucket; };

const machines = { windows: ['win32-x64', 'C:/Rex Desk/rex-desk.exe'], macos: ['darwin-arm64', '/Applications/Rex Desk.app/Contents/MacOS/rex-desk'], linux: ['linux-x64', ''] };
// An installed app looking for an update. "older" is one up to 0.0.216, which knows latest.json only.
const look = async (bucket, system, version, { older = false } = {}) => {
  const asked = [], [platform, executable] = machines[system], updates = new Updates(temporary('installed'), { version, executable, appImage: '/home/me/Rex-Desk.AppImage', key: keys.publicKey, platform, msi: () => false, fetcher: async url => {
    const key = new URL(url).pathname.slice(1); asked.push(key);
    const file = older && /latest-/.test(key) ? null : bucket.files.get(key);
    return file ? new Response(file.body) : new Response('', { status: 404 });
  } });
  const status = await updates.check();
  assert.equal(status.error, ''); assert.equal(status.ready, Boolean(status.available), 'what is offered is also downloaded and checked');
  return { offered: status.available?.version || '', notes: status.available?.notes, manual: status.available?.manual, bytes: updates.file && readFileSync(updates.file, 'utf8'), asked };
};

test('a staged release holds one system, laid out like the bucket, and signed', () => {
  const wanted = {
    windows: ['Rex-Desk_0.3.0_x64_en-US.msi', 'Rex-Desk_0.3.0_x64-portable.zip', 'Rex-Desk_0.3.0_x64-setup.exe'],
    macos: ['Rex-Desk_0.3.0_aarch64.app.tar.gz', 'Rex-Desk_0.3.0_aarch64.dmg'],
    linux: ['Rex-Desk_0.3.0_amd64.AppImage', 'Rex-Desk_0.3.0_amd64.deb'],
  };
  assert.deepEqual(systemsIn(built()), Object.keys(wanted));
  for (const [system, names] of Object.entries(wanted)) {
    const { out, folder, manifest } = stage(system, { channel: 'beta', notes: 'Faster checks' });
    assert.equal(manifest.version, '0.3.0');
    assert.deepEqual(manifest.downloads.map(download => download.name), names);
    assert.deepEqual(readdirSync(path.join(folder, 'beta')).sort(), [...names].sort(), 'no file of another system');
    assert.deepEqual(Object.keys(manifest.platforms), [systems[system].platform]);
    assert.deepEqual(JSON.parse(readFileSync(path.join(out, 'beta', `latest-${system}.json`), 'utf8')), manifest);
  }
});

test('a release is refused when a file of its system is missing or double, versions differ, the channel is unknown, or another key signs', () => {
  assert.throws(() => stage('windows', { only: ['macos'] }), /Expected one windows file ending in -setup\.exe/);
  for (const [system, name] of [['macos', 'Rex Desk_0.3.0_aarch64.dmg'], ['linux', 'Rex Desk_0.3.0_amd64.deb'], ['windows', 'Rex Desk_0.3.0_x64_en-US.msi']]) {
    const files = built(); rmSync(path.join(files, system, name));
    assert.throws(() => stage(system, { files }), /found 0/, name);
  }
  const mixed = built(); renameSync(path.join(mixed, 'macos', 'Rex Desk_0.3.0_aarch64.dmg'), path.join(mixed, 'macos', 'Rex Desk_0.2.9_aarch64.dmg'));
  assert.throws(() => stage('macos', { files: mixed }), /do not all name one version/);
  assert.throws(() => stage('windows', { channel: 'nightly' }), /Channel must be one of/);
  assert.throws(() => stage('amiga'), /System must be one of/);
  assert.throws(() => stage('windows', { privateKey: generateKeyPairSync('ed25519').privateKey }), /not signed by the Rex Desk release key/);
});

test('Mac fails or never gets a machine: Windows and Linux go live, and the Mac stays on the version it has', async () => {
  const bucket = await before('0.2.0');
  await publish(bucket, 'windows', { notes: 'Faster checks' }); await publish(bucket, 'linux', { notes: 'Faster checks' });
  assert.deepEqual(['windows', 'linux', 'macos'].map(system => bucket.version(system)), ['0.3.0', '0.3.0', '0.2.0']);
  for (const older of [false, true]) {
    for (const system of ['windows', 'linux']) { const app = await look(bucket, system, '0.2.0', { older }); assert.equal(app.offered, '0.3.0', `${system}, older app: ${older}`); assert.equal(app.notes, 'Faster checks'); }
    assert.equal((await look(bucket, 'macos', '0.2.0', { older })).offered, '', 'never told of a version without a Mac file');
  }
  assert.deepEqual(Object.keys(bucket.latest.platforms).sort(), ['linux-x64', 'win32-x64']);
  assert.equal(bucket.latest.url, `${base}/releases/0.3.0/Rex-Desk_0.3.0_x64-setup.exe`, 'apps up to 0.0.2 read the Windows update at the top');
  assert.equal(bucket.latest.downloads.find(file => file.name.endsWith('.dmg')).name, 'Rex-Desk_0.2.0_aarch64.dmg', 'the download page still finds the newest Mac file');
});

test('the Mac released a day later under the same version reaches old and new Macs, and leaves the other systems as they are', async () => {
  const bucket = await before('0.2.0');
  await publish(bucket, 'windows'); await publish(bucket, 'linux');
  const others = () => [...bucket.files].filter(([key]) => !/latest-macos|latest\.json|aarch64/.test(key)).map(([key, file]) => [key, file.body, file.etag]), earlier = others();
  await publish(bucket, 'macos', { build: ' fixed', only: ['macos'] });
  assert.deepEqual(others(), earlier);
  for (const older of [false, true]) {
    const mac = await look(bucket, 'macos', '0.2.0', { older });
    assert.equal(mac.offered, '0.3.0'); assert.match(mac.bytes, /app\.tar\.gz fixed$/, 'the packed app, never the Windows installer'); assert.equal(mac.manual, `${base}/releases/0.3.0/Rex-Desk_0.3.0_aarch64.dmg`);
    assert.equal((await look(bucket, 'windows', '0.3.0', { older })).offered, '');
  }
  assert.equal(Object.keys(bucket.latest.platforms).length, 3);
});

test('a Mac that comes out after Windows moved on gets its own version, and older apps are never offered it as the newer one', async () => {
  const bucket = await before('0.2.0');
  await publish(bucket, 'windows', { version: '0.4.0' }); await publish(bucket, 'macos', { version: '0.3.0' });
  assert.equal((await look(bucket, 'macos', '0.2.0')).offered, '0.3.0');
  assert.equal((await look(bucket, 'macos', '0.2.0', { older: true })).offered, '');
  assert.equal(bucket.latest.version, '0.4.0');
});

test('all systems finishing at the same moment: nobody loses an entry, whoever writes in between', async () => {
  for (const pair of [['windows', 'linux'], ['macos', 'windows'], ['linux', 'macos']]) for (let at = 0; at < 14; at++) {
    const bucket = await before('0.2.0'), [first, second] = pair, other = stage(second), { get, put } = Bucket.prototype;
    // The second system publishes from start to end just before the first one's read or write number "at".
    let step = 0, inside = false;
    const between = () => { if (inside || step++ !== at) return; inside = true; other.done = publishSystem({ bucket, wait, ...other }); };
    bucket.get = key => { between(); return get.call(bucket, key); };
    bucket.put = (...args) => { between(); return put.call(bucket, ...args); };
    await publish(bucket, first); await other.done;
    assert.ok(inside, `step ${at} was reached`);
    assert.deepEqual([bucket.version(first), bucket.version(second)], ['0.3.0', '0.3.0'], `${pair} at step ${at}`);
    assert.deepEqual(Object.keys(bucket.latest.platforms).sort(), pair.map(system => systems[system].platform).sort(), `${pair} at step ${at}`);
    assert.equal(Object.keys(systems).map(system => bucket.version(system)).filter(version => version === '0.2.0').length, 1, 'the third keeps the version it had');
  }
});

test('the same system twice: another build of a live version is refused and changes nothing', async () => {
  const bucket = await before('0.2.0'); await publish(bucket, 'macos');
  const all = () => JSON.stringify([...bucket.files]), earlier = all();
  await assert.rejects(publish(bucket, 'macos', { build: ' changed' }), /macos already has 0\.3\.0 on stable.*needs a higher version/);
  await assert.rejects(publish(bucket, 'macos', { version: '0.2.5' }), /already has 0\.3\.0.*Raise the version/);
  assert.equal(all(), earlier);
  await publish(bucket, 'windows'); assert.equal(bucket.version('windows'), '0.3.0', 'another system may still get it');
});

test('testers and everyone else can get two builds of one version, whichever goes out first, and neither breaks the other', async () => {
  for (const order of [['beta', 'stable'], ['stable', 'beta']]) {
    const bucket = await before('0.2.0');
    for (const channel of order) await publish(bucket, 'windows', { version: '0.3.0', build: ` for ${channel}`, channel });
    for (const channel of order) {
      const { downloads } = bucket.get(`${channel}/latest-windows.json`).value; assert.equal(downloads.length, 3);
      for (const { url, sha256 } of downloads) assert.equal(createHash('sha256').update(bucket.files.get(new URL(url).pathname.slice(1)).body).digest('hex'), sha256, `${url} is the file ${channel} names`);
    }
    for (const older of [false, true]) assert.match((await look(bucket, 'windows', '0.2.0', { older })).bytes, / for stable$/);
    prune({ bucket, keep: 1, now: Date.now() + 7 * 24 * 3600 * 1000, say() {} });
    assert.equal([...bucket.files.keys()].filter(key => key.startsWith('releases/0.3.0/')).length, 6, 'clean-up keeps both');
  }
});

test('a release that dies half way changes nothing for people, and running it again finishes it', async () => {
  const release = stage('windows');
  for (const dies of ['upload', 'latest-windows.json', 'latest.json']) {
    const bucket = await before('0.2.0'), { upload, put } = Bucket.prototype;
    const { windows } = { windows: (await look(bucket, 'windows', '0.2.0')).offered }; assert.equal(windows, '');
    bucket.upload = (folder, version) => { upload.call(bucket, folder, version); if (dies === 'upload') { bucket.files.delete(`releases/${version}/Rex-Desk_0.3.0_x64-setup.exe`); throw new Error('the line dropped'); } };
    bucket.put = (key, value, etag) => { if (key.endsWith(`/${dies}`) && value.version === '0.3.0') throw new Error('the line dropped'); return put.call(bucket, key, value, etag); };
    await assert.rejects(publishSystem({ bucket, wait, ...release }), /the line dropped/);
    for (const older of [false, true]) await look(bucket, 'windows', '0.2.0', { older });
    if (dies !== 'latest.json') assert.equal((await look(bucket, 'windows', '0.2.0')).offered, '', dies);
    delete bucket.upload; delete bucket.put;
    await publishSystem({ bucket, wait, ...release });
    for (const older of [false, true]) assert.equal((await look(bucket, 'windows', '0.2.0', { older })).offered, '0.3.0', dies);
  }
});

test('a new app reads its own file, and latest.json only when that is not there', async () => {
  const bucket = await before('0.3.0');
  for (const system of Object.keys(systems)) {
    const app = await look(bucket, system, '0.2.0');
    assert.equal(app.offered, '0.3.0'); assert.deepEqual(app.asked.slice(0, 2), [`stable/latest-${system}.json`, 'stable/latest.json']);
  }
  await publish(bucket, 'linux', { version: '0.4.0' });
  assert.deepEqual((await look(bucket, 'windows', '0.3.0')).asked, ['stable/latest-windows.json']);
  assert.equal(new Updates(temporary('deb'), { version: '0.2.1', executable: '/usr/bin/rex-desk', platform: 'linux-x64', appImage: '' }).status().supported, false, 'a copy from the .deb is updated by apt');
});

test('clean-up keeps every version a system still has, whatever its age, and one that is on its way out', async () => {
  const bucket = new Bucket(); bucket.now = Date.now() - 9 * 24 * 3600 * 1000;
  await everything(bucket, '0.1.0'); await everything(bucket, '0.1.5');
  for (const version of ['0.2.0', '0.3.0', '0.4.0', '0.5.0']) await publish(bucket, 'windows', { version });
  await publish(bucket, 'linux', { version: '0.2.0' });
  const versions = () => [...new Set(bucket.list().map(file => file.version))].sort();
  bucket.now = Date.now(); bucket.upload(stage('linux', { version: '0.1.6' }).folder, '0.1.6');
  prune({ bucket, keep: 3, say: () => {} });
  assert.deepEqual(versions(), ['0.1.5', '0.1.6', '0.2.0', '0.3.0', '0.4.0', '0.5.0'], '0.1.5 is the Mac version, 0.2.0 the Linux one');
  bucket.get = () => { throw new Error('no answer'); };
  assert.throws(() => prune({ bucket, keep: 1, say: () => {} }), /no answer/, 'nothing goes while the live versions cannot be read');
  assert.equal(versions().length, 6);
});

test('a notes correction reaches every system that has the version, or the one asked for, and no other', async () => {
  const bucket = await before('0.2.0'); await publish(bucket, 'windows', { notes: 'Old' }); await publish(bucket, 'linux', { notes: 'Old' });
  const files = bucket.list().length, read = system => bucket.get(`stable/latest-${system}.json`).value.notes;
  assert.deepEqual(await correctNotes({ bucket, wait, channel: 'stable', version: '0.3.0', notes: 'New' }), ['windows', 'linux']);
  assert.deepEqual([read('windows'), read('linux'), read('macos'), bucket.latest.notes], ['New', 'New', 'Notes of 0.2.0', 'New']);
  await correctNotes({ bucket, wait, channel: 'stable', version: '0.2.0', notes: 'Mac', system: 'macos' });
  assert.deepEqual([read('macos'), bucket.latest.notes, bucket.latest.version], ['Mac', 'New', '0.3.0']);
  await assert.rejects(correctNotes({ bucket, wait, channel: 'stable', version: '0.3.0', notes: 'x', system: 'macos' }), /ships 0\.2\.0, not 0\.3\.0/);
  await assert.rejects(correctNotes({ bucket, wait, channel: 'stable', version: '0.3.0', notes: ' ' }), /empty/);
  assert.equal(bucket.list().length, files);
  assert.equal(forOlderApps({}), null);
});

test('the bucket writes only over the copy it read, and says so when another job was first', () => {
  process.env.RELEASE_S3_BUCKET = 'test-bucket'; process.env.RELEASE_S3_ENDPOINT = 'https://bucket.example';
  try {
    const calls = []; let fail = '';
    const bucket = openBucket(args => { calls.push(args); if (fail) throw Object.assign(new Error('Command failed'), { stderr: `An error occurred (${fail}) when calling the operation` });
      if (args.includes('get-object')) writeFileSync(args[args.indexOf('--key') + 2], '{"version":"0.3.0"}');
      return args[1] === 'ls' ? '2026-12-22 06:44:52   54935671 releases/0.0.215/Rex-Desk_0.0.215_x64-setup.exe\r\n2026-12-22 06:44:52  10 stable/latest.json\n' : '{"ETag":"\\"a1\\""}'; });
    assert.deepEqual(bucket.get('stable/latest.json'), { value: { version: '0.3.0' }, etag: '"a1"' });
    assert.equal(bucket.put('stable/latest.json', {}, '"a1"'), true); assert.deepEqual(calls.at(-1).slice(calls.at(-1).indexOf('--if-match'), -4), ['--if-match', '"a1"']);
    assert.equal(bucket.put('stable/latest.json', {}), true); assert.ok(calls.at(-1).join(' ').includes('--if-none-match *'));
    assert.deepEqual(bucket.list().map(file => file.version), ['0.0.215']);
    fail = 'PreconditionFailed'; assert.equal(bucket.put('k', {}, '"a1"'), false);
    fail = 'NoSuchKey'; assert.equal(bucket.get('k'), null); assert.equal(bucket.put('k', {}, '"a1"'), false);
    fail = 'AccessDenied'; assert.throws(() => bucket.get('k')); assert.throws(() => bucket.put('k', {}));
  } finally { delete process.env.RELEASE_S3_BUCKET; delete process.env.RELEASE_S3_ENDPOINT; }
});

test('old versions are deleted from the bucket, keeping the newest three and any version a channel names', async () => {
  const { versionsToDelete } = await import('../scripts/release-desktop.mjs');
  assert.deepEqual(versionsToDelete(['0.0.9', '0.0.10', '0.0.44', '0.0.45', '0.0.2', '0.0.45'], 3), ['0.0.9', '0.0.2']);
  assert.deepEqual(versionsToDelete(['0.0.40', '0.0.41', '0.0.42', '0.0.43', '0.0.44'], 3, ['0.0.40']), ['0.0.41']);
  assert.deepEqual(versionsToDelete(['0.0.1', 'notes', 'beta'], 3), []);
  assert.deepEqual(versionsToDelete(['0.0.1', '0.0.2'], 0), ['0.0.1'], 'never empties the bucket');
});

test('a notes correction changes only the notes of the version the channel ships, and never rolls it back', () => {
  const live = { version: '0.0.100', channel: 'stable', notes: '', url: 'https://downloads.rexdesk.dev/releases/0.0.100/a.exe', signature: 'sig', platforms: { 'win32-x64': { url: 'u', sha256: 'h', signature: 's' } } };
  const fixed = withNotes(live, '0.0.100', 'Task counts show.');
  assert.deepEqual(fixed, { ...live, notes: 'Task counts show.' }, 'installers, URLs and signatures stay the same');
  assert.throws(() => withNotes({ ...live, version: '0.0.101' }, '0.0.100', 'x'), /ships 0.0.101/, 'an older version never replaces the newer one');
  assert.throws(() => withNotes(live, '0.0.100', '  '), /empty/);
  assert.throws(() => withNotes(null, '0.0.100', 'x'), /no published/);
});

test('notes on the command line are only ever notes, never flags', () => {
  assert.deepEqual({ ...readArgs(['--notes=--force', '--channel', 'stable', '--upload']) }, { notes: '--force', channel: 'stable', upload: true });
  assert.equal(readArgs(['--notes=--prune-only']).notes, '--prune-only');
  assert.equal(readArgs(['--notes=--prune-only'])['prune-only'], undefined, 'no cleanup runs');
  assert.throws(() => readArgs(['--notes', '--force']), /ambiguous/, 'a flag-like value without = stops the script');
  assert.throws(() => readArgs(['--republish']), /Unknown option/);
});
