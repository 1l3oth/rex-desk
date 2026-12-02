import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openCommand, openDefault } from '../src/open-default.js';

// Hotfix (audit 6): on Windows "Open in its program" went through cmd /c start, so a file named a&md,pwned&.txt made a folder "pwned"
// (any command could run). Now nothing reaches cmd.exe: a file goes to Explorer as one quoted argument, an address to the link handler.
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

test('"Open in its program" and the open-page route no longer start cmd.exe', () => {
  const files = readFileSync(new URL('../src/files.js', import.meta.url), 'utf8'), server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.doesNotMatch(files, /'cmd\.exe'/); assert.match(files, /openDefault\(file\)/);
  const route = server.slice(server.indexOf("'/api/open-page'"), server.indexOf("'/api/open-page'") + 800);
  assert.doesNotMatch(route, /'cmd\.exe'/); assert.match(route, /openDefault\(address, \{ url: true \}\)/);
});
