import { source } from './ui-source.js';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { guardTool, PROTECT_RULE } from '../src/app-guard.js';

const data = path.join(os.tmpdir(), 'Rex Desk data'), install = path.join(os.tmpdir(), 'Rex Desk app');
const places = { data, install, serverPid: 4242 };
const shell = command => guardTool('Bash', { command }, places);

test('agents cannot take down the Rex Desk they run inside', () => {
  for (const command of ['taskkill /F /IM node.exe', 'Stop-Process -Name node -Force', 'Get-Process node | Stop-Process', 'pkill -f node', 'taskkill /PID 4242 /F',
    'Stop-Process -Id 4242', 'taskkill /IM rex-desk.exe /F', `Remove-Item -Recurse -Force "${data}"`, `rm -rf "${data.replace(/\\/g, '/')}"`, `del "${path.join(install, 'versions', '0.3.0', 'app', 'src', 'server.js')}"`,
    'set PORT=4317&& node src/server.js'])
    assert.match(shell(command), /^Rex Desk blocked this/, command);
  assert.match(guardTool('Edit', { file_path: path.join(install, 'versions', '0.3.0', 'app', 'src', 'server.js') }, places), /installed Rex Desk app/);
  assert.match(guardTool('Write', { file_path: path.join(data, 'workspaces', 'w1', 'desk.sqlite') }, places), /database, keys or lock/);
  assert.match(PROTECT_RULE, /never start another Rex Desk server/i);
});

test("an agent's ordinary work is not blocked", () => {
  for (const command of ['npm test', 'taskkill /PID 9001 /F', 'Stop-Process -Id 31337', 'node src/server.js', 'git status', 'rm -rf node_modules', `dir "${data}"`, 'Get-Process node'])
    assert.equal(shell(command), '', command);
  assert.equal(guardTool('Edit', { file_path: path.join(os.tmpdir(), 'project', 'src', 'app.js') }, places), '');
  assert.equal(guardTool('Write', { file_path: path.join(data, 'workspaces', 'w1', 'artifacts', 'run-1', 'report.md') }, places), '', 'evidence files in the data folder are fine');
  assert.equal(guardTool('Read', { file_path: path.join(data, 'workspaces', 'w1', 'desk.sqlite') }, places), '');
});

test('running a skill script from the installed app is not a kill command, and real kills aimed at Rex Desk stay blocked (L447)', () => {
  const skill = path.join(install, 'versions', '0.3.0', 'app', 'skills', 'rex-code-explainer', 'scripts', 'render.mjs');
  const render = `& "${path.join(install, 'versions', '0.3.0', 'rex-desk-engine.exe')}" "${skill}" D:\\dev\\rex-desk-work\\tmp\\spec.json --out D:\\dev\\rex-desk-work\\tmp\\explainer.html`;
  assert.equal(guardTool('PowerShell', { command: render }, places), '', 'the code explainer render command runs');
  assert.equal(shell('node scripts/skills.js --dir rex-desk-work'), '');
  for (const command of ['Stop-Process -Name rex-desk -Force', 'kill -9 $(pgrep rex-desk)', 'killall rex-desk', 'tskill rex-desk','cd C:/skills && taskkill /IM rex-desk.exe /F'])
    assert.match(shell(command), /close the Rex Desk app/, command);
});

test('every agent knows how to restart Rex Desk, how updates work, and every section of Settings', async () => {
  const { APP_GUIDE } = await import('../src/app-guard.js');
  const settings = source('chat-settings.js');
  const sections = [...settings.match(/const SECTIONS[^\n]*\] = \[\r?\n([\s\S]*?)\r?\n\];/)[1].matchAll(/\['[a-z]+', (?:\(\) => )?(?:t\()?'([^']+)'/g)].map(match => match[1]);
  assert.ok(sections.length >= 10);
  for (const name of sections) assert.ok(APP_GUIDE.includes(name), `the guide names the "${name}" section`);
  assert.match(APP_GUIDE, /Restart Rex Desk server/); assert.match(APP_GUIDE, /Update when it finishes/); assert.match(APP_GUIDE, /Check for updates/);
});

test('the guide helps with other AIs, signing in, a new phone, the lock and usage counts, with the words that stand on the screens (L1551)', async () => {
  const { APP_GUIDE } = await import('../src/app-guard.js'), part = APP_GUIDE.slice(APP_GUIDE.indexOf('- Outside AIs'));
  const pages = ['features/net', 'features/pages', 'features/settings', 'features/signin'].flatMap(folder => readdirSync(new URL(`../ui/src/${folder}/`, import.meta.url)).filter(name => /\.tsx?$/.test(name)).map(name => readFileSync(new URL(`../ui/src/${folder}/${name}`, import.meta.url), 'utf8'))).join('\n');
  const named = [...part.matchAll(/"([^"]+)"/g)].map(match => match[1]);
  assert.ok(named.length >= 15, `${named.length} words of a screen`);
  for (const words of ['Outside AIs', 'Experimental', 'Privacy', ...named]) assert.ok(pages.includes(`t('${words}')`), `"${words}" stands on a page`);
  assert.ok(part.length < 1500, `short, it is in every start of Rex Agent: ${part.length} letters`);
});

test('the terminal belongs to the person: its key and its address are refused, reading too', () => {
  const folder = path.join(os.tmpdir(), 'Local', 'Rex Desk Door'), at = { ...places, door: folder }, key = path.join(folder, 'terminal-5001.key'), no = /belongs to the person/;
  for (const [tool, input] of [['Read', { file_path: key }], ['Grep', { pattern: '.', path: folder }], ['Grep', { pattern: '.', path: os.homedir(), glob: 'terminal-*.key' }], ['Glob', { pattern: '*', path: folder }], ['Edit', { file_path: key }], ['Write', { file_path: key }]]) assert.match(guardTool(tool, input, at), no, tool);
  for (const command of [`cat "${key}"`, 'type "%LOCALAPPDATA%\\Rex Desk Door\\terminal-5001.key"', 'Get-Content "$env:LOCALAPPDATA\\Rex Desk Door\\*"', 'cat ~/Library/Application\\ Support/Rex\\ Desk\\ Door/*', 'cat $XDG_RUNTIME_DIR/rex-desk-door/*', 'cat /c/Users/a/AppData/Local/Rex\\ Desk\\ Door/x', 'find / -name "terminal-5001.key"', 'curl -X POST http://127.0.0.1:5001/api/door/open', 'Invoke-WebRequest "http://localhost:5001/api/door/type"'])
    for (const tool of ['Bash', 'PowerShell']) assert.match(guardTool(tool, { command }, at), no, command);
  // Work on Rex Desk's own code goes on.
  for (const command of ['git grep "/api/door/" src', 'cat src/door-key.js src/terminal-door.js', 'npm run test:one -- test/terminal-door.test.js', 'curl http://127.0.0.1:5001/api/boot']) assert.equal(guardTool('Bash', { command }, at), '', command);
  assert.equal(guardTool('Read', { file_path: path.join(os.tmpdir(), 'project', 'src', 'door-key.js') }, at), '');
});
