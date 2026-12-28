import { AI_PROVIDERS, aiProvider, providerTitle, profileKey } from './codex.js';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { resolveCommand, stopTree } from './processes.js';
import { agyCommand, antigravityMcpInstalled, antigravityModels, parseAgyModels } from './antigravity.js';
import { checkOpenRouterKey, openrouterEnvironment, openrouterHome } from './openrouter.js';

// Antigravity has no status command (listing models works only when signed in); its sign-in is `agy acp --login`.
export const cli = provider => provider === 'gemini' ? { command: agyCommand(), args: [] } : resolveCommand(provider);
const statusArgs = { claude: ['auth', 'status', '--json'], codex: ['login', 'status'], gemini: ['models'] };
const loginArgs = { claude: ['auth', 'login'], codex: ['login'], gemini: ['acp', '--login'] };
// Antigravity has no sign-out command (type /logout in the agy prompt), so Rex Desk opens agy in a window and says so.
const logoutArgs = { claude: ['auth', 'logout'], codex: ['logout'] };
const CODEX_WINDOWS_INSTALL = "$rexArch = if (($env:PROCESSOR_ARCHITEW6432, $env:PROCESSOR_ARCHITECTURE) -contains 'ARM64') { 'Arm64' } else { 'X64' }; "
  + "iex ([string](irm https://chatgpt.com/codex/install.ps1)).Replace('[System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture', \"'$rexArch'\")";
const installCommands = {
  // Installers use only what Windows and macOS already have. The Codex script reads OSArchitecture, missing on PowerShell 5.1,
  // so that read is replaced by the architecture from the environment.
  win32: { claude: 'irm https://claude.ai/install.ps1 | iex', codex: CODEX_WINDOWS_INSTALL, gemini: 'irm https://antigravity.google/cli/install.ps1 | iex' },
  other: { claude: 'curl -fsSL https://claude.ai/install.sh | bash', codex: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', gemini: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' }
};
export function codexStatus({ code = 0, stdout = '', stderr = '' } = {}) {
  const text = `${stdout}
${stderr}`, out = /not logged in/i.test(text);
  const chatgpt = !out && /Logged in using ChatGPT/i.test(text), apiKey = !out && /API key configured|Logged in using an API key/i.test(text);
  return { loggedIn: code === 0 && (chatgpt || apiKey), method: chatgpt ? 'ChatGPT' : apiKey ? 'API key' : '', account: '', plan: '' };
}
const bareName = { claude: 'claude', codex: 'codex', gemini: 'agy' };
export const cliFound = ({ command, args = [] }, exists = existsSync) => {
  const script = args.find(arg => /\.(c|m)?js$/i.test(String(arg)));
  if (script && !exists(script)) return false;
  if (path.isAbsolute(command)) return exists(command);
  try { execFileSync(process.platform === 'win32' ? 'where' : 'which', [command], { windowsHide: true, stdio: 'ignore', timeout: 10000 }); return true; } catch { return false; }
};
// The person's own terminal for a sign-in: without the markers of an AI agent, which make CLIs refuse to ask questions.
const terminalEnvironment = (env, keep) => Object.fromEntries(Object.entries(env).filter(([key]) => key === keep || !/^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT.*|ANTHROPIC_.*|REX_.*|AI_AGENT|AGENT|CI|NODE_TEST_CONTEXT)$/i.test(key)));
const psQuote = value => `'${String(value).replace(/'/g, "''")}'`;
const shQuote = value => `'${String(value).replace(/'/g, `'\\''`)}'`;
const signedInLine = 'When the browser says you are signed in, close this window and go back to Rex Desk.';
const notFoundLine = name => `${name} sign-in failed: ${name} was not found. Press Set up or Sign in in Rex Desk again to install it.`;
const exitLine = name => `${name} sign-in failed. Read the message above, then press Sign in again in Rex Desk.`;
const runFile = ({ command, args = [] }) => args.find(arg => /\.(c|m)?js$/i.test(String(arg))) || command;

export function signInWindowScript({ name, found, install, executable, bare, args }) {
  const call = found ? `& ${[executable.command, ...executable.args, ...args].map(psQuote).join(' ')}` : `& ${psQuote(bare)} ${args.map(psQuote).join(' ')}`;
  const file = found && runFile(executable), checked = file && path.isAbsolute(file);
  const run = checked
    ? `if (Test-Path -LiteralPath ${psQuote(file)}) { ${call}; $rexCode = $LASTEXITCODE } else { $rexCode = 127 }`
    : `try { ${call}; $rexCode = $LASTEXITCODE } catch { $rexCode = 127 }`;
  return [
    "$Host.UI.RawUI.WindowTitle = 'Rex Desk sign-in'",
    `Write-Host ${psQuote(`Rex Desk: signing in to ${name}. Your browser opens next.`)}`, "Write-Host ''",
    ...(found ? [] : [`Write-Host ${psQuote(`${name} is not on this computer yet. Installing it first...`)}`, install,
      "$env:Path = [Environment]::GetEnvironmentVariable('Path','User') + ';' + [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + $env:Path",
      "$env:Path = (Join-Path $HOME '.local\\bin') + ';' + (Join-Path $env:LOCALAPPDATA 'Programs\\OpenAI\\Codex\\bin') + ';' + (Join-Path $env:LOCALAPPDATA 'agy\\bin') + ';' + (Join-Path $env:APPDATA 'npm') + ';' + $env:Path"]),
    run, "Write-Host ''",
    `if ($rexCode -eq 0) { Write-Host ${psQuote(signedInLine)} }`,
    `elseif ($rexCode -eq 127) { Write-Host ${psQuote(notFoundLine(name))}; Write-Host 'Or run its official installer in PowerShell:'; Write-Host ${psQuote(install)} }`,
    `else { Write-Host ${psQuote(exitLine(name))} }`
  ].join('\n');
}
export function signInShellLine({ name, found, install, executable, bare, args }) {
  const call = (found ? [executable.command, ...executable.args, ...args] : [bare, ...args]).map(shQuote).join(' ');
  const file = found && runFile(executable);
  const run = file && file.startsWith('/') ? `if [ -e ${shQuote(file)} ]; then ${call}; rc=$?; else rc=127; fi` : `${call}; rc=$?`;
  return `echo ${shQuote(`Rex Desk: signing in to ${name}.`)}; ${found ? '' : `${install}; export PATH="$HOME/.local/bin:$PATH"; `}${run}; echo; `
    + `if [ $rc -eq 0 ]; then echo ${shQuote(signedInLine)}; elif [ $rc -eq 127 ]; then echo ${shQuote(notFoundLine(name))}; echo 'Or run its official installer:'; echo ${shQuote(install)}; else echo ${shQuote(exitLine(name))}; fi`;
}

const home = os.homedir();
const appData = process.env.APPDATA || path.join(home, 'AppData/Roaming');
export const canonical = value => path.resolve(value).replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
const directory = value => { try { return statSync(value).isDirectory(); } catch { return false; } };
const tilde = value => canonical(value).startsWith(canonical(home) + '/') ? `~${path.resolve(value).slice(path.resolve(home).length).replaceAll('\\', '/')}` : path.resolve(value);

export function inheritedProfile(provider, env = process.env) {
  return env[profileKey(aiProvider(provider))] || '';
}
export function profileEnvironment(provider, profile, env = process.env) {
  const result = { ...env, REX_AI_PROVIDER: aiProvider(provider) }, key = profileKey(aiProvider(provider));
  const selected = profile === undefined ? inheritedProfile(provider, env) : profile;
  if (selected) result[key] = path.resolve(selected); else delete result[key];
  // Rex Desk's own port: a server an agent starts would try to listen on it.
  delete result.PORT;
  // Antigravity keeps each Google sign-in apart only with its data folder moved; otherwise the token sits in the shared credential store.
  if (aiProvider(provider) === 'gemini') {
    if (selected) { result.ANTIGRAVITY_GEMINI_DIR = path.join(path.resolve(selected), '.gemini'); result.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'; }
    else { delete result.ANTIGRAVITY_GEMINI_DIR; delete result.AGY_CLI_FORCE_FILE_TOKEN_STORAGE; }
  }
  return result;
}
function profileLabel(provider, profile) {
  if (!profile) return `Default (~/.${aiProvider(provider)})`;
  const orca = canonical(profile).match(/\/orca\/claude-profiles\/([^/]+)\/home$/);
  return orca ? `Orca profile ${orca[1].slice(0, 8)}` : tilde(profile);
}
export function discoverProfiles(provider, { configured = '', env = process.env, roots = { home, appData } } = {}) {
  const found = new Map();
  const add = (value, origin) => {
    const key = value ? canonical(value) : '';
    if (value && !directory(value)) return;
    if (!found.has(key)) found.set(key, { profile: value ? path.resolve(value) : '', label: profileLabel(provider, value), origin });
  };
  const name = `.${aiProvider(provider)}`;
  add('', 'default');
  if (inheritedProfile(provider, env)) add(inheritedProfile(provider, env), 'launch');
  try {
    for (const entry of readdirSync(roots.home, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith(`${name}-`)) add(path.join(roots.home, entry.name), 'home');
    }
  } catch {}
  try {
    const config = path.join(roots.home, '.config');
    for (const entry of readdirSync(config, { withFileTypes: true })) if (entry.isDirectory() && entry.name.startsWith(provider) && !/shared-history|\.lock$|\s$/i.test(entry.name)) add(path.join(config, entry.name), 'config');
  } catch {}
  const orca = path.join(roots.appData, 'orca', `${provider}-profiles`);
  try { for (const entry of readdirSync(orca, { withFileTypes: true })) if (entry.isDirectory()) add(path.join(orca, entry.name, 'home'), 'orca'); } catch {}
  if (configured) add(configured, 'saved');
  return [...found.values()];
}

const written = file => { try { return statSync(file, { bigint: true }); } catch { return null; } };
// A copy keeps the time of its first file, some drives only to two seconds.
const sameFile = (left, right) => (left.ino && left.ino === right.ino && left.dev === right.dev) || (left.size === right.size && Math.abs(Number(left.mtimeMs - right.mtimeMs)) < 2100);
// The newer file takes the older one's place; the older one stays beside it, for it may hold steps the newer one lacks.
// One file under two names: a talk of a gigabyte needs no wait and no space, and both accounts go on in the same one. A copy only where that is not possible, like on another drive.
function bring(from, to, link) {
  const source = written(from), there = written(to), fresh = `${to}.new`, aside = to.replace(/(\.[^.\\/]+)?$/, '.older$1');
  if (!source || (there && (sameFile(source, there) || there.mtimeNs > source.mtimeNs))) return false;
  mkdirSync(path.dirname(to), { recursive: true });
  try {
    rmSync(fresh, { force: true });
    try { link(from, fresh); } catch { copyFileSync(from, fresh); utimesSync(fresh, new Date(Number(source.atimeMs)), new Date(Number(source.mtimeMs))); }
    if (there) renameSync(to, aside);
    renameSync(fresh, to);
  } catch (error) {
    rmSync(fresh, { force: true });
    if (there && !written(to)) renameSync(aside, to);
    throw error;
  }
  return true;
}
function bringAll(from, to, link) {
  let files = []; try { files = readdirSync(from, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()); } catch { return; }
  for (const { parentPath, name } of files) try { bring(path.join(parentPath, name), path.join(to, path.relative(from, parentPath), name), link); } catch { /* the talk itself is there */ }
}

// On a move to another account the conversation comes along (never a sign-in), or it fails with "No conversation found".
// An account that had this conversation before still holds it as it was then: the one written last counts, or the agent forgets everything since.
export function carrySession(sessionId, cwd, profile, { roots = { home, appData }, profiles, link = linkSync } = {}) {
  if (!sessionId || !cwd) return false;
  const projects = value => path.join(value || path.join(roots.home, '.claude'), 'projects');
  const folder = path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'), talk = value => path.join(projects(value), folder, sessionId), target = talk(profile);
  const all = profiles || discoverProfiles('claude', { roots });
  const newest = talks => talks.map(item => ({ item, at: written(`${item}.jsonl`)?.mtimeNs })).filter(({ at }) => at !== undefined).sort((left, right) => Number(right.at - left.at))[0]?.item;
  // A moved data folder changes the chat's working folder, so the conversation sits under the old folder's name.
  const elsewhere = item => { try { return readdirSync(projects(item.profile), { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name !== folder).map(entry => path.join(projects(item.profile), entry.name, sessionId)); } catch { return []; } };
  const source = newest(all.map(item => talk(item.profile))) || (written(`${target}.jsonl`) ? '' : newest(all.flatMap(elsewhere)));
  const came = Boolean(source) && bring(`${source}.jsonl`, `${target}.jsonl`, link);
  // The helpers of a chat write files of their own beside it. A new one moves the time of their folder.
  const helpers = value => written(path.join(value, 'subagents'))?.mtimeNs ?? 0n, mine = helpers(target);
  for (const from of new Set([...came ? [source] : [], ...all.map(item => talk(item.profile)).filter(value => helpers(value) > mine)])) bringAll(from, target, link);
  return came;
}

export function conversationHere(sessionId, { roots = { home, appData }, profiles } = {}) {
  if (!sessionId) return false;
  for (const item of profiles || discoverProfiles('claude', { roots })) {
    const projects = path.join(item.profile || path.join(roots.home, '.claude'), 'projects');
    let folders = []; try { folders = readdirSync(projects, { withFileTypes: true }); } catch { continue; }
    if (folders.some(folder => folder.isDirectory() && existsSync(path.join(projects, folder.name, `${sessionId}.jsonl`)))) return true;
  }
  return false;
}

// Each Codex account keeps its own threads ("no rollout found"). Only a missing folder counts as missing; other read errors give null,
// so a good chat is never swapped for a summary. Nothing is copied: the rollout alone would leave Codex's databases without it.
export function codexThreadHere(threadId, codexHome = '', { roots = { home }, readdir = readdirSync } = {}) {
  if (!threadId) return false;
  const sessions = path.join(codexHome || path.join(roots.home, '.codex'), 'sessions'), tail = `-${String(threadId).toLowerCase()}.jsonl`;
  let unsure = false;
  const names = folder => { try { return readdir(folder, { withFileTypes: true }); } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) unsure = true; return []; } };
  for (const year of names(sessions)) if (year.isDirectory()) for (const month of names(path.join(sessions, year.name))) if (month.isDirectory())
    for (const day of names(path.join(sessions, year.name, month.name))) if (day.isDirectory())
      if (names(path.join(sessions, year.name, month.name, day.name)).some(file => file.isFile() && file.name.toLowerCase().endsWith(tail))) return true;
  return unsure ? null : false;
}

function capture(command, args, env, timeout) {
  return new Promise(resolve => {
    execFile(command, args, { env, windowsHide: true, timeout, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), error }));
  });
}
function statusJson(output) { const start = output.indexOf('{'); if (start < 0) return null; try { const data = JSON.parse(output.slice(start)); return data && typeof data === 'object' ? data : null; } catch { return null; } }
export function parseClaudeStatus(output) {
  const start = output.indexOf('{');
  if (start < 0) return null;
  try {
    const data = JSON.parse(output.slice(start));
    return { loggedIn: Boolean(data.loggedIn), method: String(data.authMethod || ''), account: String(data.email || ''),
      organization: String(data.orgName || ''), plan: String(data.subscriptionType || '') };
  } catch { return null; }
}

const CODE_ASKED = /paste (the |your )?(authori[sz]ation |sign-?in )?code|enter (the |your )?(authori[sz]ation |verification |sign-?in )?code|code here/i;
const CODE_REFUSED = /invalid|expired|incorrect|not valid|wrong code|failed|error/i;
const CODE_FAILED = 'The code may be wrong or too old. Start again to get a new code.';
// Claude Code 2.1.330 turns a bad paste down and keeps waiting: the field comes back.
const CODE_PARTIAL = /doesn't look like the full code|not from this sign-in/i, CODE_WRONG_KIND = /that's a web address, not the code|looks like a verification code|that address only works in a browser on this machine/i;
const CODE_AGAIN = 'That was only part of the code. Copy the whole code the browser page shows, including the # in the middle, and paste it again.';
const CODE_NOT_IT = 'That is not the sign-in code. Copy the whole code the last browser page shows and paste it here.';
const CODE_QUIET_MS = 20000;
const LOCAL_ADDRESS = /^(https?:\/\/)?(localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)([:/?#]|$)/i;
const CODE_QUIET = 'Nothing came back yet. If the browser page still shows a code, paste the whole code again.';
const SIGN_IN_HOSTS = { codex: ['openai.com', 'chatgpt.com'], claude: ['anthropic.com', 'claude.ai', 'claude.com'], gemini: ['google.com'] };

const NO_FILE_MS = 30 * 60000;
const accountKey = status => status?.loggedIn && status.account ? `${String(status.account).toLowerCase()}|${status.organization || ''}` : '';
export class AgentProfiles {
  constructor(store, { run = capture, ttl = 120000, spawnHidden = spawn, stopProcessTree = stopTree, checkKey = checkOpenRouterKey, openWindow = null, roots = { home }, found = cliFound } = {}) { this.openWindow = openWindow; this.roots = roots; this.found = found; this.store = store; this.run = run; this.spawnHidden = spawnHidden; this.stopTree = child => { try { stopProcessTree(child); } catch {} }; this.checkKey = checkKey; this.ttl = ttl; this.cache = new Map(); this.pending = new Map(); this.standIn = new Map(); }
  openrouterKey() { const saved = this.store.get?.('secret', 'openrouter'); try { return saved ? this.store.decrypt(saved) : process.env.OPENROUTER_API_KEY || ''; } catch { return ''; } }
  withKey(provider, env) { return provider === 'openrouter' ? openrouterEnvironment(env, this.openrouterKey(), this.store.directory ? openrouterHome(this.store.directory) : '') : env; }
  here(profile) { return profile && directory(profile) ? profile : ''; }
  selected(provider) {
    const saved = this.store.config().agentProfiles?.[provider];
    const chosen = saved === undefined || saved === null ? inheritedProfile(provider) : saved;
    return chosen && !directory(chosen) ? inheritedProfile(provider) : chosen;
  }
  use(provider, profile) { const chosen = this.here(profile) || this.selected(provider); return this.standIn.get(`${provider}:${canonical(chosen || '')}`) ?? chosen; }
  environment(provider, env = process.env) { return this.withKey(provider, profileEnvironment(provider, this.use(provider), env)); }
  environmentFor(provider, profile, env = process.env) { return this.withKey(provider, profileEnvironment(provider, this.use(provider, profile), env)); }
  environmentOn(provider, account, env = process.env) { return this.withKey(provider, profileEnvironment(provider, account || '', env)); }
  // A sign-in that has run out: the program still says "signed in", so it is remembered here until somebody signs in there again.
  // A new sign-in is seen by the time and size of its file; nobody reads what is in it. On a Mac it stands in the keychain, not in a file: there the account is tried again after a while.
  endKey(provider, profile) { return `${provider}:${canonical(profile || path.join(this.roots.home, `.${aiProvider(provider)}`))}`; }
  signOf(provider, profile) { if (provider !== 'claude') return ''; const file = written(path.join(profile || path.join(this.roots.home, '.claude'), '.credentials.json')); return file ? `${file.mtimeNs}:${file.size}` : ''; }
  endedMarks() { return this.store.get?.('accounts', 'ended')?.of || {}; }
  signInEnded(provider, profile) { return Boolean(this.endedMarks()[this.endKey(provider, profile)]); }
  markEnded(provider, profile) { this.store.put('accounts', 'ended', { id: 'ended', of: { ...this.endedMarks(), [this.endKey(provider, profile)]: { provider, profile: profile || '', at: Date.now(), sign: this.signOf(provider, profile) } } }); }
  clearEnded(provider, profile) { const { [this.endKey(provider, profile)]: gone, ...of } = this.endedMarks(); if (gone) this.store.put('accounts', 'ended', { id: 'ended', of }); }
  async stillEnded(provider, profile) {
    const mark = this.endedMarks()[this.endKey(provider, profile)]; if (!mark) return false;
    const sign = this.signOf(provider, profile);
    if (sign ? sign === mark.sign : mark.sign || Date.now() - mark.at < NO_FILE_MS) return true;
    if (!(await this.status(provider, profile, { refresh: true }).catch(() => null))?.loggedIn) return true;
    this.clearEnded(provider, profile); return false;
  }
  switchingOff() { return Boolean(this.store.get?.('accounts', 'auto')?.off); }
  standFor(provider, profile, other) { this.standIn.set(`${provider}:${canonical(this.here(profile) || this.selected(provider) || '')}`, other); }
  // What decides whether a chat that waits for a sign-in can go on.
  signInSigns(provider) {
    const limited = Object.entries(this.store.get('accounts', 'limited')?.until || {}).filter(([, until]) => until > Date.now()).map(([folder]) => folder);
    return JSON.stringify([this.profiles(provider, { configured: this.selected(provider) }).map(item => [item.profile, this.signOf(provider, item.profile)]), Object.keys(this.endedMarks()), limited, this.selected(provider), this.switchingOff()]);
  }
  async alternative(provider, current) {
    if (provider === 'openrouter') return null;
    const record = this.store.get('accounts', 'limited') || {}, limited = record.until || {}, key = value => canonical(value || '');
    const now = await this.status(provider, current).catch(() => null);
    // The same account signed in in another folder has the same limit, but a sign-in of its own.
    const blocked = new Set(this.signInEnded(provider, current) ? [] : [accountKey(now) || (!now || (!now.loggedIn && now.error) ? this.lastAccount(provider, current) : '')]);
    for (const [folder, until] of Object.entries(limited)) if (until > Date.now()) blocked.add(record.accounts?.[`${provider}:${folder}`] || '');
    blocked.delete('');
    for (const item of this.profiles(provider, { configured: current })) {
      if (key(item.profile) === key(current) || (limited[key(item.profile)] || 0) > Date.now() || await this.stillEnded(provider, item.profile)) continue;
      const status = await this.status(provider, item.profile, { refresh: true }).catch(() => null);
      if (status?.loggedIn && blocked.has(accountKey(status))) continue;
      if (status?.loggedIn) return { profile: item.profile, label: status.label, account: status.account, plan: status.plan };
    }
    return null;
  }
  lastAccount(provider, profile) { return this.store.get('accounts', 'known')?.of?.[`${provider}:${canonical(profile || '')}`] || ''; }
  rememberAccount(provider, profile, account) {
    if (!account || this.lastAccount(provider, profile) === account) return;
    const record = this.store.get('accounts', 'known') || { id: 'known', of: {} };
    this.store.put('accounts', 'known', { ...record, of: { ...record.of, [`${provider}:${canonical(profile || '')}`]: account } });
  }
  markLimited(profile, until = 0, provider = 'claude') {
    const record = this.store.get('accounts', 'limited') || { id: 'limited', until: {} }, key = canonical(profile || ''), account = this.lastAccount(provider, profile);
    this.store.put('accounts', 'limited', { ...record, until: { ...record.until, [key]: until > Date.now() ? until : Date.now() + 5 * 3600000 },
      guessed: { ...record.guessed, [key]: !(until > Date.now()) }, accounts: { ...record.accounts, [`${provider}:${key}`]: account } });
  }
  clearLimited(profile) {
    const record = this.store.get('accounts', 'limited'), key = canonical(profile || ''); if (!record?.until?.[key]) return;
    const { [key]: _gone, ...rest } = record.until; this.store.put('accounts', 'limited', { ...record, until: rest });
  }
  async status(provider, profile = this.selected(provider), { refresh = false } = {}) {
    const key = `${provider}:${profile ? canonical(profile) : ''}`, cached = this.cache.get(key);
    if (!refresh && cached && Date.now() - cached.checkedAtMs < this.ttl) return cached;
    if (this.pending.has(key)) return this.pending.get(key);
    const check = (async () => {
      if (provider === 'openrouter') {
        const key = this.openrouterKey(), result = key ? await this.checkKey(key) : { ok: false, error: '' };
        const status = { provider, profile: '', label: 'OpenRouter key', checkedAt: new Date().toISOString(), checkedAtMs: Date.now(), installed: true, hasKey: Boolean(key), loggedIn: Boolean(result.ok),
          method: 'API key', account: result.label || '', organization: '', plan: result.ok ? (result.freeTier ? 'Free tier' : 'Pay as you go') : '', credit: result.credit || null, error: key && !result.ok ? result.error : '' };
        this.cache.set(`${provider}:`, status); return status;
      }
      const executable = cli(provider), env = profileEnvironment(provider, profile);
      let result, parsed;
      if (provider === 'gemini' && profile) {
        try {
          const models = await antigravityModels({ env, cwd: profile });
          parsed = { loggedIn: models.length > 0, method: 'Google', account: '', plan: '' };
        } catch (error) { result = { stderr: String(error?.message || error) }; }
      } else {
        result = await this.run(executable.command, [...executable.args, ...statusArgs[provider]], env, 30000);
        parsed = provider === 'gemini' ? { loggedIn: result.code === 0 && parseAgyModels(result.stdout).length > 0, method: 'Google', account: '', plan: '' } : provider === 'codex' ? codexStatus(result) : parseClaudeStatus(result.stdout);
      }
      const status = { provider, profile, label: profileLabel(provider, profile), checkedAt: new Date().toISOString(), checkedAtMs: Date.now(),
        installed: result ? result.error?.code !== 'ENOENT' : this.found(executable), loggedIn: Boolean(parsed?.loggedIn), method: parsed?.method || '', account: parsed?.account || '',
        organization: parsed?.organization || '', plan: parsed?.plan || '',
        error: parsed ? '' : result?.error?.code === 'ENOENT' ? `${providerTitle(provider)} CLI is not installed.` : (result?.stderr || result?.stdout || 'Sign-in status unavailable.').trim().slice(0, 300) };
      this.cache.set(key, status); if (status.loggedIn) this.rememberAccount(provider, profile, accountKey(status)); return status;
    })().finally(() => this.pending.delete(key));
    this.pending.set(key, check); return check;
  }
  // A status that is not known yet: the last account seen on the folder, marked as still checking.
  checking(provider, profile) { const account = provider === 'openrouter' ? '' : this.lastAccount(provider, profile); return { provider, profile: provider === 'openrouter' ? '' : profile, label: provider === 'openrouter' ? 'OpenRouter key' : profileLabel(provider, profile), installed: true, loggedIn: Boolean(account), method: '', account, organization: '', plan: '', error: '', checking: true }; }
  // quick: only what is known now, while the checks run behind. A full read waits at most `wait` ms (the phone relay gives up at 30 s).
  async overview({ refresh = false, quick = false, wait = 12000 } = {}) {
    const known = (provider, profile) => this.cache.get(`${provider}:${provider !== 'openrouter' && profile ? canonical(profile) : ''}`) || this.checking(provider, profile);
    const statusOf = (provider, profile) => {
      const check = this.status(provider, profile, { refresh });
      if (quick) { check.catch(() => {}); return known(provider, profile); }
      let timer; const late = new Promise(resolve => { timer = setTimeout(resolve, wait); timer.unref?.(); });
      // Read here, not in the timer: once the desk has closed the read fails, and nothing would catch that in a timer.
      return Promise.race([check, late]).finally(() => clearTimeout(timer)).then(status => status || known(provider, profile));
    };
    const providers = await Promise.all(AI_PROVIDERS.map(async provider => {
      const selected = this.selected(provider), profiles = this.profiles(provider, { configured: selected });
      const statuses = await Promise.all(profiles.map(item => statusOf(provider, item.profile)));
      const accountOf = index => accountKey(statuses[index]);
      const chosen = canonical(selected || ''), standIn = canonical(this.use(provider, selected) || ''), first = new Map();
      const using = item => [chosen, standIn].includes(canonical(item.profile || ''));
      const rank = index => (canonical(profiles[index].profile || '') === chosen ? 0 : using(profiles[index]) ? 1 : 2);
      const lead = new Map();
      profiles.forEach((item, index) => { const key = accountOf(index); if (!key) return; const own = item.origin !== 'orca', current = lead.get(key);
        if (current === undefined || rank(index) < rank(current) || (rank(index) === rank(current) && own && profiles[current].origin === 'orca')) lead.set(key, index); });
      const keep = profiles.map((item, index) => !accountOf(index) || item.origin !== 'orca' || lead.get(accountOf(index)) === index);
      profiles.forEach((item, index) => { const key = accountOf(index); if (key && keep[index] && (!first.has(key) || rank(index) < rank(first.get(key)))) first.set(key, index); });
      const sameAs = index => { const at = first.get(accountOf(index)); return accountOf(index) && keep[index] && at !== index ? { profile: profiles[at].profile, label: profiles[at].label, account: statuses[at].account } : null; };
      const saved = this.store.config().agentProfiles?.[provider] ?? null;
      const savedMissing = Boolean(saved && typeof saved === 'string' && !directory(saved));
      return [provider, { selected, saved, savedMissing, inherited: inheritedProfile(provider), mcp: this.mcpInstalled(provider, selected),
        mcpEverywhere: profiles.every(item => this.mcpInstalled(provider, item.profile)),
        profiles: profiles.map((item, index) => ({ ...item, ...publicStatus(statuses[index]), sameAs: sameAs(index), mcp: this.mcpInstalled(provider, item.profile), removable: this.removable(provider, item.profile) })).filter((item, index) => keep[index]) }];
    }));
    return Object.fromEntries(providers);
  }
  // attempt: a turn is about to start, so without a file that could show a new sign-in it is tried now, not after NO_FILE_MS.
  async ensureSignedIn(provider, requested = this.selected(provider), { attempt = false } = {}) {
    const profile = this.here(requested) || this.selected(provider), key = `${provider}:${canonical(profile || '')}`;
    if (await this.stillEnded(provider, profile)) {
      const now = this.standIn.get(key), limited = this.store.get('accounts', 'limited')?.until || {};
      if (!this.switchingOff()) {
        if (now !== undefined && this.endKey(provider, now) !== this.endKey(provider, profile) && !((limited[canonical(now || '')] || 0) > Date.now()) && !await this.stillEnded(provider, now)) {
          const status = await this.status(provider, now); if (status.loggedIn) return status;
        }
        const other = await this.alternative(provider, profile).catch(() => null);
        if (other) { this.standIn.set(key, other.profile); return this.status(provider, other.profile); }
      }
      this.standIn.delete(key);
      if (attempt && !this.signOf(provider, profile)) {
        const status = await this.status(provider, profile, { refresh: true }).catch(() => null);
        if (status?.loggedIn) { this.clearEnded(provider, profile); return status; }
      }
      throw Object.assign(new Error('The sign-in of this Claude account has ended. Sign in again, then continue.'), { signInEnded: true });
    }
    const status = await this.status(provider, profile);
    if (status.loggedIn) { this.standIn.delete(key); return status; }
    const fresh = await this.status(provider, profile, { refresh: true });
    if (fresh.loggedIn) { this.standIn.delete(key); return fresh; }
    const other = await this.alternative(provider, profile).catch(() => null);
    if (other) { this.standIn.set(key, other.profile); return this.status(provider, other.profile); }
    const name = providerTitle(provider);
    if (provider === 'openrouter') throw new Error(fresh.error || 'Add your OpenRouter key in Setup (AI accounts) first. No agent turn was started.');
    throw new Error(fresh.error && !fresh.installed ? fresh.error
      : `${name} profile ${fresh.label} is not signed in. Open Setup and choose a signed-in ${name} profile, then continue this run. No agent turn was started.`);
  }
  // home: a sign-in of its own in this folder, beside the person's (Codex answering an AI from outside).
  login(provider, profile, { background = false, home = '' } = {}) {
    if (provider === 'openrouter') throw new Error('OpenRouter has no sign-in: add your OpenRouter key instead.');
    const executable = cli(provider), env = { ...profileEnvironment(provider, profile), ...(home ? { [profileKey(provider)]: home } : {}) }, found = cliFound(executable), name = providerTitle(provider);
    const install = (installCommands[process.platform === 'win32' ? 'win32' : 'other'] || {})[provider] || '';
    if (!found && !install) throw new Error(`${name} is not installed on this computer, and Rex Desk cannot install it here. Install it, then press Sign in again.`);
    // Codex keeps the saved account when it is asked to log in again, so a person who changed plan or account must be signed out first.
    if (provider === 'codex' && found) { try { execFileSync(executable.command, [...executable.args, 'logout'], { env, windowsHide: true, timeout: 15000, stdio: 'ignore' }); } catch {} }
    const terminalEnv = terminalEnvironment(env, profileKey(aiProvider(provider))), args = loginArgs[provider];
    if (background) return this.loginHidden({ provider, profile, executable, found, install, name, env: terminalEnv, args });
    let child;
    if (process.platform === 'win32') {
      const script = signInWindowScript({ name, found, install, executable, bare: bareName[provider], args });
      // `start` gives a console its own window, and the encoded script passes through cmd untouched. Works from the home folder:
      // an open window in Rex Desk's own folder blocks an update rename.
      child = spawn('cmd.exe', ['/c', 'start', 'Rex Desk sign-in', 'powershell.exe', '-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: terminalEnv, windowsHide: false, cwd: os.homedir(), detached: true, stdio: 'ignore' });
    } else {
      const key = profileKey(aiProvider(provider)), profileSet = env[key] ? `export ${key}=${shQuote(env[key])}; ` : '';
      const line = profileSet + signInShellLine({ name, found, install, executable, bare: bareName[provider], args });
      child = process.platform === 'darwin'
        ? spawn('osascript', ['-e', `tell application "Terminal" to do script ${JSON.stringify(line)}`, '-e', 'tell application "Terminal" to activate'], { env: terminalEnv, detached: true, stdio: 'ignore' })
        : spawn('x-terminal-emulator', ['-e', 'bash', '-lc', `${line}; exec bash`], { env: terminalEnv, detached: true, stdio: 'ignore' });
    }
    child.on('error', error => { this.loginError = { provider, message: `Rex Desk could not open the sign-in window: ${error.message}`, at: Date.now() }; this.invalidate(provider); });
    child.unref(); this.invalidate(provider);
    return { started: true, installing: !found, profile, label: profileLabel(provider, profile) };
  }
  loginHidden({ provider, profile, executable, found, install, name, env, args }) {
    this.jobs ||= new Map();
    const old = this.jobs.get(provider); if (old?.child && !old.done) { old.done = true; clearTimeout(old.timer); this.stopTree(old.child); }
    const MARK = 'REXDESK-SIGNIN-STARTS';
    let command, commandArgs;
    if (process.platform === 'win32') {
      const run = found ? `& ${[executable.command, ...executable.args, ...args].map(psQuote).join(' ')}` : `& ${psQuote(bareName[provider])} ${args.map(psQuote).join(' ')}`;
      const script = ["$ErrorActionPreference = 'Continue'", "$ProgressPreference = 'SilentlyContinue'",
        ...(found ? [] : [install,
          "$env:Path = [Environment]::GetEnvironmentVariable('Path','User') + ';' + [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + $env:Path",
          "$env:Path = (Join-Path $HOME '.local\\bin') + ';' + (Join-Path $env:LOCALAPPDATA 'Programs\\OpenAI\\Codex\\bin') + ';' + (Join-Path $env:LOCALAPPDATA 'agy\\bin') + ';' + (Join-Path $env:APPDATA 'npm') + ';' + $env:Path",
          `if (-not (Get-Command ${psQuote(bareName[provider])} -ErrorAction SilentlyContinue)) { Write-Output 'REXDESK-INSTALL-FAILED'; exit 3 }`]),
        `Write-Output '${MARK}'`, run, 'exit $LASTEXITCODE'].join('\n');
      [command, commandArgs] = ['powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]];
    } else {
      const quote = value => `'${String(value).replace(/'/g, `'\\''`)}'`;
      const run = found ? [executable.command, ...executable.args, ...args].map(quote).join(' ') : [bareName[provider], ...args].map(quote).join(' ');
      const line = `${found ? '' : `${install} || { echo REXDESK-INSTALL-FAILED; exit 3; }; export PATH="$HOME/.local/bin:$PATH"; `}echo ${MARK}; ${run}`;
      [command, commandArgs] = ['bash', ['-lc', line]];
    }
    const job = { provider, profile, state: found ? 'signing-in' : 'installing', url: '', error: '', at: Date.now(), output: '' };
    this.jobs.set(provider, job);
    const fail = message => { if (job.done) return; job.done = true; job.state = 'failed'; job.error = message; clearTimeout(job.timer); this.invalidate(provider); };
    let child;
    try { child = this.spawnHidden(command, commandArgs, { env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] }); } catch (error) { fail(`Rex Desk could not start the ${name} sign-in: ${error.message}`); return { started: false, background: true, profile, ...this.loginJob(provider) }; }
    job.child = child;
    const read = chunk => {
      job.output = (job.output + String(chunk)).slice(-6000);
      if (job.state === 'installing' && job.output.includes(MARK)) job.state = 'signing-in';
      const after = job.output.split(MARK)[1];
      if (after !== undefined && !job.url) {
        for (const [found] of after.matchAll(/https:\/\/[^\s"'<>]+/g)) {
          const link = found.replace(/[).,]+$/, '');
          let host = ''; try { host = new URL(link).hostname.toLowerCase(); } catch {}
          if ((SIGN_IN_HOSTS[provider] || []).some(known => host === known || host.endsWith(`.${known}`))) { job.url = link; break; }
        }
      }
      if (after !== undefined) {
        const since = job.codeSent ? after.slice(job.codeMark) : after;
        if (CODE_ASKED.test(since)) job.codeAsked = true;
        if (job.codeSent && (CODE_PARTIAL.test(since) || CODE_WRONG_KIND.test(since))) { job.codeSent = false; job.codeProblem = CODE_PARTIAL.test(since) ? CODE_AGAIN : CODE_NOT_IT; clearTimeout(job.quiet); }
        else if (job.codeSent && CODE_REFUSED.test(since)) job.codeError = true;
      }
    };
    child.stdout?.on('data', read); child.stderr?.on('data', read);
    child.stdin?.on?.('error', () => { job.stdinClosed = true; });
    child.on('error', error => fail(`Rex Desk could not start the ${name} sign-in: ${error.message}`));
    child.on('exit', code => {
      if (job.done) return;
      if (code === 0) { job.done = true; job.state = 'finished'; clearTimeout(job.timer); this.clearEnded(provider, profile); this.invalidate(provider); return; }
      if (job.output.includes('REXDESK-INSTALL-FAILED') || job.state === 'installing') fail(`${name} could not be installed. Check that this computer is online, then try again.`);
      else if (job.codeSent) fail(CODE_FAILED);
      else fail(`The ${name} sign-in did not finish. Try again, and finish it in the browser page that opens.`);
    });
    job.timer = setTimeout(() => { if (!job.done) { this.stopTree(child); fail(`The ${name} sign-in waited too long. Try again when you are ready.`); } }, 15 * 60000);
    job.timer.unref?.();
    this.invalidate(provider);
    return { started: true, installing: !found, background: true, profile, label: profileLabel(provider, profile) };
  }
  loginJob(provider) {
    const job = this.jobs?.get(provider);
    return job ? { provider, state: job.state, url: job.url, error: job.error || (job.codeError && !job.done ? CODE_FAILED : ''), at: job.at, codeAsked: Boolean(job.codeAsked), codeSent: Boolean(job.codeSent), codeError: Boolean(job.codeError), codeProblem: job.codeProblem || '' } : { provider, state: 'none' };
  }
  sendLoginCode(provider, code) {
    const job = this.jobs?.get(provider), text = String(code ?? '').replace(/[\t\r\n]+/g, '').trim();
    if (!job || job.done || job.stdinClosed || !job.child?.stdin?.writable) throw new Error('This sign-in has stopped. Start it again to get a new code.');
    if (!text || text.length > 2000 || /[\u0000-\u001f\u007f]/.test(text)) throw new Error('That does not look like a sign-in code. Copy the code the browser page shows and paste it here.');
    // A local address is never the code, and real Claude Code can stay quiet about it: not sent, field comes back at once.
    if (LOCAL_ADDRESS.test(text)) { clearTimeout(job.quiet); job.codeSent = false; job.codeError = false; job.codeProblem = CODE_NOT_IT; return this.loginJob(provider); }
    job.codeMark = (job.output.split('REXDESK-SIGNIN-STARTS')[1] || '').length; job.codeSent = true; job.codeError = false; job.codeProblem = '';
    job.child.stdin.write(`${text}\n`);
    clearTimeout(job.quiet);
    job.quiet = setTimeout(() => { if (!job.done && job.codeSent && !job.codeError) { job.codeSent = false; job.codeProblem = CODE_QUIET; } }, CODE_QUIET_MS);
    job.quiet.unref?.();
    return this.loginJob(provider);
  }
  cancelLogin(provider) {
    const job = this.jobs?.get(provider);
    if (job && !job.done) { job.done = true; job.state = 'canceled'; clearTimeout(job.timer); this.stopTree(job.child); this.invalidate(provider); }
    return this.loginJob(provider);
  }
  // Claude shares conversation history across profiles, so an agent keeps its conversation between accounts.
  addProfile(provider, name, { roots = this.roots } = {}) {
    const slug = String(name || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
    if (!slug) throw new Error('Give the account a short name, like work or personal.');
    const folder = path.join(roots.home, '.config', `${aiProvider(provider)}-${slug}`);
    if (existsSync(folder) && this.hidden(provider, folder)) { this.unhideProfile(provider, folder); return { profile: folder, label: profileLabel(provider, folder), restored: true }; }
    if (/shared-history/.test(slug)) throw new Error('That name is kept for the shared conversation history. Pick another name.');
    if (existsSync(folder)) {
      let real = false; try { real = lstatSync(folder).isDirectory(); } catch { real = false; }
      if (!real) throw new Error(`The name ${slug} is taken by a file or link that is not an account (${folder}). Pick another name.`);
      throw new Error(`There is already an account called ${slug}. It is in the list: sign it in again or remove it there.`);
    }
    mkdirSync(folder, { recursive: true });
    if (this.hidden(provider, folder)) this.unhideProfile(provider, folder);
    if (provider === 'gemini') mkdirSync(path.join(folder, '.gemini'), { recursive: true });
    const shared = path.join(roots.home, '.config', 'claude-code-shared-history');
    if (provider === 'claude' && existsSync(shared)) { try { symlinkSync(shared, path.join(folder, 'projects'), 'junction'); } catch {} }
    return { profile: folder, label: profileLabel(provider, folder) };
  }
  hiddenRecord() { try { return this.store.get?.('accounts', 'hidden') || { id: 'hidden', folders: {} }; } catch { return { id: 'hidden', folders: {} }; } }
  hidden(provider, profile) { return Boolean(profile) && this.hiddenRecord().folders?.[canonical(profile)]?.provider === aiProvider(provider); }
  unhideProfile(provider, profile) { const record = this.hiddenRecord(), { [canonical(profile)]: _gone, ...rest } = record.folders || {}; this.store.put?.('accounts', 'hidden', { ...record, folders: rest }); this.invalidate(provider); }
  hideProfile(provider, profile) { const record = this.hiddenRecord(); this.store.put?.('accounts', 'hidden', { ...record, folders: { ...record.folders, [canonical(profile)]: { provider: aiProvider(provider), at: new Date().toISOString() } } }); this.invalidate(provider); }
  profiles(provider, options = {}) { return discoverProfiles(provider, { roots: { home, appData, ...this.roots }, ...options }).filter(item => !this.hidden(provider, item.profile)); }
  removable(provider, profile, { roots = this.roots } = {}) {
    if (!profile || provider === 'openrouter' || provider === 'gemini') return false;
    const config = canonical(path.join(roots.home, '.config')), folder = canonical(profile), name = folder.slice(config.length + 1);
    return folder.startsWith(`${config}/`) && !name.includes('/') && name.startsWith(`${aiProvider(provider)}-`) && name.length > aiProvider(provider).length + 1 && !/shared-history/i.test(name);
  }
  // Gemini (Antigravity) only signs out inside its prompt: a window opens with agy and the line to type.
  async signOut(provider, profile) {
    if (provider === 'openrouter') throw new Error('OpenRouter has no sign-in: remove the key instead.');
    const name = providerTitle(provider), executable = cli(provider), env = profileEnvironment(provider, profile);
    if (!this.found(executable)) throw new Error(`${name} is not installed on this computer, so there is nothing to sign out of.`);
    if (provider === 'gemini') { this.openLogoutWindow(executable, env); this.invalidate(provider); return { window: true }; }
    const result = await this.run(executable.command, [...executable.args, ...logoutArgs[provider]], env, 30000).catch(error => ({ code: -1, stdout: '', stderr: '', error }));
    this.invalidate(provider);
    const check = await this.run(executable.command, [...executable.args, ...statusArgs[provider]], env, 30000).catch(error => ({ code: -1, stdout: '', stderr: '', error }));
    // Claude: the status JSON must say loggedIn: false outright (no field, or no JSON, proves nothing). Codex: its status must
    // answer with nothing but "Not logged in" (an error that mentions it does not count).
    const raw = provider === 'codex' ? null : statusJson(check.stdout || '');
    const stillIn = provider === 'codex' ? codexStatus(check).loggedIn : raw?.loggedIn === true;
    const confirmedOut = !check.error && (provider === 'codex' ? /^\s*not logged in\.?\s*$/i.test(String(check.stdout || '').trim() || String(check.stderr || '').trim()) : raw?.loggedIn === false);
    this.invalidate(provider);
    if (stillIn) throw new Error(`${name} did not sign out: ${(result.stderr || result.stdout || 'no reason given').trim().slice(0, 200)}`);
    if (result.code !== 0 || result.error || !confirmedOut) throw new Error('Rex Desk could not confirm the sign-out. Press Check again to see if this account is still signed in.');
    for (const [key, value] of this.standIn) if (canonical(value || '') === canonical(profile || '')) this.standIn.delete(key);
    return { signedOut: true };
  }
  openLogoutWindow(executable, env) {
    const line = 'Rex Desk: to sign out of Antigravity, type /logout and press Enter, then close this window.';
    if (this.openWindow) return this.openWindow({ executable, env, line });
    let child;
    if (process.platform === 'win32') {
      const script = ["$Host.UI.RawUI.WindowTitle = 'Rex Desk sign-out'", `Write-Host ${psQuote(line)}`, "Write-Host ''", `& ${[executable.command, ...executable.args].map(psQuote).join(' ')}`].join('\n');
      child = spawn('cmd.exe', ['/c', 'start', 'Rex Desk sign-out', 'powershell.exe', '-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env, windowsHide: false, cwd: os.homedir(), detached: true, stdio: 'ignore' });
    } else {
      const shell = `echo ${shQuote(line)}; ${[executable.command, ...executable.args].map(shQuote).join(' ')}`;
      child = process.platform === 'darwin'
        ? spawn('osascript', ['-e', `tell application "Terminal" to do script ${JSON.stringify(shell)}`, '-e', 'tell application "Terminal" to activate'], { env, detached: true, stdio: 'ignore' })
        : spawn('x-terminal-emulator', ['-e', 'bash', '-lc', `${shell}; exec bash`], { env, detached: true, stdio: 'ignore' });
    }
    child.on('error', () => {}); child.unref();
  }
  invalidate(provider) { for (const key of this.cache.keys()) if (!provider || key.startsWith(`${provider}:`)) this.cache.delete(key); }
  mcpInstalled(provider, profile = this.selected(provider)) {
    try {
      if (provider === 'gemini') return antigravityMcpInstalled(home, profile);
      if (provider === 'openrouter') return true;
      if (provider === 'codex') { const config = path.join(profile || path.join(home, '.codex'), 'config.toml'); return existsSync(config) && /\[mcp_servers\.rex_desk\]/.test(readFileSync(config, 'utf8')); }
      const file = profile ? path.join(profile, '.claude.json') : path.join(home, '.claude.json');
      return existsSync(file) && Boolean(JSON.parse(readFileSync(file, 'utf8')).mcpServers?.rex_desk);
    } catch { return false; }
  }
}
function publicStatus(status) {
  const { checkedAtMs, ...rest } = status;
  return rest;
}
