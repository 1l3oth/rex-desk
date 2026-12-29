import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { copyFile, rename, rm } from 'node:fs/promises';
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
// The files of folder that the copy in target lacks, or has in another size or from an older install.
// exact: Windows gives a new file its whole size at the start and the time of the original at the end. So one that was cut off has the right size, and only its time tells.
const lacking = (folder, target, skip, exact, found = []) => {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const from = path.join(folder, entry.name), to = path.join(target, entry.name);
    if (skip(from)) continue;
    if (entry.isDirectory()) lacking(from, to, skip, exact, found);
    else if (entry.isFile()) { const { size, mtimeMs } = statSync(from), now = statSync(to, { throwIfNoEntry: false }); if (!now || now.size !== size || now.mtimeMs + 2000 < mtimeMs || (exact && now.mtimeMs - 2000 > mtimeMs)) found.push({ from, to, size }); }
  }
  return found;
};
// Written by the installer when it has finished, so it is another one after every install, also of the same version.
const installOf = appRoot => { try { return String(Math.round(statSync(path.join(appRoot, '..', '.rex-desk-complete')).mtimeMs)); } catch { return ''; } };
// While the installer works, the folder is moved away under a server that still runs from it, and its files come back one by one.
const installing = appRoot => !installOf(appRoot) && existsSync(path.join(appRoot, '..', '..', 'payload.pending'));
const readyOf = file => { try { return readFileSync(file, 'utf8').split(' '); } catch { return null; } };
// The two files no agent starts without. A file that only cannot be read right now is not missing.
export const goneOf = files => files.filter(file => { try { const info = statSync(file); return !info.isFile() || !info.size; } catch (error) { return ['ENOENT', 'ENOTDIR'].includes(error.code); } });
export const missingOf = place => goneOf([place.node, place.script]);
// Every file of ours that is started as a program of its own: what a protection program looks at first. A test keeps this list whole.
export const OWN_PROGRAMS = ['src/server.js', 'src/agent-host.js', 'src/runtime-copy.js', 'src/stdio.js', 'src/storage-worker.js', 'src/terminal-host.js', 'src/ai-usage/child.js', 'src/outside/read-tools.js', 'scripts/electron-isolation.cjs', 'skills/rex-code-explainer/scripts/render.mjs', ...(process.platform === 'win32' ? ['scripts/computer-windows.ps1', 'scripts/start-flow-tomcat.ps1'] : [])];
export function installedGone(appRoot = path.resolve(path.dirname(HOST_SCRIPT), '..')) { return installing(appRoot) ? [] : goneOf(OWN_PROGRAMS.map(name => path.join(appRoot, ...name.split('/')))); }
// The connection to Rex Desk that Codex and Gemini start themselves: without it their turn ends in an error of theirs.
const CONNECTS = { codex: ['stdio.js', 'outside/read-tools.js'], gemini: ['stdio.js'] };
// The same for as long as nobody installs anew.
export const installKey = () => `${process.env.REX_DESK_VERSION || ''} ${installOf(path.resolve(path.dirname(HOST_SCRIPT), '..'))}`;
const lostText = file => `A file of the agents' copy of Rex Desk is gone: ${file}. A protection program (antivirus) may have removed it. Send your message again: the agent then starts from the installed files.`;
export const missingText = file => `Rex Desk cannot start the agent: the file ${file} is missing. A protection program (antivirus) may have removed it. Allow Rex Desk in that program, then install Rex Desk again. Your chats are kept.`;
const startText = (error, file) => `Rex Desk could not start the agent (${error.code || error.message}). A protection program (antivirus) may be holding back ${file}. Allow Rex Desk in that program.`;
// Certain that no program began with the message, so it can be given again.
const unread = text => Object.assign(new Error(text), { unread: true });
export const RUNTIME_RESERVE = 5 * 2 ** 30;
const COPIER = fileURLToPath(new URL('./runtime-copy.js', import.meta.url));

// A copy nobody works from yet is written straight to its place, as an installer does. Only one that agents may be using gets its files under a second name first:
// hundreds of files that change their name right after they were made look like a program that locks people's files, and a protection program then takes them away.
async function copyOne({ from, to, size }, { used, copy }) {
  const part = used ? `${to}.new-${process.pid}` : to;
  try {
    await copy(from, part);
    if (statSync(part).size !== size) throw new Error(`${to} was not copied whole.`);
    if (used) await rename(part, to);
  } catch (error) { rmSync(part, { force: true }); throw error; }
}

// What a copy says about itself. "ready": agents may start from it. "mending": it was ready before, so agents may still work from it.
function marksOf(target) {
  const ready = path.join(target, 'ready'), mending = path.join(target, 'mending'), used = existsSync(ready) || existsSync(mending);
  return {
    used, taken: readyOf(ready),
    unready() { if (used) writeFileSync(mending, ''); rmSync(ready, { force: true }); },
    done(install) { writeFileSync(ready, `${new Date().toISOString()} ${process.pid} ${install}`.trimEnd()); rmSync(mending, { force: true }); },
  };
}

// Only what is missing or changed is copied, so a damaged copy is mended while agents still work from it.
// Runs in its own process (src/runtime-copy.js): ~140 MB of walks, copies and checks on a slow disk froze the server for minutes after each update.
export async function makeRuntime({ directory, version, execPath, appRoot, left, reserve, copy = copyFile }) {
  const { driveName } = await import('./disk.js');
  const target = path.join(directory, version), nodeFrom = path.dirname(execPath), marks = marksOf(target), { used } = marks, install = installOf(appRoot);
  if (installing(appRoot)) return { busy: true };
  const missing = missingOf({ node: execPath, script: path.join(appRoot, 'src', 'agent-host.js') }); if (missing.length) return { missing };
  mkdirSync(directory, { recursive: true });
  const ofNode = lacking(nodeFrom, path.join(target, 'node'), nodeSkip(nodeFrom), !used);
  const files = [...ofNode, ...lacking(appRoot, path.join(target, 'app'), runtimeSkip(appRoot), !used)], size = files.reduce((sum, file) => sum + file.size, 0);
  if (files.length && left - size < reserve) {
    const gb = bytes => (Math.max(0, bytes) / 2 ** 30).toFixed(1);
    return { low: `${driveName(directory)} has only ${gb(left)} GB free, so Rex Desk did not make its private copy for agents (${gb(size)} GB); it keeps at least ${gb(reserve)} GB free. Agents still work, but an update will stop them while it installs. Free some space or move Rex Desk's files to another drive in Settings, Folders.` };
  }
  // Files that went from a finished copy of this install were taken away: they are not put back.
  const [away] = marks.taken && (marks.taken[2] || '') === install ? goneOf(files.map(file => file.to)) : []; if (away) return { missing: [away] };
  if (files.length) marks.unready();
  for (const folder of new Set(files.map(file => path.dirname(file.to)))) mkdirSync(folder, { recursive: true });
  for (const file of files) {
    try { await copyOne(file, { used, copy }); } catch (error) {
      if (error.code === 'ENOENT' && existsSync(file.from) && installOf(appRoot) === install) return { missing: [file.to] };
      throw error;
    }
  }
  // Files of two installs make no copy, and the copy itself is looked at before it counts.
  if (installing(appRoot) || installOf(appRoot) !== install) { marks.unready(); return { busy: true }; }
  const short = missingOf({ node: path.join(target, 'node', path.basename(execPath)), script: path.join(target, 'app', 'src', 'agent-host.js') });
  if (short.length) { marks.unready(); return { missing: short }; }
  marks.done(install);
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

// Windows renames a folder only when nobody works in it, whichever Rex Desk started them. Deleting straight away took the files from under a working agent.
export async function dropCopy(folder) {
  const name = path.basename(folder), aside = name.startsWith('gone-') ? folder : path.join(path.dirname(folder), `gone-${Date.now()}-${name}`);
  try { if (aside !== folder) renameSync(folder, aside); } catch { return false; }
  await rm(aside, { recursive: true, force: true }).catch(() => {}); return true;
}

// Windows cannot replace a running program, so agents run from a private copy of this version; skipped under 5 GB free.
// check: look at every file again, also when the copy says it is ready. onLost: a file of the copy itself was taken away. It is not put back: agents start from the installed files until the next install.
export async function prepareRuntime(directory, { version = process.env.REX_DESK_VERSION, execPath = process.execPath, appRoot = path.resolve(path.dirname(HOST_SCRIPT), '..'), platform = process.platform, free, reserve = RUNTIME_RESERVE, onLowSpace = () => {}, onMissing = () => {}, onLost = () => {}, check = false } = {}) {
  if (!version || platform !== 'win32' || !/^[\w.-]+$/.test(version)) return null;
  const { freeBytes } = await import('./disk.js');
  const target = path.join(directory, version), ready = path.join(target, 'ready');
  const paths = { node: path.join(target, 'node', path.basename(execPath)), script: path.join(target, 'app', 'src', 'agent-host.js'), cwd: path.join(target, 'app') };
  const whole = () => existsSync(ready) && !missingOf(paths).length, known = readyOf(ready), same = (known?.[2] || '') === installOf(appRoot), gone = known && same ? missingOf(paths) : [];
  if (gone.length) { onLost(gone); return null; }
  const [copier] = goneOf([COPIER]); if (copier) onMissing([copier]);
  if (check || !known || !same) {
    const left = (free || freeBytes)(directory), result = await copyInChild({ directory, version, execPath, appRoot, left: Number.isFinite(left) ? left : Number.MAX_SAFE_INTEGER, reserve });
    if (result.low) { onLowSpace(result.low); return null; }
    if (result.missing?.[0].startsWith(target + path.sep)) { onLost(result.missing); return null; }
    if (result.missing) onMissing(result.missing);
    if (!whole()) return null;
  }
  for (const name of existsSync(directory) ? readdirSync(directory) : []) if (name !== version) await dropCopy(path.join(directory, name));
  return paths;
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const gone = file => { try { if (file) unlinkSync(file); } catch { /* it was not there */ } };
// What a program is started with. It deletes that file before it does anything else.
const specOf = state => state?.journal?.endsWith('.jsonl') ? state.journal.replace(/\.jsonl$/, '.spec.json') : '';
// The message no program ever took. While its file is there, nobody has begun with it.
export function untaken(state) {
  const read = file => { try { const kept = JSON.parse(readFileSync(file, 'utf8')); return String(kept.said ?? kept.prompt ?? ''); } catch { return ''; } };
  if (!state || state.offset) return '';
  return (state.message && read(state.message)) || (specOf(state) && !existsSync(state.stateFile) ? read(specOf(state)) : '');
}
// What a program had and its AI never read, when that program ended without a word. After a stop only what the AI was not given.
export const unreadOf = (held, stopped = false) => (held || []).filter(item => !(stopped && item.given));
// For a program that has ended: nothing of it is read any more.
export const forgetUntaken = state => { for (const file of [state?.message, specOf(state), state?.journal, state?.stateFile]) gone(file); };
const PLAIN = ['run', 'cwd', 'projectDirectory', 'token', 'sourcePath', 'mcpUrl', 'model', 'agentEnv', 'javaEnv', 'artifactDirectory', 'uploadsDirectory', 'extraMcp', 'remote', 'guard', 'gateway', 'mcpOff', 'teamHooks', 'smallCopy'];

export class HostRunner {
  constructor(options, { directory, onState, spawner = spawn, node = process.execPath, pollMs = 250, sdkModule = '', runtime = null, script = HOST_SCRIPT, onDamaged = null }) {
    Object.assign(this, { options, directory, onState, spawner, own: { node, script, cwd: path.dirname(script) }, copy: runtime, onDamaged, pollMs, sdkModule, state: null, stopped: false, detached: false });
  }
  save(patch) { this.state = { ...this.state, ...patch }; this.onState?.(this.state); }
  // said: what to send again when no program took it, where that is not the whole prompt.
  async start(prompt, { said } = {}) {
    if (this.detached || (this.ready && await this.useReady(prompt))) return this.follow();
    const old = this.state;
    if (this.stopped) { forgetUntaken(old); throw new Error('Run stopped.'); }
    this.launch({ prompt, said }); forgetUntaken(old);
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
  // Where the agent starts from: the private copy while it is whole, else the installed files.
  goneFrom(place) { return goneOf([place.node, place.script, ...(CONNECTS[this.options.run.provider] || []).map(name => path.join(path.dirname(place.script), name))]); }
  place() {
    if (this.copy) { const gone = this.goneFrom(this.copy); if (!gone.length) return this.copy; this.leaveCopy(gone); }
    const [gone] = this.goneFrom(this.own); if (gone) throw unread(missingText(gone));
    return this.own;
  }
  leaveCopy(gone = this.goneFrom(this.copy)) { this.copy = null; this.onDamaged?.(gone); }
  // Once more from the installed files, only while it is certain that no program began with the message.
  again(gone) {
    if (!this.copy || !this.what || this.what.ready || this.stopped || this.detached) return false;
    this.cleanup(); this.leaveCopy(gone); this.launch(this.what); return true;
  }
  launch(what) {
    const at = this.place();
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const runId = this.options.run.id, stamp = Date.now(), base = path.join(this.directory, `${runId}-${stamp}`);
    const key = randomBytes(24).toString('base64url'), journal = `${base}.jsonl`, stateFile = `${base}.state.json`, specFile = `${base}.spec.json`;
    const message = what.ready ? `${base}.message.json` : '';
    writeFileSync(journal, '', { mode: 0o600 });
    const options = this.plain();
    writeFileSync(specFile, JSON.stringify({ key, journal, stateFile, message, ...what, options, ...(this.sdkModule ? { sdkModule: this.sdkModule } : {}) }), { mode: 0o600 });
    Object.assign(this, { what, specFile, startError: null, heard: false });
    const failed = error => { if (this.specFile !== specFile) return; gone(specFile); this.startError = error; if (what.ready && this.copy) this.leaveCopy(); };
    let child = null;
    // Without a listener a program that is not there ends all of Rex Desk.
    try { child = this.spawner(at.node, [at.script, specFile], { detached: true, stdio: 'ignore', windowsHide: true, cwd: at.cwd }); child.on?.('error', error => { if (!child.pid) failed(error); }); } catch (error) { failed(error); }
    child?.unref?.();
    this.save({ pid: child?.pid, port: 0, key, journal, stateFile, offset: 0, asks: [], letters: true, reads: true, ...(message ? { message } : {}), outside: at === this.own ? undefined : true });
  }
  attach(state) {
    // A program of an older version (no letters) does not know a message it gets twice.
    this.state = { asks: [], ...state, sending: state.letters ? state.sending || [] : [] };
    for (const open of this.state.asks) if (!open.answer) this.answer(open.id, open.request);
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
    if (!response.ok) throw Object.assign(new Error((await response.json().catch(() => ({}))).error || `The agent process answered ${response.status}.`), { status: response.status });
  }
  answer(id, request) {
    void Promise.resolve(this.options.ask(request)).then(answer => {
      if (this.over) return;
      this.save({ asks: (this.state.asks || []).map(item => item.id === id ? { ...item, answer } : item) });
      this.deliver();
    }).catch(() => {});
  }
  // Answers and messages stay in the state until the program has them. What fails here is tried again by follow(), also after a restart.
  deliver() {
    if (this.over || this.detached) return;
    this.delivering ||= this.deliverAll().catch(() => {}).finally(() => { this.delivering = null; });
  }
  async deliverAll() {
    while (!this.over && !this.detached) {
      const ask = (this.state.asks || []).find(item => item.answer), letter = this.state.sending?.[0];
      if (!ask && !letter) return;
      try { await (ask ? this.post('/answer', { id: ask.id, answer: ask.answer }) : this.post('/inbox', letter)); }
      catch (error) {
        if (ask) { if (error.message !== 'No such question.') return; }
        else if (!this.state.letters && /timeout|aborted/i.test(`${error.name} ${error.message}`)) { this.letterGone(letter.id); continue; }
        else return;
      }
      if (ask) this.save({ asks: this.state.asks.filter(item => item.id !== ask.id) }); else this.letterTaken(letter.id);
    }
  }
  // reads: this program says when the AI has read a message. Until then it is held here too, for a program that ends without a word.
  held(change) { if (this.state.held?.length) this.save({ held: change(this.state.held) }); }
  letterGone(id) {
    const letter = this.state.sending?.find(item => item.id === id);
    if (letter) this.save({ sending: this.state.sending.filter(item => item !== letter) });
    return letter;
  }
  // Each one goes to the front of the line, so the newest goes first. What never arrived was written after what the program had.
  giveBack(had = []) {
    const letters = this.state.sending || []; if (letters.length) this.save({ sending: [] });
    for (const item of [...had, ...letters].reverse()) this.options.requeue?.(item.text, item.handover ?? null);
  }
  letterTaken(id) {
    const letter = this.state.sending?.find(item => item.id === id); if (!letter) return;
    this.save({ sending: this.state.sending.filter(item => item !== letter), ...(this.state.reads ? { held: [...(this.state.held || []), letter] } : {}) });
    if (letter.handover) this.options.event?.('handover-delivered', { handover: letter.handover });
  }
  follow() {
    return new Promise((resolve, reject) => {
      let quiet = 0, inboxAt = 0, seen = 0;
      this.over = false;
      const finish = (fn, value, died = false) => {
        clearInterval(this.timer); this.timer = null; this.over = true;
        void Promise.resolve(this.delivering).then(() => {
          // The journal is read to its end: what it does not call taken never reached the program.
          const held = died ? unreadOf(this.state.held, this.stopped) : []; this.held(() => []); this.giveBack(held);
        }).catch(() => {}).then(() => { this.cleanup(); fn(value); });
      };
      const handOver = (text, handover) => this.save({ sending: [...(this.state.sending || []), { id: randomBytes(12).toString('hex'), text, handover }] });
      const read = () => {
        if (this.detached) { clearInterval(this.timer); return; }
        const anew = gone => { if (!this.again(gone)) return false; quiet = 0; seen = 0; return true; };
        try {
          if (this.startError) { const error = this.startError; this.startError = null; if (anew()) return; return finish(reject, unread(startText(error, this.own.node))); }
          if (Date.now() - inboxAt > 1000) { inboxAt = Date.now(); const got = this.options.inbox?.({ withId: true }), news = typeof got === 'string' ? got : got?.text || '', handover = typeof got === 'string' ? null : got?.handover ?? null; if (news) handOver(news, handover); this.deliver(); }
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
              const lost = entry.type === 'error' && entry.missing ? /'([^']+)'/.exec(entry.message)?.[1] || 'of Rex Desk' : '';
              if (lost && !this.heard && anew([lost])) return;
              if (!['unread', 'taken', 'given', 'read'].includes(entry.type)) this.heard = true;
              if (entry.type === 'taken') this.letterTaken(entry.id);
              else if (entry.type === 'event') this.options.event(entry.kind, entry.data);
              else if (entry.type === 'given') this.held(list => list.map(item => entry.ids.includes(item.id) ? { ...item, given: true } : item));
              else if (entry.type === 'read') this.held(list => list.filter(item => !entry.ids.includes(item.id)));
              else if (entry.type === 'unread') { this.held(() => []); this.giveBack(Array.isArray(entry.items) ? entry.items : [{ text: entry.text }]); }
              else if (entry.type === 'ask' && !(this.state.asks || []).some(item => item.id === entry.id)) { this.save({ asks: [...(this.state.asks || []), { id: entry.id, request: entry.request }] }); this.answer(entry.id, entry.request); }
              else if (entry.type === 'done') { this.save({ offset }); return finish(resolve, { status: 'completed' }); }
              else if (entry.type === 'error') { this.save({ offset }); if (lost && this.copy) { this.leaveCopy([lost]); return finish(reject, new Error(lostText(lost))); } return finish(reject, lost && !this.heard ? unread(missingText(lost)) : new Error(lost ? missingText(lost) : entry.message)); }
            }
            this.save({ offset });
          } else if (++quiet * this.pollMs > 3000 && this.state.pid && !alive(this.state.pid)) {
            // It writes its state file before anything else, so without one the message was never begun.
            const never = !size && !this.state.offset && !this.state.port && !existsSync(this.state.stateFile);
            if (never && anew()) return;
            return finish(reject, never ? unread('The agent could not start: its program ended at once. A protection program (antivirus) may have stopped it.') : new Error('The agent process ended without finishing its reply.'), true);
          }
        } catch (error) { finish(reject, error); }
      };
      this.timer = setInterval(read, this.pollMs); read();
    });
  }
  cleanup() { for (const file of [this.specFile, this.state?.journal, this.state?.stateFile, this.state?.message]) gone(file); }
  async interrupt() {
    this.stopped = true; gone(this.state?.message);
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
