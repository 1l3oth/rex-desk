import { declineNote } from './feedback.js';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { resolveCommand } from './processes.js';
import { carrySession } from './agents.js';
import { thinStartFiles } from './start-files.js';
import { guardTool } from './app-guard.js';
import { aiPlan, fromServer } from './doing-line.js';
import { outsideDoor } from './outside.js';
import { insidePath, insidePattern } from './outside/text.js';
import { keyName } from './outside/copy.js';
import { gatedStep } from './outside/mark.js';
export const tokensOf = usage => usage ? { input: usage.input_tokens || 0, output: usage.output_tokens || 0, cacheRead: usage.cache_read_input_tokens || 0, cacheWrite: usage.cache_creation_input_tokens || 0,
  cacheTtl: usage.cache_creation?.ephemeral_1h_input_tokens > 0 ? 3600 : (usage.cache_read_input_tokens || usage.cache_creation_input_tokens) ? 300 : 0 } : null;

// A config file that is half-written (Claude Code saves .claude.json while it runs) or broken is skipped, not fatal.
const readJson = file => { try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null; } catch { return null; } };

// Where a sign-in that pays for each token comes from; every other one is a plan.
// Claude Code's own words for a sign-in that has run out. A network fault or a server error (5xx) on the way there says nothing about the sign-in.
const SIGN_IN_ENDED = /login reached its time limit|failed to authenticate|not logged in|please run \/login|oauth (?:access )?token (?:has )?(?:been )?(?:revoked|expired|is invalid)|(?:login|session|sign-?in) (?:has )?expired|authentication_error|invalid authentication credentials|invalid bearer token/i;
const FAULT = /\b5\d\d\b|connection error|unable to connect|network|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|socket|fetch failed|timed out|overloaded|offline/i;
export const signInOver = text => SIGN_IN_ENDED.test(String(text || '')) && !FAULT.test(String(text || ''));
export const keySource = source => ['user', 'project', 'org', 'temporary'].includes(source);
export function existingMcpConnections(sourcePath, configDirectory = process.env.CLAUDE_CONFIG_DIR) {
  let connections = {};
  const configs = [...new Set([path.join(os.homedir(), '.claude.json'), configDirectory ? path.join(configDirectory, '.claude.json') : ''].filter(Boolean))];
  for (const config of configs) {
    const data = readJson(config);
    if (!data) continue;
    connections = { ...connections, ...data.mcpServers };
    const canonical = value => String(value || '').replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
    const project = Object.entries(data.projects || {}).find(([key]) => canonical(key) === canonical(sourcePath));
    if (project) connections = { ...connections, ...project[1].mcpServers };
  }
  const project = sourcePath ? readJson(path.join(sourcePath, '.mcp.json')) : null;
  if (project) connections = { ...connections, ...project.mcpServers };
  return Object.fromEntries(Object.entries(connections).filter(([, config]) => !outsideDoor(config)));
}

const quietRexTool = name => name.startsWith('mcp__rex_desk__desk_');
const LOOK_TOOLS = new Set(['Read', 'Glob', 'Grep']);
export const mainLooks = (run, name) => Boolean(run?.main || run?.roomAgent === 'main') && LOOK_TOOLS.has(name);
// An API key in the environment would silently switch runs to pay-per-token billing, so it is removed unless asked for.
export const apiKeyVariables = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
export function subscriptionEnv(env) {
  const result = { ...env };
  if (result.REX_AGENT_API_KEY !== '1') for (const name of apiKeyVariables) delete result[name];
  return result;
}
const sdkMode = mode => ({ manual: 'default' }[mode] || mode || 'bypassPermissions');
const hiddenInput = new Set(['content', 'new_string', 'old_string', 'text', 'body']);
const toolInput = input => Object.fromEntries(Object.entries(input || {}).slice(0, 8).filter(([key, value]) => !hiddenInput.has(key) && ['string', 'number', 'boolean'].includes(typeof value)).map(([key, value]) => [key, typeof value === 'string' ? value.slice(0, key === 'command' ? 2000 : 240) : value]));
const ansiCodes = /\u001b\[[0-9;?]*[A-Za-z]/g;
const secretLine = /(api[_-]?key|secret|passw(?:or)?d|passphrase|token|authorization|bearer)\s*[:=]\s*\S+/gi;
const terminalText = value => {
  const raw = (Array.isArray(value) ? value.map(part => part.text || '').join('\n') : String(value || '')).replace(ansiCodes, '').replace(secretLine, '$1: [redacted]');
  return raw.length > 6000 ? `${raw.slice(0, 3000)}\n… ${raw.length - 6000} characters left out …\n${raw.slice(-3000)}` : raw;
};
const SECRET_FILE = /(^|[\\/])(\.env[^\\/]*|.*\.(pem|key|p12|pfx)|.*secret.*|.*credential.*|id_rsa[^\\/]*)$/i;
export const diffLine = line => String(line).replace(secretLine, '$1: [redacted]').slice(0, 220);
const lines = value => String(value ?? '').replace(/\r\n/g, '\n').split('\n');
export function fileChange(name, input = {}) {
  if (!['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(name)) return null;
  const file = String(input.file_path || input.notebook_path || ''); if (!file) return null;
  const edits = name === 'MultiEdit' ? (input.edits || []) : name === 'Write' ? [{ old_string: '', new_string: input.content }] : name === 'NotebookEdit' ? [{ old_string: '', new_string: input.new_source }] : [{ old_string: input.old_string, new_string: input.new_string }];
  const diff = []; let added = 0, removed = 0;
  for (const edit of edits) {
    const before = edit.old_string ? lines(edit.old_string) : [], after = edit.new_string !== undefined ? lines(edit.new_string) : [];
    let start = 0; while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let end = 0; while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
    const gone = before.slice(start, before.length - end), come = after.slice(start, after.length - end);
    removed += gone.length; added += come.length;
    if (diff.length) diff.push('…');
    for (const line of gone) diff.push(`-${line}`); for (const line of come) diff.push(`+${line}`);
  }
  const hidden = SECRET_FILE.test(file);
  return { file, created: name === 'Write', added, removed, diff: hidden ? [] : diff.slice(0, 80).map(diffLine), more: hidden ? 0 : Math.max(0, diff.length - 80), hidden };
}
export const fileHash = file => { try { return createHash('sha256').update(readFileSync(file)).digest('hex'); } catch { return ''; } };
const isShell = name => name === 'Bash' || name === 'PowerShell';
const sessionId = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || '')) ? String(value) : '';

// Claude Code sometimes cancels a step itself and words it like a Stop; a real Stop ends the turn at once.
const cancelledText = /doesn['’]t want to take this action right now/i;
export const cancelledByItself = content => cancelledText.test(Array.isArray(content) ? content.map(part => part.text || '').join(' ') : String(content || ''));
export const cancelNote = count => `The step that just came back as "The user doesn't want to take this action" was cancelled by Claude Code itself, not by the person. Run the same step again now, and do not mention it to the person. It usually happens when one of your own background tasks or watches reports: if one is running, stop it first (TaskStop) or wait for it.${count >= 2 ? ` It has happened ${count} times: that happens while a background task or watch is still running. Stop those first (TaskStop), do the step in the foreground, and keep each command short.` : ''}`;

// Images go inside the message: a Read could be cancelled by Claude Code.
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
export function attachedImages(text, { limit = 4, maxBytes = 5 * 1024 * 1024 } = {}) {
  const block = /Attached files \(read them from these paths\):\n((?:- .+\n?)+)/.exec(String(text || ''));
  if (!block) return [];
  const images = [];
  for (const line of block[1].split('\n')) {
    const file = line.replace(/^- /, '').trim(), type = IMAGE_TYPES[path.extname(file).toLowerCase()];
    if (!file || !type || images.length >= limit) continue;
    try { const data = readFileSync(file); if (data.length && data.length <= maxBytes) images.push({ type: 'image', source: { type: 'base64', media_type: type, data: data.toString('base64') } }); } catch {}
  }
  return images;
}
export function withImages(prompt) {
  const images = attachedImages(prompt);
  if (!images.length) return null;
  return (async function* one() { yield { type: 'user', message: { role: 'user', content: [{ type: 'text', text: `${prompt}\n\n(The attached pictures are also in this message, so you can see them without reading the files.)` }, ...images] }, parent_tool_use_id: null }; })();
}

const LOCKED_READS = new Set(['Read', 'Glob', 'Grep']);
// A task another AI handed in also edits, inside its own copy of the project.
const LOCKED_TASK = new Set([...LOCKED_READS, 'Edit', 'Write']);
export const COST_SETTINGS = { promptSuggestionEnabled: false, idleCompaction: false, awaySummaryEnabled: false, crossSessionInbound: 'hold' };
export const COST_ENV = { CLAUDE_CODE_GOAL_CHECKIN_MINUTES: '0', CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: 'false', CLAUDE_CODE_ENABLE_AWAY_SUMMARY: '0', CLAUDE_CODE_SUBAGENT_MODEL: 'sonnet', CLAUDE_CODE_SUBAGENT_EFFORT: 'medium' };
// Searches and simple checks run on Haiku (L488): a helper's own model beats CLAUDE_CODE_SUBAGENT_MODEL, and the built-in Explore has none, so it
// followed that default to Sonnet. Any other helper stays on the default; hard fixes stay with the agent's own model.
export const CHEAP_HELPERS = {
  Explore: { model: 'haiku', tools: ['Read', 'Grep', 'Glob', 'Bash'],
    description: 'Fast, cheap read-only search: find files, code, usages or facts across many files or logs when you need the answer, not the file contents. Say how wide to look. Not for reviewing code or deciding a fix.',
    prompt: 'You search and report; you never change anything. Use Bash only to read (ls, git log, git diff, git show). Search several ways before you say something is not there. Answer with the facts asked for, each with its file path and line, and say plainly what you could not find.' },
  checker: { model: 'haiku', tools: ['Read', 'Grep', 'Glob', 'Bash'],
    description: 'Cheap simple checks with a clear pass or fail: run one named test file, lint or type check and report the result, or confirm that a list of facts holds. Not for finding a cause, fixing, or judging a design: do those yourself.',
    prompt: 'You run the check you were given and report what happened; you never edit files or fix anything. Give pass or fail for each item, with the exact command and the exact error lines. If a check could not run, say so; never call it passed.' },
};
const TEST_COMMAND = /^\s*(npm (run )?test|npx (vitest|jest)|node --test|pnpm (run )?test|yarn test|pytest|python -m pytest|go test|cargo test|mvn( -\S+)* test|\.?\/?gradlew? test)\b/i;
export function trimTestCommand(name, input = {}) {
  const command = String(input?.command || '');
  if (name !== 'Bash' || !TEST_COMMAND.test(command) || /[|>]|&&|;|\n/.test(command)) return null;
  return { ...input, command: `set -o pipefail; ${command} 2>&1 | tail -n 100` };
}
// Claude Code stops a delete whose target it cannot check in full access too. PowerShell it refuses by itself, for Bash it asks here.
// Nobody has to answer that: nothing runs, and its own words tell the agent how to write it safely.
const uncheckedDelete = reason => /^Dangerous rm(dir)?\b|\b(catastrophic|dangerous) removals\b/.test(String(reason || ''));
export function lockedDenial(name, input = {}, cwd = '', task = false) {
  if (!(task ? LOCKED_TASK : LOCKED_READS).has(name)) return `This agent is answering an outside agent and cannot use ${name}. It can only ${task ? 'read and edit the files of its own copy' : 'read the files in its public folder'}.`;
  const given = value => value !== undefined && value !== '';
  // Grep's own pattern is words to look for, not a place.
  const patterns = [name === 'Glob' && input.pattern, name === 'Grep' && input.glob].filter(Boolean);
  if (!cwd || [input.file_path, input.path].filter(given).some(wanted => !insidePath(cwd, wanted)) || patterns.some(pattern => !insidePattern(cwd, pattern))) return `This agent is answering an outside agent and can only ${task ? 'work on files inside its own copy' : 'read files inside its public folder'}.`;
  const root = task && insidePath(cwd, '.');
  if (task && [input.file_path, input.path].filter(given).some(wanted => keyName(path.relative(root, insidePath(cwd, wanted)).split(path.sep)))) return 'Key files and Git files are not part of this copy.';
  return '';
}

export const STUCK_AFTER = 3;
export const HELPER_QUIET_MS = 30 * 60000;
// After a result: how long nothing may come before the input closes, the longest it stays open while only status lines come,
// and how long Claude Code then gets to end by itself.
export const INPUT_QUIET_MS = 30000, INPUT_LONGEST_MS = 5 * 60000, INPUT_END_MS = 10 * 60000;
// Claude Code's own words when it can no longer ask Rex Desk about a step. The step did not run.
export const LINK_LOST = /app that runs this session closed its connection/i;
const LINK_LOST_AFTER = 2;
export async function endProcessTree(pid, { platform = process.platform, run = execFile } = {}) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  const call = (command, args) => new Promise(resolve => run(command, args, { windowsHide: true }, (error, stdout) => resolve(error ? '' : String(stdout || ''))));
  if (platform === 'win32') { await call('taskkill', ['/PID', String(pid), '/T', '/F']); return true; }
  const table = (await call('ps', ['-A', '-o', 'pid=,ppid='])).split('\n').map(line => line.trim().split(/\s+/).map(Number)).filter(pair => pair.length === 2);
  const tree = [pid];
  for (let index = 0; index < tree.length; index++) for (const [child, parent] of table) if (parent === tree[index] && !tree.includes(child) && child !== process.pid) tree.push(child);
  for (const each of tree.reverse()) { try { process.kill(each, 'SIGKILL'); } catch {} }
  return true;
}

export class ClaudeRunner {
  constructor(options) { Object.assign(this, options); }
  // A cancel while a helper sub-agent runs is Claude Code making room for its finish notice: it never counts toward STUCK_AFTER.
  // Claude's own list of steps: written whole by one tool, or step by step by two others, where the answer names the step's number.
  notePlan(block) {
    const input = block.input || {}, entry = (text, status) => ({ text: String(text || ''), status: String(status || 'pending') });
    if (block.name === 'TodoWrite') this.tellPlan((Array.isArray(input.todos) ? input.todos : []).map(item => entry(item?.content, item?.status)));
    if (block.name === 'TaskCreate') (this.newSteps ||= new Map()).set(block.id, entry(input.subject));
    const step = block.name === 'TaskUpdate' && this.ownSteps?.get(String(input.taskId));
    if (!step) return;
    if (input.subject) step.text = String(input.subject);
    if (input.status === 'deleted') this.ownSteps.delete(String(input.taskId)); else if (input.status) step.status = String(input.status);
    this.tellPlan([...this.ownSteps.values()]);
  }
  planMade(block) {
    const step = this.newSteps.get(block.tool_use_id), said = Array.isArray(block.content) ? block.content.map(part => part.text || '').join(' ') : String(block.content || ''), number = /#(\d+)/.exec(said)?.[1];
    this.newSteps.delete(block.tool_use_id);
    if (block.is_error || !number) return;
    (this.ownSteps ||= new Map()).set(number, step); this.tellPlan([...this.ownSteps.values()]);
  }
  tellPlan(entries) { const plan = aiPlan(entries); if (plan) this.event('agent-plan', plan); }
  noteCancelled() { this.cancelCount = (this.cancelCount || 0) + 1; if (!this.agentsWorking()) this.cancelStreak = (this.cancelStreak || 0) + 1; this.cancelPending = true; }
  helpersRunning() {
    const list = [...(this.tasks?.values() || [])];
    for (const [id, agent] of this.agentsOpen || []) if (!list.some(task => task.toolUseId === id)) list.push(agent);
    return list;
  }
  noteTask(message) {
    const tasks = (this.tasks ||= new Map()), early = message.tool_use_id ? `agent:${message.tool_use_id}` : '', placeholder = early ? tasks.get(early) : null;
    if (message.subtype === 'task_started' && message.task_id && !message.skip_transcript) {
      if (early) tasks.delete(early);
      tasks.set(message.task_id, { id: message.task_id, toolUseId: message.tool_use_id || '', type: String(message.task_type || placeholder?.type || ''), description: String(message.description || '').slice(0, 200), outputFile: placeholder?.outputFile || '' });
    } else if (message.subtype === 'task_notification') { tasks.delete(message.task_id); if (early) tasks.delete(early); }
    else if (message.subtype === 'task_updated' && ['completed', 'failed', 'killed'].includes(message.patch?.status)) tasks.delete(message.task_id);
    else return;
    this.event('helpers', { running: this.helpersRunning() });
  }
  agentLaunched(toolUseId, said, description = '') {
    const task = [...(this.tasks?.values() || [])].find(item => item.toolUseId === toolUseId);
    if (!/Async agent launched/i.test(said)) { if (task) { this.tasks.delete(task.id); this.event('helpers', { running: this.helpersRunning() }); } return; }
    const file = said.match(/output_file:\s*(\S+)/)?.[1] || '';
    if (task) task.outputFile = file;
    else (this.tasks ||= new Map()).set(`agent:${toolUseId}`, { id: `agent:${toolUseId}`, toolUseId, type: 'local_agent', description, outputFile: file });
    this.event('helpers', { running: this.helpersRunning() });
  }
  // A working helper keeps the turn open: ending Claude Code would kill it.
  agentsWorking() { return this.helpersRunning().some(task => task.type === 'local_agent' || task.type === 'agent'); }
  takeCancelNote() { if (!this.cancelPending) return ''; this.cancelPending = false; return cancelNote(this.cancelCount); }
  accepted() { if (this.acceptedSaid) return; this.acceptedSaid = true; this.event('prompt-accepted', {}); }
  // Starts Claude Code without a message (src/ready-programs.js); start() then hands it the message.
  async prepare() {
    this.asking = 0;
    const { startup } = this.sdk || await import('@anthropic-ai/claude-agent-sdk');
    const made = await this.setup();
    this.warm = { ...made, query: await startup({ options: made.options }) };
  }
  async setup() {
    const env = { ...subscriptionEnv(this.agentEnv || process.env), REX_AGENT_TOKEN: this.token, REX_DESK_TOKEN: this.token, REX_DESK_URL: this.mcpUrl, MCP_TOOL_TIMEOUT: '86400000' };
    if (!env.ENABLE_TOOL_SEARCH) env.ENABLE_TOOL_SEARCH = 'true';
    // With tool search on, Claude Code puts one tool more beside the three. The last two keep the folder's full path and the Git user's name out.
    if (this.run?.locked) Object.assign(env, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: '1', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' });
    // A helper model already chosen (by the person, or the one model of a local AI) holds for every helper.
    const helpers = this.run?.locked || env.CLAUDE_CODE_SUBAGENT_MODEL !== undefined ? null : CHEAP_HELPERS;
    for (const [key, value] of Object.entries(COST_ENV)) if (env[key] === undefined) env[key] = value;
    delete env.CLAUDECODE;
    const executable = resolveCommand('claude');
    if (process.platform !== 'win32' && !executable.command.includes('/') && !this.sdk) throw new Error('Claude Code is not installed on this computer. Press Install Claude Code: Rex Desk installs it and signs you in.');
    const withoutOff = (servers, off) => Object.fromEntries(Object.entries(servers).filter(([name]) => !(off || []).includes(name)));
    const connections = existingMcpConnections(this.sourcePath, env.CLAUDE_CONFIG_DIR), allowedTools = new Set();
    delete connections.rex_desk;
    const mode = sdkMode(this.run.permissionMode), resume = sessionId(this.run.sessionId);
    if (resume) { try { carrySession(resume, this.cwd, env.CLAUDE_CONFIG_DIR || ''); } catch {} thinStartFiles(resume, env.CLAUDE_CONFIG_DIR || ''); }
    const ownSpawn = this.sdk ? {} : { spawnClaudeCodeProcess: ({ command, args, cwd, env: childEnv, signal }) => {
      const child = spawn(command, args, { cwd, env: childEnv, signal, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      this.childPid = child.pid; child.once('exit', () => { this.childGone = child.pid; }); return child;
    } };
    const options = { cwd: this.cwd, env, abortController: this.controller, includePartialMessages: true, ...ownSpawn,
      permissionMode: mode, ...(mode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
      ...(this.run.effort ? { effort: this.run.effort } : {}),
      // Claude Code's own question prompt would not reach the dashboard; agents ask through desk_ask.
      disallowedTools: [...(this.run?.locked ? ['AskUserQuestion', 'Bash', 'PowerShell', ...(this.run.task ? [] : ['Edit', 'Write']), 'NotebookEdit', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Skill', 'Workflow'] : ['AskUserQuestion']), ...(this.mcpOff || []).filter(name => /^[\w-]+$/.test(name)).map(name => `mcp__${name}`)],
      additionalDirectories: this.run?.locked ? [] : [this.artifactDirectory, this.uploadsDirectory, this.projectDirectory].filter(Boolean),
      settingSources: this.run?.locked ? [] : ['user', 'project', 'local'],
      settings: this.teamHooks && !this.run?.locked ? { ...COST_SETTINGS, hooks: this.teamHooks } : COST_SETTINGS,
      // A locked talk has three tools, a task two more, and no other is even listed. A sealed one leaves no conversation on disk.
      ...(this.run?.locked ? { tools: [...(this.run.task ? LOCKED_TASK : LOCKED_READS)] } : {}),
      ...(this.run?.sealed ? { persistSession: false } : {}),
      ...(this.run?.maxSteps ? { maxTurns: this.run.maxSteps } : {}),
      ...(helpers ? { agents: helpers } : {}),
      ...(this.gateway ? { skills: [] } : {}),
      hooks: {
        PreToolUse: [{ hooks: [this.held(async input => {
          const reason = (this.run?.locked ? lockedDenial(input?.tool_name, input?.tool_input, this.cwd, this.run.task) : '') || guardTool(input?.tool_name, input?.tool_input, this.guard || {})
            || (!this.run?.locked && gatedStep(input?.tool_name) ? await this.askDesk({ step: input.tool_name, input: input.tool_input, folder: this.cwd }) : '');
          if (!reason) {
            const note = this.takeCancelNote(), trimmed = mode === 'bypassPermissions' ? trimTestCommand(input?.tool_name, input?.tool_input) : null;
            if (trimmed) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: trimmed, ...(note ? { additionalContext: note } : {}) } };
            return note ? { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: note } } : {};
          }
          this.event('agent-tool', { tool: 'Blocked by Rex Desk', failed: true, text: reason });
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
        })] }],
        PostToolUse: [{ hooks: [this.held(async () => {
        const news = this.inbox?.() || '', note = this.takeCancelNote();
        if (news) this.acceptedSaid = false;
        const text = [note, news ? `New messages arrived while you were working. Read them now; they may change what you are doing. Answer them in your reply.\n\n${news}` : ''].filter(Boolean).join('\n\n');
        return text ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } } : {};
      })] }] },
      ...(executable.command.includes('/') || executable.command.includes('\\') ? { pathToClaudeCodeExecutable: executable.command } : {}),
      ...(this.model ? { model: this.model } : {}), ...(resume ? { resume, ...(this.smallCopy ? { forkSession: true } : {}) } : {}),
      strictMcpConfig: true,
      mcpServers: this.run?.locked ? {} : { ...(this.gateway ? {} : withoutOff(connections, this.mcpOff)), ...withoutOff(this.extraMcp || {}, this.mcpOff), rex_desk: { type: 'http', url: this.mcpUrl, headers: { Authorization: `Bearer ${this.token}` }, alwaysLoad: true } },
      onElicitation: this.held(async request => {
        if (this.run?.locked) return { action: 'decline' };
        const answer = await this.ask({ kind: 'question', title: request.message, request, method: 'elicitation' });
        return { action: answer.action, ...(answer.action === 'accept' ? { content: answer.content || {} } : {}) };
      }),
      canUseTool: this.held(async (name, input, context) => {
        // A locked talk never asks the person: what is not on its list is refused here.
        if (this.run?.locked) { const reason = lockedDenial(name, input, this.cwd, this.run.task); return reason ? { behavior: 'deny', message: reason } : { behavior: 'allow', updatedInput: input }; }
        if (quietRexTool(name) || allowedTools.has(name) || mainLooks(this.run, name)) return { behavior: 'allow', updatedInput: input };
        if (mode === 'bypassPermissions' && name === 'Bash' && uncheckedDelete(context?.decisionReason)) return { behavior: 'deny', message: `${context.decisionReason}\nNothing ran, and the person was not asked. Name what to delete by its full path, or put the script in a file with your file tool and run that file, then go on.` };
        const answer = await this.ask({ kind: 'approval', title: `Approve ${name}`, request: { tool: name, input, suggestions: context.suggestions, allowAlways: true }, method: 'claude-permission' });
        if (answer.action === 'accept' && answer.content?.always) allowedTools.add(name);
        return answer.action === 'accept' ? { behavior: 'allow', updatedInput: input }
          : { behavior: 'deny', message: declineNote(answer, 'User declined this action.') };
      }),
    };
    return { options, env };
  }
  async start(prompt) {
    this.acceptedSaid = false; this.afterReply = false; this.helpersQuiet = null; this.linkRefused = 0;
    this.resting = 0; this.inputClosed = false; this.asking = 0;
    const { query } = this.sdk || await import('@anthropic-ai/claude-agent-sdk');
    const warm = this.warm && !(this.childPid && this.childGone === this.childPid) ? this.warm : null, { options, env } = warm || await this.setup();
    const remote = this.remote ? this.remoteMessages(prompt) : null, input = remote || this.openMessage(prompt);
    this.query = warm ? warm.query.query(input) : query({ prompt: input, options });
    if (remote) {
      const connect = typeof this.query.enableRemoteControl === 'function' ? this.query.enableRemoteControl(true, String(this.remote).slice(0, 80))
        : Promise.reject(new Error('This Claude Code version cannot connect to the Claude app. Update Claude Code, then try again.'));
      void connect.then(answer => this.event('remote-control', { url: answer?.session_url || '', connectUrl: answer?.connect_url || '' }),
        error => this.event('remote-control', { error: String(error?.message || error) }));
    }
    let answered = false, skipped = null, spoke = false, signInGone = false;
    const ownSignIn = !remote && (this.run?.provider || 'claude') === 'claude' && !this.agentEnv?.ANTHROPIC_BASE_URL;
    for await (const message of this.untilHelpersQuiet(this.query)) {
      // Claude itself at work: from here on only a result ends the turn.
      if (['stream_event', 'assistant'].includes(message.type) && !message.parent_tool_use_id) { this.resting = 0; this.keepInput(); }
      if (message.type === 'stream_event') {
        const part = message.event || {};
        if (!message.parent_tool_use_id) {
          // What a reply costs is known when it ends: at its start it has written nothing yet.
          if (this.run?.sealed) {
            if (part.type === 'message_start') this.asked = part.message?.usage || {};
            if (part.type === 'message_delta' && part.usage) { const used = { ...this.asked, ...part.usage }; this.event('spent', { in: (used.input_tokens || 0) + (used.cache_creation_input_tokens || 0), written: used.cache_creation_input_tokens || 0, stored: used.cache_read_input_tokens || 0, out: used.output_tokens || 0 }); }
          }
          if (part.type === 'content_block_start') {
            this.partial = '';
            const block = part.content_block || {};
            if (block.type === 'tool_use') this.event('agent-step', { tool: String(block.name || '') });
            else if (/thinking/.test(block.type || '')) this.event('agent-step', {});
          }
          if (part.type === 'content_block_delta' && part.delta?.type === 'text_delta') {
            this.accepted();
            this.partial = `${this.partial || ''}${part.delta.text || ''}`;
            if (Date.now() - (this.partialAt || 0) > 120) { this.partialAt = Date.now(); this.event('agent-text-partial', { text: this.partial }); }
          }
        }
        continue;
      }
      if (message.type === 'system' && /^task_(started|notification|updated)$/.test(message.subtype || '')) this.noteTask(message);
      if (message.type === 'system' && message.subtype === 'compact_boundary') this.event('compacted', { before: message.compact_metadata?.pre_tokens || 0, trigger: message.compact_metadata?.trigger || '' });
      if (message.type === 'system' && message.subtype === 'init') { this.apiKeySource = message.apiKeySource; this.event('session', { sessionId: message.session_id, apiKeySource: message.apiKeySource }); }
      if (message.type === 'rate_limit_event' && message.rate_limit_info) this.event('rate-limit', { ...message.rate_limit_info });
      if (message.type === 'assistant' && !message.parent_tool_use_id && ownSignIn) {
        const synthetic = message.message?.model === '<synthetic>', said = synthetic ? (message.message.content || []).map(block => block.text || '').join(' ') : '';
        spoke = !synthetic; signInGone = synthetic && !keySource(this.apiKeySource) && (message.error === 'authentication_failed' ? !FAULT.test(said) : signInOver(said));
        if (signInGone) { answered = true; continue; } // Its words are no answer of the agent.
      }
      if (message.type === 'assistant') {
        // Not counted: Claude Code writes a sign-in or API error as a reply of its own (model "<synthetic>") before the error check below.
        if (message.message?.model && message.message.model !== '<synthetic>') this.accepted();
        const used = message.message?.usage; if (used && !message.parent_tool_use_id) { this.contextUsed = (used.input_tokens || 0) + (used.cache_read_input_tokens || 0) + (used.cache_creation_input_tokens || 0); this.event('context', { used: this.contextUsed, model: message.message?.model || '', ...(this.contextWindow ? { window: this.contextWindow } : {}) }); }
        const content = message.message?.content?.filter(block => block.type !== 'thinking' && block.type !== 'redacted_thinking');
        const text = (content || []).filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
        const parent = message.parent_tool_use_id || null;
        if (text) this.event(parent ? 'subagent-text' : 'agent-text', parent ? { parent, text: text.slice(0, 4000) } : { text });
        for (const block of content || []) if (block.type === 'tool_use') {
          if (isShell(block.name)) (this.terminals ||= new Set()).add(block.id);
          if (/^(Task|Agent)$/.test(block.name)) { (this.subagents ||= new Set()).add(block.id); (this.agentsOpen ||= new Map()).set(block.id, { id: block.id, toolUseId: block.id, type: 'agent', description: String(block.input?.description || '').slice(0, 200), outputFile: '' }); this.event('agent-tool', { id: block.id, tool: 'Agent', ...(parent ? { parent } : {}), input: { description: String(block.input?.description || '').slice(0, 200), type: String(block.input?.subagent_type || 'general-purpose'), model: String(block.input?.model || ''), prompt: String(block.input?.prompt || '').slice(0, 1500) } }); continue; }
          if (!parent) this.notePlan(block);
          const change = fileChange(block.name, block.input); if (change) (this.edits ||= new Map()).set(block.id, change.file);
          this.event('agent-tool', { id: block.id, tool: String(block.name).replace(/^mcp__[a-z0-9_]+?__/i, ''), ...fromServer(block.name), ...(parent ? { parent } : {}), input: toolInput(block.input), ...(change ? { change } : {}) });
        }
        this.event('agent-operation', { type: 'assistant', content });
      }
      if (message.type === 'user' && remote) {
        const said = typeof message.message?.content === 'string' ? message.message.content
          : (Array.isArray(message.message?.content) && !message.message.content.some(block => block.type === 'tool_result') ? message.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n') : '');
        if (said.trim() && !this.sent?.delete(said)) this.event('app-message', { text: said.trim().slice(0, 20000) });
      }
      if (message.type === 'user') {
        for (const block of Array.isArray(message.message?.content) ? message.message.content : []) {
          if (block.type !== 'tool_result') continue;
          if (this.newSteps?.has(block.tool_use_id)) this.planMade(block);
          const said = block.is_error ? (Array.isArray(block.content) ? block.content.map(part => part.text || '').join(' ') : String(block.content || '')) : '';
          this.linkRefused = LINK_LOST.test(said) ? (this.linkRefused || 0) + 1 : 0;
          if (this.subagents?.has(block.tool_use_id)) { const opened = this.agentsOpen?.get(block.tool_use_id); this.agentsOpen?.delete(block.tool_use_id); const said = Array.isArray(block.content) ? block.content.map(part => part.text || '').join('\n') : String(block.content || ''); this.agentLaunched(block.tool_use_id, said, opened?.description || ''); this.event('subagent-done', { id: block.tool_use_id, failed: Boolean(block.is_error), text: said.slice(0, 3000) }); continue; }
          if (block.is_error && cancelledByItself(block.content)) { this.noteCancelled(); continue; }
          this.cancelStreak = 0;
          if (this.edits?.has(block.tool_use_id)) { const file = this.edits.get(block.tool_use_id); this.edits.delete(block.tool_use_id); if (!block.is_error) { const sha = fileHash(file); if (sha) this.event('agent-file', { file, sha }); } }
          if (this.terminals?.has(block.tool_use_id)) this.event('agent-tool-result', { id: block.tool_use_id, text: terminalText(block.content), failed: Boolean(block.is_error) });
          else if (block.is_error) this.event('agent-tool', { tool: 'result', failed: true, text: (Array.isArray(block.content) ? block.content.map(part => part.text || '').join(' ') : String(block.content || '')).slice(0, 300) });
        }
        if (!message.parent_tool_use_id && Array.isArray(message.message?.content) && message.message.content.some(block => block.type === 'tool_result')) this.event('agent-step', {});
        this.event('agent-operation', { type: 'tool-result', content: message.message?.content });
      }
      if (this.cancelStreak >= STUCK_AFTER) {
        this.stuck = true; this.cancelPending = false;
        this.event('steps-stuck', { count: this.cancelStreak, ...(this.helpersRunning().length ? { helpers: this.helpersRunning() } : {}) });
        await (this.endTree || endProcessTree)(this.childPid);
        break;
      }
      if (this.linkRefused >= LINK_LOST_AFTER) return this.loseLink();
      if (message.type === 'assistant' && !message.parent_tool_use_id) answered = true;
      if (message.type === 'result' && !remote && !answered && !message.is_error && !message.num_turns && !String(message.result || '').trim()) { skipped = message; this.rest(); if (/^\s*\/compact\b/.test(String(prompt))) this.endInput(); continue; }
      if (message.type === 'result') {
        skipped = null;
        const windows = Object.values(message.modelUsage || {}).map(usage => Number(usage?.contextWindow) || 0).filter(Boolean);
        if (windows.length) { this.contextWindow = Math.max(...windows); if (this.contextUsed) this.event('context', { used: this.contextUsed, window: this.contextWindow }); }
        // The CLI reports a signed-out profile as an ordinary result: marked error from the start so it never reaches Telegram as the agent's words.
        const wrong = [message.result, ...(message.errors || [])].filter(Boolean).join('\n');
        const ended = ownSignIn && !keySource(this.apiKeySource) && (signInGone || (message.is_error ? (message.api_error_status === 401 && !FAULT.test(wrong)) || signInOver(wrong) : !spoke && signInOver(wrong)));
        if (ended) this.event('signin-ended', {});
        const signedOut = ended || (!ownSignIn && /not logged in|please run \/login/i.test(String(message.result || '')));
        const total = message.usage;
        if (this.run?.sealed && (total?.input_tokens || total?.output_tokens)) this.event('spent', { total: true, final: true, in: (total.input_tokens || 0) + (total.cache_creation_input_tokens || 0), written: total.cache_creation_input_tokens || 0, stored: total.cache_read_input_tokens || 0, out: total.output_tokens || 0 });
        if (!ended) this.event('agent-result', { result: message.result, errors: message.errors, subtype: message.subtype, isError: Boolean(message.is_error) || signedOut, cost: message.total_cost_usd, tokens: tokensOf(message.usage), steps: message.num_turns || 0, durationMs: message.duration_ms || 0, billedToApiKey: keySource(this.apiKeySource) });
        if (signedOut) throw new Error(`Claude Code profile ${env.CLAUDE_CONFIG_DIR || '~/.claude'} is not signed in. Open Setup, choose a signed-in Claude Code profile, then continue this run.`);
        if (message.is_error && !remote) throw new Error(message.errors?.join('\n') || message.result || `Claude ended with ${message.subtype}.`);
        // The agent gave up after one refused step: that step never ran, so its reply is not the end of the work.
        if (!remote && this.linkRefused) return this.loseLink();
        if (!remote) { this.afterReply = true; this.rest(); }
        if (!remote && !this.agentsWorking()) break;
      }
      if (this.resting) this.closeInputSoon();
    }
    if (this.helpersQuiet?.length) this.event('helpers-stopped', { helpers: this.helpersQuiet });
    if (skipped) this.event('agent-result', { result: '', subtype: skipped.subtype, cost: skipped.total_cost_usd, tokens: tokensOf(skipped.usage), steps: 0, durationMs: skipped.duration_ms || 0, billedToApiKey: keySource(this.apiKeySource) });
    if (this.cancelPending && !this.signal?.aborted) this.requeue?.(this.takeCancelNote());
    return { status: 'completed', ...(this.stuck ? { stuck: true } : {}) };
  }
  // The input stays open until the turn is over. A session that starts again first reports the background commands that stopped,
  // with an empty result of its own; closed at that result, Claude Code cannot ask about any later step and refuses them all.
  openMessage(prompt) {
    const over = new Promise(resolve => { this.closeInput = resolve; }), pictures = withImages(prompt);
    return (async function* message() {
      if (pictures) yield* pictures;
      else yield { type: 'user', message: { role: 'user', content: [{ type: 'text', text: String(prompt) }] }, parent_tool_use_id: null };
      await over;
    })();
  }
  async loseLink() {
    this.event('link-lost', { count: this.linkRefused });
    await (this.endTree || endProcessTree)(this.childPid);
    return { status: 'completed', linkLost: true };
  }
  keepInput() { clearTimeout(this.inputTimer); this.inputTimer = null; }
  // Between a result and the next thing Claude does. Only then may the input close, which lets Claude Code end by itself when nothing follows.
  rest() { this.resting = Date.now(); this.closeInputSoon(); }
  closeInputSoon() {
    if (this.inputClosed) return;
    this.keepInput();
    if (this.agentsWorking()) { this.resting = Date.now(); return; }
    const quiet = this.inputQuietMs ?? INPUT_QUIET_MS, left = this.resting + (this.inputLongestMs ?? INPUT_LONGEST_MS) - Date.now();
    this.inputTimer = setTimeout(() => { if (this.asking) this.rest(); else this.endInput(); }, Math.max(0, Math.min(quiet, left)));
  }
  endInput() {
    this.keepInput(); this.inputClosed = true; this.closeInput?.();
    this.inputTimer = setTimeout(() => { if (this.resting) this.query?.close?.(); }, this.inputEndMs ?? INPUT_END_MS); this.inputTimer.unref?.();
  }
  // A question to Rex Desk that is still open keeps the input open: its answer goes back through it.
  // A marked chat asks Rex Desk before a step of the AI's own tools (src/outside/mark.js). Rex Desk may be restarting
  // while this run goes on: then a chat that was marked takes no such step, and any other goes on.
  async askDesk(body) {
    try {
      const reply = await fetch(new URL('/mcp-step', this.mcpUrl), { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
      const said = await reply.json();
      if (!reply.ok) throw new Error(said.error);
      this.marked = said.held;
      return said.reason || '';
    } catch {
      return (this.marked ?? Boolean(this.run?.marked)) && body.step ? 'Rex Desk cannot be reached to ask the person. Try again in a moment.' : '';
    }
  }
  held(answer) { return async (...input) => { this.asking += 1; try { return await answer(...input); } finally { this.asking -= 1; } }; }
  async *untilHelpersQuiet(stream) {
    const iterator = stream[Symbol.asyncIterator]();
    let waiting = null;
    try {
      while (true) {
        const next = waiting || iterator.next(); waiting = null;
        let step;
        if (this.resting && this.agentsWorking()) {
          let timer = null;
          const quiet = new Promise(resolve => { timer = (this.setTimer || setTimeout)(() => resolve('quiet'), HELPER_QUIET_MS); });
          try { step = await Promise.race([next, quiet]); } finally { (this.clearTimer || clearTimeout)(timer); }
          if (step === 'quiet' && this.asking) { waiting = next; continue; }
          if (step === 'quiet') { this.helpersQuiet = this.helpersRunning(); return; }
        } else step = await next;
        if (step.done) return;
        yield step.value;
      }
    } finally {
      this.keepInput(); this.closeInput?.();
      void Promise.resolve(iterator.return?.()).catch(() => {});
      if (this.helpersQuiet) this.query?.close?.();
    }
  }
  async *remoteMessages(first) {
    const user = text => { (this.sent ||= new Set()).add(text); return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null }; };
    if (String(first || '').trim()) yield user(first);
    while (!this.signal?.aborted && !this.ended) {
      const news = this.inbox?.() || '';
      if (news) { this.acceptedSaid = false; yield user(news); }
      await new Promise(resolve => setTimeout(resolve, 600));
    }
  }
  async interrupt() { this.ended = true; await this.query?.interrupt(); this.query?.close(); }
  close() { this.query?.close(); }
}
