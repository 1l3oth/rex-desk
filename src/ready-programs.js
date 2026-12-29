import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configOf, filesNow, mark } from './claude-files.js';
import { HostRunner, hostAlive } from './hosts.js';
import { endProcessTree, existingMcpConnections } from './runners.js';
import { resolveCommand } from './processes.js';
import { freeMemory } from './free-memory.js';

// The next Claude Code of the chat the person talks in is started before their message comes, so the answer begins at once.
// It is used only when nothing it was started with has changed. Every doubt throws it away, and the turn starts as it always did.
const GB = 2 ** 30;
export const READY_MS = 15 * 60000;
export const readyPlaces = free => (free < 1.5 * GB ? 0 : free > 6 * GB ? 2 : 1);
const TICK_MS = 30000, PAUSE_MS = 10 * 60000;
// Everything of the chat that the runner reads when it starts Claude Code.
const RUN_PARTS = ['id', 'provider', 'role', 'main', 'specialistId', 'sessionId', 'permissionMode', 'effort', 'maxSteps', 'locked', 'task', 'sealed'];
const OPTION_PARTS = ['cwd', 'projectDirectory', 'sourcePath', 'mcpUrl', 'model', 'agentEnv', 'javaEnv', 'artifactDirectory', 'uploadsDirectory', 'guard', 'gateway', 'remote', 'mcpOff', 'teamHooks', 'smallCopy'];
const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value;
export const logOf = options => path.join(configOf(options.agentEnv), 'projects', path.resolve(options.cwd).replace(/[^a-zA-Z0-9]/g, '-'), `${options.run.sessionId}.jsonl`);

const accountIn = env => { try { return JSON.parse(readFileSync(path.join(env?.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json'), 'utf8')).oauthAccount?.accountUuid || ''; } catch { return ''; } };
const memoryOf = options => { const folder = path.join(path.dirname(logOf(options)), 'memory'); return [folder, path.join(folder, 'MEMORY.md')]; };
// One short sign for each part, so the journal can name what changed without its words.
// account: also who is signed in and the connections, from Claude Code's own file. Only when the program is made and when it is used, never on the timer.
export async function keyOf(options, { account = true } = {}) {
  const program = resolveCommand('claude').command;
  const servers = Object.fromEntries(Object.entries(options.extraMcp || {}).map(([name, server]) => [name, { ...server, headers: undefined }]));
  const parts = { ...Object.fromEntries(RUN_PARTS.map(name => [name, options.run[name]])), ...Object.fromEntries(OPTION_PARTS.map(name => [name, options[name]])), servers,
    program: [program, await mark(program)], ...(account ? { account: accountIn(options.agentEnv), connections: existingMcpConnections(options.sourcePath, options.agentEnv?.CLAUDE_CONFIG_DIR) } : {}), files: await filesNow(options, memoryOf(options)),
    day: new Date().toDateString() }; // Claude Code takes the date when it starts
  return Object.fromEntries(Object.entries(parts).map(([name, value]) => [name, createHash('sha256').update(JSON.stringify(sorted(value)) ?? '').digest('hex').slice(0, 24)]));
}
export const changed = (before, now) => Object.keys({ ...before, ...now }).filter(name => before[name] !== now[name]);

export class ReadyPrograms {
  constructor(desk, { free = () => freeMemory(), limitMs = READY_MS, tickMs = TICK_MS } = {}) {
    Object.assign(this, { desk, free, limitMs });
    this.items = new Map(); this.tokens = new Map(); this.making = new Map(); this.last = new Map(); this.ending = new Set(); this.pausedUntil = 0; this.person = ''; this.closed = false;
    this.timer = setInterval(() => void this.tick().catch(() => {}), tickMs); this.timer.unref?.();
  }
  // In the desk's own journal, never in the chat.
  say(runId, text) { try { this.desk.store.event('', 'ready-program', { chat: runId, text }, false); } catch { /* the desk has closed */ } }
  // The person wrote in this chat: its next answer is made ready when this one has ended. Takes a chat or its id and gives it back.
  wrote(run) { const runId = typeof run === 'string' ? run : run?.id; if (runId && this.allowed(this.desk.store.get('run', runId))) this.person = runId; return run; }
  // The person opened a chat ("main:", "agent:<id>" or "run:<id>", as the page names it).
  opened(view) {
    const [kind, id] = [view.slice(0, view.indexOf(':')), view.slice(view.indexOf(':') + 1)];
    const runId = kind === 'run' ? id : kind === 'main' ? this.desk.store.list('run').find(run => run.role === 'coordinator' && run.main)?.id : kind === 'agent' ? this.desk.store.get('specialist', id)?.runId : '';
    if (!runId || !this.last.has(runId)) return;
    this.wrote(runId); void this.make(runId).catch(() => {});
  }
  // Only a chat of the person's own with Claude, never a room, a clone, a helper, a locked talk or the Claude app.
  allowed(run) {
    if (!run || (run.provider || 'claude') !== 'claude' || run.locked || run.sealed || run.maxSteps || run.inApp || run.external || run.roomAgent || run.roomOf || run.teamOf || run.modelFallback) return false;
    if (run.role === 'coordinator' ? !run.main : run.role !== 'specialist' || !this.desk.personalRun(run)) return false;
    return !this.desk.shadow.isClone(run.specialistId) && !this.desk.usesLocalModel(run);
  }
  signInGone(options) { return this.desk.agents.signInEnded('claude', options.agentEnv?.CLAUDE_CONFIG_DIR || ''); }
  signInEnded() { for (const item of [...this.items.values()]) if (this.signInGone(item.host.options)) this.drop(item.runId, 'the sign-in of its account has ended'); }
  quiet(run) { return run?.state === 'finished' && !run.queued?.length && !run.compactTurn && !run.freshRetry && !run.freshBatch && !run.handoffFile && !run.resumeAt && !this.desk.live.has(run.id) && !this.desk.starting?.has(run.id); }
  // What the last turn of a chat was started with; the next one is made ready from it.
  remember(runId, options, place) {
    this.last.delete(runId);
    if (!place) return;
    this.last.set(runId, { options, place });
    for (const old of [...this.last.keys()].slice(0, -6)) this.last.delete(old);
  }
  turnEnded(runId, pid) { const known = this.last.get(runId); if (known) known.pid = pid; if (runId === this.person) void this.make(runId).catch(() => {}); }
  any() { return this.items.size + this.making.size > 0; }
  // Claude Code is about to be replaced: none may hold its file.
  pause(reason) { this.pausedUntil = Date.now() + PAUSE_MS; const had = this.any(); this.dropAll(reason); return had || this.ending.size > 0; }
  async make(runId) {
    if (this.closed || this.making.has(runId) || this.items.has(runId) || Date.now() < this.pausedUntil) return;
    const mine = {}; this.making.set(runId, mine);
    const still = () => !this.closed && this.making.get(runId) === mine && this.quiet(this.desk.store.get('run', runId)) && !(known && this.signInGone(known.options));
    const known = this.last.get(runId);
    try {
      const run = this.desk.store.get('run', runId);
      if (!known || this.signInGone(known.options) || !this.allowed(run) || !this.quiet(run) || !run.sessionId || known.options.teamHooks?.SessionStart || known.options.teamHooks?.SessionEnd) return;
      // The last program may still be writing the end of the talk.
      for (let i = 0; i < 150 && known.pid && hostAlive(known.pid); i++) { await new Promise(done => setTimeout(done, 200)); if (!still()) return; }
      if (known.pid && hostAlive(known.pid)) return;
      const places = readyPlaces(this.free()); if (!places) return;
      const { options: before, place } = known, token = randomBytes(32).toString('base64url');
      const extraMcp = Object.fromEntries(Object.entries(before.extraMcp || {}).map(([name, server]) => [name, { ...server, headers: { Authorization: `Bearer ${token}` } }]));
      const options = { ...before, token, extraMcp, run: { ...before.run, sessionId: run.sessionId }, smallCopy: this.desk.copyDue(run) || undefined }, log = logOf(options);
      if (!existsSync(log)) return;
      const logMark = await mark(log), key = await keyOf(options);
      if (!still() || this.items.has(runId)) return;
      while (this.items.size >= places) this.drop(this.items.keys().next().value, 'another chat is in use');
      this.tokens.set(token, runId);
      const host = new HostRunner(options, place); let state;
      try { state = host.prepare({ limitMs: this.limitMs, serverPid: process.pid }); } catch (error) { this.tokens.delete(token); throw error; }
      const item = { runId, token, key, log, logMark, host, state, until: Date.now() + this.limitMs };
      this.items.set(runId, item); this.say(runId, 'Getting the next answer ready');
      void this.settle(item);
    } finally { if (this.making.get(runId) === mine) this.making.delete(runId); }
  }
  // Claude Code may add a line to the talk while it starts; from then on nobody may.
  async settle(item) {
    for (let i = 0; i < 300 && this.items.get(item.runId) === item; i++) {
      if (item.host.readyAt()) { const now = await mark(item.log); if (this.items.get(item.runId) === item) { item.logMark = now; item.ready = true; } return; }
      if (!hostAlive(item.state.pid)) { if (this.items.get(item.runId) === item) this.drop(item.runId, 'it did not start'); return; }
      await new Promise(done => setTimeout(done, 200));
    }
  }
  // The ready program for this turn, or null. It is taken off the list first, so two turns never get the same one.
  async take(runId, options) {
    this.making.delete(runId);
    const item = this.items.get(runId); if (!item) return null;
    this.items.delete(runId);
    const why = !this.allowed(options.run) ? 'this turn is of another kind' : this.signInGone(item.host.options) ? 'the sign-in of its account has ended' : Date.now() > item.until ? 'it waited too long' : !hostAlive(item.state.pid) ? 'it had ended'
      : await mark(item.log) !== item.logMark ? 'the talk has changed' : changed(item.key, await keyOf(options)).join(', ').replace(/^(?=.)/, 'changed: ');
    if (why) { this.end(item, why); return null; }
    return { state: item.state, token: item.token,
      begin: () => { this.tokens.delete(item.token); this.desk.keepToken(item.token, runId); },
      used: () => this.say(runId, 'This answer started at once'),
      failed: () => { this.desk.forgetToken(item.token); this.end(item, 'it did not answer'); } };
  }
  drop(runId, reason) { this.making.delete(runId); const item = this.items.get(runId); if (!item) return; this.items.delete(runId); this.end(item, reason); }
  dropAll(reason) { this.making.clear(); for (const runId of [...this.items.keys()]) this.drop(runId, reason); }
  end(item, reason) {
    this.tokens.delete(item.token); this.say(item.runId, `The ready program was not used: ${reason}`);
    const pid = item.state.pid, done = (async () => {
      await item.host.post('/stop', {}, { wait: false }).catch(() => {});
      for (let i = 0; i < 30 && hostAlive(pid); i++) await new Promise(next => setTimeout(next, 100));
      if (hostAlive(pid)) await endProcessTree(pid);
      item.host.cleanup();
    })().catch(() => {}).finally(() => this.ending.delete(done));
    this.ending.add(done);
  }
  async tick(at = Date.now()) {
    const slept = this.tickAt && at - this.tickAt > 3 * TICK_MS; this.tickAt = at;
    if (slept) return this.dropAll('the computer slept');
    if (!readyPlaces(this.free())) return this.dropAll('memory is short');
    // A chat whose turn is just beginning is about to take its program.
    const waiting = () => [...this.items.keys()].filter(runId => !this.desk.live.has(runId));
    for (const oldest of waiting().slice(0, Math.max(0, this.items.size - readyPlaces(this.free())))) this.drop(oldest, 'memory is short');
    for (const runId of waiting()) {
      const item = this.items.get(runId); if (!item) continue;
      const run = this.desk.store.get('run', runId);
      const why = at > item.until ? 'it waited too long' : !hostAlive(item.state.pid) ? 'it had ended' : !this.quiet(run) || !this.allowed(run) || run.sessionId !== item.host.options.run.sessionId ? 'the chat has changed'
        : changed(item.key, { ...item.key, ...await keyOf(item.host.options, { account: false }) }).join(', ').replace(/^(?=.)/, 'changed: ');
      if (!why || this.items.get(runId) !== item || this.desk.live.has(runId)) continue;
      this.drop(runId, why);
      if (why === 'changed: day') void this.make(runId).catch(() => {});
    }
  }
  async close() { this.closed = true; clearInterval(this.timer); this.dropAll('Rex Desk is closing'); await Promise.allSettled([...this.ending]); }
}

// Before its turn a ready program may only say hello and read which tools there are. It gets no answer to anything else.
const HELLO = /^(initialize|ping|notifications\/.*|tools\/list|resources\/list|resources\/templates\/list|prompts\/list)$/;
export const onlyHello = (method, body) => method !== 'POST' || [body].flat().every(item => item && typeof item === 'object' && (item.method === undefined ? 'result' in item || 'error' in item : HELLO.test(item.method)));
