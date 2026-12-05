import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCommand } from './processes.js';
import { LineRpcClient } from './line-rpc.js';

// This Rex Desk, for the stdio proxy Codex runs to reach the desk tools.
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const AI_PROVIDERS = ['claude', 'codex', 'gemini', 'openrouter'];
export function aiProvider(value = 'claude') {
  if (!AI_PROVIDERS.includes(value)) throw new Error('Choose Claude Code, Codex, Gemini or OpenRouter.');
  return value;
}
export const providerTitle = value => value === 'codex' ? 'Codex' : value === 'gemini' ? 'Gemini (Antigravity)' : value === 'openrouter' ? 'OpenRouter' : 'Claude Code';
// Antigravity profiles: REX_GEMINI_HOME marks the profile home, and profileEnvironment points ANTIGRAVITY_GEMINI_DIR at its .gemini folder.
// OpenRouter runs through Claude Code with an OpenRouter key (see openrouter.js); it has no profile folders of its own.
export const profileKey = value => value === 'codex' ? 'CODEX_HOME' : value === 'gemini' ? 'REX_GEMINI_HOME' : value === 'openrouter' ? 'REX_OPENROUTER_HOME' : 'CLAUDE_CONFIG_DIR';

export function codexEnvironment(env = process.env) {
  const clean = { ...env };
  // Strip the account keys and any desk sign-in inherited from the parent: the run's own token is placed back
  // below under an unguessable per-run name, never these guessable ones, so nothing in a profile can grab it.
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL', 'CODEX_ACCESS_TOKEN', 'REX_DESK_TOKEN', 'REX_AGENT_TOKEN', 'REX_DESK_TOKEN_VAR']) delete clean[key];
  return clean;
}

// The app-server's environment: inherited sign-ins stripped, but the per-run token's variable name kept when it names a
// per-run token variable that is really set. Stripping it too (0.0.127) left stdio.js without REX_DESK_TOKEN_VAR, so it
// looked for the local vault, failed before the MCP handshake, and every Codex run stopped at 'initialize response'.
export function appServerEnvironment(env = process.env) {
  const clean = codexEnvironment(env), named = env.REX_DESK_TOKEN_VAR;
  if (/^REX_DESK_TOKEN_[0-9A-F]{18}$/.test(named || '') && env[named]) clean.REX_DESK_TOKEN_VAR = named;
  return clean;
}

const uniqueId = () => randomBytes(9).toString('hex');

// The run's own connection to this Rex Desk, built fresh for each run so nothing in the person's Codex profile
// (or in extraMcp) can read, redirect or replace it:
//  - The desk proxy is launched as a stdio server (node src/stdio.js) under a per-run unguessable name, never
//    'rex_desk' or any fixed name. Codex deep-merges same-named server tables by key, so a fixed name could be
//    merged into - or overwritten by - a profile/extraMcp entry (a url laid over a command becomes an invalid
//    command+url table, rejected as "url is not supported for stdio"); a per-run name no profile can predict
//    sidesteps every such clash and leaves the profile untouched. The entry is added last, so extraMcp cannot
//    overwrite it. required: true, so the run always has its connection to this desk.
//  - The run token lives in Codex's environment only under a per-run unguessable name (never REX_DESK_TOKEN /
//    REX_AGENT_TOKEN), forwarded to the proxy by name via env_vars. So: the token value is never in the thread
//    configuration (env_vars lists names, not values), the command line or a log; a profile url server's
//    bearer_token_env_var / env_http_headers cannot name a variable it cannot guess; and shell_environment_policy
//    keeps it out of the environment of shell/exec tools Codex runs. stdio.js reads the var named by
//    REX_DESK_TOKEN_VAR, so no raw token crosses in the server table.
export function codexDeskConnection({ agentEnv = {}, token = '', mcpUrl = '', node = process.execPath, root = packageRoot } = {}) {
  const tokenVar = `REX_DESK_TOKEN_${uniqueId().toUpperCase()}`;
  const serverName = `rex_desk_${uniqueId()}`;
  const env = { ...codexEnvironment(agentEnv), REX_DESK_URL: mcpUrl || '', REX_DESK_TOKEN_VAR: tokenVar, [tokenVar]: token || '' };
  const server = mcpUrl ? { command: node, args: [path.join(root, 'src', 'stdio.js')], env_vars: ['REX_DESK_URL', 'REX_DESK_TOKEN_VAR', tokenVar], required: true } : null;
  // Only our own proxy may carry the token; shell/exec tools and any other subprocess never inherit it.
  const shellEnvironmentPolicy = { exclude: ['REX_DESK_TOKEN*', 'REX_AGENT_TOKEN', tokenVar] };
  return { tokenVar, serverName, server, env, shellEnvironmentPolicy };
}

// Build the Codex mcp_servers map: the person's extra servers first, then the run's desk server added last under
// its per-run name, so nothing in extraMcp can take that name or overwrite the desk connection. HTTP header
// secrets from extra servers are placed on `env` under throwaway names, as before.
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

// One app-server per caller keeps account, MCP credentials, and pending approvals isolated.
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

// Codex's permission levels: Full access (no sandbox, never asks), Read only, Workspace (asks the person before leaving the
// workspace sandbox) and Auto-review (the same sandbox, but Codex's own reviewer answers those requests). acceptEdits, a Claude
// mode a chat may still carry from before, reads as Workspace.
export function codexPermissions(mode = 'bypassPermissions', roots = []) {
  if (mode === 'bypassPermissions') return { approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'danger-full-access', sandboxPolicy: { type: 'dangerFullAccess' } };
  if (mode === 'plan') return { approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'read-only', sandboxPolicy: { type: 'readOnly' } };
  if (['manual', 'auto', 'acceptEdits'].includes(mode)) return { approvalPolicy: 'on-request', approvalsReviewer: mode === 'auto' ? 'auto_review' : 'user', sandbox: 'workspace-write', sandboxPolicy: { type: 'workspaceWrite', writableRoots: roots, networkAccess: false } };
  throw new Error('Choose Workspace, Auto-review, Read only or Full access for Codex.');
}
// The effort sent is one the model really has (each Codex model lists its own): a pick it lacks goes to the nearest one below it.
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

// Codex tends to end a turn with "I'll do it now" and no tool call, then sits idle. The rule asks it not to; the nudge
// catches the turns where it still does, once per message from the person, so it can never loop.
export const CODEX_RULE = 'Never promise later work. Do it now, finish, then reply. Reply only with the result or a question.';
export const CODEX_NUDGE = "You said you'd do it. Do it now, don't reply until it's done.";
export const CODEX_NUDGE_LIMIT = 1;
// A promise is the last sentence opening with "I'll", "I'm working on it" and the like, so a word inside an instruction or a
// UI label ("Click Continue to finish") is not one. A question or a request for the person's choice is never nudged.
const PROMISE = /^(?:(?:ok(?:ay)?|sure|great|got it|alright|right)[,.!]?\s+)?(?:i(?:'|’)ll|i will|i(?:'|’)m going to|i am going to|i(?:'|’)m (?:now |still )?(?:working on it|on it)|i am (?:now |still )?working on it|(?:still |now )?working on it|next,? i(?:'|’)ll|next,? i will)\b/i;
const ASKS = /\?|\b(?:let me know|tell me|please (?:confirm|choose|pick|tell|send|share|say)|do you want|would you like|can you|could you|which (?:one|file|option|of)|confirm (?:which|whether|if))\b/i;
// Not work the agent can do now: a closing offer ("I'll be here if you need anything else"), or work that waits on the person
// ("I'll fix it once you send the file", "I'll continue after you confirm").
const OFFER = /\b(?:if you need|if you want|if you(?:'|’)d like|whenever you(?:'|’)re ready|anything else|any(?:thing| other) (?:questions?|help)|i(?:'|’)ll be (?:here|around|happy|glad))\b/i;
const WAITS = /\b(?:once|after|when|as soon as|if|until)\s+(?:you|you(?:'|’)ve|you(?:'|’)re|your|i (?:get|have|hear|receive))\b/i;
// Waiting on the person is not a promise either: "I'll wait for approval", "I'll hold until I hear from you".
const WAITS_ON = /\b(?:wait(?:ing)?|hold(?:ing)?(?: off)?|stand(?:ing)? by|pause)\b.*\b(?:you|your|approval|approve|input|confirm(?:ation)?|reply|answer|response|go-ahead|ok(?:ay)?)\b/i;
export function isPromise(text) {
  const value = String(text || '').trim();
  if (!value || ASKS.test(value)) return false;
  const last = value.split(/\n+|(?<=[.!])\s+/).map(part => part.trim().replace(/^[-*>\s]+/, '')).filter(Boolean).at(-1) || '';
  return PROMISE.test(last) && !OFFER.test(last) && !WAITS.test(last) && !WAITS_ON.test(last);
}
const TOOL_ITEMS = ['commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'webSearch'];
// A Codex tool item under the name the chat knows, with what it worked on: the command it ran, the file it changed, the search
// it made, or the tool's own arguments, instead of a bare "fileChange" or "webSearch".
export function codexTool(item = {}) {
  if (item.type === 'commandExecution') return { tool: item.type, input: { command: item.command || '' } };
  if (item.type === 'fileChange') { const files = (item.changes || []).map(change => change.path).filter(Boolean); return { tool: 'Edit', input: { file_path: files[0] || '', ...(files.length > 1 ? { files } : {}) } }; }
  if (item.type === 'webSearch') return { tool: 'WebSearch', input: { query: item.query || '' } };
  return { tool: item.tool || item.type, input: item.arguments && typeof item.arguments === 'object' ? item.arguments : {} };
}
const itemText = result => (result?.content || []).map(part => part.text || '').filter(Boolean).join('\n') || (result?.structuredContent ? JSON.stringify(result.structuredContent) : '');

export class CodexRunner {
  constructor(options) { Object.assign(this, options); this.event ||= () => {}; }
  async approve(method, params) {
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
    if (method === 'item/started' && TOOL_ITEMS.includes(params.item?.type)) {
      this.turnTools = (this.turnTools || 0) + 1;
      const item = params.item;
      this.event('agent-tool', { id: item.id, ...codexTool(item) });
    }
    // The words so far, for read-aloud to speak while Codex is still writing (as Claude's and Gemini's do).
    if (method === 'item/agentMessage/delta') {
      if (this.partialItem !== params.itemId) { this.partialItem = params.itemId; this.partial = ''; }
      this.partial += params.delta || '';
      if (Date.now() - (this.partialAt || 0) > 120) { this.partialAt = Date.now(); this.event('agent-text-partial', { text: this.partial }); }
    }
    if (method === 'item/completed') {
      const item = params.item || {};
      // Codex compacted this thread (asked by Rex Desk, or on its own): the same thread, smaller.
      if (item.type === 'contextCompaction') this.event('compacted', { before: this.lastUsed || 0, trigger: this.compacting ? 'manual' : 'auto' });
      if (item.type === 'agentMessage' && item.text) { this.text = `${this.text || ''}${item.text}\n`; this.lastMessage = item.text; this.event('agent-text', { text: item.text }); }
      if (item.type === 'commandExecution') this.event('agent-tool-result', { id: item.id, text: String(item.aggregatedOutput || '').slice(-6000), failed: item.status === 'failed' || Boolean(item.exitCode) });
      if (item.type === 'mcpToolCall' && item.status === 'failed') this.event('agent-tool-result', { id: item.id, text: item.error?.message || 'MCP tool failed.', failed: true });
      // The other tools end with their result too, so none stays "running" in the chat once Codex is done with it.
      if (item.type === 'mcpToolCall' && item.status === 'completed') this.event('agent-tool-result', { id: item.id, text: itemText(item.result).slice(-6000), failed: false });
      if (item.type === 'fileChange') this.event('agent-tool-result', { id: item.id, text: (item.changes || []).map(change => change.path).join('\n'), failed: item.status === 'failed' || item.status === 'declined' });
      if (item.type === 'webSearch') this.event('agent-tool-result', { id: item.id, text: '', failed: false });
      if (item.type === 'dynamicToolCall') this.event('agent-tool-result', { id: item.id, text: itemText({ content: item.contentItems }).slice(-6000), failed: item.success === false });
      // One hand-over, with its handover: taken only once Codex accepts this steer; a refused one goes back to the queue for the next turn.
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
    }
    if (method === 'turn/completed') {
      const turn = params.turn;
      if (turn.status === 'completed' && this.shouldNudge()) return void this.nudge();
      if (turn.status === 'completed') { this.event('agent-result', { result: this.text || '', tokens: this.tokens, billedToApiKey: false }); this.resolveTurn({ status: 'completed' }); }
      else this.rejectTurn(new Error(turn.error?.message || `Codex turn ${turn.status}.`));
    }
    if (method === 'error' && !params.willRetry) this.rejectTurn?.(new Error(params.error?.message || 'Codex failed.'));
  }
  // The turn ended on a promise with no tool used: one more turn on the same thread instead of going idle.
  shouldNudge() { return !this.compacting && !this.turnTools && (this.nudges || 0) < CODEX_NUDGE_LIMIT && isPromise(this.lastMessage) && !this.signal?.aborted; }
  nudge() {
    this.nudges = (this.nudges || 0) + 1;
    void this.client.request('turn/start', { ...this.turnOptions, threadId: this.threadId, input: [{ type: 'text', text: CODEX_NUDGE }] })
      .then(started => { this.turnId = started.turn.id; }, error => this.rejectTurn(error));
  }
  async start(prompt) {
    this.nudges = 0; this.turnTools = 0; this.lastMessage = '';
    if (this.signal?.aborted) throw new Error('Codex was stopped.');
    const desk = codexDeskConnection({ agentEnv: this.agentEnv, token: this.token, mcpUrl: this.mcpUrl });
    const env = desk.env;
    const servers = codexMcpServers(desk, this.extraMcp, env);
    const permissions = codexPermissions(this.run.permissionMode, [this.cwd, this.projectDirectory, this.artifactDirectory, this.uploadsDirectory].filter(Boolean));
    const completed = new Promise((resolve, reject) => { this.resolveTurn = resolve; this.rejectTurn = reject; });
    completed.catch(() => {});
    this.client = (this.clientFactory || (options => new CodexClient(options)))({ env, cwd: this.cwd, onNotification: (method, params) => this.notification(method, params), onRequest: (method, params) => this.approve(method, params), onError: error => this.rejectTurn(error) });
    const abort = () => { this.rejectTurn(new Error('Codex was stopped.')); this.client.close(); };
    this.signal?.addEventListener('abort', abort, { once: true });
    try {
      await this.client.open();
      const auth = await this.client.request('account/read', { refreshToken: false });
      if (auth.account?.type !== 'chatgpt') throw new Error('Codex needs you to sign in with your ChatGPT plan. Connect Codex in Settings.');
      const config = { model_provider: 'openai', forced_login_method: 'chatgpt', mcp_servers: servers, shell_environment_policy: desk.shellEnvironmentPolicy };
      const common = { cwd: this.cwd, approvalPolicy: permissions.approvalPolicy, approvalsReviewer: permissions.approvalsReviewer, sandbox: permissions.sandbox, config, developerInstructions: CODEX_RULE, ...(this.model ? { model: this.model } : {}) };
      const session = this.run.sessionId;
      const result = await this.client.request(session ? 'thread/resume' : 'thread/start', { ...common, ...(session ? { threadId: session, excludeTurns: true } : {}) });
      this.threadId = result.thread.id; this.event('session', { sessionId: this.threadId, apiKeySource: 'subscription' });
      // Every turn carries the chat's current model, effort and permission level: on a reopened thread Codex keeps the old ones
      // otherwise, so a switch made between turns (here, on a phone or on another computer) would not count.
      const effort = codexEffort(this.run.effort, this.efforts);
      this.turnOptions = { approvalPolicy: permissions.approvalPolicy, approvalsReviewer: permissions.approvalsReviewer, sandboxPolicy: permissions.sandboxPolicy, ...(this.model ? { model: this.model } : {}), ...(effort ? { effort } : {}) };
      // /compact on a thread being reopened is the app-server's own compact call, not words for the model. It answers at once; the
      // compaction then runs as a turn, which ends this one the usual way.
      this.compacting = Boolean(session) && prompt.trim() === '/compact';
      if (this.compacting) {
        await this.client.request('thread/compact/start', { threadId: this.threadId });
        this.event('prompt-accepted', {});
        return await completed;
      }
      // A new thread also gets the rule at the top of its first message, in case this Codex version ignores developerInstructions.
      const text = session ? prompt : `${CODEX_RULE}\n\n${prompt}`;
      const started = await this.client.request('turn/start', { ...this.turnOptions, threadId: this.threadId, input: [{ type: 'text', text }] });
      this.turnId = started.turn.id;
      // Only now is the prompt really submitted: the session above opened before it, and a failed submit throws before this.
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
