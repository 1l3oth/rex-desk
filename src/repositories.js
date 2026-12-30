import path from 'node:path';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { detectElectron } from './electron-runtime.js';
import { detectProject } from './project-detect.js';
import { nativeProgram } from './native.js';
import { ghCommand } from './processes.js';

const exec = promisify(execFile);
const options = { windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024,
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' } };
const run = async (command, args, cwd) => (await exec(command === 'gh' ? ghCommand() : command, args, { ...options, cwd })).stdout.trim();
function safeRemote(value) {
  try { const url = new URL(value); url.username = ''; url.password = ''; url.search = ''; url.hash = ''; return url.href; }
  catch { return value.replace(/\/\/[^/@]+@/, '//'); }
}

export async function inspectRepository(directory, { execute = run } = {}) {
  if (!path.isAbsolute(directory || '')) throw new Error('Choose the full path of a project folder on this computer.');
  const git = args => execute('git', ['-C', directory, ...args], directory);
  let root;
  try { root = await git(['rev-parse', '--show-toplevel']); }
  catch (error) {
    let folder = false; try { folder = statSync(directory).isDirectory(); } catch { /* missing */ }
    if (!folder) throw new Error('That folder was not found on this computer. Check the path and try again.');
    if (!/not a git repository/i.test(`${error?.stderr || ''} ${error?.message || ''}`)) throw error;
    const found = detectProject(directory);
    return { path: path.resolve(directory), name: path.basename(path.resolve(directory)) || directory, git: false, currentBranch: '', remote: '', remoteUrl: '', branches: [], preferredBranch: '',
      gitAuthor: { name: '', email: '' }, github: { accounts: [], repository: null }, warnings: [], flow: null, electron: detectElectron(directory),
      suggested: { setupCommand: found.setupCommand, testCommand: found.testCommand, devCommand: found.devCommand, from: found.from } };
  }
  const optional = async args => { try { return await git(args); } catch { return ''; } };
  const [currentBranch, names, refs, authorName, authorEmail] = await Promise.all([
    optional(['branch', '--show-current']), optional(['remote']),
    optional(['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']),
    optional(['config', 'user.name']), optional(['config', 'user.email']),
  ]);
  const remotes = names.split('\n').filter(Boolean), remote = remotes.includes('origin') ? 'origin' : remotes[0];
  const remoteUrl = remote ? await optional(['remote', 'get-url', remote]) : '';
  const branches = new Map();
  const add = (name, kind) => {
    if (!name || name === 'HEAD') return;
    const branch = branches.get(name) || { name, local: false, remote: false };
    branch[kind] = true; branches.set(name, branch);
  };
  for (const ref of refs.split('\n')) {
    if (ref.startsWith('refs/heads/')) add(ref.slice(11), 'local');
    if (remote && ref.startsWith(`refs/remotes/${remote}/`)) add(ref.slice(`refs/remotes/${remote}/`.length), 'remote');
  }
  const warnings = [];
  const github = { accounts: [], repository: null };
  await Promise.all([
    (async () => {
      if (!remote) return;
      try {
        const heads = await git(['ls-remote', '--heads', remote]);
        for (const line of heads.split('\n')) add(line.split('\trefs/heads/')[1], 'remote');
      } catch { warnings.push('Remote branches could not refresh. Showing locally known branches. Check your Git credentials or connection.'); }
    })(),
    (async () => {
      try {
        const auth = JSON.parse(await execute('gh', ['auth', 'status', '--active', '--json', 'hosts'], root));
        github.accounts = Object.entries(auth.hosts || {}).flatMap(([host, accounts]) => accounts
          .filter(account => account.active).map(account => ({ host, login: account.login, state: account.state })));
        if (!github.accounts.some(account => account.state === 'success')) warnings.push('GitHub CLI has no active signed-in account. Run gh auth login, then inspect again.');
      } catch { warnings.push('GitHub CLI sign-in unavailable. Install gh or run gh auth login, then inspect again.'); }
      if (!remoteUrl || !github.accounts.length) return;
      try {
        const repo = JSON.parse(await execute('gh', ['repo', 'view', '--json', 'nameWithOwner,url,defaultBranchRef'], root));
        github.repository = { name: repo.nameWithOwner, url: safeRemote(repo.url), defaultBranch: repo.defaultBranchRef?.name || '' };
      } catch { warnings.push('GitHub repository details unavailable. Git branches remain usable.'); }
    })(),
  ]);
  const list = [...branches.values()].sort((a, b) => a.name.localeCompare(b.name));
  const preferredBranch = branches.has('develop') ? 'develop' : list.find(branch => /(^|\/)develop$/.test(branch.name))?.name || currentBranch || github.repository?.defaultBranch || list[0]?.name || '';
  const found = detectProject(root);
  return { path: path.resolve(root), git: true, name: github.repository?.name || path.basename(root), currentBranch,
    remote: remote || '', remoteUrl: safeRemote(remoteUrl), branches: list, preferredBranch,
    gitAuthor: { name: authorName, email: authorEmail }, github, warnings,
    flow: found.flowRuntime ? { available: true, ...found.flowRuntime } : null, electron: detectElectron(root),
    suggested: { setupCommand: found.setupCommand, testCommand: found.testCommand, devCommand: found.devCommand, from: found.from } };
}
// Only for a source checkout on Windows: the app opens the folder window itself.
const FOLDER_WINDOW = `[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$owner.Opacity = 0
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$owner.Location = New-Object System.Drawing.Point(($area.X + [int]($area.Width / 2)), ($area.Y + [int]($area.Height / 2)))
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Show(); $owner.Activate(); $owner.BringToFront()
$picker = New-Object System.Windows.Forms.FolderBrowserDialog
$picker.Description = $env:REX_FOLDER_TITLE
$picker.ShowNewFolderButton = $false
try { if ($picker.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Write($picker.SelectedPath) } }
finally { $picker.Dispose(); $owner.Dispose() }`;
function folderWindow(title, platform) {
  const program = nativeProgram(process.env, platform);
  if (program) return [program, ['--rex-folder', title]];
  if (platform === 'win32') return ['powershell.exe', ['-NoProfile', '-STA', '-Command', FOLDER_WINDOW]];
  if (platform === 'darwin') return ['osascript', ['-e', 'on run argv', '-e', 'POSIX path of (choose folder with prompt (item 1 of argv))', '-e', 'end run', title]];
  return ['zenity', ['--file-selection', '--directory', `--title=${title}`]];
}
// The dialog can end up behind the browser window: a second click cancels the waiting one and opens a new one.
let pending = null;
export async function pickRepositoryFolder() {
  if (process.platform !== 'win32') throw new Error('Paste the full path of the project folder on this computer.');
  try { return await pickFolder('Choose the source code Git repository for Rex Desk'); }
  catch (error) { throw new Error(`${error.message} Paste the absolute repository path instead.`); }
}
/** Opens the folder window of this computer and gives the path the person chose, or '' when they closed it. */
export async function pickFolder(title, { platform = process.platform, start = exec } = {}) {
  if (pending) { pending.cancelled = true; try { pending.child.kill(); } catch {} pending = null; }
  const [command, args] = folderWindow(String(title), platform);
  const running = start(command, args, { windowsHide: true, timeout: 300000, env: { ...process.env, REX_FOLDER_TITLE: String(title) } });
  const state = { child: running.child, cancelled: false };
  pending = state;
  try {
    const { stdout } = await running;
    return { path: stdout.trim() };
  } catch (error) {
    // A Mac answers a closed window with error -128, zenity with exit code 1 and no words.
    if (state.cancelled || (platform === 'darwin' && /-128/.test(error.stderr || '')) || (platform === 'linux' && error.code === 1)) return { path: '' };
    throw new Error(`The folder picker could not open: ${String(error.stderr || error.message).trim().split('\n').at(-1)}.`);
  } finally { if (pending === state) pending = null; }
}

export async function cloneRepository(spec, parent) {
  const name = String(spec || '').trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(name)) throw new Error('Enter a GitHub project as owner/name, or the full path of a folder on this computer.');
  const target = path.join(parent, name.split('/')[1]);
  if (existsSync(target)) {
    if (!existsSync(path.join(target, '.git'))) throw new Error(`${target} already exists and is not a Git checkout.`);
    return { path: target, existed: true };
  }
  try { await exec(ghCommand(), ['repo', 'clone', name, target], { ...options, timeout: 1800000 }); }
  catch (error) { throw new Error(`GitHub could not clone ${name}: ${String(error.stderr || error.message).trim().split('\n').at(-1)} Check that the active gh account can read it (gh auth switch).`); }
  return { path: target, existed: false };
}

const skipped = new Set(['node_modules', 'worktrees', '.local', '.git', '$RECYCLE.BIN', 'System Volume Information']);
function checkoutDetails(directory) {
  try {
    const head = readFileSync(path.join(directory, '.git', 'HEAD'), 'utf8').trim();
    const branch = head.startsWith('ref: refs/heads/') ? head.slice(16) : head.slice(0, 8);
    let remote = '';
    try {
      const config = readFileSync(path.join(directory, '.git', 'config'), 'utf8');
      const section = config.split(/\[/).find(part => /^remote "origin"/.test(part)) || config.split(/\[/).find(part => /^remote /.test(part)) || '';
      remote = safeRemote((/^\s*url\s*=\s*(.+)$/m.exec(section)?.[1] || '').trim());
    } catch {}
    return { name: path.basename(directory), path: directory, branch, remote };
  } catch { return null; }
}
// Touches the files discoverRepositories reads without holding the server: on a cold hard disk its sync reads kept the port silent for 9 s right after a start.
export async function readAheadRepositories(roots) {
  for (const root of new Set(roots.filter(Boolean).map(item => path.resolve(item)))) {
    for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || skipped.has(entry.name) || entry.name.startsWith('.')) continue;
      const git = path.join(root, entry.name, '.git');
      if (!(await stat(git).catch(() => null))?.isDirectory()) continue;
      await Promise.all(['HEAD', 'config'].map(name => readFile(path.join(git, name)).catch(() => null)));
    }
  }
}
export function discoverRepositories(roots, configured = []) {
  const taken = new Set(configured.map(item => path.resolve(item).toLowerCase()));
  const found = new Map();
  for (const root of new Set(roots.filter(Boolean).map(item => path.resolve(item)))) {
    let entries;
    try { entries = readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory() || skipped.has(entry.name) || entry.name.startsWith('.')) continue;
      const directory = path.join(root, entry.name);
      if (taken.has(directory.toLowerCase()) || found.has(directory.toLowerCase())) continue;
      if (!statSafe(path.join(directory, '.git'))?.isDirectory()) continue;
      const details = checkoutDetails(directory);
      if (details) found.set(directory.toLowerCase(), details);
    }
  }
  return [...found.values()].sort((left, right) => left.name.localeCompare(right.name));
}
const statSafe = target => { try { return statSync(target); } catch { return null; } };
