// Programs of Windows itself (PowerShell, cmd, reg, tasklist, wmic) are what antivirus programs watch. Every place that starts one is named
// here with its reason. A new place: ask the app's own program instead (src/native.js, desktop/src-tauri/src/native.rs), or add its reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const CHECKOUT = 'only a source checkout, which has no program of its own to ask', NAME = 'only a name: nothing is started';
const PRESSED = 'the person pressed Sign in and sees this window', TERMINAL = 'a terminal the person opened';
const COMPUTER = 'an agent uses the computer, which the person turned on';
const BUILD = 'a machine that builds the app, never the computer of a person', RUST = 'a test of the Rust part';
const PLACES = [
  ['src/notify.js', "execFile('powershell.exe'", CHECKOUT],
  ['src/notify.js', 'CreateToastNotifier(', NAME],
  ['src/one-desk.js', "ask('tasklist.exe'", CHECKOUT],
  ['src/one-desk.js', "ask('powershell.exe'", CHECKOUT],
  ['src/monitor.js', "exec('powershell'", CHECKOUT],
  ['src/repositories.js', "return ['powershell.exe'", CHECKOUT],
  ['src/autostart.js', "run('powershell.exe'", CHECKOUT],
  ['src/autostart.js', '--headless powershell.exe', `${CHECKOUT}: it runs the script file that starts the checkout`],
  ['src/autostart.js', "text.includes('powershell')", NAME],
  ['src/server.js', 'const command = `cmd.exe /c', CHECKOUT],
  ['src/server.js', "promisify(execFile)('powershell.exe'", CHECKOUT],
  ['src/agents.js', "'v1.0', 'powershell.exe')", PRESSED],
  ['src/agents.js', "command: 'powershell.exe'", 'the person pressed Sign in and the AI is not there yet: its own installer is a line of PowerShell'],
  ['src/card-command.js', "'cmd.exe'), args: `/d /v:off", 'the person pressed Run on a card, and programs of npm are .cmd files on Windows'],
  ['src/terminals.js', "id: 'pwsh'", TERMINAL],
  ['src/terminals.js', "id: 'powershell'", TERMINAL],
  ['src/terminals.js', "id: 'cmd'", TERMINAL],
  ['src/processes.js', "? 'powershell.exe' : '/bin/sh'", "a test or start command of the person's project"],
  ['src/waits.js', "launch(windows ? 'cmd.exe'", 'a long command an agent started'],
  ['src/headless.js', "['cmd.exe', ['/d'", 'the AI model on this computer, after the person turned it on'],
  ['src/computer.js', "spawn('powershell.exe'", COMPUTER],
  ['src/computer.js', 'Register-ScheduledTask', COMPUTER],
  ['src/computer.js', 'CreateToastNotifier(', NAME],
  ['src/computer.js', 'const protectedProcesses', NAME],
  ['desktop/build.mjs', "execFileSync('powershell.exe'", BUILD],
  ['desktop/certum-login.mjs', 'const ps = ', BUILD],
  ['desktop/certum-login.mjs', 'const send = ', BUILD],
  ['desktop/check-log.mjs', "execFileSync('powershell.exe'", BUILD],
  ['desktop/src-tauri/src/holders.rs', 'Command::new("cmd.exe")', RUST],
  ['desktop/src-tauri/src/terminals.rs', 'Command::new("cmd.exe")', RUST],
  ['desktop/src-tauri/windows/hooks.nsh', 'ExecToStack `powershell.exe', 'the installer, while the person installs'],
];
const NAMES = 'powershell|pwsh|cmd|reg|tasklist|wmic|schtasks|wscript|cscript|mshta', COMMENT = /^\s*(?:\/\/|\/\*|\*|;|#)/;
const STARTS = new RegExp(`['"\`\\\\\\s;&](?:${NAMES})\\.exe\\b|(['"\`])(?:${NAMES})\\1`);
const files = execFileSync('git', ['ls-files', 'src', 'desktop'], { encoding: 'utf8', windowsHide: true }).split('\n').filter(file => /\.(?:m?js|rs|nsh)$/.test(file));
const lines = files.flatMap(file => readFileSync(file, 'utf8').split('\n').filter(line => !COMMENT.test(line)).map(line => ({ file, line: line.trim() })));
const isAt = ({ file, line }, [where, words]) => file === where && line.includes(words);

test('every place that starts a program of Windows itself is named here with its reason', () => {
  const found = lines.filter(({ line }) => STARTS.test(line));
  assert.deepEqual(found.filter(item => !PLACES.some(place => isAt(item, place))).map(({ file, line }) => `${file}: ${line.slice(0, 160)}`), [], 'not named here');
  // The installer's place may go without this list.
  assert.deepEqual(PLACES.filter(place => !place[0].endsWith('.nsh') && !found.some(item => isAt(item, place))).map(([file, words]) => `${file}: ${words}`), [], 'named here and gone');
});

test('no encoded text goes to PowerShell, and its rules are set aside only for a script file', () => {
  const server = lines.filter(({ file }) => file.startsWith('src/'));
  assert.deepEqual(server.filter(({ line }) => /EncodedCommand/i.test(line)), []);
  assert.deepEqual(server.filter(({ line }) => /ExecutionPolicy\W+Bypass/i.test(line)).map(({ file }) => file).sort(), ['src/autostart.js', 'src/computer.js']);
});
