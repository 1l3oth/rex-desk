import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { temporary } from './helpers.js';
import { cut, plainCommand, startOf } from '../src/card-command.js';

// A pretend computer of either system: only these files are programs. real: where a link leads.
const windows = (files, { path: Path = 'C:\\Tools', links = {}, ...more } = {}) => text => startOf(text, { cwd: 'C:\\work\\notes', own: ['C:\\work\\notes'], env: { Path, SystemRoot: 'D:\\Win', KEPT: 'yes' }, platform: 'win32', runs: file => files.includes(file), real: file => links[file] || file, ...more });
const unix = (files, { path: PATH = '/usr/bin', links = {}, ...more } = {}) => text => startOf(text, { cwd: '/home/me/notes', own: ['/home/me/notes'], env: { PATH, KEPT: 'yes' }, platform: 'linux', runs: file => files.includes(file), real: file => links[file] || file, ...more });
const shown = char => `U+${char.codePointAt(0).toString(16)}`;

test('one command without the signs of a shell; signs nobody sees, or that only look like another, are refused too', () => {
  for (const text of ['gh auth login', 'node F:/save-signin.mjs prod', 'aws configure --profile "my shop"', 'gcloud auth login --account=lina@example.com', 'open ឯកសារ', '열기 문서', 'git log --author=Élodie']) assert.equal(plainCommand(text), true, text);
  for (const sign of [';', '|', '||', '&', '&&', '<', '>', '`', '$(x)', '\n', '\r', '\t', '\0', '\x1b[2K']) assert.equal(plainCommand(`gh auth login ${sign} more`), false, JSON.stringify(sign));
  for (const sign of ['\u200b', '\u200d', '\u202e', '\u2066', '\ufeff', '\u00ad', '\u3164', '\u115f', '\u2028', '\u2029', '\u0085', '\ue000']) assert.equal(plainCommand(`gh auth${sign} login`), false, `not to be seen: ${shown(sign)}`);
  for (const sign of ['\u00a0', '\u2003', '\u3000', '\uff06', '\uff5c', '\uff1b', '\u037e', '\uff1c', '\uff1e', '\uff02', '\uff07', '\uff04', '\u201c', '\u201d', '\u201e', '\u2018', '\u2019', '\u00ab', '\uff0f', '\uff3c', '\uff41']) assert.equal(plainCommand(`gh auth${sign} login`), false, `looks like another: ${shown(sign)}`);
});

test('the words of a command, with quotes around what has a space in it', () => {
  assert.deepEqual(cut('gh auth  login ', true), ['gh', 'auth', 'login']);
  assert.deepEqual(cut('aws configure --profile "my shop" \'a "b"\' ""', false), ['aws', 'configure', '--profile', 'my shop', 'a "b"', '']);
  assert.deepEqual(cut('"C:\\Program Files\\Tool\\tool.exe" C:\\x\\', true), ['C:\\Program Files\\Tool\\tool.exe', 'C:\\x\\']);
  for (const on of [true, false]) assert.throws(() => cut('gh "auth login', on), /quotes/);
  assert.throws(() => cut('open my\\ file', false), /quotes/, 'a backslash marks nothing here');
});

test('a program is found in the folders of PATH, never in one where agents write or that depends on where it starts', () => {
  const own = ['C:\\work\\notes\\gh.exe', 'C:\\work\\notes\\node_modules\\.bin\\gh.exe', 'C:\\work\\notes\\bin\\gh.exe'], start = windows([...own, 'C:\\Tools\\gh.exe'], { path: 'C:\\work\\notes;c:\\WORK\\Notes\\node_modules\\.bin;;.;bin;\\\\server\\share;"C:\\Program Files\\GitHub";C:\\Tools' })('gh auth login');
  assert.equal(start.file, 'C:\\Tools\\gh.exe'); assert.equal(start.args, 'auth login'); assert.equal('program' in start, false);
  assert.equal(start.env.PATH, 'C:\\Program Files\\GitHub;C:\\Tools', 'the program looks in no other folder either'); assert.equal('Path' in start.env, false);
  assert.equal(start.env.NoDefaultCurrentDirectoryInExePath, '1'); assert.equal(start.env.KEPT, 'yes');
  assert.throws(() => windows(own, { path: 'C:\\work\\notes;.;bin' })('gh auth login'), /gh was not found as a program/);
  const here = unix(['/home/me/notes/gh', '/home/me/notes/bin/gh', '/usr/bin/gh'], { path: '/home/me/notes/bin:.::bin:/usr/bin' })('gh auth login');
  assert.deepEqual([here.file, here.args, here.env], ['/usr/bin/gh', ['auth', 'login'], { PATH: '/usr/bin', KEPT: 'yes' }]);
  assert.throws(() => unix(['/home/me/notes/gh'], { path: '/home/me/notes:.' })('gh auth login'), /was not found/);
  assert.equal(unix(['/home/me/notes-tools/gh'], { path: '/home/me/notes-tools' })('gh login').file, '/home/me/notes-tools/gh', 'a folder beside it with a longer name is another one');
});

test('a program named by its file is given back, so the card can show which one it is', () => {
  assert.equal(windows(['C:\\work\\notes\\tools\\sign.exe'])('tools/sign login').program, 'C:\\work\\notes\\tools\\sign.exe');
  assert.equal(windows(['C:\\Program Files\\Tool\\tool.exe'])('"C:\\Program Files\\Tool\\tool.exe" login').program, 'C:\\Program Files\\Tool\\tool.exe');
  assert.equal(unix(['/home/me/notes/sign'])('./sign login').program, '/home/me/notes/sign');
});

test('names that mean another file on Windows, and files it cannot start, are not found', () => {
  const start = windows(['C:\\Tools\\gh.exe', 'C:\\Tools\\sign.ps1', '\\\\server\\share\\gh.exe', 'C:\\Tools\\gh.exe.', 'C:\\Tools\\gh.exe:more.exe', 'C:\\work\\notes\\C:gh.exe', 'C:\\Tools\\C:gh.exe']);
  for (const name of ['gh.exe.', '"gh.exe "', 'C:\\Tools\\gh.exe:more.exe', 'gh.exe:more.exe', 'C:gh.exe', '\\\\server\\share\\gh.exe', '//server/share/gh.exe', 'sign.ps1', 'C:\\Tools\\sign.ps1', 'other']) assert.throws(() => start(`${name} login`), /was not found as a program/, name);
  assert.throws(() => start('"" login'), /one single command/);
});

test('names of settings and the home sign stay words, so they are refused instead of being taken as they stand', () => {
  for (const word of ['~/notes', '$HOME', '${HOME}', '%USERPROFILE%', 'a/$HOME/b']) { assert.throws(() => unix(['/usr/bin/gh'])(`gh auth login ${word}`), /No shell runs this/, word); assert.throws(() => windows(['C:\\Tools\\gh.exe'])(`gh auth login ${word}`), /No shell runs this/, word); }
  assert.deepEqual(unix(['/usr/bin/gh'])('gh login 100% a~b 5$').args, ['login', '100%', 'a~b', '5$']);
});

test('a shell is never what a card starts: by its name, by where a link leads, or behind a starter', () => {
  const files = ['cmd', 'powershell', 'PowerShell', 'pwsh', 'pwsh-preview', 'wsl', 'bash', 'wscript', 'mshta', 'env', 'gh'].map(name => `C:\\Tools\\${name}.exe`);
  for (const text of ['cmd /c login', 'powershell -Command login', 'pwsh -c login', 'pwsh-preview login', 'PowerShell login', 'wsl gh auth login', 'bash -c login', 'wscript login.js', 'mshta login', 'env bash login', 'C:\\Tools\\cmd.exe /c login']) assert.throws(() => windows(files)(text), /shell cannot be started/, text);
  const there = ['sh', 'bash', 'bash-5.2', 'zsh', 'fish', 'env', 'sudo', 'nohup', 'gh', 'tool'].map(name => `/usr/bin/${name}`);
  for (const text of ['sh -c login', 'bash login', 'bash-5.2 login', 'zsh login', 'fish login', '/usr/bin/bash login', 'env sh login', 'sudo -E bash login', 'nohup /bin/sh login']) assert.throws(() => unix(there)(text), /shell cannot be started/, text);
  assert.throws(() => unix(there, { links: { '/usr/bin/tool': '/usr/bin/dash' } })('tool login'), /shell cannot be started/);
  assert.equal(unix(there)('sudo gh auth login').file, '/usr/bin/sudo'); assert.equal(unix(there)('gh auth login bash').file, '/usr/bin/gh', 'only a word');
});

test('a .cmd on Windows goes through Command Prompt, which reads more signs in its own way: those are refused', () => {
  const start = windows(['C:\\npm tools\\vercel.cmd', 'C:\\100%\\sale.cmd'], { path: 'C:\\npm tools;C:\\100%' });
  const { file, args } = start('vercel login "my shop" C:\\x\\ "C:\\my x\\" ""');
  assert.equal(file, 'D:\\Win\\System32\\cmd.exe'); assert.equal(args, '/d /v:off /s /c ""C:\\npm tools\\vercel.cmd" login "my shop" C:\\x\\ "C:\\my x\\\\" """');
  for (const word of ['a^b', 'a%b', 'a!b', '(a', 'b)', '\'a"b\'']) assert.throws(() => start(`vercel login ${word}`), /Command Prompt starts vercel/, word);
  assert.throws(() => start('sale login'), /Command Prompt starts sale/);
  assert.equal(windows(['C:\\Tools\\gh.cmd', 'C:\\Tools\\gh.exe'])('gh login').file, 'C:\\Tools\\gh.exe', 'the order Windows has');
});

test('without arguments an .exe gets none, never an empty text', () => {
  assert.deepEqual(windows(['C:\\Tools\\gh.exe'])('gh').args, []); assert.deepEqual(unix(['/usr/bin/gh'])('gh').args, []);
});

test('what the person reads is what a real program gets, word for word', () => {
  const folder = temporary('card command'), tools = path.join(folder, 'my tools'), win = process.platform === 'win32';
  mkdirSync(tools, { recursive: true }); writeFileSync(path.join(tools, 'show.mjs'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)));');
  if (win) writeFileSync(path.join(tools, 'show.cmd'), '@"%REX_TEST_NODE%" "%~dp0show.mjs" %*\r\n');
  else { writeFileSync(path.join(tools, 'show'), '#!/bin/sh\nexec "$REX_TEST_NODE" "$(dirname "$0")/show.mjs" "$@"\n'); chmodSync(path.join(tools, 'show'), 0o755); }
  const env = { ...process.env, REX_TEST_NODE: process.execPath }; for (const key of Object.keys(env)) if (/^path$/i.test(key)) delete env[key];
  const run = (text, folders) => { const start = startOf(text, { cwd: folder, env: { ...env, PATH: folders.join(path.delimiter) } }); return JSON.parse(spawnSync(start.file, [start.args].flat(), { cwd: folder, env: start.env, encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true }).stdout); };
  assert.deepEqual(run('show login "my shop" "" --for=lina@example.com ខ្មែរ 한국어', [tools]), ['login', 'my shop', '', '--for=lina@example.com', 'ខ្មែរ', '한국어']);
  if (win) assert.deepEqual(run('show C:\\x\\ "C:\\my x\\"', [tools]), ['C:\\x\\', 'C:\\my x\\']);
  const node = path.basename(process.execPath, '.exe'), script = path.join(tools, 'show.mjs').replaceAll('\\', '/');
  assert.deepEqual(run(`${node} "${script}" 'say "hi"' "a b" 100% (x) a^b ""`, [path.dirname(process.execPath)]), ['say "hi"', 'a b', '100%', '(x)', 'a^b', '']);
});
