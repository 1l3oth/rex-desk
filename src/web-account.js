// Signed-in web tasks (behind REX_SIGNED_IN_WEB=1): the kept browser profile, where the person signs in to sites, lives in a
// separate hidden Windows account, so agents that run commands on the person's own account cannot read its saved sign-ins.
//
// Setup (once, only when the person presses Set up and says yes to Windows' admin prompt) runs one PowerShell script as admin,
// checked against the fingerprint Rex Desk made before it runs, so a script an agent swapped on disk is refused:
//  - makes the local account RexDeskWeb, a plain user (not an admin), hidden from the sign-in screen, with a long random
//    password made inside the script and handed only to Windows' Task Scheduler, never shown, saved or sent to Rex Desk;
//  - copies what the helper runs (Node, src/web-broker.js and src/web-browser.js, Playwright and its browser) into
//    Program Files\Rex Desk Web, which only admins can change: the helper never runs a file the person's account can edit;
//  - registers a scheduled task that starts the helper as that account, which the person's account may start but not change.
// Rex Desk starts the task, the helper connects back with a one-time key and does only what the web tools do (see web-broker).
// What it does not cover: a program that deliberately attacks Rex Desk while it runs could still use the signed-in browser
// the way a web task can. It cannot copy the profile, its cookies or saved passwords out of the other account.
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lines } from './web-broker.js';

export const WEB_USER = 'RexDeskWeb';
export const WEB_TASK = 'RexDeskWebBrowser';
const SRC = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(SRC, '..');
const ps = value => `'${String(value).replace(/'/g, "''")}'`;
const localAppData = () => process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

// The newest revision of each browser part Playwright needs (the full browser, the headless one and its helper).
export function browserParts(root) {
  let names = []; try { names = readdirSync(root); } catch { return []; }
  const newest = new Map();
  for (const name of names) { const match = name.match(/^(chromium|chromium_headless_shell|winldd)-(\d+)$/); if (match && Number(match[2]) > (newest.get(match[1])?.revision || -1)) newest.set(match[1], { name, revision: Number(match[2]) }); }
  return [...newest.values()].map(item => item.name).sort();
}

// Where everything comes from and goes to. handoff: the small folder in Rex Desk's data where the one-time key is left.
export function webAccountPaths({ node = process.execPath, appRoot = APP_ROOT, browsers = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(localAppData(), 'ms-playwright'), handoff = '', runtime = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Rex Desk Web'), electron = Boolean(process.versions.electron) } = {}) {
  const nodeName = path.basename(node);
  return { node, nodeName, nodeFolder: path.dirname(node), electron, appRoot, browsers, parts: browserParts(browsers), handoff, hello: path.join(handoff, 'hello.json'), runtime,
    helperNode: path.join(runtime, 'node', nodeName), helperScript: path.join(runtime, 'app', 'src', 'web-broker.js'), helperBrowsers: path.join(runtime, 'browsers'), stampFile: path.join(runtime, 'stamp.txt') };
}

// What the copy in Program Files was made from: when Rex Desk's helper code, Playwright or its browser change, the copy is
// out of date and Settings offers to update it (one more admin prompt).
export function webStamp(paths) {
  const hash = createHash('sha256');
  for (const file of ['src/web-broker.js', 'src/web-browser.js', 'node_modules/playwright-core/package.json', 'node_modules/playwright/package.json']) { try { hash.update(readFileSync(path.join(paths.appRoot, file))); } catch { hash.update(`missing ${file}`); } }
  hash.update(paths.parts.join(',')); hash.update(paths.nodeName);
  return hash.digest('hex').slice(0, 24);
}

// The one admin script. The person's account id (SID) comes from Rex Desk: with a standard Windows user, the admin prompt runs
// the script as another (admin) account, so it must not read "who am I" itself.
export function setupScript({ owner, paths, stamp, user = WEB_USER, task = WEB_TASK }) {
  if (!/^S-1-5-21-\d+-\d+-\d+-\d+$/.test(String(owner))) throw new Error('Could not tell which Windows account is yours.');
  if (!paths.parts.some(name => name.startsWith('chromium'))) throw new Error('The browser for web tasks is not installed yet. Run one web task first, then set this up.');
  const run = paths.electron
    ? { exe: process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe', args: `/d /c "set ELECTRON_RUN_AS_NODE=1&& "${paths.helperNode}" "${paths.helperScript}" --hello "${paths.hello}" --browsers "${paths.helperBrowsers}""` }
    : { exe: paths.helperNode, args: `"${paths.helperScript}" --hello "${paths.hello}" --browsers "${paths.helperBrowsers}"` };
  const copy = (from, to) => `robocopy ${ps(from)} ${ps(to)} /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null; if ($LASTEXITCODE -ge 8) { throw ${ps(`Could not copy ${from}`)} }`;
  return `$ErrorActionPreference = 'Stop'
$user = ${ps(user)}; $task = ${ps(task)}; $owner = ${ps(owner)}; $rt = ${ps(paths.runtime)}
# A long random password, made here and given only to Windows (the account and its scheduled task). Nobody sees or keeps it.
$bytes = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$plain = [Convert]::ToBase64String($bytes) + 'a1!'
$secure = ConvertTo-SecureString $plain -AsPlainText -Force
if (Get-LocalUser -Name $user -ErrorAction SilentlyContinue) { Set-LocalUser -Name $user -Password $secure -PasswordNeverExpires $true }
else { New-LocalUser -Name $user -Password $secure -PasswordNeverExpires -UserMayNotChangePassword -AccountNeverExpires -FullName 'Rex Desk web browser' -Description 'Rex Desk signed-in websites' | Out-Null }
$userSid = (Get-LocalUser -Name $user).SID.Value
# A plain user: never an admin.
try { Remove-LocalGroupMember -SID 'S-1-5-32-544' -Member $user -ErrorAction Stop } catch { }
# Hidden from the sign-in screen.
$hide = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon\\SpecialAccounts\\UserList'
if (-not (Test-Path $hide)) { New-Item -Path $hide -Force | Out-Null }; New-ItemProperty -Path $hide -Name $user -Value 0 -PropertyType DWord -Force | Out-Null
# A fresh copy of what the helper runs, in a folder only admins can change. The web account and the person may read it.
if (Test-Path -LiteralPath $rt) { Remove-Item -LiteralPath $rt -Recurse -Force }
New-Item -ItemType Directory -Force -Path $rt, "$rt\\node", "$rt\\app\\src", "$rt\\app\\node_modules", "$rt\\browsers" | Out-Null
icacls $rt /setowner '*S-1-5-32-544' /C /Q | Out-Null
icacls $rt /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' ("*$userSid" + ':(OI)(CI)RX') ("*$owner" + ':(OI)(CI)RX') /C /Q | Out-Null
${paths.electron ? copy(paths.nodeFolder, path.join(paths.runtime, 'node')) : `Copy-Item -LiteralPath ${ps(paths.node)} -Destination ${ps(paths.helperNode)} -Force`}
foreach ($file in @('web-broker.js', 'web-browser.js')) { Copy-Item -LiteralPath (Join-Path ${ps(path.join(paths.appRoot, 'src'))} $file) -Destination "$rt\\app\\src\\$file" -Force }
Set-Content -LiteralPath "$rt\\app\\package.json" -Value '{"type":"module"}' -Encoding ascii
${['playwright', 'playwright-core'].map(name => copy(path.join(paths.appRoot, 'node_modules', name), path.join(paths.runtime, 'app', 'node_modules', name))).join('\n')}
${paths.parts.map(name => copy(path.join(paths.browsers, name), path.join(paths.helperBrowsers, name))).join('\n')}
Set-Content -LiteralPath "$rt\\stamp.txt" -Value ${ps(stamp)} -Encoding ascii
# Windows starts a scheduled task as a plain account only with the "log on as a batch job" right: given to this account
# alone. The policy file is written in the admin-only folder, so nothing else can be slipped into it.
$inf = "$rt\\rights.inf"; $sdb = "$rt\\rights.sdb"
secedit /export /cfg $inf /areas USER_RIGHTS | Out-Null
$lines = @(Get-Content -LiteralPath $inf)
if ($lines -match '^SeBatchLogonRight\\s*=') { $lines = $lines | ForEach-Object { if ($_ -match '^SeBatchLogonRight\\s*=' -and $_ -notmatch [regex]::Escape("*$userSid")) { $_ + ',*' + $userSid } else { $_ } } }
else { $lines = $lines | ForEach-Object { $_; if ($_ -eq '[Privilege Rights]') { 'SeBatchLogonRight = *' + $userSid } } }
Set-Content -LiteralPath $inf -Value $lines -Encoding Unicode
secedit /configure /db $sdb /cfg $inf /areas USER_RIGHTS /quiet | Out-Null
Remove-Item -LiteralPath $inf, $sdb -Force -ErrorAction SilentlyContinue
# The hand-off folder: the web account may read the one-time key Rex Desk leaves there, nothing else.
New-Item -ItemType Directory -Force -Path ${ps(paths.handoff)} | Out-Null
icacls ${ps(paths.handoff)} /grant ("*$userSid" + ':(OI)(CI)R') /C /Q | Out-Null
# The scheduled task that starts the helper as that account. The person's account may read and start it, not change it.
$service = New-Object -ComObject 'Schedule.Service'; $service.Connect()
$definition = $service.NewTask(0)
$definition.RegistrationInfo.Description = 'Starts the Rex Desk signed-in web browser in its own account.'
$definition.Settings.Hidden = $true; $definition.Settings.DisallowStartIfOnBatteries = $false; $definition.Settings.StopIfGoingOnBatteries = $false
$definition.Settings.ExecutionTimeLimit = 'PT0S'; $definition.Settings.MultipleInstances = 2
$definition.Principal.LogonType = 1; $definition.Principal.RunLevel = 0
$action = $definition.Actions.Create(0); $action.Path = ${ps(run.exe)}; $action.Arguments = ${ps(run.args)}; $action.WorkingDirectory = "$rt\\app"
$sddl = "D:(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;$owner)"
$service.GetFolder('\\').RegisterTaskDefinition($task, $definition, 6, "$env:COMPUTERNAME\\$user", $plain, 1, $sddl) | Out-Null
$plain = $null; $secure = $null
'done'
`;
}

// Removing it again: the task, the account, its folder (with every sign-in in it) and the copy in Program Files.
export function removeScript({ user = WEB_USER, task = WEB_TASK, runtime = webAccountPaths().runtime } = {}) {
  return `$ErrorActionPreference = 'Continue'
schtasks /end /tn ${ps(task)} 2>$null | Out-Null; schtasks /delete /tn ${ps(task)} /f 2>$null | Out-Null
$sid = (Get-LocalUser -Name ${ps(user)} -ErrorAction SilentlyContinue).SID.Value
Remove-LocalUser -Name ${ps(user)} -ErrorAction SilentlyContinue
if ($sid) { Get-CimInstance Win32_UserProfile | Where-Object SID -eq $sid | Remove-CimInstance -ErrorAction SilentlyContinue }
Remove-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon\\SpecialAccounts\\UserList' -Name ${ps(user)} -ErrorAction SilentlyContinue
if (Test-Path -LiteralPath ${ps(runtime)}) { Remove-Item -LiteralPath ${ps(runtime)} -Recurse -Force }
'done'
`;
}

// The admin prompt. Windows cuts long command lines given to it, so the script itself sits in a file (scriptFile), and the
// short starter that runs as admin reads that file once, checks it is byte for byte the script Rex Desk made (its SHA-256),
// and runs that text from memory. A file an agent changed is refused, and nothing is read twice.
// errorFile: where the elevated script writes why it stopped (its window is hidden), so the person gets the real reason.
export function elevatedCommand(script, { scriptFile, errorFile = '' }) {
  const body = `${errorFile ? `trap { ($_ | Out-String) + ($_.ScriptStackTrace) | Set-Content -LiteralPath ${ps(errorFile)} -Encoding utf8; exit 1 }\n` : ''}${script}`;
  const hash = createHash('sha256').update(Buffer.from(body, 'utf8')).digest('hex').toUpperCase();
  const starter = `$b = [IO.File]::ReadAllBytes(${ps(scriptFile)}); $h = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($b) | ForEach-Object { $_.ToString('X2') }); if ($h -ne '${hash}') { exit 3 }; & ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($b)))`;
  const encoded = Buffer.from(starter, 'utf16le').toString('base64');
  return { body, command: `$p = Start-Process -FilePath powershell -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}'; exit $p.ExitCode` };
}

const exec = (file, args, options = {}) => new Promise(resolve => execFile(file, args, { windowsHide: true, timeout: 120000, ...options }, (error, stdout = '', stderr = '') => resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr), error })));

// Rex Desk's side: is the account set up, set it up or remove it (with the admin prompt), start the helper and talk to it.
export class WebAccount {
  // run(file, args): runs a program (tests pass a fake); start(paths): starts the helper (default: the scheduled task).
  constructor({ directory, run = exec, start, platform = process.platform, connectTimeoutMs = 45000, paths } = {}) {
    this.paths = paths || webAccountPaths({ handoff: path.join(directory, 'web', 'account') });
    Object.assign(this, { run, platform, connectTimeoutMs });
    this.startHelper = start || (() => this.run('schtasks', ['/run', '/tn', WEB_TASK]));
    this.state = { state: 'unknown' }; this.helper = null;
  }
  // none: not set up; ready; outdated: Rex Desk's helper code or browser changed since, so the copy needs one more admin prompt.
  async status({ fresh = false } = {}) {
    if (this.platform !== 'win32') return (this.state = { state: 'unsupported' });
    if (!fresh && this.state.state !== 'unknown') return { ...this.state, connected: Boolean(this.helper) };
    const found = await this.run('schtasks', ['/query', '/tn', WEB_TASK]);
    let stamp = ''; try { stamp = readFileSync(this.paths.stampFile, 'utf8').trim(); } catch { /* none */ }
    this.state = !found.ok ? { state: 'none' } : stamp && stamp === webStamp(this.paths) ? { state: 'ready' } : { state: 'outdated' };
    return { ...this.state, user: WEB_USER, connected: Boolean(this.helper) };
  }
  async admin(script) {
    // One Windows admin prompt; the script runs elevated, inline, and its window stays hidden.
    const folder = path.dirname(this.paths.handoff); mkdirSync(folder, { recursive: true });
    const errorFile = path.join(folder, 'setup-error.txt'), scriptFile = path.join(folder, `setup-${randomBytes(6).toString('hex')}.ps1`);
    rmSync(errorFile, { force: true });
    const { body, command } = elevatedCommand(script, { scriptFile, errorFile });
    writeFileSync(scriptFile, body, 'utf8');
    let launched;
    try { launched = await this.run('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { timeout: 15 * 60000 }); } finally { rmSync(scriptFile, { force: true }); }
    let reason = ''; try { reason = readFileSync(errorFile, 'utf8').trim(); } catch { /* none */ }
    if (launched.ok) return;
    if (/canceled|cancelled|1223/i.test(`${launched.stderr}${launched.error?.message}`)) throw new Error('Windows asked for admin permission and it was not given, so nothing changed.');
    if (launched.error?.code === 3) throw new Error('The setup steps were changed on disk before they ran, so nothing was done. Try again.');
    throw new Error(`Windows could not finish: ${(reason || launched.stderr || `stopped with code ${launched.error?.code}`).trim().slice(0, 600)}`);
  }
  async setup() {
    if (this.platform !== 'win32') throw new Error('Signed-in websites need Windows for now.');
    if (this.busy) throw new Error('Already setting it up.');
    this.busy = true;
    try {
      const who = await this.run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh']);
      const owner = (who.stdout.match(/S-1-5-21-[\d-]+/) || [''])[0];
      this.paths = { ...this.paths, parts: browserParts(this.paths.browsers) };
      await this.stopHelper();
      await this.admin(setupScript({ owner, paths: this.paths, stamp: webStamp(this.paths) }));
      return this.status({ fresh: true });
    } finally { this.busy = false; }
  }
  async remove() { await this.stopHelper(); await this.admin(removeScript({ runtime: this.paths.runtime })); return this.status({ fresh: true }); }

  // The helper: Rex Desk listens on this computer only, writes a one-time key, starts the task and takes the first helper
  // that shows that key. The key file is deleted as soon as the helper is in.
  async connect({ ask }) {
    if (this.helper) return this.helper;
    this.connecting ||= (async () => {
      const key = randomBytes(32).toString('base64url');
      const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      mkdirSync(this.paths.handoff, { recursive: true });
      writeFileSync(this.paths.hello, JSON.stringify({ port: server.address().port, key }));
      try {
        const socket = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('The signed-in browser did not start. Open Settings, Jev and voice, and set it up again.')), this.connectTimeoutMs);
          server.on('connection', socket => {
            let done = false;
            const first = chunk => { if (done) return; done = true; let hello = {}; try { hello = JSON.parse(String(chunk).split('\n')[0]); } catch { /* not a helper */ }
              const given = Buffer.from(String(hello.hello || '')), wanted = Buffer.from(key);
              if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) { socket.destroy(); done = false; return; }
              clearTimeout(timer); socket.off('data', first); socket.pause(); resolve(socket); };
            socket.on('data', first); socket.on('error', () => {});
          });
          Promise.resolve(this.startHelper(this.paths)).then(result => { if (result && result.ok === false) { clearTimeout(timer); reject(new Error(`Windows could not start the signed-in browser: ${(result.stderr || '').trim().slice(0, 200)}`)); } });
        });
        server.close();
        this.helper = new HelperLink(socket, { ask, onClose: () => { this.helper = null; } });
        return this.helper;
      } finally { rmSync(this.paths.hello, { force: true }); server.close(); }
    })().finally(() => { this.connecting = null; });
    return this.connecting;
  }
  async stopHelper() { const helper = this.helper; this.helper = null; helper?.socket.destroy(); }
}

class HelperLink {
  constructor(socket, { ask, onClose }) {
    this.socket = socket; this.pending = new Map(); this.next = 0;
    this.send = lines(socket, async message => {
      if (message.id !== undefined) { const wait = this.pending.get(message.id); this.pending.delete(message.id); if (wait) message.error ? wait.reject(new Error(message.error)) : wait.resolve(message.result); return; }
      if (message.rid !== undefined) { let result = null; try { result = await ask(message.ask, message.args || {}); } catch { result = null; } this.send({ rid: message.rid, result }); }
    });
    socket.resume();
    socket.on('close', () => { for (const wait of this.pending.values()) wait.reject(new Error('The signed-in browser closed.')); this.pending.clear(); onClose(); });
  }
  call(call, args = {}) { return new Promise((resolve, reject) => { const id = this.next++; this.pending.set(id, { resolve, reject }); this.send({ id, call, args }); }); }
}

// What the web tools use when signed-in web tasks are on and the account is set up: the same calls as WebBrowsers, answered
// by the helper in the other account. A task's allowed sites go with every call; the person's OK and site questions come back.
export class SignedInBrowsers {
  constructor({ account, local, sitesOf, askOk, askSite }) { Object.assign(this, { account, local, sitesOf, askOk, askSite }); this.used = new Set(); }
  async ready() { return (await this.account.status()).state === 'ready'; }
  link() {
    return this.account.connect({ ask: async (name, args) => {
      if (name === 'ok') return (await this.askOk(args.runId, { host: args.host, what: args.what, url: args.url })) === true;
      if (name === 'site') { this.askSite(args.runId, args.site, args.why); return true; }
      return null;
    } });
  }
  async remote(runId, call, args = {}) { const link = await this.link(); this.used.add(runId); return link.call(call, { runId, sites: this.sitesOf(runId), ...args }); }
  async pick(runId, call, args, localCall) { return (await this.ready()) ? this.remote(runId, call, args) : localCall(); }
  open(runId, url) { return this.pick(runId, 'open', { url }, () => this.local.open(runId, url)); }
  view(runId) { return this.pick(runId, 'view', {}, () => this.local.view(runId)); }
  click(runId, item) { return this.pick(runId, 'click', { item }, () => this.local.click(runId, item)); }
  type(runId, item, text, options = {}) { return this.pick(runId, 'type', { item, text, submit: options.submit === true }, () => this.local.type(runId, item, text, options)); }
  back(runId) { return this.pick(runId, 'back', {}, () => this.local.back(runId)); }
  async close(runId) { await this.local.close(runId); if (this.used.delete(runId) && this.account.helper) await this.account.helper.call('close', { runId }).catch(() => {}); }
  async closeAll() { await this.local.closeAll(); await this.account.stopHelper(); }
  // The person's sign-in view (Settings): a picture of the page and their clicks and keys.
  async signIn(call, args = {}) { if (!(await this.ready())) throw new Error('Set up signed-in websites first.'); return (await this.link()).call(`signin.${call}`, args); }
}
