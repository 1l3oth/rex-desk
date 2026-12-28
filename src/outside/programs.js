// Connects the Claude Code and the Codex of this computer to an address of ours with the programs' own commands, so the person
// only presses Allow in the browser. Nothing here is logged or thrown on: the address opens our door like a key.
import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cliFound } from '../agents.js';
import { resolveCommand, stopTree } from '../processes.js';

const APPS = { 'claude-code': 'claude', codex: 'codex' };
const AGENT_ONLY = /^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT.*|ANTHROPIC_.*|REX_.*|AI_AGENT|AGENT|CI|NODE_TEST_CONTEXT)$/i;

// What only our agents get stays out. A Rex Desk started from inside an agent also has that agent's settings folders: not those.
export function personEnvironment(env) {
  const agent = env.REX_AI_PROVIDER || env.REX_AGENT_TOKEN;
  return Object.fromEntries(Object.entries(env).filter(([key]) => !AGENT_ONLY.test(key) && !(agent && /^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/i.test(key))));
}

// On Windows a bare name starts only a .exe, so a .cmd shim on the path does not count.
function findProgram(name, platform) {
  const found = resolveCommand(name);
  return cliFound(platform === 'win32' && !path.isAbsolute(found.command) ? { ...found, command: `${found.command}.exe` } : found) ? found : null;
}

const psQuote = value => `'${String(value).replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
const shQuote = value => `'${String(value).replace(/'/g, `'\\''`)}'`;
// Start-Process joins its arguments with spaces, so each one is quoted here the way Windows programs read them.
const winArg = value => (/^[\w\-.:\\/=]+$/.test(value) ? value : `"${String(value).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`);

// Claude Code signs in only in a real terminal, also when it opens the browser itself: it gets one that nobody sees.
export function inTerminal(platform, command, args) {
  if (platform === 'win32') {
    // Not -Wait: that also waits for a browser the program opened. The handle is read so the exit code is kept.
    const script = ["$ErrorActionPreference = 'Stop'", "$ProgressPreference = 'SilentlyContinue'",
      `try { $p = Start-Process -FilePath ${psQuote(command)} -ArgumentList ${psQuote(args.map(winArg).join(' '))} -WindowStyle Hidden -PassThru; $null = $p.Handle; $p.WaitForExit(); exit $p.ExitCode } catch { exit 127 }`].join('\n');
    return [path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]];
  }
  if (platform === 'darwin') return ['/usr/bin/script', ['-q', '/dev/null', command, ...args]];
  return ['script', ['-q', '-e', '-c', [command, ...args].map(shQuote).join(' '), '/dev/null']];
}

function freeName(others) {
  const taken = new Set(others.map(entry => entry.name.toLowerCase()));
  for (let count = 1; ; count++) { const name = count === 1 ? 'rexdesk' : `rexdesk-${count}`; if (!taken.has(name)) return name; }
}

export class Programs {
  constructor({ spawn = nodeSpawn, env = process.env, home = os.homedir(), now = Date.now, platform = process.platform, find = findProgram,
    stopProcessTree = stopTree, root = 'https://mcp.rexdesk.dev', limit = 10 * 60000, commandLimit = 60000 } = {}) {
    Object.assign(this, { spawn, home, now, platform, find, stopProcessTree, root, limit, commandLimit, env: personEnvironment(env) });
    // Set by the desk: is this one of its own connections? Another account or another Rex Desk has entries of its own.
    this.own = () => false;
    this.found = new Map(); this.jobs = new Map(); this.turns = new Map(); this.closed = false;
  }

  has(app) { return Boolean(this.program(app)); }

  program(app) {
    if (!Object.hasOwn(APPS, app)) return null;
    const seen = this.found.get(app);
    if (seen && this.now() - seen.at < 60000) return seen.program;
    let program = null; try { program = this.find(APPS[app], this.platform) || null; } catch { /* not here */ }
    this.found.set(app, { at: this.now(), program });
    return program;
  }

  checked(address) {
    return typeof address === 'string' && address.startsWith(`${this.root}/`) && /^cn_[0-9a-f]{24}$/.test(address.slice(this.root.length + 1));
  }

  ours(url) { return typeof url === 'string' && url.startsWith(`${this.root}/`) && this.own(url.slice(this.root.length + 1).replace(/\/$/, '')); }

  lines(app, address) {
    if (!Object.hasOwn(APPS, app) || !this.checked(address)) return ['', ''];
    let entries = []; try { entries = app === 'codex' ? this.codexOnDisk() : this.claudeEntries(); } catch { /* unreadable: the plain name */ }
    const name = freeName(entries.filter(entry => !this.ours(entry.url)));
    return app === 'codex' ? [`codex mcp add ${name} --url ${address}`, `codex mcp login ${name}`]
      : [`claude mcp add --transport http --scope user ${name} ${address}`, `claude mcp login ${name}`];
  }

  state(app) { return this.jobs.get(app)?.state || ''; }

  // Nobody needs to wait for it: state() tells how it goes. It never rejects.
  start(app, address) {
    if (this.closed || !Object.hasOwn(APPS, app)) return Promise.resolve();
    const before = this.jobs.get(app)?.done;
    this.stop(app);
    const job = { state: 'busy', address };
    this.jobs.set(app, job);
    if (!this.checked(address)) { job.state = 'failed'; return Promise.resolve(); }
    job.timer = setTimeout(() => { job.late = true; job.end?.(); }, this.limit);
    job.timer.unref?.();
    job.done = Promise.resolve(before).then(() => this.turn(app, () => this.putIn(app, address, job)))
      .then(signIn => Boolean(signIn) && signIn()).catch(() => false).then(well => {
        clearTimeout(job.timer);
        if (!job.over) job.state = well ? '' : 'failed';
      });
    return job.done;
  }

  stop(app) {
    const job = this.jobs.get(app);
    if (!job) return;
    job.over = true; job.state = '';
    clearTimeout(job.timer);
    job.end?.();
  }

  remove(app, address) {
    if (!Object.hasOwn(APPS, app) || !this.checked(address)) return Promise.resolve(false);
    // A sign-in for this address ends first and is waited for. One for another address is left alone.
    const job = this.jobs.get(app), same = job?.address === address;
    if (same) this.stop(app);
    return Promise.resolve(same ? job.done : null).then(() => this.turn(app, async () => {
      const program = this.program(app);
      if (!program) return false;
      await this.takeOut(app, program, (await this.entries(app, program)).filter(entry => entry.url === address));
      return true;
    })).catch(() => false);
  }

  close() {
    this.closed = true;
    for (const app of this.jobs.keys()) this.stop(app);
  }

  // One change to a program's settings at a time, so two never write the same file. Waiting for the person holds nothing up.
  turn(app, work) {
    const next = (this.turns.get(app) || Promise.resolve()).then(work);
    this.turns.set(app, next.catch(() => {}));
    return next;
  }

  // Takes our old entry out, puts the new one in and gives back the sign-in, which then waits for the person.
  async putIn(app, address, job) {
    const program = this.program(app), over = () => job.over || job.late;
    if (!program || over()) return null;
    const entries = await this.entries(app, program);
    await this.takeOut(app, program, entries.filter(entry => this.ours(entry.url)));
    const name = freeName(entries.filter(entry => !this.ours(entry.url)));
    const mcp = [...program.args, 'mcp'], cwd = this.home;
    const login = async (command, args, input) => !over() && (await this.run(command, args, { cwd, job, input })).code === 0;
    if (over()) return null;
    if (app === 'claude-code') {
      const added = await this.run(program.command, [...mcp, 'add', '--transport', 'http', '--scope', 'user', name, address], { cwd });
      // Linux's `script` ends when its input does, so there it stays open.
      return added.code === 0 ? () => login(...inTerminal(this.platform, program.command, [...mcp, 'login', name]), this.platform === 'linux') : null;
    }
    // Codex signs in as it adds. Only when it did not see that our address asks for a sign-in is one more needed.
    return async () => {
      if (!await login(program.command, [...mcp, 'add', name, '--url', address])) return false;
      const mine = (await this.entries(app, program)).find(entry => entry.name === name && entry.url === address);
      if (!mine) return false;
      if (mine.auth !== 'not_logged_in' && mine.auth !== 'unsupported') return !over();
      return login(program.command, [...mcp, 'login', name]);
    };
  }

  async takeOut(app, program, entries) {
    for (const entry of entries) {
      // A Claude Code entry for one folder only is taken out from inside that folder.
      const cwd = entry.folder || this.home;
      if (!existsSync(cwd)) continue;
      // Codex keeps the saved key when an entry is removed, and can sign out only while the entry is there. Claude Code drops it.
      if (app === 'codex') await this.run(program.command, [...program.args, 'mcp', 'logout', entry.name], { cwd });
      const scope = app === 'claude-code' ? ['--scope', entry.folder ? 'local' : 'user'] : [];
      const removed = await this.run(program.command, [...program.args, 'mcp', 'remove', ...scope, entry.name], { cwd });
      if (removed.code !== 0) throw new Error('The old entry could not be taken out.');
    }
  }

  // What the program has set up now. When that cannot be read, nothing is changed: Codex writes over a name that is taken.
  async entries(app, program) {
    if (app === 'claude-code') return this.claudeEntries();
    const listed = await this.run(program.command, [...program.args, 'mcp', 'list', '--json'], { cwd: this.home, read: true });
    if (listed.code !== 0) throw new Error('The list could not be read.');
    return JSON.parse(listed.out).map(item => ({ name: String(item.name), url: item.transport?.url, auth: item.auth_status }));
  }

  // Claude Code has no command that lists without also connecting to every server, so its settings file is read.
  claudeEntries() {
    const own = this.env.CLAUDE_CONFIG_DIR;
    const older = path.join(own || path.join(this.home, '.claude'), '.config.json');
    const file = existsSync(older) ? older : path.join(own || this.home, '.claude.json');
    if (!existsSync(file)) return [];
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const listed = (servers, folder) => Object.entries(servers || {}).map(([name, server]) => ({ name, url: server?.url, folder }));
    return [...listed(data.mcpServers), ...Object.entries(data.projects || {}).flatMap(([folder, project]) => listed(project?.mcpServers, folder))];
  }

  // Only for the lines to paste, which are wanted at once: the names and addresses in Codex's settings file.
  codexOnDisk() {
    const file = path.join(this.env.CODEX_HOME || path.join(this.home, '.codex'), 'config.toml');
    if (!existsSync(file)) return [];
    const entries = [];
    let entry = null;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const table = /^\s*\[\s*mcp_servers\s*\.\s*["']?([^"'\]]+?)["']?\s*\]/.exec(line);
      if (table) entries.push(entry = { name: table[1] });
      else if (/^\s*\[/.test(line)) entry = null;
      else if (entry) entry.url ||= /^\s*url\s*=\s*["']([^"']*)["']/.exec(line)?.[1];
    }
    return entries;
  }

  // Starts one program and ends only that one, with what it started. With a job it waits as long as the job does.
  run(command, args, { cwd, job, read = false, input = false }) {
    return new Promise(resolve => {
      let out = '', child, timer, grace, over = false;
      const done = code => { if (over) return; over = true; clearTimeout(timer); clearTimeout(grace); if (job) job.end = null; resolve({ code, out }); };
      // The number of a program that already ended may belong to another one by now, so it is not touched.
      const end = () => {
        if (over || grace) return;
        if (child.exitCode === null && child.signalCode === null) { try { this.stopProcessTree(child); } catch { /* gone */ } }
        grace = setTimeout(done, 5000, -1);
        grace.unref?.();
      };
      try {
        child = this.spawn(command, args, { cwd, env: this.env, windowsHide: true, detached: this.platform !== 'win32',
          stdio: [input ? 'pipe' : 'ignore', read ? 'pipe' : 'ignore', 'ignore'] });
      } catch { resolve({ code: -1, out }); return; }
      child.on('error', () => done(-1));
      // A browser the program opened can keep its pipes open, so only what is read waits for them.
      child.on(read ? 'close' : 'exit', code => done(code ?? -1));
      child.stdout?.on('data', chunk => { out += chunk; });
      child.stdin?.on('error', () => {});
      if (job) job.end = end;
      else { timer = setTimeout(end, this.commandLimit); timer.unref?.(); }
    });
  }
}
