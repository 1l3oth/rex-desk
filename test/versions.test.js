// Each installed version in a folder of its own, and the older ones cleared away once nothing works from them. Throwaway folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { clearOlder, dropCopies, inOwnVersion, keepVersions, ownPlace } from '../src/versions.js';
import { temporary } from './helpers.js';

const put = (file, text = 'x') => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
const daysOld = (file, days) => { const at = Date.now() / 1000 - days * 86400; utimesSync(file, at, at); };
const until = async (check, what) => {
  for (let at = 0; at < 400; at++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw new Error(`timed out waiting for ${what}`);
};
function installed(numbers, { current = numbers.at(-1), own = numbers.at(-1) } = {}) {
  const install = temporary('versions'), versions = path.join(install, 'versions'), program = path.join(install, 'rex-desk.exe');
  put(program);
  for (const number of numbers) { put(path.join(versions, number, 'rex-desk-engine.exe')); put(path.join(versions, number, 'app', 'src', 'server.js')); }
  if (current) put(path.join(versions, 'current'), current);
  const place = ownPlace({ app: path.join(versions, own, 'app'), program, platform: 'win32' });
  return { install, versions, place, left: () => readdirSync(versions).sort(), beside: () => readdirSync(install).sort() };
}

test('only a version that lies beside the installed program has a place of its own', () => {
  const { install, place } = installed(['0.2.0']), program = path.join(install, 'rex-desk.exe'), app = path.join(install, 'versions', '0.2.0', 'app');
  assert.equal(place.own, path.join(install, 'versions', '0.2.0')); assert.equal(place.install, install);
  assert.equal(ownPlace({ app: path.join(install, 'payload', 'app'), program, platform: 'win32' }), null, 'the older kind');
  assert.equal(ownPlace({ app, program: '', platform: 'win32' }), null, 'a checkout knows no installed program');
  assert.equal(ownPlace({ app, program: path.join(temporary('elsewhere'), 'rex-desk.exe'), platform: 'win32' }), null, 'a copy that inherits the name of another install');
  assert.equal(ownPlace({ app, program, platform: 'darwin' }), null);
});

test('the versions before this one go, also the older kind, and nothing else in the folder', async () => {
  const place = installed(['0.1.9', '0.2.0', '0.3.0']);
  put(path.join(place.versions, 'gone-12-3')); put(path.join(place.versions, 'gone-77-0.1.7', 'app', 'a.js')); put(path.join(place.versions, 'notes', 'mine.txt'));
  for (const name of ['payload', 'payload.old', 'payload.broken', 'gone-5-payload']) put(path.join(place.install, name, 'app', 'a.js'));
  put(path.join(place.install, 'my papers', 'letter.txt'));
  await clearOlder(place.place);
  assert.deepEqual(place.left(), ['0.3.0', 'current', 'notes']);
  assert.deepEqual(place.beside(), ['my papers', 'rex-desk.exe', 'versions']);
});

test('nothing is cleared while another version is the one to run', async () => {
  const place = installed(['0.2.0', '0.3.0'], { own: '0.2.0' });
  await clearOlder(place.place);
  assert.deepEqual(place.left(), ['0.2.0', '0.3.0', 'current']);
});

test('what an installer is writing right now stays; what one left behind long ago goes', async () => {
  const place = installed(['0.2.0', '0.3.0'], { current: '0.2.0', own: '0.2.0' }), mark = path.join(place.versions, 'installing'), older = path.join(place.install, 'payload.pending');
  put(mark, '0.3.0'); put(older, 'installing'); put(path.join(place.install, 'payload.old', 'app', 'a.js'));
  await clearOlder(place.place);
  assert.ok(place.left().includes('0.3.0')); assert.ok(place.beside().includes('payload.old'));
  daysOld(mark, 2); daysOld(older, 2);
  await clearOlder(place.place);
  assert.ok(!place.left().includes('0.3.0')); assert.deepEqual(place.beside(), ['rex-desk.exe', 'versions']);
});

test('a version an agent still works from stays whole, and goes when that agent has ended', { skip: process.platform !== 'win32' }, async t => {
  const place = installed(['0.2.0', '0.3.0']), app = path.join(place.versions, '0.2.0', 'app');
  const agent = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { cwd: app, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => agent.kill());
  await new Promise(resolve => agent.stdout.once('data', resolve));
  await clearOlder(place.place);
  assert.equal(readFileSync(path.join(app, 'src', 'server.js'), 'utf8'), 'x'); assert.ok(existsSync(path.join(place.versions, '0.2.0', 'rex-desk-engine.exe')));
  await new Promise(resolve => { agent.once('close', resolve); agent.kill(); });
  await clearOlder(place.place);
  assert.deepEqual(place.left(), ['0.3.0', 'current']);
});

test('the copies of older versions go, one an agent still works in when that agent has ended; a folder of a project stays', { skip: process.platform !== 'win32' }, async t => {
  const data = temporary('copies'), runtime = path.join(data, 'runtime'), aside = path.join(data, 'runtime.gone'), theirs = path.join(temporary('project-work'), 'runtime');
  for (const folder of [path.join(runtime, '0.1.7'), path.join(runtime, '0.1.8'), path.join(aside, '0.1.6')]) {
    for (const file of ['app/src/agent-host.js', 'node/node.exe', 'ready']) put(path.join(folder, file));
  }
  put(path.join(theirs, '3.11', 'python.exe')); put(path.join(theirs, 'notes.txt')); put(path.join(theirs, '0.1.8', 'app', 'a.js'));
  const folders = [runtime, aside, theirs, path.join(data, 'not-there')];
  const agent = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { cwd: path.join(runtime, '0.1.8', 'app'), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => agent.kill());
  await new Promise(resolve => agent.stdout.once('data', resolve));
  await dropCopies(folders);
  assert.deepEqual(readdirSync(data), ['runtime']); assert.deepEqual(readdirSync(runtime), ['0.1.8']); assert.deepEqual(readdirSync(path.join(runtime, '0.1.8')).sort(), ['app', 'node', 'ready']);
  assert.deepEqual(readdirSync(theirs).sort(), ['3.11', 'notes.txt']);
  await new Promise(resolve => { agent.once('close', resolve); agent.kill(); });
  await dropCopies(folders);
  assert.deepEqual(readdirSync(data), []);
});

test('the server says that it answered with its first answer, and clears the older versions away after that', async t => {
  const place = installed(['0.2.0', '0.3.0']), answered = path.join(place.versions, '0.3.0', '.rex-desk-answered');
  const server = http.createServer((request, response) => response.end('ok'));
  t.after(() => server.close());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  keepVersions(server, { place: place.place, firstMs: 20 });
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.ok(!existsSync(answered)); assert.ok(place.left().includes('0.2.0'), 'until then the window can still go back to it');
  await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();
  await until(() => existsSync(answered), 'the mark'); await until(() => !place.left().includes('0.2.0'), 'the older version to go');
});

test('a version that answers but cannot open the desk says nothing, and the older one stays to go back to', async t => {
  const place = installed(['0.2.0', '0.3.0']), answered = path.join(place.versions, '0.3.0', '.rex-desk-answered');
  const server = http.createServer((request, response) => response.end('ok'));
  t.after(() => server.close());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ask = async () => (await fetch(`http://127.0.0.1:${server.address().port}/api/boot`)).text();
  let opens; keepVersions(server, { place: place.place, firstMs: 20, opened: new Promise(resolve => { opens = resolve; }) });
  await ask(); await new Promise(resolve => setTimeout(resolve, 120));
  assert.ok(!existsSync(answered), 'the desk is still opening'); opens(false); await ask(); await new Promise(resolve => setTimeout(resolve, 120));
  assert.ok(!existsSync(answered)); assert.ok(place.left().includes('0.2.0'));
});

test('a saved command that names a script of an older version runs the one of this version', { skip: process.platform !== 'win32' }, () => {
  const { install, place } = installed(['0.3.0']), own = `& node '${place.app}\\scripts\\war-check.mjs'`;
  assert.equal(inOwnVersion(`& node '${install}\\payload\\app\\scripts\\war-check.mjs'`, place), own);
  assert.equal(inOwnVersion(`& node '${install.toUpperCase()}\\versions\\0.2.0\\app\\scripts\\war-check.mjs'`, place), own);
  for (const command of ['npm test', '', `node '${install}\\my papers\\app\\a.js'`]) assert.equal(inOwnVersion(command, place), command);
  assert.equal(inOwnVersion("node 'C:\\x\\payload\\app\\a.js'", null), "node 'C:\\x\\payload\\app\\a.js'");
});
