import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { classify, processList } from '../src/monitor.js';

test('the monitor sorts processes: working agents with their tools, previews, leftovers, your own terminals', () => {
  const self = 100, list = [
    { pid: self, ppid: 1, name: 'node.exe', mb: 150, cmd: 'node src/server.js' },
    { pid: 200, ppid: self, name: 'claude.exe', mb: 300, cmd: 'claude.exe --print' },
    { pid: 201, ppid: 200, name: 'node.exe', mb: 40, cmd: 'node @playwright/mcp/cli.js' },
    { pid: 300, ppid: self, name: 'cmd.exe', mb: 5, cmd: 'cmd /c npm run dev' },
    { pid: 301, ppid: 300, name: 'java.exe', mb: 600, cmd: 'java -DJEX_HOME=F:/wt/src' },
    { pid: 400, ppid: 50, name: 'claude.exe', mb: 470, cmd: 'claude.exe --resume' },
    { pid: 500, ppid: 9999, name: 'node.exe', mb: 30, cmd: 'node C:/npm-cache/_npx/x/node_modules/@playwright/mcp/cli.js --browser chrome' },
    { pid: 501, ppid: 500, name: 'node.exe', mb: 20, cmd: 'node child' },
    { pid: 600, ppid: 70, name: 'node.exe', mb: 11, cmd: 'C:\nodejs\node.exe src/server.js' },
    { pid: 610, ppid: 70, name: 'rex-desk-engine.exe', mb: 12, cmd: '"C:\\Rex Desk\\rex-desk-engine.exe" src/server.js' },
    { pid: 50, ppid: 1, name: 'WindowsTerminal.exe', mb: 80, cmd: 'wt' },
    { pid: 70, ppid: 1, name: 'explorer.exe', mb: 90, cmd: 'explorer' },
  ];
  const groups = classify(list, { selfPid: self });
  assert.deepEqual(groups.agents.map(item => item.pid), [200]);
  assert.equal(groups.agents[0].mb, 340, 'an agent counts with its tools'); assert.equal(groups.agents[0].helpers, 1);
  assert.deepEqual(groups.previews.map(item => item.pid).sort(), [300, 301]);
  assert.deepEqual(groups.terminals.map(item => item.pid), [400], 'your own Claude Code is never a leftover');
  assert.equal(groups.terminals[0].app, 'Windows Terminal', 'it says which app opened it');
  assert.deepEqual(groups.leftovers.map(item => item.pid).sort(), [500, 501], 'a helper whose app closed, and its child');
  assert.deepEqual(groups.servers.map(item => item.pid), [600, 610], 'another Rex Desk counts under both names of its engine');
});

test('a tool server (MCP) is not called a preview, and a shown command line carries no key', async () => {
  const { hideSecrets, previewLabel } = await import('../src/monitor.js');
  assert.equal(previewLabel({ name: 'node.exe', cmd: 'node C:/app/src/stdio.js' }), 'Tool server (MCP)');
  assert.equal(previewLabel({ name: 'node.exe', cmd: 'npx -y mcp-remote https://x.example/mcp' }), 'Tool server (MCP)');
  assert.equal(previewLabel({ name: 'node.exe', cmd: 'node vite.js --port 5173' }), 'Preview server');
  const shown = hideSecrets('npx mcp-remote https://x.example --header "Authorization: Bearer abc123secret" --url https://y.example/?api_key=zzz9&x=1');
  assert.ok(!/abc123secret|zzz9/.test(shown), shown);
  assert.match(shown, /Authorization: Bearer …/);
  // Windows cmd escapes quotes with ^, and a bare key can sit anywhere on the line.
  const escaped = hideSecrets('/d /s /c mcp-remote https://x.example --header ^^^"Authorization:^^^ rk_live_51AbcDefGhi --token-file x');
  assert.ok(!/rk_live_51Abc/.test(escaped), escaped);
  assert.ok(!/sk_test_9xyz123|ghp_abcdef1234/.test(hideSecrets('run sk_test_9xyz123 and ghp_abcdef1234')));
});

test('what runs in the person\'s own terminals is left out, but not a program that only has the number of an older parent', () => {
  const list = [
    { pid: 100, ppid: 1, name: 'node.exe', mb: 150, cmd: 'node src/server.js', started: '2026-12-29T08:00:00.000Z' },
    { pid: 110, ppid: 1, name: 'node.exe', mb: 30, cmd: 'node src/terminal-host.js', started: '2026-12-29T09:00:00.000Z' },
    { pid: 111, ppid: 110, name: 'powershell.exe', mb: 60, cmd: 'powershell -NoLogo', started: '2026-12-29T09:00:01.000Z' },
    { pid: 112, ppid: 111, name: 'claude.exe', mb: 300, cmd: 'claude.exe', started: '2026-12-29T09:01:00.000Z' },
    { pid: 120, ppid: 110, name: 'claude.exe', mb: 300, cmd: 'claude.exe --resume', started: '2026-12-29T08:30:00.000Z' },
  ];
  const groups = classify(list, { selfPid: 100, personal: 110 }), seen = Object.values(groups).flat().map(item => item.pid);
  assert.deepEqual(seen, [120]);
});

const notWindows = process.platform !== 'win32' && 'only Windows hands the list over in an old character set';
test('a program with an arrow, a dot or Khmer in its command line breaks nothing and keeps its words', { skip: notWindows }, async () => {
  const words = 'a → b • កំណត់ត្រា', child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', words], { stdio: 'ignore', windowsHide: true });
  try { assert.ok((await processList()).find(item => item.pid === child.pid)?.cmd.includes(words)); } finally { child.kill(); }
});
