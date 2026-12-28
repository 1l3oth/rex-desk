import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCommand } from './processes.js';
import { LineRpcClient } from './line-rpc.js';
import { outsideDoor } from './outside.js';
import { aiPlan, fromServer } from './doing-line.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const AI_PROVIDERS = ['claude', 'codex', 'gemini', 'openrouter'];
export function aiProvider(value = 'claude') {
  if (!AI_PROVIDERS.includes(value)) throw new Error('Choose Claude Code, Codex, Gemini or OpenRouter.');
  return value;
}
export const providerTitle = value => value === 'codex' ? 'Codex' : value === 'gemini' ? 'Gemini (Antigravity)' : value === 'openrouter' ? 'OpenRouter' : 'Claude Code';
export const profileKey = value => value === 'codex' ? 'CODEX_HOME' : value === 'gemini' ? 'REX_GEMINI_HOME' : value === 'openrouter' ? 'REX_OPENROUTER_HOME' : 'CLAUDE_CONFIG_DIR';

export function codexEnvironment(env = process.env) {
  const clean = { ...env };
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL', 'CODEX_ACCESS_TOKEN', 'REX_DESK_TOKEN', 'REX_AGENT_TOKEN', 'REX_DESK_TOKEN_VAR']) delete clean[key];
  return clean;
}

export function appServerEnvironment(env = process.env) {
  const clean = codexEnvironment(env), named = env.REX_DESK_TOKEN_VAR;
  if (/^REX_DESK_TOKEN_[0-9A-F]{18}$/.test(named || '') && env[named]) clean.REX_DESK_TOKEN_VAR = named;
  return clean;
}

const uniqueId = () => randomBytes(9).toString('hex');

// Per-run unguessable server and token names: Codex deep-merges same-named server tables, so a fixed name could be overwritten.
// Codex gives up on a tool after a minute by default. A push runs the project's own checks and an approval waits for the person, so Rex Desk's own
// tools get a day, as with Claude (MCP_TOOL_TIMEOUT in runners.js) and in stdio.js.
const TOOL_SECONDS = 86400;
export function codexDeskConnection({ agentEnv = {}, token = '', mcpUrl = '', node = process.execPath, root = packageRoot } = {}) {
  const tokenVar = `REX_DESK_TOKEN_${uniqueId().toUpperCase()}`;
  const serverName = `rex_desk_${uniqueId()}`;
  const env = { ...codexEnvironment(agentEnv), REX_DESK_URL: mcpUrl || '', REX_DESK_TOKEN_VAR: tokenVar, [tokenVar]: token || '' };
  const server = mcpUrl ? { command: node, args: [path.join(root, 'src', 'stdio.js')], env_vars: ['REX_DESK_URL', 'REX_DESK_TOKEN_VAR', tokenVar], required: true, tool_timeout_sec: TOOL_SECONDS } : null;
  const shellEnvironmentPolicy = { exclude: ['REX_DESK_TOKEN*', 'REX_AGENT_TOKEN', tokenVar] };
  return { tokenVar, serverName, server, env, shellEnvironmentPolicy };
}

export function codexMcpServers({ serverName, server }, extraMcp = {}, env = {}) {
  const servers = {};
  for (const [name, item] of Object.entries(extraMcp || {})) {
    if (name === serverName) continue;
    if (item.url) {
      const headers = {};
      for (const [header, value] of Object.entries(item.headers || {})) { const key = `REX_CODEX_MCP_${Object.keys(env).length}`; env[key] = value; headers[header] = key; }
      servers[name] = { url: item.url, env_http_headers: headers };
    } else if (item.command) servers[name] = { command: item.command, args: item.args || [], env: item.env || {} };
  }
  if (server) servers[serverName] = server;
  return servers;
}

export class CodexClient extends LineRpcClient {
  constructor({ env = process.env, cwd, spawnProcess = spawn, onNotification = () => {}, onRequest, onError = () => {}, timeoutMs = 30000 } = {}) {
    super({ label: 'Codex', strict: true, interactiveOnly: 'This Codex operation needs an interactive Rex Desk run.', env, cwd, onNotification, onRequest, onError, timeoutMs });
    this.spawnProcess = spawnProcess;
  }
  async open() {
    const executable = resolveCommand('codex');
    const child = this.spawnProcess(executable.command, [...executable.args, 'app-server', '--listen', 'stdio://', '-c', 'forced_login_method="chatgpt"'],
      { env: appServerEnvironment(this.env), cwd: this.cwd, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    child.once('error', error => this.fail(error));
    child.once('exit', code => { if (!this.closed) this.fail(new Error(`Codex app-server exited (${code}).`)); });
    this.listen(child);
    await this.request('initialize', { clientInfo: { name: 'rex_desk', title: 'Rex Desk', version: '0.1.0' }, capabilities: { experimentalApi: true } });
    this.send({ method: 'initialized' });
    return this;
  }
}

// A locked talk (a question from another AI): no shell, patch, web, apps, helpers, pictures, notes or skills, and no place to run anything.
const LOCKED_OFF = ['shell_tool', 'unified_exec', 'multi_agent', 'multi_agent_v2', 'goals', 'apps', 'plugins', 'remote_plugin', 'view_image', 'image_generation', 'tool_suggest', 'code_mode_host', 'browser_use', 'computer_use', 'in_app_browser', 'hooks', 'skill_mcp_dependency_install', 'sleep_tool', 'memories'];
export const LOCKED_CONFIG = {
  features: Object.fromEntries(LOCKED_OFF.map(name => [name, false])),
  web_search: 'disabled',
  tools: { view_image: false },
  project_doc_max_bytes: 0,
  // The default model has helper tools of its own that the switches above leave in.
  agents: { enabled: false },
  // Without this the skills of the person's user folder are listed to the model, whatever the settings folder.
  skills: { include_instructions: false, bundled: { enabled: false } },
};
const READ_SERVER = path.join(packageRoot, 'src', 'outside', 'read-tools.js');

export function codexPermissions(mode = 'bypassPermissions', roots = []) {
  if (mode === 'bypassPermissions') return { approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'danger-full-access', sandboxPolicy: { type: 'dangerFullAccess' } };
  if (mode === 'plan') return { approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'read-only', sandboxPolicy: { type: 'readOnly' } };
  if (['manual', 'auto', 'acceptEdits'].includes(mode)) return { approvalPolicy: 'on-request', approvalsReviewer: mode === 'auto' ? 'auto_review' : 'user', sandbox: 'workspace-write', sandboxPolicy: { type: 'workspaceWrite', writableRoots: roots, networkAccess: false } };
  throw new Error('Choose Workspace, Auto-review, Read only or Full access for Codex.');
}
// Each Codex model lists its own efforts: a pick it lacks goes to the nearest one below.
const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export function codexEffort(effort, efforts = []) {
  if (!effort || !efforts.length || efforts.includes(effort)) return effort || '';
  const at = EFFORT_ORDER.indexOf(effort);
  return [...efforts].filter(item => EFFORT_ORDER.indexOf(item) <= at).sort((a, b) => EFFORT_ORDER.indexOf(b) - EFFORT_ORDER.indexOf(a))[0] || efforts[0];
}

export async function codexModels({ env, cwd, clientFactory = options => new CodexClient(options) } = {}) {
  const client = clientFactory({ env, cwd });
  try {
    await client.open();
    const items = []; let cursor;
    do {
      const page = await client.request('model/list', { ...(cursor ? { cursor } : {}) });
      items.push(...(page.data || []).filter(item => !item.hidden).map(item => ({ id: item.model || item.id, label: item.displayName || item.model || item.id, hint: item.description || '', efforts: (item.supportedReasoningEfforts || []).map(value => value.reasoningEffort) })));
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  } finally { client.close(); }
}

// Codex ends turns with "I'll do it now" and no tool call; nudge once per message so it cannot loop.
export const CODEX_RULE = 'Never promise later work. Do it now, finish, then reply. Reply only with the result or a question.';
export const CODEX_NUDGE = "You said you'd do it. Do it now, don't reply until it's done.";
export const CODEX_NUDGE_LIMIT = 1;
const PROMISE = /^(?:(?:ok(?:ay)?|sure|great|got it|alright|right)[,.!]?\s+)?(?:i(?:'|’)ll|i will|i(?:'|’)m going to|i am going to|i(?:'|’)m (?:now |still )?(?:working on it|on it)|i am (?:now |still )?working on it|(?:still |now )?working on it|next,? i(?:'|’)ll|next,? i will)\b/i;
const ASKS = /\?|\b(?:let me know|tell me|please (?:confirm|choose|pick|tell|send|share|say)|do you want|would you like|can you|could you|which (?:one|file|option|of)|confirm (?:which|whether|if))\b/i;
const OFFER = /\b(?:if you need|if you want|if you(?:'|’)d like|whenever you(?:'|’)re ready|anything else|any(?:thing| other) (?:questions?|help)|i(?:'|’)ll be (?:here|around|happy|glad))\b/i;
const WAITS = /\b(?:once|after|when|as soon as|if|until)\s+(?:you|you(?:'|’)ve|you(?:'|’)re|your|i (?:get|have|hear|receive))\b/i;
const WAITS_ON = /\b(?:wait(?:ing)?|hold(?:ing)?(?: off)?|stand(?:ing)? by|pause)\b.*\b(?:you|your|approval|approve|input|confirm(?:ation)?|reply|answer|response|go-ahead|ok(?:ay)?)\b/i;
export function isPromise(text) {
  const value = String(text || '').trim();
  if (!value || ASKS.test(value)) return false;
  const last = value.split(/\n+|(?<=[.!])\s+/).map(part => part.trim().replace(/^[-*>\s]+/, '')).filter(Boolean).at(-1) || '';
  return PROMISE.test(last) && !OFFER.test(last) && !WAITS.test(last) && !WAITS_ON.test(last);
}
const TOOL_ITEMS = ['commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'webSearch'];
// Codex wraps each command in its shell ("powershell.exe" -Command '...', /bin/bash -lc '...'); the Terminal tab shows the command itself, as for Claude.
export function codexCommand(command = '', platform = process.platform) {
  const text = String(command || '').trim();
  const wrapped = text.match(/^(?:"[^"]*?|\S*?)(powershell|pwsh)(?:\.exe)?"?\s+(?:-\w+\s+)*?-Command\s+(['"]?)([\s\S]*)\2$/i) || text.match(/^(?:"[^"]*?|\S*?)(bash|sh|zsh)(?:\.exe)?"?\s+-l?c\s+(['"]?)([\s\S]*)\2$/i);
  if (wrapped) return { tool: /^(powershell|pwsh)$/i.test(wrapped[1]) ? 'PowerShell' : 'Bash', command: wrapped[3].trim() };
  return { tool: platform === 'win32' ? 'PowerShell' : 'Bash', command: text };
}
export function codexTool(item = {}, platform = process.platform) {
  if (item.type === 'commandExecution') { const { tool, command } = codexCommand(item.command, platform); return { tool, input: { command, ...(item.cwd ? { cwd: item.cwd } : {}) } }; }
  if (item.type === 'fileChange') { const files = (item.changes || []).map(change => change.path).filter(Boolean); return { tool: 'Edit', input: { file_path: files[0] || '', ...(files.length > 1 ? { files } : {}) } }; }
  if (item.type === 'webSearch') return { tool: 'WebSearch', input: { query: item.query || '' } };
  return { tool: item.tool || item.type, ...fromServer('', item.server), input: item.arguments && typeof item.arguments === 'object' ? item.arguments : {} };
}
const itemText = result => (result?.content || []).map(part => part.text || '').filter(Boolean).join('\n') || (result?.structuredContent ? JSON.stringify(result.structuredContent) : '');

export class CodexRunner {
  constructor(options) { Object.assign(this, options); this.event ||= () => {}; }
  async approve(method, params) {
    // A locked talk never asks the person.
    if (this.run?.locked) {
      if (/requestApproval$/.test(method)) return { decision: 'decline' };
      if (/requestUserInput$/.test(method)) return { answers: {} };
      return { action: 'decline' };
    }
    if (/requestApproval$/.test(method)) {
      const answer = await this.ask({ kind: 'approval', title: params.command ? `Run ${params.command}` : 'Approve Codex file change', request: params, method: 'codex-permission' });
      return { decision: answer.action === 'accept' ? 'accept' : 'decline' };
    }
    if (/requestUserInput$/.test(method)) {
      const answers = {};
      for (const question of params.questions || []) {
        const answer = await this.ask({ kind: 'question', title: question.question, request: { ...question, options: question.options }, method: 'codex-question' });
        answers[question.id] = { answers: answer.action === 'accept' ? [String(answer.content?.answer || answer.content?.text || '')] : [] };
      }
      return { answers };
    }
    if (/elicitation\/request$|elicitationRequest$/.test(method)) {
      const answer = await this.ask({ kind: 'question', title: params.message || 'Codex needs your input', request: params, method: 'elicitation' });
      return { action: answer.action, ...(answer.content ? { content: answer.content } : {}) };
    }
    throw new Error(`Unsupported Codex request: ${method}`);
  }
  notification(method, params) {
    if (params.threadId && this.threadId && params.threadId !== this.threadId) return;
    if (method === 'turn/started') { this.turnId = params.turn.id; this.turnTools = 0; this.lastMessage = ''; }
    if (method === 'turn/plan/updated') { const plan = aiPlan((params.plan || []).map(entry => ({ text: entry.step, status: entry.status }))); if (plan) this.event('agent-plan', plan); }
    if (method === 'item/started' && TOOL_ITEMS.includes(params.item?.type)) {
      this.turnTools = (this.turnTools || 0) + 1;
      const item = params.item;
      this.event('agent-tool', { id: item.id, ...codexTool(item) });
    }
    if (method === 'item/agentMessage/delta') {
      if (this.partialItem !== params.itemId) { this.partialItem = params.itemId; this.partial = ''; }
      this.partial += params.delta || '';
      if (Date.now() - (this.partialAt || 0) > 120) { this.partialAt = Date.now(); this.event('agent-text-partial', { text: this.partial }); }
    }
    if (method === 'item/completed') {
      const item = params.item || {};
      if (item.type === 'contextCompaction') this.event('compacted', { before: this.lastUsed || 0, trigger: this.compacting ? 'manual' : 'auto' });
      if (item.type === 'agentMessage' && item.text) { this.text = `${this.text || ''}${item.text}\n`; this.lastMessage = item.text; this.event('agent-text', { text: item.text }); }
      if (item.type === 'commandExecution') this.event('agent-tool-result', { id: item.id, text: String(item.aggregatedOutput || '').slice(-6000), failed: item.status === 'failed' || Boolean(item.exitCode) });
      if (item.type === 'mcpToolCall' && item.status === 'failed') this.event('agent-tool-result', { id: item.id, text: item.error?.message || 'MCP tool failed.', failed: true });
      // A server from Codex's own settings does not pass through Rex Desk, so its answer is noted here.
      if (item.type === 'mcpToolCall' && item.server && item.server !== 'rex_desk') this.event('agent-heard', { server: item.server });
      if (item.type === 'mcpToolCall' && item.status === 'completed') this.event('agent-tool-result', { id: item.id, text: itemText(item.result).slice(-6000), failed: false });
      if (item.type === 'fileChange') this.event('agent-tool-result', { id: item.id, text: (item.changes || []).map(change => change.path).join('\n'), failed: item.status === 'failed' || item.status === 'declined' });
      if (item.type === 'webSearch') this.event('agent-tool-result', { id: item.id, text: '', failed: false });
      if (item.type === 'dynamicToolCall') this.event('agent-tool-result', { id: item.id, text: itemText({ content: item.contentItems }).slice(-6000), failed: item.success === false });
      const got = this.inbox?.({ withId: true }), news = typeof got === 'string' ? got : got?.text || '', handover = typeof got === 'string' ? null : got?.handover ?? null;
      if (news && this.turnId) void this.client.request('turn/steer', { threadId: this.threadId, expectedTurnId: this.turnId, input: [{ type: 'text', text: news }] })
        .then(() => this.event('prompt-accepted', { steer: true, handover }), error => { this.requeue?.(news, handover); this.event('error', { message: error.message }); });
      else if (news) this.requeue?.(news, handover);
    }
    if (method === 'account/rateLimits/updated' && params?.rateLimits) this.event('rate-limit', { codex: params.rateLimits });
    if (method === 'thread/tokenUsage/updated') {
      const usage = params.tokenUsage?.last || {};
      this.lastUsed = usage.inputTokens || 0;
      this.event('context', { used: usage.inputTokens || 0, window: params.tokenUsage?.modelContextWindow || 0 });
      this.tokens = { input: usage.inputTokens || 0, output: usage.outputTokens || 0, cacheRead: usage.cachedInputTokens || 0, cacheWrite: 0 };
      const total = params.tokenUsage?.total;
      if (this.run?.sealed && total) this.event('spent', { total: true, in: (total.inputTokens || 0) - (total.cachedInputTokens || 0), stored: total.cachedInputTokens || 0, out: total.outputTokens || 0 });
    }
    if (method === 'turn/completed') {
      const turn = params.turn;
      if (turn.status === 'completed' && this.shouldNudge()) return void this.nudge();
      if (turn.status === 'completed') { this.event('agent-result', { result: this.text || '', tokens: this.tokens, billedToApiKey: false }); this.resolveTurn({ status: 'completed' }); }
      else this.rejectTurn(new Error(turn.error?.message || `Codex turn ${turn.status}.`));
    }
    if (method === 'error' && !params.willRetry) this.rejectTurn?.(new Error(params.error?.message || 'Codex failed.'));
  }
  // Codex merges its own settings into ours, so the door for other AIs is switched off there by name.
  async outsideDoors() {
    const read = await this.client.request('config/read', { cwd: this.cwd }).catch(() => null);
    return Object.entries(read?.config?.mcp_servers || {}).filter(([, server]) => outsideDoor(server)).map(([name]) => name);
  }
  shouldNudge() { return !this.run?.locked && !this.compacting && !this.turnTools && (this.nudges || 0) < CODEX_NUDGE_LIMIT && isPromise(this.lastMessage) && !this.signal?.aborted; }
  nudge() {
    this.nudges = (this.nudges || 0) + 1;
    void this.client.request('turn/start', { ...this.turnOptions, threadId: this.threadId, input: [{ type: 'text', text: CODEX_NUDGE }] })
      .then(started => { this.turnId = started.turn.id; }, error => this.rejectTurn(error));
  }
  async start(prompt) {
    this.nudges = 0; this.turnTools = 0; this.lastMessage = '';
    if (this.signal?.aborted) throw new Error('Codex was stopped.');
    const locked = Boolean(this.run.locked);
    // A locked talk gets no desk connection and no connected server, only the three reading tools for its own folder.
    const desk = locked ? { env: codexEnvironment(this.agentEnv), shellEnvironmentPolicy: { exclude: [] } } : codexDeskConnection({ agentEnv: this.agentEnv, token: this.token, mcpUrl: this.mcpUrl });
    const env = desk.env;
    const servers = locked ? { rex_read: { command: process.execPath, args: [READ_SERVER, this.cwd], required: true } } : codexMcpServers(desk, this.extraMcp, env);
    const permissions = codexPermissions(this.run.permissionMode, [this.cwd, this.projectDirectory, this.artifactDirectory, this.uploadsDirectory].filter(Boolean));
    const completed = new Promise((resolve, reject) => { this.resolveTurn = resolve; this.rejectTurn = reject; });
    completed.catch(() => {});
    this.client = (this.clientFactory || (options => new CodexClient(options)))({ env, cwd: this.cwd, onNotification: (method, params) => this.notification(method, params), onRequest: (method, params) => this.approve(method, params), onError: error => this.rejectTurn(error) });
    const abort = () => { this.rejectTurn(new Error('Codex was stopped.')); this.client.close(); };
    this.signal?.addEventListener('abort', abort, { once: true });
    try {
      await this.client.open();
      const auth = await this.client.request('account/read', { refreshToken: false });
      if (auth.account?.type !== 'chatgpt') throw Object.assign(new Error('Codex needs you to sign in with your ChatGPT plan. Connect Codex in Settings.'), { code: 'signed_out' });
      if (!locked) for (const name of await this.outsideDoors()) servers[name] = { enabled: false };
      const config = { ...(locked ? LOCKED_CONFIG : {}), model_provider: 'openai', forced_login_method: 'chatgpt', mcp_servers: servers, shell_environment_policy: desk.shellEnvironmentPolicy };
      const common = { cwd: this.cwd, approvalPolicy: permissions.approvalPolicy, approvalsReviewer: permissions.approvalsReviewer, sandbox: permissions.sandbox, config, developerInstructions: CODEX_RULE, ...(this.model ? { model: this.model } : {}),
        ...(locked ? { approvalPolicy: 'never', sandbox: 'read-only', environments: [], ephemeral: true, developerInstructions: undefined } : {}) };
      const session = this.run.sessionId;
      const result = await this.client.request(session ? 'thread/resume' : 'thread/start', { ...common, ...(session ? { threadId: session, excludeTurns: true } : {}) });
      this.threadId = result.thread.id; this.event('session', { sessionId: this.threadId, apiKeySource: 'subscription', model: result.model || this.model || '' });
      // Send model, effort and permission every turn: a reopened thread keeps the old ones otherwise.
      const effort = codexEffort(this.run.effort, this.efforts);
      this.turnOptions = { approvalPolicy: permissions.approvalPolicy, approvalsReviewer: permissions.approvalsReviewer, sandboxPolicy: permissions.sandboxPolicy, ...(this.model ? { model: this.model } : {}), ...(effort ? { effort } : {}),
        ...(locked ? { approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly' }, environments: [] } : {}) };
      // /compact on a reopened thread is the app-server's own compact call; it answers at once.
      this.compacting = Boolean(session) && prompt.trim() === '/compact';
      if (this.compacting) {
        await this.client.request('thread/compact/start', { threadId: this.threadId });
        this.event('prompt-accepted', {});
        return await completed;
      }
      // Also put the rule atop a new thread's first message in case this Codex ignores developerInstructions.
      const text = session || locked ? prompt : `${CODEX_RULE}\n\n${prompt}`;
      const started = await this.client.request('turn/start', { ...this.turnOptions, threadId: this.threadId, input: [{ type: 'text', text }] });
      this.turnId = started.turn.id;
      this.event('prompt-accepted', { turnId: this.turnId });
      return await completed;
    } finally { this.signal?.removeEventListener('abort', abort); this.client.close(); }
  }
  async interrupt() { this.rejectTurn?.(new Error('Codex was stopped.')); this.client?.close(); }
  close() { this.client?.close(); }
}

export async function codexText(prompt, { env, cwd, timeoutMs = 90000 } = {}) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  const runner = new CodexRunner({ run: { permissionMode: 'plan' }, agentEnv: env, cwd, signal: controller.signal });
  try { await runner.start(prompt); return runner.text || ''; } finally { clearTimeout(timer); }
}
