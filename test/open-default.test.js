import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import * as opener from '../src/open-default.js';
import { openCommand, openDefault } from '../src/open-default.js';

// Nothing may reach cmd.exe: a file named a&md,pwned&.txt would run a command through cmd /c start.
test('Windows: a file with &, spaces or Khmer opens through Explorer as one quoted argument, never through cmd.exe', () => {
  for (const file of ['D:\\work\\a&md,pwned&.txt', 'D:\\work\\ឯកសារ test & more.docx', 'D:\\work\\100%done|x^y.txt']) {
    const [command, args, options] = openCommand(file, { platform: 'win32' });
    assert.equal(command, 'explorer.exe'); assert.deepEqual(args, [`"${file}"`]); assert.equal(options.windowsVerbatimArguments, true);
  }
  assert.throws(() => openCommand('D:\\a" & calc & ".txt', { platform: 'win32' }), /cannot be opened/);
});

test('Windows: a Rex Desk page opens through the link handler, encoded, and only http or https', () => {
  const [command, args] = openCommand('http://127.0.0.1:4317/files?x=1&y=a|b "c"', { platform: 'win32', url: true });
  assert.equal(command, 'rundll32.exe'); assert.equal(args[0], 'url.dll,FileProtocolHandler'); assert.ok(!args[1].includes('"') && !args[1].includes(' '));
  assert.throws(() => openCommand('file:///C:/Windows/System32/calc.exe', { platform: 'win32', url: true }), /Only web addresses/);
  assert.deepEqual(openCommand('/tmp/a&b.txt', { platform: 'darwin' }).slice(0, 2), ['open', ['/tmp/a&b.txt']]);
  const spawned = []; openDefault('D:\\a&b.txt', { platform: 'win32', spawner: (...call) => { spawned.push(call); return { unref() {} }; } });
  assert.equal(spawned[0][0], 'explorer.exe');
});

test('Windows: Show in folder gives Explorer /select and the path in quotes, in a window that is not hidden', () => {
  const file = 'D:\\Rex Desk\\memory-backups\\ឯកសារ & one.gz', started = [], spawner = (...call) => { const child = Object.assign(new EventEmitter(), { unref() {} }); started.push([...call, child]); return child; };
  assert.deepEqual(opener.showInFolder(file, { platform: 'win32', spawner }), { opened: true });
  const [command, args, options, child] = started[0]; assert.equal(command, 'explorer.exe'); assert.deepEqual(args, [`/select,"${file}"`]); assert.equal(options.windowsVerbatimArguments, true); assert.ok(!options.windowsHide);
  const log = console.error; console.error = () => {}; try { child.emit('error', new Error('spawn explorer.exe ENOENT')); } finally { console.error = log; }
  for (const bad of ['D:\\a" & calc & ".txt', 'D:\\a\nb.txt', '']) assert.throws(() => opener.showInFolder(bad, { platform: 'win32', spawner })); assert.equal(started.length, 1);
  opener.showInFolder('/data/a b/one.gz', { platform: 'darwin', spawner }); opener.showInFolder('/data/a b/one.gz', { platform: 'linux', spawner });
  assert.deepEqual(started.slice(1).map(call => call.slice(0, 2)), [['open', ['-R', '/data/a b/one.gz']], ['xdg-open', ['/data/a b']]]);
});

test('every Show in folder goes the same way', () => {
  for (const name of ['files', 'storage', 'downloads', 'vault-copies', 'updates']) { const code = readFileSync(new URL(`../src/${name}.js`, import.meta.url), 'utf8'); assert.doesNotMatch(code, /\/select/, name); assert.match(code, /showInFolder|selectCommand/, name); }
});

test('"Open in its program" and the open-page route no longer start cmd.exe', () => {
  const files = readFileSync(new URL('../src/files.js', import.meta.url), 'utf8'), server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.doesNotMatch(files, /'cmd\.exe'/); assert.match(files, /openDefault\(file\)/);
  const route = server.slice(server.indexOf("'/api/open-page'"), server.indexOf("'/api/open-page'") + 800);
  assert.doesNotMatch(route, /'cmd\.exe'/); assert.match(route, /openDefault\(address, \{ url: true \}\)/);
});
