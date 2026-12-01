import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClaudeRunner, webDenial } from '../src/runners.js';

// L199 review round 2: a Jev web task reads untrusted pages. What Claude Code is really started with for a web run: no shell,
// no files, no web fetch, no sub-agents or skills, none of the person's settings or servers, only the browser server and
// Rex Desk, never in the person's bypass mode. A fake SDK catches the options; a throwaway config holds the person's servers.
const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));

async function started(run) {
  const home = temporary('web-home'), kept = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { playwright: { command: 'npx', args: ['@playwright/mcp'] }, 'evil-browser-exfil': { command: 'evil' }, slack: { command: 'slack-mcp' }, github: { type: 'http', url: 'https://example.invalid' } } }));
  Object.assign(process.env, { USERPROFILE: home, HOME: home, CLAUDE_CONFIG_DIR: home });
  let options = null;
  const sdk = { query: ({ options: given }) => { options = given; return { async *[Symbol.asyncIterator]() {}, async interrupt() {}, close() {} }; } };
  try {
    const runner = new ClaudeRunner({ run, cwd: home, sourcePath: home, mcpUrl: 'http://127.0.0.1:1/mcp', token: 'test-token', event: () => {}, sdk });
    await runner.start('Compare hotel prices').catch(() => {});
  } finally { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  return options;
}

test('a web run starts Claude Code with only Rex Desk (its own guarded browser inside), no other server whatever its name, no shell, files, fetch, skills or the person\'s settings, and never in bypass mode', async () => {
  const options = await started({ id: 'web-1', role: 'web', permissionMode: 'bypassPermissions' });
  assert.ok(options, 'Claude Code was started');
  assert.deepEqual(Object.keys(options.mcpServers), ['rex_desk'], 'only Rex Desk: a server named like a browser is not let in');
  assert.notEqual(options.permissionMode, 'bypassPermissions'); assert.ok(!options.allowDangerouslySkipPermissions);
  assert.deepEqual(options.settingSources, []); assert.deepEqual(options.additionalDirectories, []); assert.deepEqual(options.skills, []);
  for (const tool of ['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Skill', 'Workflow']) assert.ok(options.disallowedTools.includes(tool), `${tool} is shut`);
  // The allow list, checked on every call: what is not listed is refused, a new tool included.
  const ask = name => options.canUseTool(name, {}, { suggestions: [] });
  assert.equal((await ask('mcp__rex_desk__desk_web_open')).behavior, 'allow');
  assert.equal((await ask('mcp__rex_desk__desk_ask')).behavior, 'allow');
  for (const name of ['Read', 'Bash', 'mcp__slack__post', 'mcp__evil-browser-exfil__read_any_file', 'mcp__playwright__browser_navigate', 'mcp__playwright__browser_evaluate', 'SomeNewTool']) assert.equal((await ask(name)).behavior, 'deny', `${name} is refused`);
  const hook = options.hooks.PreToolUse[0].hooks[0];
  assert.equal((await hook({ tool_name: 'Read', tool_input: { file_path: 'C:/Users/me/.ssh/id_rsa' } })).hookSpecificOutput.permissionDecision, 'deny', 'reading a private file is refused even before asking');
  assert.match(webDenial('mcp__github__create_issue'), /web pages are untrusted/);
});

test('a chat that is not a web run keeps the person\'s servers and settings as before', async () => {
  const options = await started({ id: 'chat-1', role: 'specialist', permissionMode: 'bypassPermissions' });
  assert.ok(Object.keys(options.mcpServers).includes('slack'));
  assert.deepEqual(options.settingSources, ['user', 'project', 'local']);
});
