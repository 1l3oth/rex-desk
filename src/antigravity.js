import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { LineRpcClient } from './line-rpc.js';
import { SESSION_TIMER, TIMER_HINT } from './app-guard.js';
import { aiPlan, fromServer } from './doing-line.js';

// Windows: agy's background updater runs "agy --version" with no console, which opens a terminal window; skip it.
if (process.platform === 'win32') process.env.AGY_CLI_DISABLE_AUTO_UPDATE ||= 'true';

// Install folders are searched too: a server started before agy was installed has an older PATH.
export function agyCommand(env = process.env) {
  if (env.REX_AGY_PATH) return env.REX_AGY_PATH;
  if (process.platform !== 'win32') return 'agy';
  const local = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const folders = String(env.PATH || '').split(path.delimiter).filter(Boolean);
  const packages = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  try { for (const entry of readdirSync(packages)) if (/^Google\.AntigravityCLI/i.test(entry)) folders.push(path.join(packages, entry)); } catch {}
  folders.push(path.join(local, 'Microsoft', 'WinGet', 'Links'), path.join(local, 'Programs', 'Antigravity', 'bin'), path.join(local, 'agy'), path.join(local, 'agy', 'bin'), path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.gemini', 'antigravity-cli', 'bin'));
  return folders.map(folder => path.join(folder, 'agy.exe')).find(file => existsSync(file)) || 'agy';
}

// agy ignores MCP servers handed over in the session, so the Rex Desk tools go into its own MCP list.
export function antigravityMcpInstalled(home = os.homedir(), profile = '') {
  const geminiDir = profile ? path.join(profile, '.gemini') : path.join(home, '.gemini');
  try { return Boolean(JSON.parse(readFileSync(path.join(geminiDir, 'config', 'mcp_config.json'), 'utf8')).mcpServers?.rex_desk); } catch { return false; }
}

// A Gemini agent gets what a Claude agent gets: the Rex Desk tools (and through them the person's other tools) and the Claude skills.
// agy reads both only from its own config folder, so each run makes sure they are there, keeping everything the person set.
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const same = value => path.resolve(String(value).replace(/^~(?=[\\/])/, os.homedir())).toLowerCase();
const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
export function prepareAntigravity({ geminiDir = path.join(os.homedir(), '.gemini'), node = process.execPath, stdio = path.join(packageRoot, 'src', 'stdio.js'), skillFolders = [path.join(os.homedir(), '.claude', 'skills')] } = {}) {
  const config = path.join(geminiDir, 'config'), changed = [];
  mkdirSync(config, { recursive: true });
  const mcpFile = path.join(config, 'mcp_config.json'), mcp = readJson(mcpFile) || {};
  const desk = mcp.mcpServers?.rex_desk;
  // An entry left by an older or moved install keeps starting that install's old tools, or none once its files are gone.
  const current = desk && !desk.disabled && same(desk.command) === same(node) && desk.args?.length === 1 && same(desk.args[0]) === same(stdio);
  if (!current) { mcp.mcpServers = { ...mcp.mcpServers, rex_desk: { command: node, args: [stdio], disabled: false } }; writeFileSync(mcpFile, `${JSON.stringify(mcp, null, 2)}\n`); changed.push('mcp'); }
  const skillsFile = path.join(config, 'skills.json'), skills = readJson(skillsFile) || {};
  const have = new Set((skills.entries || []).map(entry => same(entry.path)));
  const add = skillFolders.filter(folder => existsSync(folder) && !have.has(same(folder)));
  if (add.length) { skills.entries = [...(skills.entries || []), ...add.map(folder => ({ path: folder.replaceAll('\\', '/') }))]; writeFileSync(skillsFile, `${JSON.stringify(skills, null, 2)}\n`); changed.push('skills'); }
  return changed;
}

export function parseAgyModels(output = '') {
  return String(output).split(/\r?\n/).map(line => line.split('\t')).filter(parts => parts.length >= 2 && /^[\w.-]+$/.test(parts[0].trim()))
    .map(([id, label]) => ({ id: id.trim(), label: label.trim(), hint: '' }));
}

export class AcpClient extends LineRpcClient {
  constructor({ env = process.env, cwd, args = [], spawnProcess = spawn, onNotification = () => {}, onRequest, onError = () => {}, timeoutMs = 60000 } = {}) {
    super({ label: 'Antigravity', jsonrpc: true, interactiveOnly: 'This Antigravity request needs an interactive Rex Desk run.', env, cwd, onNotification, onRequest, onError, timeoutMs });
    Object.assign(this, { args, spawnProcess });
  }
  async open() {
    if (this.cwd && !existsSync(this.cwd)) throw new Error(`The agent's folder does not exist: ${this.cwd}`);
    const child = this.spawnProcess(agyCommand(this.env), ['acp', ...this.args],{ env: this.env, cwd: this.cwd, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    child.once('error', error => this.fail(error.code === 'ENOENT' ? new Error(`The Antigravity CLI (agy) is not installed. Install it with: ${process.platform === 'win32' ? 'irm https://antigravity.google/cli/install.ps1 | iex (in PowerShell)' : 'curl -fsSL https://antigravity.google/cli/install.sh | bash'}`) : error));
    child.once('exit', code => { if (!this.closed) this.fail(new Error(`Antigravity CLI exited (${code}).`)); });
    this.listen(child);
    this.info = await this.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'rex_desk', title: 'Rex Desk', version: '0.1.0' } });
    return this;
  }
}

export const antigravityMode = mode => ({ manual: 'default', acceptEdits: 'accept-edits', auto: 'auto', plan: 'plan' })[mode] || '';
const thought = effort => effort === 'max' ? 'xhigh' : effort || '';
const resultText = output => typeof output === 'string' ? output : output?.output ?? (output && Object.keys(output).length ? JSON.stringify(output) : '');
// ACP puts a tool's output in content blocks when there is no raw output.
const contentText = content => (Array.isArray(content) ? content : []).map(part => part?.content?.text || part?.text || '').filter(Boolean).join('\n');

const dangerous = mode => !mode || mode === 'bypassPermissions';

export function antigravityTool(name, input = {}, platform = process.platform) {
  const file = input.Path || input.AbsolutePath || input.TargetFile || input.FilePath || input.File || '';
  const as = (tool, extra) => ({ tool, input: { ...input, ...extra } });
  switch (name) {
    // An MCP call names its tool as Claude's do (desk_memory, not call_mcp_tool).
    case 'call_mcp_tool': return { tool: String(input.ToolName || name), ...fromServer('', input.ServerName), input: input.Arguments && typeof input.Arguments === 'object' ? input.Arguments : {} };
    // ACP's own kind for a shell command, when agy sends no tool name.
    case 'execute': return as(platform === 'win32' ? 'PowerShell' : 'Bash', { command: input.CommandLine || input.Command || input.command || '', description: input.toolSummary || input.description || '' });
    case 'run_command': return as(platform === 'win32' ? 'PowerShell' : 'Bash', { command: input.CommandLine || input.Command || '', description: input.toolSummary || '' });
    case 'read_file': case 'view_file': case 'view_file_outline': return as('Read', { file_path: file });
    case 'write_to_file': return as('Write', { file_path: file });
    case 'replace_file_content': case 'multi_replace_file_content': case 'edit_file': return as('Edit', { file_path: file });
    case 'grep_search': return as('Grep', { pattern: input.Query || input.Pattern || '' });
    case 'find_by_name': case 'list_dir': return as('Glob', { pattern: input.Pattern || input.DirectoryPath || input.SearchDirectory || '' });
    case 'search_web': return as('WebSearch', { query: input.query || input.Query || '' });
    case 'read_url_content': return as('WebFetch', { url: input.Url || input.url || '' });
    default: return { tool: name, input };
  }
}

// Gemini tends to send its answer with desk_message and then say it again as its reply, so the chat showed it twice.
export const GEMINI_RULE = '(Standing Rex Desk note, the same every turn: not a correction, nothing to save or answer.) Your reply at the end of the turn already shows in the chat, so do not also send it with desk_message.';

const TOOL_FILE = /[\\/]antigravity-cli[\\/]mcp[\\/]rex_desk[\\/]desk_\w+\.json$/i;
const stepFile = session => /^[\w-]+$/.test(String(session || '')) ? new RegExp(`[\\\\/]antigravity-cli[\\\\/]brain[\\\\/]${session}[\\\\/]\\.system_generated[\\\\/]steps[\\\\/]\\d+[\\\\/]output\\.txt$`, 'i') : /^$/;
export class AntigravityRunner {
  constructor(options) { Object.assign(this, options); this.event ||= () => {}; this.text = ''; this.pendingText = ''; }
  flush() { if (!this.pendingText.trim()) { this.pendingText = ''; return; } this.event('agent-text', { text: this.pendingText.trim() }); this.pendingText = ''; }
  async request(method, params) {
    if (method !== 'session/request_permission') throw new Error(`Unsupported Antigravity request: ${method}`);
    const allow = params.options?.find(option => /^allow/.test(option.kind)) || params.options?.[0], deny = params.options?.find(option => /^reject/.test(option.kind));
    const input = params.toolCall?.rawInput || params.toolCall?.args || {};
    if (SESSION_TIMER.test(String(params.toolCall?.name || ''))) { this.event('agent-tool', { tool: 'Blocked by Rex Desk', failed: true, text: TIMER_HINT }); return { outcome: deny ? { outcome: 'selected', optionId: deny.optionId } : { outcome: 'cancelled' } }; }
    const rexTool = input.ServerName === 'rex_desk' && /^desk_/.test(String(input.ToolName || ''));
    // agy reads a tool's description file before its first call, and reads a long tool answer back from its own step folder;
    // for Rex Desk's own tools and this session's own steps that read is as safe as the call was.
    const readPath = ['read_file', 'view_file'].includes(params.toolCall?.name) ? String(input.Path || input.AbsolutePath || input.FilePath || '') : '';
    const rexToolFile = Boolean(readPath) && !readPath.includes('..') && (TOOL_FILE.test(readPath) || stepFile(this.sessionId).test(readPath));
    if (dangerous(this.run.permissionMode) || ((rexTool || rexToolFile) && this.ask)) return { outcome: { outcome: 'selected', optionId: allow?.optionId } };
    if (!this.ask) return { outcome: deny ? { outcome: 'selected', optionId: deny.optionId } : { outcome: 'cancelled' } };
    const call = params.toolCall || {};
    const answer = await this.ask({ kind: 'approval', title: call.title ? `Antigravity: ${call.title}` : 'Approve an Antigravity action', request: { tool: call.name, input: call.rawInput || call.args || {} }, method: 'antigravity-permission' });
    return { outcome: answer.action === 'accept' ? { outcome: 'selected', optionId: allow?.optionId } : deny ? { outcome: 'selected', optionId: deny.optionId } : { outcome: 'cancelled' } };
  }
  notification(method, params) {
    if (method !== 'session/update' || (this.sessionId && params.sessionId !== this.sessionId) || !this.live) return;
    const update = params.update || {};
    if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
      this.text += update.content.text; this.pendingText += update.content.text;
      if (Date.now() - (this.partialAt || 0) > 120) { this.partialAt = Date.now(); this.event('agent-text-partial', { text: this.pendingText }); }
    }
    if (update.sessionUpdate === 'plan') { const plan = aiPlan((update.entries || []).map(entry => ({ text: entry.content, status: entry.status }))); if (plan) this.event('agent-plan', plan); }
    if (update.sessionUpdate === 'tool_call') {
      this.flush();
      this.event('agent-tool', { id: update.toolCallId, ...antigravityTool(update.name || update.kind || 'tool', update.rawInput || update.args || {}) });
      const server = update.name === 'call_mcp_tool' && (update.rawInput || update.args)?.ServerName;
      if (server && server !== 'rex_desk') this.event('agent-heard', { server });
    }
    if (update.sessionUpdate === 'tool_call_update' && ['completed', 'failed'].includes(update.status)) {
      this.event('agent-tool-result', { id: update.toolCallId, text: String(resultText(update.rawOutput) || contentText(update.content)).slice(-6000), failed: update.status === 'failed' || Boolean(update.rawOutput?.exit_code) });
    }
  }
  async start(prompt) {
    if (this.signal?.aborted) throw new Error('Antigravity was stopped.');
    const env = { ...this.agentEnv, REX_DESK_TOKEN: this.token || '', REX_AGENT_TOKEN: this.token || '', REX_DESK_URL: this.mcpUrl || '' };
    if (this.mcpUrl) try { prepareAntigravity({ geminiDir: this.agentEnv?.ANTIGRAVITY_GEMINI_DIR || undefined }); } catch (error) { this.event('error', { message: `Gemini could not be given the Rex Desk tools and skills: ${error.message}` }); }
    let failed; const broken = new Promise((resolve, reject) => { failed = reject; }); broken.catch(() => {});
    this.client = (this.clientFactory || (options => new AcpClient(options)))({ env, cwd: this.cwd, args: dangerous(this.run.permissionMode) ? ['--dangerously-skip-permissions'] : [],
      onNotification: (method, params) => this.notification(method, params), onRequest: (method, params) => this.request(method, params), onError: error => failed(error) });
    const abort = () => { if (this.sessionId) this.client.notify('session/cancel', { sessionId: this.sessionId }); failed(new Error('Antigravity was stopped.')); setTimeout(() => this.client.close(), 500); };
    this.signal?.addEventListener('abort', abort, { once: true });
    try {
      await Promise.race([this.client.open(), broken]);
      const extra = [this.projectDirectory, this.artifactDirectory, this.uploadsDirectory].filter(folder => folder && folder !== this.cwd);
      const base = { cwd: this.cwd, mcpServers: [], ...(extra.length ? { additionalDirectories: extra } : {}) };
      let session;
      if (this.run.sessionId) session = await this.client.request('session/resume', { ...base, sessionId: this.run.sessionId }).catch(() => null);
      // agy can answer a resume with its own session id; the turn must follow it or its words are filtered out.
      this.sessionId = session ? session.sessionId || this.run.sessionId : (await Promise.race([this.client.request('session/new', base), broken])).sessionId;
      this.event('session', { sessionId: this.sessionId, apiKeySource: 'subscription' });
      const set = (configId, value) => value ? this.client.request('session/set_config_option', { sessionId: this.sessionId, configId, value }) : null;
      await set('model', this.model);
      await set('thought_level', thought(this.run.effort))?.catch(() => {});
      await this.setMode(set);
      this.live = true;
      const result = await Promise.race([this.client.request('session/prompt', { sessionId: this.sessionId, prompt: [{ type: 'text', text: `${GEMINI_RULE}\n\n${prompt}` }] }, 0), broken]);
      this.flush();
      if (result.stopReason === 'cancelled') throw new Error('Antigravity was stopped.');
      const usage = result.usage || {};
      this.tokens = { input: usage.inputTokens || 0, output: usage.outputTokens || 0, cacheRead: usage.cachedReadTokens || 0, cacheWrite: usage.cachedWriteTokens || 0 };
      this.event('context', { used: (usage.inputTokens || 0) + (usage.cachedReadTokens || 0), window: /claude/i.test(this.model || '') ? 200000 : 1000000 });
      this.event('agent-result', { result: this.text, tokens: this.tokens, billedToApiKey: false });
      return { status: 'completed' };
    } finally { this.signal?.removeEventListener('abort', abort); this.client.close(); }
  }
  // Auto needs agy's OS terminal sandbox; when agy refuses it, fall back to Accept edits for this and later turns.
  async setMode(set) {
    const mode = antigravityMode(this.run.permissionMode);
    if (mode !== 'auto') return set('mode', mode);
    if (AntigravityRunner.autoRefused) return set('mode', 'accept-edits');
    try { return await set('mode', 'auto'); } catch (error) {
      if (autoUnsupported(error)) AntigravityRunner.autoRefused = true;
      await set('mode', 'accept-edits');
      const id = 'auto-mode-fallback', reason = String(error?.message || error).slice(0, 300);
      this.event('agent-tool', { id, tool: 'Mode', input: { description: 'Auto mode is not available on this computer, so Gemini uses Accept edits', reason } });
      this.event('agent-tool-result', { id, text: reason, failed: false });
    }
  }
  async interrupt() { if (this.sessionId) this.client?.notify('session/cancel', { sessionId: this.sessionId }); setTimeout(() => this.client?.close(), 500); }
  close() { this.client?.close(); }
}

export const autoUnsupported = error => {
  const text = String(error?.message || error || '');
  return !/timed out|stopped|closed|exited/i.test(text) && /\bauto\b/i.test(text) && /not (available|supported|enabled|(yet )?rolled out)|unsupported|unavailable|unknown mode|invalid mode/i.test(text);
};

export async function antigravityModels({ env = process.env, cwd, clientFactory = options => new AcpClient(options) } = {}) {
  const client = clientFactory({ env, cwd: cwd || os.homedir() });
  try {
    await client.open();
    const session = await client.request('session/new', { cwd: cwd || os.homedir(), mcpServers: [] });
    const option = id => session.configOptions?.find(item => item.id === id)?.options || [];
    const efforts = option('thought_level').map(item => item.value).filter(value => ['low', 'medium', 'high', 'xhigh'].includes(value));
    return option('model').map(item => ({ id: item.value, label: item.name || item.value, hint: item.description || '', efforts: efforts.length ? efforts : ['low', 'medium', 'high'] }));
  } finally { client.close(); }
}

export async function antigravityText(prompt, { env, cwd, timeoutMs = 90000 } = {}) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  const runner = new AntigravityRunner({ run: { permissionMode: 'manual' }, agentEnv: env, cwd: cwd || os.homedir(), signal: controller.signal });
  try { await runner.start(prompt); return runner.text || ''; } finally { clearTimeout(timer); }
}
