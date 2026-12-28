// Windows, on GitHub's machine only: the update while another program still has a file of the installed version open. It installs
// the version people have now, opens it, and starts the new installer the way Rex Desk does.
//   too long    the file stays open: the window names the program and what to do, and Rex Desk opens again as it was
//   40 seconds  the file is let go in time: the update waits and goes through
//   left over   a tool connection that never ends stands in the program folder: the installer ends it, and only it
// A stand-in for a working agent runs through all of them and must not miss a beat.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { newer, Updates } from '../src/updates.js';
import { build } from './click-app/native.mjs';
import { shoot } from './click-app/recorder.mjs';
import { sleep, until } from './click-app/wait.mjs';

const option = name => process.argv[process.argv.indexOf(`--${name}`) + 1];
const built = path.resolve(option('built')), out = path.resolve(option('out')), stopIn = option('stop-in').split(',');
const work = path.join(process.env.RUNNER_TEMP, 'held-update');
const data = path.join(process.env.APPDATA, 'Rex Desk'), install = path.join(process.env.LOCALAPPDATA, 'Rex Desk');
for (const folder of [out, work, path.join(data, 'updates')]) mkdirSync(folder, { recursive: true });
const app = path.join(install, 'rex-desk.exe'), payload = path.join(install, 'payload'), log = path.join(data, 'updates', 'install-update.log');

const began = Date.now(), lines = [], wrong = [];
const say = text => { const line = `[${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s] ${text}`; lines.push(line); console.log(line); };
const check = (good, text) => { say(`${good ? 'ok   ' : 'WRONG'} ${text}`); if (!good) wrong.push(text); };
const read = file => { try { return readFileSync(file, 'utf8').trim(); } catch { return ''; } };
const powershell = text => execFileSync('powershell.exe', ['-NoProfile', '-Command', `$ErrorActionPreference='Stop'; ${text}`], { encoding: 'utf8', windowsHide: true });
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const end = pid => { try { process.kill(pid); } catch { /* it has ended */ } };
const picture = name => { try { shoot(path.join(out, `${name}.png`)); } catch (error) { say(`no picture: ${error.message}`); } };

const files = readdirSync(built, { recursive: true }).map(name => path.join(built, name));
const setup = files.find(name => name.endsWith('-setup.exe')), version = setup.match(/_(\d+\.\d+\.\d+)_/)[1];
const zip = files.find(name => name.endsWith('portable.zip'));

async function liveSetup() {
  const live = await (await fetch('https://downloads.rexdesk.dev/stable/latest-windows.json', { signal: AbortSignal.timeout(60000) })).json();
  if (!newer(version, live.version)) return { file: setup, version };
  const item = live.downloads.find(download => download.name.endsWith('-setup.exe')), file = path.join(work, item.name);
  const bytes = Buffer.from(await (await fetch(item.url, { signal: AbortSignal.timeout(180000) })).arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw new Error(`${item.name} does not match its checksum.`);
  writeFileSync(file, bytes);
  return { file, version: live.version };
}

const serverPid = () => Number(read(path.join(data, 'runtime.lock')));
// The new server writes its version down a moment after it answers, so the last one's can still stand there.
async function opened(before, expected) {
  await until('Rex Desk to answer', async () => serverPid() > 0 && serverPid() !== before && (await fetch('http://127.0.0.1:4317/api/boot', { signal: AbortSignal.timeout(4000) })).ok, 240);
  const running = () => read(path.join(data, 'server.version'));
  await until(`version ${expected}`, () => running() === expected, 30).catch(() => {});
  return running() === expected;
}
// Our own program says who has something in the folder open, here too.
function holders(program) {
  const answer = path.join(work, 'holders.ini');
  execFileSync(program, ['--rex-holders', payload, answer, path.join(work, 'holders.log'), '0'], { windowsHide: true });
  return readFileSync(answer, 'utf16le').match(/^who=(.*)$/m)[1].trim();
}

let installer;
async function update(language) {
  rmSync(log, { force: true });
  const updates = new Updates(data, { version: '0.0.1', executable: app, platform: 'win32-x64', msi: () => false });
  updates.file = setup; updates.language = language;
  updates.spawner = (...call) => { installer = spawn(...call); return installer; };
  writeFileSync(path.join(data, 'updates', 'install-update.json'), JSON.stringify({ version: '999.0.0', installer: setup }));
  await updates.launch(install);
  await until('the installer to reach the old version', () => read(log).includes('moving the current version aside'), 120);
}
const ui = build(work);
// Only what a person sees: a control can keep its text while it is hidden. The copyright line names a person, which a public log never does.
const words = () => JSON.parse(execFileSync(ui, ['list', String(installer.pid)], { encoding: 'utf8', windowsHide: true, timeout: 60000 })).filter(item => item.w > 0 && item.h > 0 && item.seen).flatMap(item => item.names).filter(text => !/^copyright\b/i.test(text.trim()));
const keepLog = name => { const text = read(log); writeFileSync(path.join(out, `${name}.log`), `${text}\n`); say(`log of "${name}":\n${text}`); return text; };

function paperNotes(file) {
  const program = path.join(work, 'paper-notes.exe'), letGo = path.join(work, 'let-go');
  rmSync(letGo, { force: true });
  if (!existsSync(program)) powershell(`Add-Type -OutputType WindowsApplication -OutputAssembly '${program}' -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition '
using System; using System.IO; using System.Reflection; using System.Windows.Forms;
[assembly: AssemblyTitle("Paper Notes")]
static class Notes { [STAThread] static void Main(string[] at) {
  var file = new FileStream(at[0], FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
  var window = new Form { Text = "Paper Notes", Width = 300, Height = 120, StartPosition = FormStartPosition.Manual, Left = 10, Top = 10 };
  var timer = new Timer { Interval = 300 }; timer.Tick += (a, b) => { if (File.Exists(at[1])) { file.Close(); Application.Exit(); } }; timer.Start();
  Application.Run(window);
} }'`);
  const child = spawn(program, [file, letGo], { cwd: work, stdio: 'ignore' });
  return { pid: child.pid, letGo: () => writeFileSync(letGo, '') };
}
function agent() {
  const home = path.join(data, 'workspaces', 'try', 'runtime', 'node'), beats = path.join(work, 'beats.txt'), script = path.join(work, 'agent.mjs');
  mkdirSync(home, { recursive: true }); copyFileSync(path.join(payload, 'node', 'node.exe'), path.join(home, 'node.exe'));
  writeFileSync(script, `import { appendFileSync } from 'node:fs'; setInterval(() => appendFileSync(${JSON.stringify(beats)}, Date.now() + '\\n'), 500); setTimeout(() => process.exit(0), 40 * 60000);`);
  const child = spawn(path.join(home, 'node.exe'), [script], { cwd: home, detached: true, stdio: 'ignore', windowsHide: true }); child.unref();
  return { pid: child.pid, longestPause: () => { const all = read(beats).split('\n').map(Number); return Math.max(Date.now() - all.at(-1), ...all.slice(1).map((time, index) => time - all[index])); } };
}
// As npx leaves one behind: its starter has ended, nobody reads its answers, and it does not mind.
async function forgottenTool() {
  const tool = path.join(work, 'tool.mjs'), starter = path.join(work, 'starter.mjs'), note = path.join(work, 'tool.pid');
  writeFileSync(tool, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(note)}, String(process.pid)); process.stdin.on('error', () => {}).resume(); setTimeout(() => process.exit(0), 20 * 60000);`);
  writeFileSync(starter, `import { spawn } from 'node:child_process'; spawn('cmd.exe', ['/d', '/s', '/c', ${JSON.stringify(`""${process.execPath}" "${tool}""`)}], { cwd: ${JSON.stringify(path.join(payload, 'app'))}, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, windowsVerbatimArguments: true }); setTimeout(() => process.exit(0), 4000);`);
  spawn(process.execPath, [starter], { cwd: work, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  const pid = Number(await until('the tool', () => read(note), 30)); await sleep(5000);
  return pid;
}
const steady = agentAtWork => check(alive(agentAtWork.pid) && agentAtWork.longestPause() < 5000, `the agent goes on (longest pause ${agentAtWork.longestPause()} ms)`);

const old = await liveSetup();
say(`From ${old.version} to ${version}`);
execFileSync(old.file, ['/S'], { timeout: 300000 });
spawn(app, [], { detached: true, stdio: 'ignore' }).unref();
let before = serverPid();
check(await opened(before, old.version), `Rex Desk ${old.version} is open`);
execFileSync('tar.exe', ['-xf', zip, '-C', work]);
const looker = path.join(work, 'Rex Desk', 'rex-desk.exe');
say(`has something open in the program folder of ${old.version}: ${holders(looker)}`);
const worker = agent(); await sleep(2000);

const said = {
  en: { wait: 'A file of Rex Desk is still open in Paper Notes. Waiting for it to close, up to 2 minutes.', stop: 'A file of Rex Desk is still open in Paper Notes. Close Paper Notes, then try the update again in Rex Desk.', title: 'Rex Desk was not updated', sub: 'Rex Desk opens again with the version you had.' },
  km: { stop: 'ឯកសាររបស់ Rex Desk នៅតែបើកក្នុង Paper Notes។ សូមបិទ Paper Notes', title: 'Rex Desk មិនត្រូវបានធ្វើបច្ចុប្បន្នភាពទេ', wait: 'កំពុងរង់ចាំឱ្យវាបិទ' },
  ko: { stop: 'Paper Notes에서 아직 Rex Desk 파일을 열어 두고 있어요. Paper Notes 창을 닫은 다음', title: 'Rex Desk가 업데이트되지 않았어요', wait: '닫힐 때까지 최대 2분 동안 기다려요.' },
};
for (const language of stopIn) {
  const name = `too-long-${language}`, notes = paperNotes(path.join(payload, 'app', 'src', 'server.js'));
  before = serverPid(); await sleep(1500); await update(language); await sleep(12000);
  let seen = words(); say(`the window says while it waits: ${seen.join(' | ')}`); picture(`${name}-1-waiting`);
  check(seen.some(text => text.includes(said[language].wait)), `${name}: the window says that it waits, and for whom`);
  await until('the installer to give up', () => read(log).includes('stopped: '), 200); await sleep(1500);
  seen = words(); say(`the window says at the end: ${seen.join(' | ')}`); picture(`${name}-2-stopped`);
  for (const part of ['title', 'sub', 'stop']) if (said[language][part]) check(seen.some(text => text.includes(said[language][part])), `${name}: the window says "${said[language][part]}"`);
  check(await opened(before, old.version), `${name}: Rex Desk opens again by itself, still ${old.version}`);
  await sleep(8000); picture(`${name}-3-open-again`); keepLog(name);
  check(!existsSync(path.join(install, 'payload.old')) && existsSync(path.join(payload, 'app', 'src', 'server.js')), `${name}: the old version is whole`);
  const failed = new Updates(data, { version: old.version, executable: app, platform: 'win32-x64', msi: () => false }).status().installFailed;
  check(failed?.inTheWay?.name === 'Paper Notes' && failed.inTheWay.close, `${name}: the card in Rex Desk will say: ${failed?.reason}`);
  steady(worker); end(installer.pid); notes.letGo(); await sleep(2000);
}

{
  const name = '40-seconds', notes = paperNotes(path.join(payload, 'app', 'src', 'server.js'));
  before = serverPid(); await sleep(1500); await update('en'); const from = Date.now();
  await sleep(12000); say(`the window says while it waits: ${words().join(' | ')}`); picture(`${name}-1-waiting`);
  await sleep(from + 40000 - Date.now()); notes.letGo();
  await until('the update to finish', () => read(log).includes('finished: the new version is in place'), 180);
  check(!read(log).includes('stopped: '), `${name}: the update goes through`);
  check(await opened(before, version), `${name}: Rex Desk ${version} is open`);
  await sleep(8000); picture(`${name}-2-updated`); keepLog(name); steady(worker);
}
{
  const who = holders(looker), server = new RegExp(`\\(process ${serverPid()}, [^)]*\\): ([^;]*)`).exec(who)?.[1] || '';
  say(`has something open in the program folder of ${version}: ${who}`);
  check(server && !server.split(', ').includes('app'), `the server of ${version} does not stand in the program folder, so nothing it starts does`);
}
{
  const name = 'left-over', tool = await forgottenTool();
  before = serverPid(); await update('ko'); await sleep(8000);
  say(`the window says while it waits: ${words().join(' | ')}`); picture(`${name}-1-waiting`);
  await until('the update to finish', () => read(log).includes('finished: the new version is in place'), 200);
  const text = keepLog(name);
  check(text.includes('ended what Rex Desk left running: node.exe') && !alive(tool), `${name}: the forgotten tool is ended and the update goes through`);
  check(await opened(before, version), `${name}: Rex Desk ${version} is open`); steady(worker);
}
end(worker.pid);
writeFileSync(path.join(out, 'summary.txt'), `${lines.join('\n')}\n`);
if (wrong.length) { console.log(`\n${wrong.length} wrong:\n${wrong.join('\n')}`); process.exit(1); }
say('All of it went as it should.');
process.exit(0);
