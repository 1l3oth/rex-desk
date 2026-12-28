import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { endProcessTree } from './runners.js';

const HOST_SCRIPT = fileURLToPath(new URL('./agent-host.js', import.meta.url));
const APP_PARTS = new Set(['src', 'public', 'node_modules', 'package.json']);
const NEVER = new Set(['.git', '.cache', '.vite', '.parcel-cache', '.turbo', '.next', 'worktrees', '.local', 'dist', 'target', 'build', 'coverage']);
export function runtimeSkip(appRoot) {
  let dev = [];
  try { dev = Object.keys(JSON.parse(readFileSync(path.join(appRoot, 'package.json'), 'utf8')).devDependencies || {}); } catch {}
  const devModules = new Set(dev.map(name => path.join(appRoot, 'node_modules', name)));
  return source => {
    const relative = path.relative(appRoot, source), parts = relative.split(path.sep);
    if (parts.length === 1) return !APP_PARTS.has(parts[0]);
    if (parts[0] === 'node_modules') return devModules.has(source) || ['.git', '.cache', '.vite'].includes(parts.at(-1));
    return NEVER.has(parts.at(-1));
  };
}
const nodeSkip = from => source => path.dirname(source) !== from || statSync(source).isDirectory();
const sizeOf = (folder, skip) => {
  let bytes = 0;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const source = path.join(folder, entry.name);
    if (skip(source)) continue;
    if (entry.isDirectory()) bytes += sizeOf(source, skip); else if (entry.isFile()) bytes += statSync(source).size;
  }
  return bytes;
};
export const RUNTIME_RESERVE = 5 * 2 ** 30;
const COPIER = fileURLToPath(new URL('./runtime-copy.js', import.meta.url));

// Runs in its own process (src/runtime-copy.js): ~140 MB of walks, copies and checks on a slow disk froze the server for minutes after each update.
export async function makeRuntime({ directory, version, execPath, appRoot, left, reserve }) {
  const { copyAll } = await import('./folders.js');
  const { driveName } = await import('./disk.js');
  const target = path.join(directory, version), nodeFrom = path.dirname(execPath), appSkip = runtimeSkip(appRoot), onlyNode = nodeSkip(nodeFrom);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const size = sizeOf(nodeFrom, onlyNode) + sizeOf(appRoot, appSkip);
  if (left - size < reserve) {
    const gb = bytes => (Math.max(0, bytes) / 2 ** 30).toFixed(1);
    return { low: `${driveName(directory)} has only ${gb(left)} GB free, so Rex Desk did not make its private copy for agents (${gb(size)} GB); it keeps at least ${gb(reserve)} GB free. Agents still work, but an update will stop them while it installs. Free some space or move Rex Desk's files to another drive in Settings, Folders.` };
  }
  await copyAll(nodeFrom, path.join(target, 'node'), onlyNode);
  await copyAll(appRoot, path.join(target, 'app'), appSkip);
  writeFileSync(path.join(target, 'ready'), `${new Date().toISOString()} ${process.pid}`);
  return { ok: true };
}

function copyInChild(job) {
  return new Promise(resolve => {
    let out = '';
    const child = spawn(process.execPath, [COPIER, JSON.stringify(job)], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch {}
    child.stdout.on('data', chunk => { out += chunk; });
    child.on('error', () => resolve({}));
    child.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n').at(-1))); } catch { resolve({}); } });
  });
}

// Windows cannot replace a running program, so agents run from a private copy of this version; skipped under 5 GB free.
export async function prepareRuntime(directory, { version = process.env.REX_DESK_VERSION, execPath = process.execPath, appRoot = path.resolve(path.dirname(HOST_SCRIPT), '..'), platform = process.platform, free, reserve = RUNTIME_RESERVE, onLowSpace = () => {} } = {}) {
  if (!version || platform !== 'win32' || !/^[\w.-]+$/.test(version)) return null;
  const { freeBytes } = await import('./disk.js');
  const target = path.join(directory, version), ready = path.join(target, 'ready');
  const paths = { node: path.join(target, 'node', path.basename(execPath)), script: path.join(target, 'app', 'src', 'agent-host.js'), cwd: path.join(target, 'app') };
  if (!existsSync(ready)) {
    const left = (free || freeBytes)(directory), result = await copyInChild({ directory, version, execPath, appRoot, left: Number.isFinite(left) ? left : Number.MAX_SAFE_INTEGER, reserve });
    if (result.low) { onLowSpace(result.low); return null; }
    if (!result.ok || !existsSync(ready)) return null;
  }
  for (const name of existsSync(directory) ? readdirSync(directory) : []) if (name !== version) await rm(path.join(directory, name), { recursive: true }).catch(() => {});
  return paths;
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const gone = file => { try { if (file) unlinkSync(file); } catch { /* it was not there */ } };
// The message a ready program never took. While its file is there, nobody has begun with it.
export function untaken(state) { try { return state?.message && !state.offset ? String(JSON.parse(readFileSync(state.message, 'utf8')).prompt || '') : ''; } catch { return ''; } }
export const forgetUntaken = state => gone(state?.message);
const PLAIN = ['run', 'cwd', 'projectDirectory', 'token', 'sourcePath', 'mcpUrl', 'model', 'agentEnv', 'javaEnv', 'artifactDirectory', 'uploadsDirectory', 'extraMcp', 'remote', 'guard', 'gateway', 'mcpOff', 'teamHooks'];

export class HostRunner {
  constructor(options, { directory, onState, spawner = spawn, node = process.execPath, pollMs = 250, sdkModule = '', runtime = null }) {
    Object.assign(this, { options, directory, onState, spawner, node: runtime?.node || node, script: runtime?.script || HOST_SCRIPT, cwd: runtime?.cwd || path.dirname(HOST_SCRIPT), outside: Boolean(runtime), pollMs, sdkModule, state: null, stopped: false, detached: false });
  }
  save(patch) { this.state = { ...this.state, ...patch }; this.onState?.(this.state); }
  async start(prompt) {
    if (this.detached || (this.ready && await this.useReady(prompt))) return this.follow();
    const old = this.state;
    if (this.stopped) { forgetUntaken(old); throw new Error('Run stopped.'); }
    this.launch({ prompt }); forgetUntaken(old);
    return this.follow();
  }
  // Starts the program without a message. It ends by itself after limitMs, when the computer slept, or when Rex Desk is gone.
  prepare({ limitMs, serverPid }) { this.launch({ ready: { limitMs, serverPid } }); return this.state; }
  readyAt() { try { return JSON.parse(readFileSync(this.state.stateFile, 'utf8')).ready || 0; } catch { return 0; } }
  async useReady(prompt) {
    const ready = this.ready; this.ready = null;
    const id = randomBytes(12).toString('hex'), options = this.plain(), { message } = ready.state;
    // On the disk before anything else: should Rex Desk end before the call arrives, the program or the next Rex Desk finds it there.
    let kept = false;
    try { writeFileSync(`${message}.new`, JSON.stringify({ id, prompt, options: { run: options.run } }), { mode: 0o600 }); renameSync(`${message}.new`, message); kept = true; } catch { /* the old way then: a program of its own */ }
    ready.begin(); this.save({ ...ready.state, offset: 0, asks: [] });
    for (let attempt = kept ? 0 : 2; attempt < 2; attempt++) {
      try { await this.post('/go', { id, prompt, options }); if (!this.detached) ready.used(); return true; }
      catch (error) { if (!/timeout|aborted/i.test(String(error?.name || '') + error?.message)) break; }
    }
    // Rex Desk is closing: the next one goes on from what is written down.
    if (this.detached) return true;
    // Ended for certain before another one starts: one message never runs twice.
    await endProcessTree(Number(ready.state.pid)); if (this.detached) return true;
    ready.failed();
    return false;
  }
  plain() { return Object.fromEntries(PLAIN.filter(name => this.options[name] !== undefined).map(name => [name, this.options[name]])); }
  launch(what) {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const runId = this.options.run.id, stamp = Date.now(), base = path.join(this.directory, `${runId}-${stamp}`);
    const key = randomBytes(24).toString('base64url'), journal = `${base}.jsonl`, stateFile = `${base}.state.json`, specFile = `${base}.spec.json`;
    const message = what.ready ? `${base}.message.json` : '';
    writeFileSync(journal, '', { mode: 0o600 });
    const options = this.plain();
    writeFileSync(specFile, JSON.stringify({ key, journal, stateFile, message, ...what, options, ...(this.sdkModule ? { sdkModule: this.sdkModule } : {}) }), { mode: 0o600 });
    const child = this.spawner(this.node, [this.script, specFile], { detached: true, stdio: 'ignore', windowsHide: true, cwd: this.cwd });
    child.unref?.();
    this.save({ pid: child.pid, port: 0, key, journal, stateFile, offset: 0, asks: [], ...(message ? { message } : {}), ...(this.outside ? { outside: true } : {}) });
  }
  attach(state) {
    this.state = { asks: [], ...state };
    for (const open of this.state.asks) this.answer(open.id, open.request);
    return this.follow();
  }
  async port() {
    if (this.state.port) return this.state.port;
    for (let attempt = 0; attempt < 80 && !this.state.port; attempt++) {
      try { const found = JSON.parse(readFileSync(this.state.stateFile, 'utf8')); if (found.port) this.save({ port: found.port }); } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    return this.state.port;
  }
  async post(route, data, { wait = true } = {}) {
    if (!wait && !this.state.port) { try { this.state = { ...this.state, port: JSON.parse(readFileSync(this.state.stateFile, 'utf8')).port }; } catch { /* not up yet */ } }
    const port = wait ? await this.port() : this.state.port; if (!port) throw new Error('The agent process is not answering.');
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-host-key': this.state.key }, body: JSON.stringify(data || {}), signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `The agent process answered ${response.status}.`);
  }
  answer(id, request) {
    void Promise.resolve(this.options.ask(request)).then(answer => {
      this.save({ asks: (this.state.asks || []).filter(item => item.id !== id) });
      return this.post('/answer', { id, answer });
    }).catch(() => {});
  }
  follow() {
    return new Promise((resolve, reject) => {
      let quiet = 0, inboxAt = 0, seen = 0;
      const sending = new Set();
      const finish = (fn, value) => { clearInterval(this.timer); this.timer = null; void Promise.allSettled([...sending]).then(() => { this.cleanup(); fn(value); }); };
      const handOver = (news, handover) => {
        const sent = this.post('/inbox', { text: news, handover })
          .then(() => { if (handover) this.options.event?.('handover-delivered', { handover }); },
            error => { if (!/timeout|aborted/i.test(String(error?.name || '') + error?.message)) this.options.requeue?.(news, handover); })
          .finally(() => sending.delete(sent));
        sending.add(sent);
      };
      const read = () => {
        if (this.detached) { clearInterval(this.timer); return; }
        try {
          if (Date.now() - inboxAt > 1000) { inboxAt = Date.now(); const got = this.options.inbox?.({ withId: true }), news = typeof got === 'string' ? got : got?.text || '', handover = typeof got === 'string' ? null : got?.handover ?? null; if (news) handOver(news, handover); }
          const size = existsSync(this.state.journal) ? statSync(this.state.journal).size : 0;
          // Only new bytes are news: a half written line stays behind the offset, also when nobody is left to end it.
          if (size > this.state.offset && size !== seen) {
            const fd = openSync(this.state.journal, 'r'), chunk = Buffer.alloc(size - this.state.offset);
            try { seen = this.state.offset + readSync(fd, chunk, 0, chunk.length, this.state.offset); } finally { closeSync(fd); }
            // Only whole lines, counted in bytes: the last one may still be half written, even in the middle of a letter.
            const end = chunk.lastIndexOf(10) + 1, offset = this.state.offset + end; quiet = 0;
            for (const line of chunk.toString('utf8', 0, end).split('\n')) {
              if (!line.trim()) continue;
              const entry = JSON.parse(line);
              if (entry.type === 'event') this.options.event(entry.kind, entry.data);
              else if (entry.type === 'unread') { if (Array.isArray(entry.items)) for (const item of entry.items) this.options.requeue?.(item.text, item.handover ?? null); else this.options.requeue?.(entry.text); }
              else if (entry.type === 'ask' && !(this.state.asks || []).some(item => item.id === entry.id)) { this.save({ asks: [...(this.state.asks || []), { id: entry.id, request: entry.request }] }); this.answer(entry.id, entry.request); }
              else if (entry.type === 'done') { this.save({ offset }); return finish(resolve, { status: 'completed' }); }
              else if (entry.type === 'error') { this.save({ offset }); return finish(reject, new Error(entry.message)); }
            }
            this.save({ offset });
          } else if (++quiet * this.pollMs > 3000 && this.state.pid && !alive(this.state.pid)) {
            return finish(reject, new Error('The agent process ended without finishing its reply.'));
          }
        } catch (error) { finish(reject, error); }
      };
      this.timer = setInterval(read, this.pollMs); read();
    });
  }
  cleanup() { for (const file of [this.state?.journal, this.state?.stateFile, this.state?.message]) gone(file); }
  async interrupt() {
    this.stopped = true; forgetUntaken(this.state);
    const asked = await this.post('/stop').then(() => true, () => false), pid = Number(this.state?.pid);
    if (!pid) return;
    const end = () => {
      if (!alive(pid)) return;
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
      else { try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch {} } }
    };
    if (asked) setTimeout(end, 15000).unref(); else end();
  }
  detach() { this.detached = true; clearInterval(this.timer); this.timer = null; }
  close() {}
}
export const hostAlive = alive;
