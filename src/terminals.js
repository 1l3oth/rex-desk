import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { processList, startedBy } from './monitor.js';
import { nativeProgram, runNative } from './native.js';
import { personEnvironment, withSettings } from './person-env.js';
import { inside, realPath } from './worktree-cleanup.js';

// The person's own terminals. The shells run in a process of their own (src/terminal-host.js); this side knows whose they are, what
// they are called, what runs in them and the text to draw again. Reached only through the door (src/terminal-door.js), nothing of it
// is kept on disk, and nothing else in the app reads it.
const MOST = 8, KEPT = 1024 * 1024, TYPED = 64 * 1024, TOGETHER_MS = 16, BEHIND_MS = 10_000, STARTS_MS = 20_000, LEAVES_MS = 9000, ENDS_MS = 4500, GONE_MS = 5000, NEVER_MS = 60_000;
// Ctrl+C, Ctrl+D, Ctrl+Z and Ctrl+\: the person may have ended it, whatever number it ends with.
const BREAKS = /[\x03\x04\x1a\x1c]/;
const HOST = fileURLToPath(new URL('./terminal-host.js', import.meta.url));
const refuse = (message, code, status = 400) => Object.assign(new Error(message), { code, status });
const whole = (value, least, most) => { const number = Math.round(Number(value)); return Number.isFinite(number) ? Math.min(Math.max(number, least), most) : least; };

const isFolder = folder => { try { return statSync(folder).isDirectory(); } catch { return false; } };
// Where a terminal can start: the projects on this computer, those of agents that are not in that list, the chat's worktrees, the home
// folder. The page only sends the id of one.
const samePlace = (left, right) => path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
export const foldersOf = (desk, trees = [], projects = desk?.store.config().repositories || []) => [
  ...projects.map(({ id, name, path: folder }) => ({ id: `project:${id}`, name, path: folder })),
  ...(desk?.store.list('specialist') || []).filter((agent, at, all) => agent.projectPath && !projects.some(item => item.path && samePlace(item.path, agent.projectPath)) && all.findIndex(other => other.projectPath && samePlace(other.projectPath, agent.projectPath)) === at)
    .map(agent => ({ id: `agent:${agent.id}`, name: agent.projectSlug || path.basename(agent.projectPath), path: agent.projectPath })),
  ...trees.map(id => desk?.store.get('worktree', String(id))).filter(item => item && item.state !== 'gone').map(item => ({ id: `tree:${item.id}`, name: item.project || path.basename(item.path), branch: item.branch || '', path: item.path })),
  { id: 'home', name: '', path: os.homedir() },
].filter(item => item.path && isFolder(item.path));

// The shells of this computer, the usual one first.
export function shellsHere({ platform = process.platform, env = process.env, exists = existsSync, login = () => os.userInfo().shell } = {}) {
  if (platform !== 'win32') {
    let own = ''; try { own = login() || ''; } catch { /* no entry for this user */ }
    const file = [own, env.SHELL, platform === 'darwin' ? '/bin/zsh' : '/bin/bash', '/bin/sh'].find(item => item && path.posix.isAbsolute(item) && exists(item));
    return [{ id: 'login', name: path.posix.basename(file), file, args: ['-l'] }];
  }
  const at = path.win32, windows = env.SystemRoot || env.windir || 'C:\\Windows', programs = env.ProgramFiles || 'C:\\Program Files', local = env.LOCALAPPDATA || '';
  return [
    { id: 'pwsh', name: 'PowerShell 7', file: at.join(programs, 'PowerShell', '7', 'pwsh.exe'), args: ['-NoLogo'] },
    { id: 'powershell', name: 'PowerShell', file: at.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoLogo'] },
    { id: 'cmd', name: 'Command Prompt', file: at.join(windows, 'System32', 'cmd.exe'), args: [] },
    ...[at.join(programs, 'Git'), local && at.join(local, 'Programs', 'Git')].filter(Boolean).map(folder => ({ id: 'git-bash', name: 'Git Bash', file: at.join(folder, 'bin', 'bash.exe'), args: ['--login', '-i'] })),
  ].filter((shell, index, all) => exists(shell.file) && all.findIndex(other => other.id === shell.id && exists(other.file)) === index);
}

// What the person's programs get. On Windows read anew, so a tool installed since Rex Desk started is found.
export async function settingsHere({ platform = process.platform, env = process.env, program = nativeProgram(env, platform), read = runNative } = {}) {
  const own = { ...personEnvironment(env), COLORTERM: 'truecolor', TERM_PROGRAM: 'RexDesk' };
  if (platform === 'win32') {
    const fresh = program ? await read(program, ['--rex-environment']).catch(() => null) : null;
    return fresh ? withSettings(own, Object.fromEntries(fresh.toString('utf8').split('\0').map(item => /^([^=]+)=(.*)$/s.exec(item)).filter(Boolean).map(([, key, value]) => [key, value]))) : own;
  }
  // An app opened from the Dock has no language set, and Khmer or Korean text would come out as question marks.
  return own.LC_ALL || own.LC_CTYPE || own.LANG ? own : { ...own, LANG: platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8' };
}

// The programs of these terminals: number, parent, name and the line each was started with.
export async function programsBelow(pids, { platform = process.platform, program = nativeProgram(process.env, platform), read = runNative, all = processList } = {}) {
  if (platform !== 'win32' || !program) return all();
  const text = (await read(program, ['--rex-under', ...pids.map(String)])).toString('utf8');
  return text.split('\n').slice(1).filter(Boolean).map(line => { const [pid, ppid, name, ...rest] = line.split('\t'); return { pid: Number(pid), ppid: Number(ppid), name, cmd: rest.join(' ') }; });
}

// '' when only the shell waits, else in the words the questions use: "Your Notes App preview", "tests" or "command".
const SHOWN = /(?:^|\s)(?:dev|start|serve|preview|watch)(?::[\w-]+)?(?=[\s"]|$)/i, TESTS = /(?:^|\s)(?:--)?test(?::[\w-]+)?(?=[\s"]|$)|\b(?:jest|vitest|pytest|mocha)\b/i;
const OF_THE_SHELL = /^(?:conhost|openconsole|gitstatusd.*)(?:\.exe)?$/i;
export function runningIn(list, root) {
  const nameOf = item => path.basename(String(item?.name || '')).replace(/^-/, '').replace(/\.exe$/i, '').toLowerCase(), top = list.find(item => item.pid === root), shell = nameOf(top);
  const below = parent => list.filter(item => startedBy(parent, item) && !OF_THE_SHELL.test(path.basename(item.name)));
  let first = top ? below(top) : [];
  // Git Bash is two programs, one in the other.
  while (first.length === 1 && shell && nameOf(first[0]) === shell && !/\s-c\s|\.sh\b/.test(first[0].cmd)) first = below(first[0]);
  if (!first.length) return '';
  const lines = []; for (const next = [...first], seen = new Set(); next.length;) { const item = next.shift(); if (seen.has(item.pid)) continue; seen.add(item.pid); lines.push(item.cmd); next.push(...below(item)); }
  return lines.some(line => TESTS.test(line)) ? 'tests' : lines.some(line => SHOWN.test(line)) ? 'preview' : 'command';
}

// Starts the process that holds the terminals. On Windows through the desktop program, which holds it in a Job.
export function startHost({ onSay, onGone, program = nativeProgram(), start = spawn, node = process.execPath, file = HOST, env = personEnvironment() }) {
  const child = start(program || node, program ? ['--rex-held', node, file] : [file],
    // In the home folder: a program that stands in Rex Desk's own folder is in the way of an update.
    { cwd: os.homedir(), env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'ignore', 'overlapped'] });
  const line = child.stdio[3]; let rest = '', pid = 0, over = false, tell;
  const gone = new Promise(done => { tell = done; });
  const end = why => { if (over) return; over = true; clearTimeout(slow); line.destroy(); onGone(why); tell(); };
  const kill = () => { if (over) return; try { if (pid) process.kill(pid, 'SIGKILL'); else child.kill(); } catch { /* gone already */ } };
  const slow = setTimeout(() => { kill(); end('It did not start in time.'); }, STARTS_MS);
  child.unref(); child.on('error', error => end(error.message)); child.on('exit', code => { if (program ? code : !pid) end(`It could not start (${code}).`); });
  line.setEncoding('utf8');
  line.on('data', part => {
    const lines = (rest + part).split('\n'); rest = lines.pop();
    for (const text of lines) { const what = JSON.parse(text); if (what.ready) { pid = what.pid; clearTimeout(slow); } else onSay(what); }
  });
  for (const name of ['end', 'close', 'error']) line.on(name, () => end('It stopped.'));
  return { gone, kill, get pid() { return pid; }, say: what => { if (!over) line.write(`${JSON.stringify(what)}\n`); } };
}

export class Terminals {
  // folders: the server's own list, with these worktrees in it. jobs: what a card or the sign-in of an AI starts, by its id.
  constructor({ folders, jobs = {}, shells = shellsHere, settings = settingsHere, programs = programsBelow, host = startHost, log = text => console.error(text), lookAfter = 400, lookAgain = 2000, echoFor = 1000, goneAfter = GONE_MS, neverAfter = NEVER_MS, behindFor = BEHIND_MS }) {
    Object.assign(this, { folders, jobs, shells, settings, programs, makeHost: host, log, lookAfter, lookAgain, echoFor, goneAfter, neverAfter, behindFor, all: new Map(), starting: new Map(), ending: new Map(), turn: 0, host: null, page: null, leaving: new Set(), timer: null, looking: null, twice: false, alone: null, held: () => true });
  }
  attach(door) {
    const on = (name, run, changes = true) => door.on(name, (input, call) => run.call(this, input, call), { changes });
    on('look', this.look, false); on('folders', this.where, false); on('size', this.size, false);
    on('open', this.open); on('type', this.type);
    on('card', ({ id, ...size }) => this.job(`card ${id}`, settings => this.jobs.card(String(id || ''), settings), size));
    on('ai', ({ provider, profile, act, ...size }) => this.job(`ai ${act === 'out' ? 'out' : 'in'} ${provider} ${profile || ''}`, settings => this.jobs.ai({ provider, profile, act }, settings), size)); on('stop', this.stop); on('close', this.close);
    door.onShut(() => void this.leave());
    this.held = () => door.held; door.onApp(held => this.watch(held ? 0 : this.goneAfter));
  }
  shown(item) { const { id, folder, shell, running, state, code, trouble, about } = item; return { id, folder: folder.id, name: folder.name, branch: folder.branch || '', path: folder.path, shell: shell.name, running, state, code, trouble, ...(about ? { about } : {}) }; }
  list() { return [...this.all.values()].map(item => this.shown(item)); }
  one(id) { const item = this.all.get(String(id || '')); if (!item) throw refuse('This terminal is closed.', 'terminal_closed', 404); return item; }
  // The process that holds them: Monitor leaves out what runs below it.
  get pid() { return this.host?.pid || 0; }
  get running() { return [...this.all.values()].filter(item => item.running).length; }

  where({ trees }) { return { folders: this.folders(Array.isArray(trees) ? trees.slice(0, 50) : []), shells: this.shells().map(({ id, name }) => ({ id, name })) }; }

  // One window draws the terminals. The kept text first, then a mark: until the page has drawn that far it sends nothing, because
  // questions of old programs in it would be answered a second time, into the shell.
  look(input, { stream }) {
    this.page?.end();
    const out = stream(), page = this.page = { write: what => out.write(`${JSON.stringify(what)}\n`), end: () => { clearTimeout(page.late); out.end(); if (this.page === page) { this.page = null; this.flow(true); } }, late: null, waits: new Map() };
    out.on('drain', () => { if (!page.late) return; clearTimeout(page.late); page.late = null; if (this.page === page) this.flow(true); });
    out.on('close', () => { if (this.page === page) page.end(); });
    page.write({ terminals: this.list() });
    for (const item of this.all.values()) page.write({ id: item.id, text: item.text.join(''), old: true });
    page.write({ drawn: true });
  }
  flow(go) { for (const id of this.all.keys()) this.host?.say({ do: 'flow', id, go }); }
  tell(what) { this.send(); this.page?.write(what); }
  told() { this.tell({ terminals: this.list() }); }
  send() {
    clearTimeout(this.timer); this.timer = null; const page = this.page; if (!page) return;
    for (const [id, parts] of page.waits) {
      if (page.write({ id, text: parts.join('') }) !== false || page.late) continue;
      // The page does not keep up: the programs wait for it. A page that never comes back is let go, and they go on.
      this.flow(false); page.late = setTimeout(() => page.end(), this.behindFor); page.late.unref?.();
    }
    page.waits.clear();
  }

  // Eight, with those whose program is still being looked for. One that ended gives its place to the next of the same key.
  room(key) {
    const open = [...this.all.values()], coming = [...this.starting.keys()].filter(other => other !== key && !open.some(item => item.key === other && item.state === 'open'));
    if (open.filter(item => !key || item.key !== key).length + coming.length >= MOST) throw refuse('8 terminals are open. Close one first.', 'terminals_full', 409);
  }
  // In the list at once, before its program has started.
  add(own) {
    this.room(own.key);
    const item = { id: randomUUID(), folder: null, shell: { name: '' }, state: 'open', running: '', code: null, trouble: '', text: [], size: 0, pid: 0, startedAt: Date.now(), typedAt: Date.now(), ...own };
    this.all.set(item.id, item); this.told(); if (!this.alone && !this.held()) this.watch(this.neverAfter);
    return item;
  }
  begin(item, { file, args, env, cols, rows }) {
    this.host ||= this.starts();
    this.host.say({ do: 'open', id: item.id, file, args, cwd: item.folder.path, env, cols: whole(cols, 20, 500), rows: whole(rows, 5, 300) });
    return { id: item.id };
  }
  async open({ folder, shell, cols, rows }) {
    const wanted = String(folder || ''), place = this.folders(wanted.startsWith('tree:') ? [wanted.slice(5)] : []).find(item => item.id === wanted), choice = shell ? this.shells().find(item => item.id === shell) : this.shells()[0];
    if (!place) throw refuse('This folder is not there any more.', 'folder_gone');
    if (!choice) throw refuse('This program is not there any more.', 'shell_gone');
    const item = this.add({ folder: place, shell: choice }), env = await this.settings();
    // Signed out, or closed again, while the settings were read.
    if (this.all.get(item.id) !== item) throw refuse('This terminal is closed.', 'terminal_closed', 404);
    return this.begin(item, { file: choice.file, args: choice.args, env, cols, rows });
  }
  // One program for one purpose: the command of a card, or the sign-in of an AI. No shell stays behind it. Pressed twice, or in two
  // windows, there is still one; pressed again after it ended, the new one takes its place.
  job(key, make, size) {
    const open = [...this.all.values()].find(item => item.key === key && item.state === 'open'); if (open) return { id: open.id };
    if (this.starting.has(key)) return this.starting.get(key);
    const { turn } = this, going = (async () => {
      // First: getting an AI's sign-in ready can already sign its account out.
      this.room(key);
      const { file, args, env, cwd, about, waits = () => true, ended } = await make(await this.settings());
      // Signed out, or the question was answered, while the program was looked for.
      if (turn !== this.turn) throw refuse('This terminal is closed.', 'terminal_closed', 404);
      if (!waits()) throw refuse('This is no longer waiting.', 'not_waiting', 409);
      for (const item of this.all.values()) if (item.key === key) this.drop(item);
      return this.begin(this.add({ key, about, ended, running: 'command', folder: { id: '', name: '', path: cwd } }), { file, args, env, ...size });
    })().finally(() => { if (this.starting.get(key) === going) this.starting.delete(key); });
    this.starting.set(key, going); return going;
  }
  starts() {
    const host = this.makeHost({ onSay: what => { if (this.host === host) this.heard(what); }, onGone: why => { if (this.host === host) this.lost(why); } });
    return host;
  }
  heard({ id, text, pid, ended, code, failed, trouble }) {
    if (trouble) this.log(`Terminal: ${trouble}`);
    if (ended) this.ending.get(id)?.();
    const item = this.all.get(id); if (!item) return;
    if (pid) item.pid = pid;
    if (text) this.keep(item, text);
    if (!ended) return;
    if (item.about) {
      // Only the number it ended with counts, never what stood on the screen, and many programs end with 0 after Ctrl+C.
      const good = !failed && code === 0 && !item.broken; let told = false;
      try { told = item.ended?.(good) === true; } catch (error) { this.log(`Terminal: ${error.message}`); }
      Object.assign(item, { state: 'ended', running: '', code, trouble: failed || '', about: { ...item.about, end: good ? told ? 'told' : 'good' : 'bad' } }); this.told(); return;
    }
    // Left by its own "exit": the tab goes. One that never got going stays and says why.
    if (failed || (code && Date.now() - item.startedAt < 3000)) { Object.assign(item, { state: 'ended', running: '', code, trouble: failed || '' }); this.told(); }
    else this.drop(item);
  }
  keep(item, text) {
    item.text.push(text); item.size += text.length;
    if (item.size > KEPT && item.text.length > 1) {
      while (item.size > KEPT && item.text.length > 1) item.size -= item.text.shift().length;
      // From the start of a line: never from the middle of a colour. A line can come in many pieces.
      const at = item.text.findIndex(part => part.includes('\n'));
      if (at >= 0) { const from = item.text[at].indexOf('\n') + 1; item.text.splice(0, at); item.text[0] = item.text[0].slice(from); item.size = item.text.reduce((sum, part) => sum + part.length, 0); }
    }
    // Printed long after the last key, so no echo of it: a program may have started.
    if (!item.about && (item.running || Date.now() - item.typedAt > this.echoFor)) this.soon(item.running ? this.lookAfter : this.lookAgain);
    if (!this.page) return;
    const parts = this.page.waits.get(item.id); if (parts) parts.push(text); else this.page.waits.set(item.id, [text]);
    this.timer ||= setTimeout(() => this.send(), TOGETHER_MS);
  }
  drop(item) { this.all.delete(item.id); this.page?.waits.delete(item.id); this.told(); }
  // Without the desktop app there is no window to see them in or to end them from. It quit or crashed: they end.
  watch(after) { clearTimeout(this.alone); this.alone = after ? setTimeout(() => void this.leave(), after) : null; this.alone?.unref?.(); }
  // The holding process is gone, and every program in it.
  lost(why) {
    this.host = null; this.log(`Terminal: ${why}`);
    if (!this.all.size) return;
    this.all.clear(); this.tell({ terminals: [], stopped: true });
  }

  type({ id, text }) {
    const item = this.one(id), typed = String(text ?? '');
    if (typed.length > TYPED) throw refuse('That is too much text at once.', 'terminal_text');
    if (item.state !== 'open') throw refuse('This terminal is closed.', 'terminal_closed', 404);
    this.host?.say({ do: 'type', id: item.id, text: typed }); item.typedAt = Date.now();
    if (item.about) { if (BREAKS.test(typed)) item.broken = true; return; }
    // Enter starts something, Ctrl+C ends it.
    if (/[\r\n\x03]/.test(typed)) { this.twice = true; this.soon(this.lookAfter); }
  }
  size({ id, cols, rows }) { this.host?.say({ do: 'size', id: this.one(id).id, cols: whole(cols, 20, 500), rows: whole(rows, 5, 300) }); }
  stop({ id }) { const item = this.one(id); item.broken = true; this.host?.say({ do: 'type', id: item.id, text: '\x03' }); this.soon(this.lookAfter); }

  // Looks what runs after something was typed, once more because the first look can fall between two programs, and then only while
  // something does: a terminal that waits costs nothing.
  soon(after) { if (this.looking) return; this.looking = setTimeout(() => { this.looking = null; void this.check().catch(error => this.log(`Terminal: ${error.message}`)); }, after); this.looking.unref?.(); }
  async check() {
    const twice = this.twice, items = [...this.all.values()].filter(item => item.pid && item.state === 'open' && !item.about); this.twice = false; if (!items.length) return;
    const list = await this.programs(items.map(item => item.pid)); let changed = false;
    for (const item of items) { const running = runningIn(list, item.pid); if (running !== item.running && this.all.get(item.id) === item) { item.running = running; changed = true; } }
    if (changed) this.told();
    if (twice || items.some(item => item.running)) this.soon(this.lookAgain);
  }

  // sure: the person was asked. Without it, a terminal in which something runs stays, and the page asks.
  async close({ id, sure = false }) {
    const items = id === undefined ? [...this.all.values()] : [this.one(id)];
    // When it cannot be looked up, what was known last counts: a tab must always close.
    if (!sure) { await this.check().catch(error => this.log(`Terminal: ${error.message}`)); if (items.some(item => item.running && this.all.get(item.id) === item)) return { asks: true }; }
    for (const item of items) { if (item.state === 'open') this.host?.say({ do: 'end', id: item.id, idle: !item.running }); this.all.delete(item.id); this.page?.waits.delete(item.id); }
    this.told(); return {};
  }
  // A work folder is about to be removed, and on Windows an open terminal holds it. Those that only wait are closed; false when
  // something runs in one, so the folder stays.
  async leaves(folder) {
    const here = () => [...this.all.values()].filter(item => realPath(item.folder.path) === realPath(folder) || inside(folder, item.folder.path));
    if (!here().length) return true;
    if (!await this.check().then(() => true, () => false)) return false;
    const items = here(); if (items.some(item => item.running)) return false;
    const ends = items.filter(item => item.state === 'open').map(item => new Promise(done => { this.ending.set(item.id, done); setTimeout(done, ENDS_MS).unref?.(); }).then(() => this.ending.delete(item.id)));
    for (const item of items) await this.close({ id: item.id, sure: true });
    await Promise.all(ends); return true;
  }

  // Signed out, another desk, or Rex Desk ends: nothing is left to see or to type into from this moment. Done when the programs are gone.
  leave() {
    const host = this.host, idle = [...this.all.values()].filter(item => !item.running).map(item => item.id);
    this.turn += 1; this.starting.clear(); this.host = null; this.all.clear(); clearTimeout(this.timer); clearTimeout(this.looking); clearTimeout(this.alone); this.timer = this.looking = this.alone = null;
    this.page?.end();
    if (host) {
      host.say({ do: 'leave', idle });
      const late = setTimeout(() => host.kill(), LEAVES_MS), gone = host.gone.then(() => { clearTimeout(late); this.leaving.delete(gone); });
      this.leaving.add(gone);
    }
    return Promise.all(this.leaving);
  }
}
