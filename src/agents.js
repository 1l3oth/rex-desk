import { AI_PROVIDERS, aiProvider, providerTitle, profileKey } from './codex.js';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { resolveCommand, stopTree } from './processes.js';
import { agyCommand, antigravityMcpInstalled, antigravityModels, parseAgyModels } from './antigravity.js';
import { checkOpenRouterKey, openrouterEnvironment, openrouterHome } from './openrouter.js';

// The command and arguments that check, and start, a provider's sign-in. Antigravity has no status command: listing the
// account's models only works when it is signed in. Its sign-in is `agy acp --login`, which opens Google sign-in and exits.
const cli = provider => provider === 'gemini' ? { command: agyCommand(), args: [] } : resolveCommand(provider);
const statusArgs = { claude: ['auth', 'status', '--json'], codex: ['login', 'status'], gemini: ['models'] };
const loginArgs = { claude: ['auth', 'login'], codex: ['login'], gemini: ['acp', '--login'] };
// Each CLI's own sign-out (L123). Claude Code: `claude auth logout`; Codex: `codex logout`. Antigravity has none on the command
// line: its docs say to type /logout in the agy prompt, so Rex Desk opens agy in a window and says so.
const logoutArgs = { claude: ['auth', 'logout'], codex: ['logout'] };
// What the sign-in window runs first when the CLI is not on this computer yet.
export const CODEX_WINDOWS_INSTALL = "$rexArch = if (($env:PROCESSOR_ARCHITEW6432, $env:PROCESSOR_ARCHITECTURE) -contains 'ARM64') { 'Arm64' } else { 'X64' }; "
  + "iex ([string](irm https://chatgpt.com/codex/install.ps1)).Replace('[System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture', \"'$rexArch'\")";
const installCommands = {
  // Each tool's own installer, using only what Windows (PowerShell) and macOS (curl, bash) already have: no Node, npm, winget
  // or Homebrew, so a computer never set up for coding can install them too. On a Mac all three go to ~/.local/bin.
  // OpenAI's Codex script reads RuntimeInformation.OSArchitecture under strict mode, which Windows PowerShell 5.1 on an older
  // .NET Framework does not have ("property 'OSArchitecture' cannot be found"). The script is fetched and that one read is
  // replaced by the architecture from the environment, as the Claude and Antigravity scripts already do.
  win32: { claude: 'irm https://claude.ai/install.ps1 | iex', codex: CODEX_WINDOWS_INSTALL, gemini: 'irm https://antigravity.google/cli/install.ps1 | iex' },
  other: { claude: 'curl -fsSL https://claude.ai/install.sh | bash', codex: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', gemini: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' }
};
// `codex login status`: a ChatGPT account ("Logged in using ChatGPT") or an API key ("API key configured - sk-…", older
// versions "Logged in using an API key"). The key itself is never kept or shown.
export function codexStatus({ code = 0, stdout = '', stderr = '' } = {}) {
  const text = `${stdout}
${stderr}`, out = /not logged in/i.test(text);
  const chatgpt = !out && /Logged in using ChatGPT/i.test(text), apiKey = !out && /API key configured|Logged in using an API key/i.test(text);
  return { loggedIn: code === 0 && (chatgpt || apiKey), method: chatgpt ? 'ChatGPT' : apiKey ? 'API key' : '', account: '', plan: '' };
}
const bareName = { claude: 'claude', codex: 'codex', gemini: 'agy' };
// A CLI run as a script by Rex Desk's own node.exe (npm's codex.js) is only there when that script still is: node.exe always is.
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
// The file a found CLI really runs: npm's script for a node.exe launch, else the binary. Checked again in the window, since it can
// be gone by then (an nvm4w switch or an npm uninstall), and a run that never started must not say the browser is next.
const runFile = ({ command, args = [] }) => args.find(arg => /\.(c|m)?js$/i.test(String(arg))) || command;

// The PowerShell sign-in window. Says "close this window" only when the CLI exited 0; a missing CLI or a failed run says so, with
// the official installer, instead.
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
// The same for the Mac and Linux terminal: one shell line.
export function signInShellLine({ name, found, install, executable, bare, args }) {
  const call = (found ? [executable.command, ...executable.args, ...args] : [bare, ...args]).map(shQuote).join(' ');
  const file = found && runFile(executable);
  const run = file && file.startsWith('/') ? `if [ -e ${shQuote(file)} ]; then ${call}; rc=$?; else rc=127; fi` : `${call}; rc=$?`;
  return `echo ${shQuote(`Rex Desk: signing in to ${name}.`)}; ${found ? '' : `${install}; export PATH="$HOME/.local/bin:$PATH"; `}${run}; echo; `
    + `if [ $rc -eq 0 ]; then echo ${shQuote(signedInLine)}; elif [ $rc -eq 127 ]; then echo ${shQuote(notFoundLine(name))}; echo 'Or run its official installer:'; echo ${shQuote(install)}; else echo ${shQuote(exitLine(name))}; fi`;
}

// Agent sign-in lives in each CLI profile. Rex Desk only reads status; it never reads or copies credentials.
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
  // Antigravity keeps each Google sign-in apart only with its data folder moved and the token kept in a file there
  // (by default the token sits in the shared Windows credential store, one per computer).
  if (aiProvider(provider) === 'gemini') {
    if (selected) { result.ANTIGRAVITY_GEMINI_DIR = path.join(path.resolve(selected), '.gemini'); result.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'; }
    else { delete result.ANTIGRAVITY_GEMINI_DIR; delete result.AGY_CLI_FORCE_FILE_TOKEN_STORAGE; }
  }
  return result;
}
export function profileLabel(provider, profile) {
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

// Each Claude account (profile folder) keeps its own conversations. When an agent moves to another account (the first one hit its
// usage limit, or the person switched), its conversation is copied into that account first, so it carries on instead of failing
// with "No conversation found". Only the conversation is copied, never a sign-in.
export function carrySession(sessionId, cwd, profile, { roots = { home, appData }, profiles } = {}) {
  if (!sessionId || !cwd) return false;
  const projects = value => path.join(value || path.join(roots.home, '.claude'), 'projects');
  const folder = path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-');
  const target = path.join(projects(profile), folder, `${sessionId}.jsonl`);
  if (existsSync(target)) return false;
  for (const item of profiles || discoverProfiles('claude', { roots })) {
    const source = path.join(projects(item.profile), folder, `${sessionId}.jsonl`);
    if (!existsSync(source) || canonical(source) === canonical(target)) continue;
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(source, target);
    const extras = source.slice(0, -'.jsonl'.length);
    if (directory(extras)) cpSync(extras, target.slice(0, -'.jsonl'.length), { recursive: true });
    return true;
  }
  return false;
}

// Whether a Claude conversation is on this computer, in any profile. A conversation started on another computer is not.
export function conversationHere(sessionId, { roots = { home, appData }, profiles } = {}) {
  if (!sessionId) return false;
  for (const item of profiles || discoverProfiles('claude', { roots })) {
    const projects = path.join(item.profile || path.join(roots.home, '.claude'), 'projects');
    let folders = []; try { folders = readdirSync(projects, { withFileTypes: true }); } catch { continue; }
    if (folders.some(folder => folder.isDirectory() && existsSync(path.join(projects, folder.name, `${sessionId}.jsonl`)))) return true;
  }
  return false;
}

// Whether a Codex thread can be reopened on this account: true, false, or null when it could not be checked. Each Codex account
// (CODEX_HOME) keeps its own threads: the rollout file under sessions/YYYY/MM/DD and Codex's own thread databases beside it. A
// chat that moved to another account, or back, finds no rollout there ("no rollout found for thread id"), so it starts a fresh
// thread with a handoff instead. Only a folder that is not there counts as missing; any other read error (access refused, busy)
// is null, so a good conversation is never swapped for a summary because of a passing error. Nothing is copied into any account:
// copying the rollout alone would leave Codex's databases without it. Only names are read.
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
// The JSON object Claude's status prints, as it is, or null.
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

// Where each AI program sends people to sign in.
// A sign-in asking for the code its page shows, and a sign-in turning a sent code down.
const CODE_ASKED = /paste (the |your )?(authori[sz]ation |sign-?in )?code|enter (the |your )?(authori[sz]ation |verification |sign-?in )?code|code here/i;
const CODE_REFUSED = /invalid|expired|incorrect|not valid|wrong code|failed|error/i;
const CODE_FAILED = 'The code may be wrong or too old. Start again to get a new code.';
// Claude Code 2.1.330 turns a bad paste down with its own line and keeps waiting for another (its manual code entry): part of
// the code, a web address, a short verification code, a local address, or a code from another sign-in. The field comes back.
const CODE_PARTIAL = /doesn't look like the full code|not from this sign-in/i, CODE_WRONG_KIND = /that's a web address, not the code|looks like a verification code|that address only works in a browser on this machine/i;
const CODE_AGAIN = 'That was only part of the code. Copy the whole code the browser page shows, including the # in the middle, and paste it again.';
const CODE_NOT_IT = 'That is not the sign-in code. Copy the whole code the last browser page shows and paste it here.';
// A sent code with no answer for this long: the field comes back, in case the paste never reached the sign-in.
const CODE_QUIET_MS = 20000;
const LOCAL_ADDRESS = /^(https?:\/\/)?(localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)([:/?#]|$)/i;
const CODE_QUIET = 'Nothing came back yet. If the browser page still shows a code, paste the whole code again.';
const SIGN_IN_HOSTS = { codex: ['openai.com', 'chatgpt.com'], claude: ['anthropic.com', 'claude.ai', 'claude.com'], gemini: ['google.com'] };

// Which account a signed-in folder is: its email and organisation, or '' when not signed in or not known.
export const accountKey = status => status?.loggedIn && status.account ? `${String(status.account).toLowerCase()}|${status.organization || ''}` : '';

export class AgentProfiles {
  constructor(store, { run = capture, ttl = 120000, spawnHidden = spawn, stopProcessTree = stopTree, checkKey = checkOpenRouterKey, openWindow = null, roots = { home }, found = cliFound } = {}) { this.openWindow = openWindow; this.roots = roots; this.found = found; this.store = store; this.run = run; this.spawnHidden = spawnHidden; this.stopTree = child => { try { stopProcessTree(child); } catch {} }; this.checkKey = checkKey; this.ttl = ttl; this.cache = new Map(); this.pending = new Map(); this.standIn = new Map(); }
  // The OpenRouter key: the one saved in Settings (encrypted, shared with Jev), else OPENROUTER_API_KEY from the launch environment.
  openrouterKey() { const saved = this.store.get?.('secret', 'openrouter'); try { return saved ? this.store.decrypt(saved) : process.env.OPENROUTER_API_KEY || ''; } catch { return ''; } }
  withKey(provider, env) { return provider === 'openrouter' ? openrouterEnvironment(env, this.openrouterKey(), this.store.directory ? openrouterHome(this.store.directory) : '') : env; }
  // Agents and settings travel between computers (the shared database, a restore from backup), but a profile folder is only on the
  // computer that made it. A folder that is not here counts as not chosen.
  here(profile) { return profile && directory(profile) ? profile : ''; }
  selected(provider) {
    const saved = this.store.config().agentProfiles?.[provider];
    const chosen = saved === undefined || saved === null ? inheritedProfile(provider) : saved;
    return chosen && !directory(chosen) ? inheritedProfile(provider) : chosen;
  }
  // The profile a turn really uses: the chosen one, or the signed-in one standing in for it (see ensureSignedIn).
  use(provider, profile) { const chosen = this.here(profile) || this.selected(provider); return this.standIn.get(`${provider}:${canonical(chosen || '')}`) ?? chosen; }
  environment(provider, env = process.env) { return this.withKey(provider, profileEnvironment(provider, this.use(provider), env)); }
  // An agent can be pinned to one Claude account; otherwise it uses the one chosen for everyone.
  environmentFor(provider, profile, env = process.env) { return this.withKey(provider, profileEnvironment(provider, this.use(provider, profile), env)); }
  // The environment for one account already picked (see use), without picking again: a turn picks its account once.
  environmentOn(provider, account, env = process.env) { return this.withKey(provider, profileEnvironment(provider, account || '', env)); }
  // Another signed-in account to move to when this one hits its usage limit. Accounts that hit theirs recently are skipped.
  async alternative(provider, current) {
    if (provider === 'openrouter') return null;
    const record = this.store.get('accounts', 'limited') || {}, limited = record.until || {}, key = value => canonical(value || '');
    // Another folder signed in to the same account (email and organisation) shares its limit. So the accounts kept out are the one
    // that is out (the one it was last seen on only when its status cannot be read, never when it says signed out) and the account
    // each limit was hit on, saved with the limit (an older limit saved without one keeps out only its own folder).
    const now = await this.status(provider, current).catch(() => null);
    const blocked = new Set([accountKey(now) || (!now || (!now.loggedIn && now.error) ? this.lastAccount(provider, current) : '')]);
    for (const [folder, until] of Object.entries(limited)) if (until > Date.now()) blocked.add(record.accounts?.[`${provider}:${folder}`] || '');
    blocked.delete('');
    for (const item of this.profiles(provider, { configured: current })) {
      if (key(item.profile) === key(current) || (limited[key(item.profile)] || 0) > Date.now()) continue;
      const status = await this.status(provider, item.profile, { refresh: true }).catch(() => null);
      if (status?.loggedIn && blocked.has(accountKey(status))) continue;
      if (status?.loggedIn) return { profile: item.profile, label: status.label, account: status.account, plan: status.plan };
    }
    return null;
  }
  // The account a folder was last seen signed in to ('' when never seen), kept across restarts for a status that cannot be read.
  lastAccount(provider, profile) { return this.store.get('accounts', 'known')?.of?.[`${provider}:${canonical(profile || '')}`] || ''; }
  rememberAccount(provider, profile, account) {
    if (!account || this.lastAccount(provider, profile) === account) return;
    const record = this.store.get('accounts', 'known') || { id: 'known', of: {} };
    this.store.put('accounts', 'known', { ...record, of: { ...record.of, [`${provider}:${canonical(profile || '')}`]: account } });
  }
  // until: when the account's limit resets (from Claude's own usage report); 5 hours when that is not known.
  // The account the folder was on when the limit was hit is saved with it: the folder may sign in to another account later.
  markLimited(profile, until = 0, provider = 'claude') {
    const record = this.store.get('accounts', 'limited') || { id: 'limited', until: {} }, key = canonical(profile || ''), account = this.lastAccount(provider, profile);
    // guessed: the 5 hours were not told by Claude, so a chat waiting on this account backs off instead of waiting them out.
    this.store.put('accounts', 'limited', { ...record, until: { ...record.until, [key]: until > Date.now() ? until : Date.now() + 5 * 3600000 },
      guessed: { ...record.guessed, [key]: !(until > Date.now()) }, accounts: { ...record.accounts, [`${provider}:${key}`]: account } });
  }
  // The person chose this account: an earlier "limited" mark no longer keeps it out of the automatic switch.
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
          method: 'API key', account: result.label || '', organization: '', plan: result.ok ? (result.freeTier ? 'Free tier' : 'Pay as you go') : '', error: key && !result.ok ? result.error : '' };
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
  async overview({ refresh = false } = {}) {
    const providers = await Promise.all(AI_PROVIDERS.map(async provider => {
      const selected = this.selected(provider), profiles = this.profiles(provider, { configured: selected });
      const statuses = await Promise.all(profiles.map(item => this.status(provider, item.profile, { refresh })));
      // Orca keeps its own copy of each sign-in: an Orca folder signed in to an account already listed is that account, and
      // shows once (the folder in use wins). Only Orca copies merge: a folder the person has (added here, ~/.claude-*, the
      // launch one) always shows, so a name Rex Desk says is taken always has a row to act on. Such a folder signed in to an
      // account another row already shows (the browser was still signed in to the first claude.ai account) is marked sameAs.
      const accountOf = index => accountKey(statuses[index]);
      // The account in use (the one chosen, or the one standing in for it) is never the duplicate: it is the row the others match,
      // and stays a normal row marked In use, whatever its kind (added, Orca, launch).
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
      // A profile the person once saved whose folder has since disappeared: kept in the config, but agents fall back to the
      // default, so the tab says so (L119) instead of letting the account look chosen.
      const savedMissing = Boolean(saved && typeof saved === 'string' && !directory(saved));
      return [provider, { selected, saved, savedMissing, inherited: inheritedProfile(provider), mcp: this.mcpInstalled(provider, selected),
        mcpEverywhere: profiles.every(item => this.mcpInstalled(provider, item.profile)),
        profiles: profiles.map((item, index) => ({ ...item, ...publicStatus(statuses[index]), sameAs: sameAs(index), mcp: this.mcpInstalled(provider, item.profile), removable: this.removable(provider, item.profile) })).filter((item, index) => keep[index]) }];
    }));
    return Object.fromEntries(providers);
  }
  async ensureSignedIn(provider, requested = this.selected(provider)) {
    const profile = this.here(requested) || this.selected(provider), key = `${provider}:${canonical(profile || '')}`;
    const status = await this.status(provider, profile);
    if (status.loggedIn) { this.standIn.delete(key); return status; }
    const fresh = await this.status(provider, profile, { refresh: true });
    if (fresh.loggedIn) { this.standIn.delete(key); return fresh; }
    // Not signed in here (often a profile chosen on another computer): another signed-in account on this computer stands in.
    const other = await this.alternative(provider, profile).catch(() => null);
    if (other) { this.standIn.set(key, other.profile); return this.status(provider, other.profile); }
    const name = providerTitle(provider);
    if (provider === 'openrouter') throw new Error(fresh.error || 'Add your OpenRouter key in Setup (AI accounts) first. No agent turn was started.');
    throw new Error(fresh.error && !fresh.installed ? fresh.error
      : `${name} profile ${fresh.label} is not signed in. Open Setup and choose a signed-in ${name} profile, then continue this run. No agent turn was started.`);
  }
  // Signs a profile in to a Claude account: Claude Code opens the browser, the person signs in, and the profile is ready.
  // background: no window at all. The install and the sign-in run hidden, the CLI opens the browser, and loginJob() tells the
  // page how far it got (installing, waiting for the browser, failed with a plain reason). The first-run screen uses it.
  login(provider, profile, { background = false } = {}) {
    if (provider === 'openrouter') throw new Error('OpenRouter has no sign-in: add your OpenRouter key instead.');
    const executable = cli(provider), env = profileEnvironment(provider, profile), found = cliFound(executable), name = providerTitle(provider);
    const install = (installCommands[process.platform === 'win32' ? 'win32' : 'other'] || {})[provider] || '';
    if (!found && !install) throw new Error(`${name} is not installed on this computer, and Rex Desk cannot install it here. Install it, then press Sign in again.`);
    // Codex keeps the saved account when it is asked to log in again, so a person who changed plan or account must be signed out first.
    if (provider === 'codex' && found) { try { execFileSync(executable.command, [...executable.args, 'logout'], { env, windowsHide: true, timeout: 15000, stdio: 'ignore' }); } catch {} }
    // The sign-in runs in a window the person can see: the CLI opens the browser, and anything it asks or any error shows there.
    // A missing CLI is installed first in the same window.
    const terminalEnv = terminalEnvironment(env, profileKey(aiProvider(provider))), args = loginArgs[provider];
    if (background) return this.loginHidden({ provider, profile, executable, found, install, name, env: terminalEnv, args });
    let child;
    if (process.platform === 'win32') {
      const script = signInWindowScript({ name, found, install, executable, bare: bareName[provider], args });
      // `start` gives it a window of its own (a console started straight from Rex Desk closes at once), and the encoded script
      // passes through cmd untouched, so `|`, `&` and quotes in it are not read by cmd. The window works from the home folder, never
      // Rex Desk's own: a window left open there keeps an update from renaming Rex Desk's folder.
      child = spawn('cmd.exe', ['/c', 'start', 'Rex Desk sign-in', 'powershell.exe', '-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: terminalEnv, windowsHide: false, cwd: os.homedir(), detached: true, stdio: 'ignore' });
    } else {
      const key = profileKey(aiProvider(provider)), profileSet = env[key] ? `export ${key}=${shQuote(env[key])}; ` : '';
      const line = profileSet + signInShellLine({ name, found, install, executable, bare: bareName[provider], args });
      child = process.platform === 'darwin'
        ? spawn('osascript', ['-e', `tell application "Terminal" to do script ${JSON.stringify(line)}`, '-e', 'tell application "Terminal" to activate'], { env: terminalEnv, detached: true, stdio: 'ignore' })
        : spawn('x-terminal-emulator', ['-e', 'bash', '-lc', `${line}; exec bash`], { env: terminalEnv, detached: true, stdio: 'ignore' });
    }
    // A sign-in window that cannot open must never stop Rex Desk: the failure is only remembered for the status.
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
    // stdin stays open: a CLI that cannot finish through the browser by itself asks for the code the page shows, and the
    // first-run screen sends it there (sendLoginCode). Its own process group off Windows, so Cancel stops all of it.
    try { child = this.spawnHidden(command, commandArgs, { env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] }); } catch (error) { fail(`Rex Desk could not start the ${name} sign-in: ${error.message}`); return { started: false, background: true, profile, ...this.loginJob(provider) }; }
    job.child = child;
    const read = chunk => {
      job.output = (job.output + String(chunk)).slice(-6000);
      if (job.state === 'installing' && job.output.includes(MARK)) job.state = 'signing-in';
      // The sign-in page, for when the browser did not open by itself. Only what the CLI prints after the install.
      const after = job.output.split(MARK)[1];
      // Only a page on this AI's own sign-in hosts, never any other link the output holds.
      if (after !== undefined && !job.url) {
        for (const [found] of after.matchAll(/https:\/\/[^\s"'<>]+/g)) {
          const link = found.replace(/[).,]+$/, '');
          let host = ''; try { host = new URL(link).hostname.toLowerCase(); } catch {}
          if ((SIGN_IN_HOSTS[provider] || []).some(known => host === known || host.endsWith(`.${known}`))) { job.url = link; break; }
        }
      }
      // The CLI asks for the code the sign-in page shows (Claude Code: "Paste code here if prompted", Antigravity: "Enter the
      // authorization code"). After a code was sent, a complaint about it means it was wrong or too old.
      if (after !== undefined) {
        const since = job.codeSent ? after.slice(job.codeMark) : after;
        if (CODE_ASKED.test(since)) job.codeAsked = true;
        if (job.codeSent && (CODE_PARTIAL.test(since) || CODE_WRONG_KIND.test(since))) { job.codeSent = false; job.codeProblem = CODE_PARTIAL.test(since) ? CODE_AGAIN : CODE_NOT_IT; clearTimeout(job.quiet); }
        else if (job.codeSent && CODE_REFUSED.test(since)) job.codeError = true;
      }
    };
    child.stdout?.on('data', read); child.stderr?.on('data', read);
    // A sign-in that ended while a code was on its way: the write fails here instead of taking the server down; exit says why.
    child.stdin?.on?.('error', () => { job.stdinClosed = true; });
    child.on('error', error => fail(`Rex Desk could not start the ${name} sign-in: ${error.message}`));
    child.on('exit', code => {
      if (job.done) return;
      if (code === 0) { job.done = true; job.state = 'finished'; clearTimeout(job.timer); this.invalidate(provider); return; }
      if (job.output.includes('REXDESK-INSTALL-FAILED') || job.state === 'installing') fail(`${name} could not be installed. Check that this computer is online, then try again.`);
      else if (job.codeSent) fail(CODE_FAILED);
      else fail(`The ${name} sign-in did not finish. Try again, and finish it in the browser page that opens.`);
    });
    // Nobody finished it in fifteen minutes: stop waiting, and stop the sign-in with everything it started.
    job.timer = setTimeout(() => { if (!job.done) { this.stopTree(child); fail(`The ${name} sign-in waited too long. Try again when you are ready.`); } }, 15 * 60000);
    job.timer.unref?.();
    this.invalidate(provider);
    return { started: true, installing: !found, background: true, profile, label: profileLabel(provider, profile) };
  }
  // How far the hidden sign-in of one AI got, without its output (it can hold an account name or a code).
  loginJob(provider) {
    const job = this.jobs?.get(provider);
    return job ? { provider, state: job.state, url: job.url, error: job.error || (job.codeError && !job.done ? CODE_FAILED : ''), at: job.at, codeAsked: Boolean(job.codeAsked), codeSent: Boolean(job.codeSent), codeError: Boolean(job.codeError), codeProblem: job.codeProblem || '' } : { provider, state: 'none' };
  }
  // The code the sign-in page shows, typed into the first-run screen, goes to the waiting sign-in. It is never kept or logged.
  sendLoginCode(provider, code) {
    // A paste can pick up a tab or a line break (a code that wrapped where it was copied): a code has none, so they go.
    const job = this.jobs?.get(provider), text = String(code ?? '').replace(/[\t\r\n]+/g, '').trim();
    if (!job || job.done || job.stdinClosed || !job.child?.stdin?.writable) throw new Error('This sign-in has stopped. Start it again to get a new code.');
    if (!text || text.length > 2000 || /[\u0000-\u001f\u007f]/.test(text)) throw new Error('That does not look like a sign-in code. Copy the code the browser page shows and paste it here.');
    // A local address (the browser's last page on this computer) is never the code, and the real Claude Code can stay quiet
    // about it: it is not sent, and the field comes back at once with the plain line, like the other refused pastes.
    if (LOCAL_ADDRESS.test(text)) { clearTimeout(job.quiet); job.codeSent = false; job.codeError = false; job.codeProblem = CODE_NOT_IT; return this.loginJob(provider); }
    job.codeMark = (job.output.split('REXDESK-SIGNIN-STARTS')[1] || '').length; job.codeSent = true; job.codeError = false; job.codeProblem = '';
    job.child.stdin.write(`${text}\n`);
    clearTimeout(job.quiet);
    job.quiet = setTimeout(() => { if (!job.done && job.codeSent && !job.codeError) { job.codeSent = false; job.codeProblem = CODE_QUIET; } }, CODE_QUIET_MS);
    job.quiet.unref?.();
    return this.loginJob(provider);
  }
  // Cancel, back or another AI picked: the hidden sign-in stops, with every program it started.
  cancelLogin(provider) {
    const job = this.jobs?.get(provider);
    if (job && !job.done) { job.done = true; job.state = 'canceled'; clearTimeout(job.timer); this.stopTree(job.child); this.invalidate(provider); }
    return this.loginJob(provider);
  }
  // A new isolated profile folder for another account. Claude shares conversation history with the others when there is
  // one, so an agent keeps its conversation when it moves between accounts; Gemini uses its own .gemini folder for sign-in and settings.
  addProfile(provider, name, { roots = this.roots } = {}) {
    const slug = String(name || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
    if (!slug) throw new Error('Give the account a short name, like work or personal.');
    const folder = path.join(roots.home, '.config', `${aiProvider(provider)}-${slug}`);
    // An account removed from Rex Desk earlier kept its folder: adding the same name brings it back, sign-in and all, and says so.
    if (existsSync(folder) && this.hidden(provider, folder)) { this.unhideProfile(provider, folder); return { profile: folder, label: profileLabel(provider, folder), restored: true }; }
    // A taken name always points at something the person can act on: a listed account, or a plain reason when nothing can be listed.
    if (/shared-history/.test(slug)) throw new Error('That name is kept for the shared conversation history. Pick another name.');
    if (existsSync(folder)) {
      let real = false; try { real = lstatSync(folder).isDirectory(); } catch { real = false; }
      if (!real) throw new Error(`The name ${slug} is taken by a file or link that is not an account (${folder}). Pick another name.`);
      throw new Error(`There is already an account called ${slug}. It is in the list: sign it in again or remove it there.`);
    }
    mkdirSync(folder, { recursive: true });
    // A removed account whose folder the person deleted since: the new one must not stay hidden.
    if (this.hidden(provider, folder)) this.unhideProfile(provider, folder);
    if (provider === 'gemini') mkdirSync(path.join(folder, '.gemini'), { recursive: true });
    const shared = path.join(roots.home, '.config', 'claude-code-shared-history');
    if (provider === 'claude' && existsSync(shared)) { try { symlinkSync(shared, path.join(folder, 'projects'), 'junction'); } catch {} }
    return { profile: folder, label: profileLabel(provider, folder) };
  }
  // Accounts the person removed from Rex Desk (L123). Remove never touches a file: the folder, its chats, commands, skills and
  // sign-in stay where they are, and Rex Desk only stops listing and using it, also after a restart.
  hiddenRecord() { try { return this.store.get?.('accounts', 'hidden') || { id: 'hidden', folders: {} }; } catch { return { id: 'hidden', folders: {} }; } }
  hidden(provider, profile) { return Boolean(profile) && this.hiddenRecord().folders?.[canonical(profile)]?.provider === aiProvider(provider); }
  unhideProfile(provider, profile) { const record = this.hiddenRecord(), { [canonical(profile)]: _gone, ...rest } = record.folders || {}; this.store.put?.('accounts', 'hidden', { ...record, folders: rest }); this.invalidate(provider); }
  hideProfile(provider, profile) { const record = this.hiddenRecord(); this.store.put?.('accounts', 'hidden', { ...record, folders: { ...record.folders, [canonical(profile)]: { provider: aiProvider(provider), at: new Date().toISOString() } } }); this.invalidate(provider); }
  profiles(provider, options = {}) { return discoverProfiles(provider, { roots: { home, appData, ...this.roots }, ...options }).filter(item => !this.hidden(provider, item.profile)); }
  // An account that can be removed: one added like Rex Desk adds them, ~/.config/<provider>-<name>, never the default ~/.claude,
  // ~/.codex or ~/.gemini, never the shared conversation history, never anything deeper.
  removable(provider, profile, { roots = this.roots } = {}) {
    if (!profile || provider === 'openrouter' || provider === 'gemini') return false;
    const config = canonical(path.join(roots.home, '.config')), folder = canonical(profile), name = folder.slice(config.length + 1);
    return folder.startsWith(`${config}/`) && !name.includes('/') && name.startsWith(`${aiProvider(provider)}-`) && name.length > aiProvider(provider).length + 1 && !/shared-history/i.test(name);
  }
  // Signs one account out with the CLI's own sign-out. Gemini (Antigravity) only signs out inside its prompt: a window opens with
  // agy and the line to type. The cached status is dropped, so the list shows Signed out at once.
  async signOut(provider, profile) {
    if (provider === 'openrouter') throw new Error('OpenRouter has no sign-in: remove the key instead.');
    const name = providerTitle(provider), executable = cli(provider), env = profileEnvironment(provider, profile);
    if (!this.found(executable)) throw new Error(`${name} is not installed on this computer, so there is nothing to sign out of.`);
    if (provider === 'gemini') { this.openLogoutWindow(executable, env); this.invalidate(provider); return { window: true }; }
    const result = await this.run(executable.command, [...executable.args, ...logoutArgs[provider]], env, 30000).catch(error => ({ code: -1, stdout: '', stderr: '', error }));
    this.invalidate(provider);
    // Signed out only when the sign-out command worked and the CLI's own status then says not signed in. A status that cannot be
    // read, or a sign-out that failed, is never taken as signed out.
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
export function publicStatus(status) {
  const { checkedAtMs, ...rest } = status;
  return rest;
}
