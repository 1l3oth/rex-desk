import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AcpClient, AntigravityRunner, GEMINI_RULE, antigravityTool, prepareAntigravity } from '../src/antigravity.js';
import { CodexRunner, codexCommand } from '../src/codex.js';

// Someone who picks Codex or Gemini for an agent expects it to work like a Claude agent: commands in the Terminal tab, the Rex Desk tools and the skills.
const temp = () => mkdtempSync(path.join(process.env.REX_TEST_TMP || os.tmpdir(), 'rex-parity-'));
const read = file => JSON.parse(readFileSync(file, 'utf8'));

test("Codex's commands reach the Terminal tab as shell commands, without Codex's shell wrapper", () => {
  assert.deepEqual(codexCommand(String.raw`"C:\WINDOWS\System32\WindowsPowerShell\v1.0\powershell.exe" -Command 'git status'`, 'win32'), { tool: 'PowerShell', command: 'git status' });
  assert.deepEqual(codexCommand(`/bin/bash -lc 'npm test'`, 'linux'), { tool: 'Bash', command: 'npm test' });
  assert.deepEqual(codexCommand('pwsh.exe -NoProfile -Command "Get-ChildItem"', 'win32'), { tool: 'PowerShell', command: 'Get-ChildItem' });
  assert.deepEqual(codexCommand('ls -la', 'darwin'), { tool: 'Bash', command: 'ls -la' });
  const events = [], runner = new CodexRunner({ event: (kind, data) => events.push({ kind, ...data }) });
  runner.notification('item/started', { item: { id: 'c1', type: 'commandExecution', command: `/bin/bash -lc 'npm test'` } });
  runner.notification('item/completed', { item: { id: 'c1', type: 'commandExecution', aggregatedOutput: 'tests 12, pass 12', exitCode: 0 } });
  const tool = events.find(event => event.kind === 'agent-tool');
  assert.ok(['Bash', 'PowerShell'].includes(tool.tool), `the Terminal tab lists ${tool.tool}`);
  assert.equal(tool.input.command, 'npm test');
  assert.equal(events.find(event => event.kind === 'agent-tool-result').text, 'tests 12, pass 12');
});

test('a Gemini shell step sent as the plain ACP kind, with its output in content, still reaches the Terminal tab', () => {
  assert.equal(antigravityTool('execute', { command: 'ls' }, 'linux').tool, 'Bash');
  assert.equal(antigravityTool('execute', { command: 'dir' }, 'win32').input.command, 'dir');
  assert.deepEqual(antigravityTool('call_mcp_tool', { ServerName: 'rex_desk', ToolName: 'desk_memory', Arguments: { page: 'index' } }), { tool: 'desk_memory', input: { page: 'index' } }, 'an MCP call shows its own tool name');
  const events = [], runner = new AntigravityRunner({ run: {}, event: (kind, data) => events.push({ kind, ...data }) });
  runner.live = true;
  runner.notification('session/update', { update: { sessionUpdate: 'tool_call', toolCallId: 'x1', kind: 'execute', rawInput: { command: 'npm test' } } });
  runner.notification('session/update', { update: { sessionUpdate: 'tool_call_update', toolCallId: 'x1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'pass 3' } }] } });
  assert.ok(['Bash', 'PowerShell'].includes(events.find(event => event.kind === 'agent-tool').tool));
  assert.equal(events.find(event => event.kind === 'agent-tool-result').text, 'pass 3');
});

test("a Gemini agent gets the Rex Desk tools and the Claude skills in agy's own config, and the person's own settings stay", () => {
  const dir = temp();
  try {
    const gemini = path.join(dir, '.gemini'), config = path.join(gemini, 'config'), skills = path.join(dir, 'claude-skills'), stdio = path.join(dir, 'stdio.js');
    mkdirSync(config, { recursive: true }); mkdirSync(path.join(skills, 'humanizer'), { recursive: true }); writeFileSync(stdio, '');
    // An entry left by an old install whose files are gone, beside the person's own server and skills folder.
    writeFileSync(path.join(config, 'mcp_config.json'), JSON.stringify({ mcpServers: { rex_desk: { command: path.join(dir, 'gone', 'node.exe'), args: [path.join(dir, 'gone', 'stdio.js')] }, github: { url: 'https://example.com/mcp' } } }));
    writeFileSync(path.join(config, 'skills.json'), JSON.stringify({ entries: [{ path: '~/my-skills' }] }));
    assert.deepEqual(prepareAntigravity({ geminiDir: gemini, node: process.execPath, stdio, skillFolders: [skills, path.join(dir, 'missing')] }), ['mcp', 'skills']);
    const mcp = read(path.join(config, 'mcp_config.json')).mcpServers;
    assert.deepEqual(mcp.rex_desk, { command: process.execPath, args: [stdio], disabled: false }, 'the Rex Desk tools point at this desk');
    assert.equal(mcp.github.url, 'https://example.com/mcp', "the person's own server stays");
    assert.deepEqual(read(path.join(config, 'skills.json')).entries.map(entry => entry.path), ['~/my-skills', skills.replaceAll('\\', '/')], 'the Claude skills are added, a missing folder is not');
    assert.deepEqual(prepareAntigravity({ geminiDir: gemini, node: process.execPath, stdio, skillFolders: [skills] }), [], 'nothing is rewritten once it is there');
    const old = path.join(dir, 'old-install-stdio.js'); writeFileSync(old, '');
    writeFileSync(path.join(config, 'mcp_config.json'), JSON.stringify({ mcpServers: { rex_desk: { command: process.execPath, args: [old] } } }));
    assert.deepEqual(prepareAntigravity({ geminiDir: gemini, node: process.execPath, stdio, skillFolders: [skills] }), ['mcp'], 'an older install whose files are still there is replaced too');
    assert.deepEqual(read(path.join(config, 'mcp_config.json')).mcpServers.rex_desk.args, [stdio]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('every Gemini run makes sure of the Rex Desk tools before agy starts', async () => {
  const dir = temp();
  try {
    const gemini = path.join(dir, '.gemini');
    const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-agy.mjs');
    const factory = options => { assert.ok(read(path.join(gemini, 'config', 'mcp_config.json')).mcpServers.rex_desk, 'written before agy starts'); return new AcpClient({ ...options, spawnProcess: (command, args, spawnOptions) => spawn(process.execPath, [fake, ...args], spawnOptions) }); };
    const runner = new AntigravityRunner({ run: { permissionMode: 'bypassPermissions' }, cwd: os.tmpdir(), agentEnv: { ...process.env, ANTIGRAVITY_GEMINI_DIR: gemini }, clientFactory: factory, mcpUrl: 'http://127.0.0.1:1/mcp', token: 't', event: () => {} });
    await runner.start('hi');
    assert.match(read(path.join(gemini, 'config', 'mcp_config.json')).mcpServers.rex_desk.args[0], /stdio\.js$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('every Gemini turn is told its reply already shows, so it does not send the same answer twice', async () => {
  const sent = [];
  const client = { open: async () => {}, close() {}, notify() {}, request: async (method, params) => { if (method === 'session/prompt') { sent.push(params.prompt[0].text); return { stopReason: 'end_turn' }; } return method === 'session/new' || method === 'session/resume' ? { sessionId: 's1' } : {}; } };
  for (const sessionId of ['', 's1']) await new AntigravityRunner({ run: { permissionMode: 'bypassPermissions', sessionId }, cwd: os.tmpdir(), agentEnv: {}, clientFactory: () => client, event: () => {} }).start('hello');
  assert.equal(sent.length, 2);
  for (const text of sent) { assert.ok(text.startsWith(GEMINI_RULE), 'the rule leads the turn'); assert.ok(text.endsWith('hello'), "the person's words follow"); }
});
