import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { createHash } from 'node:crypto';

const exec = promisify(execFile);
// A Dock-launched Mac app gets only the system PATH, so add ~/.local/bin (even before it exists), Homebrew and /usr/local/bin.
export function userBinPath(current = '', home = os.homedir(), exists = existsSync) {
  const parts = String(current).split(':').filter(Boolean);
  const wanted = [path.posix.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', path.posix.join(home, '.npm-global', 'bin'), path.posix.join(home, '.bun', 'bin')]
    .filter((folder, index) => index === 0 || exists(folder)).filter(folder => !parts.includes(folder));
  return [...wanted, ...parts].join(':');
}
if (process.platform !== 'win32') process.env.PATH = userBinPath(process.env.PATH);
const newFolder = args => args[0] === 'worktree' && args[1] === 'add';
// Filling a new folder with a whole project takes many minutes on a busy hard disk, and a push first runs the project's own
// checks (its pre-push hook); every other command is short.
export const gitLimit = args => (newFolder(args) ? 30 : args[0] === 'push' ? 20 : 2) * 60000;
export async function git(cwd, args, { env, limit = gitLimit(args) } = {}) {
  try {
    const { stdout } = await exec('git', ['-C', cwd, ...args], { windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: limit, ...(env ? { env: { ...process.env, ...env } } : {}) });
    return stdout.trim();
  } catch (error) {
    // The person reads this one in the chat: git's list of progress lines says nothing to them.
    if (newFolder(args)) error.message = error.killed ? 'Making its work folder took too long, because the disk is very busy. Try again in a while.' : `Its work folder could not be made: ${/^(?:fatal|error): (.+)$/m.exec(error.stderr || '')?.[1] || 'git stopped without saying why.'}`;
    throw error;
  }
}
// One argument the way Windows programs read it from a line of text.
export const winArg = value => (/^[\w\-.:\\/=]+$/.test(value) ? value : `"${String(value).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`);
export function slug(value, maximum = 48) {
  return String(value).normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, maximum).toLowerCase() || 'issue';
}
// Full path, so the Agent SDK does not fall back to its own Claude Code copy ("Native CLI binary for darwin-arm64 not found").
export function unixCommand(name, { pathValue = process.env.PATH, home = os.homedir(), exists = existsSync } = {}) {
  const folders = [...String(pathValue || '').split(':'), path.posix.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin',
    path.posix.join(home, '.npm-global', 'bin'), path.posix.join(home, '.claude', 'local'), path.posix.join(home, '.bun', 'bin')].filter(Boolean);
  return [...new Set(folders)].map(folder => `${folder.replace(/\/+$/, '')}/${name}`).find(file => exists(file)) || '';
}
// A Rex Desk started before gh was installed keeps its old PATH, so also look in gh's own install folders.
export function windowsGh({ env = process.env, exists = existsSync } = {}) {
  const home = env.USERPROFILE || os.homedir(), local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const folders = [...String(env.PATH || '').split(';'), path.join(env.ProgramFiles || 'C:\\Program Files', 'GitHub CLI'),
    path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'GitHub CLI'), path.join(local, 'Programs', 'GitHub CLI'),
    path.join(home, 'scoop', 'shims'), path.join(env.ChocolateyInstall || 'C:\\ProgramData\\chocolatey', 'bin')].filter(Boolean);
  return folders.map(folder => path.join(folder, 'gh.exe')).find(file => exists(file)) || '';
}
export const ghCommand = () => resolveCommand('gh').command;
export function resolveCommand(name) {
  const override = process.env[`REX_${name.toUpperCase()}_PATH`];
  if (override) return { command: override, args: [] };
  if (process.platform !== 'win32') return { command: unixCommand(name) || name, args: [] };
  if (name === 'gh') return { command: windowsGh() || name, args: [] };
  // npm's .cmd shim cannot be spawned without a shell: look up the real binary in each global npm folder; first holder wins.
  const folders = [...new Set([path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData/Roaming'), 'npm'), path.dirname(process.execPath),
    ...String(process.env.PATH || '').split(path.delimiter).filter(Boolean)].map(folder => path.resolve(folder).toLowerCase()))];
  if (name === 'codex') {
    // Codex's own installer puts it in %LOCALAPPDATA%\Programs\OpenAI\Codex\bin (a Rex Desk started before that has an older PATH).
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const native = [...folders, path.join(local, 'Programs', 'OpenAI', 'Codex', 'bin')].map(folder => path.join(folder, 'codex.exe')).find(target => existsSync(target));
    if (native) return { command: native, args: [] };
    const entry = folders.map(folder => path.join(folder, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')).find(target => existsSync(target));
    if (entry) return { command: process.execPath, args: [entry] };
  }
  const packages = { claude: '@anthropic-ai/claude-code/bin/claude.exe' };
  const found = packages[name] && folders.map(folder => path.join(folder, 'node_modules', packages[name])).find(target => existsSync(target));
  if (found) return { command: found, args: [] };
  const native = name === 'claude' && [path.join(os.homedir(), '.local', 'bin'), ...folders].map(folder => path.join(folder, 'claude.exe')).find(target => existsSync(target));
  if (native) return { command: native, args: [] };
  return { command: name, args: [] };
}
export async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}
export function stopTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => child.kill());
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
  }
}
export function shellCommand(command, { cwd, env = {}, onData = () => {}, timeout = 600000, signal } = {}) {
  const shell = process.platform === 'win32' ? 'powershell.exe' : '/bin/sh';
  const args = process.platform === 'win32' ? ['-NoProfile', '-NonInteractive', '-Command', command] : ['-c', command];
  const child = spawn(shell, args, { cwd, env: { ...process.env, ...env }, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let timedOut = false;
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  const receive = chunk => { output = (output + chunk).slice(-2000000); onData(chunk); };
  child.stdout.on('data', receive); child.stderr.on('data', receive);
  const timer = timeout ? setTimeout(() => { timedOut = true; stopTree(child); }, timeout) : undefined;
  const abort = () => stopTree(child);
  signal?.addEventListener('abort', abort, { once: true });
  const done = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => resolve({ exitCode: code ?? -1, output, timedOut, aborted: Boolean(signal?.aborted) }));
  }).finally(() => { clearTimeout(timer); signal?.removeEventListener('abort', abort); });
  return { child, done };
}
export async function fingerprint(directory) {
  const [head, diff, names] = await Promise.all([git(directory, ['rev-parse', 'HEAD']), git(directory, ['diff', '--binary', 'HEAD']), git(directory, ['ls-files', '-z', '--others', '--exclude-standard'])]);
  const hash = createHash('sha256').update(head).update(diff);
  for (const name of names.split('\0').filter(Boolean).sort()) {
    if (name.startsWith('.rex-desk/')) continue;
    const file = path.resolve(directory, name);
    if (existsSync(file)) { hash.update(name); hash.update(readFileSync(file)); }
  }
  return hash.digest('hex');
}
export async function createWorktree(repository, root, branch, { name = '' } = {}) {
  await git(repository.path, ['rev-parse', '--show-toplevel']);
  await git(repository.path, ['check-ref-format', '--branch', branch]);
  let base = repository.baseBranch;
  try { await git(repository.path, ['rev-parse', '--verify', `${base}^{commit}`]); }
  catch {
    base = `origin/${repository.baseBranch}`;
    await git(repository.path, ['rev-parse', '--verify', `${base}^{commit}`]);
  }
  let directory = path.resolve(root, slug(String(name || branch), 120));
  for (let count = 2; name && existsSync(directory); count++) directory = path.resolve(root, `${slug(String(name), 100)}-${count}`);
  if (!directory.startsWith(path.resolve(root) + path.sep)) throw new Error('Worktree path must stay inside the configured worktree directory.');
  await git(repository.path, ['worktree', 'add', '-b', branch, directory, base]);
  return { directory, base, commit: await git(directory, ['rev-parse', 'HEAD']) };
}
