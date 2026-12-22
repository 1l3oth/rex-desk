// Logs SimplySign Desktop in on a GitHub Windows runner with no person present, so the Certum cloud certificate shows up in
// CurrentUser\My and signtool can sign with it. The one-time code is made here from CERTUM_OTP_URI (the otpauth:// URI of the
// SimplySign token) and typed into the login window, the way a person would. Nothing secret is ever printed: the code is
// masked in the log first. When the certificate is there, REXDESK_SIGN=1 and its thumbprint go to GITHUB_ENV for build.mjs.
import { createHmac } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { storeCerts } from './build.mjs';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function base32(text) {
  let bits = 0, value = 0; const out = [];
  for (const char of String(text).toUpperCase().replace(/[\s=-]/g, '')) {
    const index = B32.indexOf(char); if (index < 0) throw new Error('The TOTP secret is not Base32.');
    value = (value << 5) | index; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

// otpauth://totp/Label?secret=...&algorithm=SHA256&digits=6&period=30. Certum uses SHA256, so that is the default.
export function parseOtpUri(uri) {
  const url = new URL(uri);
  if (url.protocol !== 'otpauth:' || !url.searchParams.get('secret')) throw new Error('CERTUM_OTP_URI is not an otpauth:// URI with a secret.');
  return { secret: url.searchParams.get('secret'), algorithm: (url.searchParams.get('algorithm') || 'SHA256').toLowerCase().replace(/-/g, ''), digits: Number(url.searchParams.get('digits') || 6), period: Number(url.searchParams.get('period') || 30) };
}

export function totp({ secret, algorithm = 'sha256', digits = 6, period = 30 }, now = Date.now()) {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / period)));
  const hash = createHmac(algorithm, base32(secret)).update(counter).digest();
  const offset = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

const ps = script => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
// Keys go in through an environment variable, never on a command line another process could read.
const send = keys => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject WScript.Shell).SendKeys($env:KEYS)'], { env: { ...process.env, KEYS: keys }, stdio: 'ignore' });
const literal = text => text.replace(/[+^%~(){}[\]]/g, '{$&}');
const loginWindow = () => ps("(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.MainWindowTitle -like '*SimplySign*' -or $_.ProcessName -like '*SimplySign*') } | Select-Object -First 1).Id") || '';
// Bring the window to the front the way the runner allows it (ShowWindow + SetForegroundWindow), not only AppActivate.
const focus = id => ps(String.raw`Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);'
$p = Get-Process -Id ${Number(id)} -ErrorAction SilentlyContinue; if ($p) { [void][W.U]::ShowWindow($p.MainWindowHandle, 9); [void][W.U]::SetForegroundWindow($p.MainWindowHandle) }
[void](New-Object -ComObject WScript.Shell).AppActivate(${Number(id)})`);
const minimizeAll = () => ps('(New-Object -ComObject Shell.Application).MinimizeAll()');
// Window titles only (never field contents), so a failed login says what was on screen.
const titles = () => ps("(Get-Process | Where-Object MainWindowTitle | ForEach-Object { $_.ProcessName + ': ' + $_.MainWindowTitle }) -join ' | '");
// The labels and buttons of every SimplySign window (UI Automation names, never typed values), so the log shows the field
// order and any error text without a screenshot of a public run.
const describe = () => ps(String.raw`Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]; $ids = @(Get-Process | Where-Object ProcessName -like '*SimplySign*' | ForEach-Object Id)
$out = foreach ($w in $A::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
  if ($ids -notcontains $w.Current.ProcessId) { continue }
  'window "' + $w.Current.Name + '": ' + (($w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.ControlType.ProgrammaticName.Replace('ControlType.', '') + ($(if ($_.Current.Name) { '=' + $_.Current.Name } else { '' })) + $(if ($_.Current.HasKeyboardFocus) { '*' } else { '' }) + $(($r = $_.Current.BoundingRectangle) | ForEach-Object { '[' + [int]$r.X + ',' + [int]$r.Y + ' ' + [int]$r.Width + 'x' + [int]$r.Height + ']' }) }) -join ', ')
}
if ($out) { $out -join ' || ' } else { 'no SimplySign window' }`);
// Clicks the SimplySign login window by what it shows, not by Tab order: 'beside' clicks the empty box to the right of a
// label (ID:, Token:), 'on' clicks the element with that name (Ok). Answers where it clicked, or 'none'.
const click = (how, label) => ps(String.raw`Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace W -Name M -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e);'
$A = [System.Windows.Automation.AutomationElement]; $ids = @(Get-Process | Where-Object ProcessName -like '*SimplySign*' | ForEach-Object Id)
$all = foreach ($w in $A::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)) { if ($ids -contains $w.Current.ProcessId) { $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) } }
$label = $all | Where-Object { $_.Current.Name -eq '${label}' } | Select-Object -First 1
if (-not $label) { 'none'; exit }
$l = $label.Current.BoundingRectangle; $mid = $l.Y + $l.Height / 2
$target = if ('${how}' -eq 'on') { $l } else { ($all | Where-Object { $r = $_.Current.BoundingRectangle; -not $_.Current.Name -and $r.Width -gt 40 -and $r.Height -lt 80 -and $r.X -ge $l.X + $l.Width - 4 -and $mid -ge $r.Y -and $mid -le $r.Y + $r.Height } | Sort-Object { $_.Current.BoundingRectangle.X } | Select-Object -First 1).Current.BoundingRectangle }
if (-not $target -or $target.IsEmpty) { 'none'; exit }
$x = [int]($target.X + [Math]::Min($target.Width / 2, 60)); $y = [int]($target.Y + $target.Height / 2)
[void][W.M]::SetCursorPos($x, $y); [W.M]::mouse_event(2, 0, 0, 0, 0); [W.M]::mouse_event(4, 0, 0, 0, 0); "$x,$y"`);
// The thumbprint alone, as in Certum's own CI examples; build.mjs then checks that the key is usable.
const hasCert = sha1 => ps(`[bool](Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.Thumbprint -eq '${sha1}' })`) === 'True';

async function main() {
  const { CERTUM_OTP_URI: uri, CERTUM_USERNAME: user, CERTUM_CERT_SHA1: rawSha1, SIMPLYSIGN_EXE: exe = 'C:\\Program Files\\Certum\\SimplySign Desktop\\SimplySignDesktop.exe' } = process.env;
  if (!uri || !user || !rawSha1) throw new Error('CERTUM_OTP_URI, CERTUM_USERNAME and CERTUM_CERT_SHA1 are all needed.');
  const sha1 = rawSha1.replace(/[^0-9a-f]/gi, '').toUpperCase(), otp = parseOtpUri(uri);
  console.log(`::add-mask::${user}`);
  const look = when => { try { console.log(`SimplySign ${when}: ${describe()}`); } catch { console.log(`SimplySign ${when}: could not read the window.`); } };
  minimizeAll(); await sleep(1000);
  // The first start runs SimplySign in the tray; a second start opens its login window.
  for (let i = 0; i < 2; i++) { spawn(exe, [], { detached: true, stdio: 'ignore' }).unref(); await sleep(3000); }
  let id = ''; for (let i = 0; i < 5 && !(id = loginWindow()); i++) { spawn(exe, [], { detached: true, stdio: 'ignore' }).unref(); await sleep(3000); }
  if (!id) throw new Error(`SimplySign login window did not open. Windows: ${titles()}`);
  for (let attempt = 1; attempt <= 2 && !hasCert(sha1); attempt++) {
    if (attempt > 1) { focus(id); await sleep(300); send('{ENTER}'); await sleep(500); send('{ESC}'); await sleep(1000); }
    const left = otp.period - Math.floor(Date.now() / 1000) % otp.period;
    if (left < 15) await sleep((left + 1) * 1000);
    const code = totp(otp); console.log(`::add-mask::${code}`);
    focus(id); await sleep(500); look(`before typing (try ${attempt})`);
    const at = { id: click('beside', 'ID:') }; await sleep(300);
    send('^a'); send(literal(user)); await sleep(200);
    at.token = click('beside', 'Token:'); await sleep(300);
    if (at.token === 'none') send('{TAB}');
    send('^a'); send(code); await sleep(300);
    at.ok = click('on', 'Ok'); if (at.ok === 'none') { focus(id); await sleep(300); send('{ENTER}'); }
    console.log(`Clicked ID box ${at.id}, Token box ${at.token}, Ok ${at.ok}.`); await sleep(3000); look(`3 s after submit (try ${attempt})`);
    let closed = false; for (let i = 0; i < 10 && !(closed = !loginWindow()); i++) await sleep(2000);
    if (!closed) { console.log(`The login window is still open (try ${attempt}). Windows: ${titles()}`); continue; }
    for (let i = 0; i < 30 && !hasCert(sha1); i++) await sleep(3000);
  }
  if (!hasCert(sha1)) look('at the end');
  if (!hasCert(sha1)) throw new Error('SimplySign Desktop did not log in: the certificate never reached CurrentUser\\My.');
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `REXDESK_SIGN=1\nREXDESK_SIGN_THUMBPRINT=${sha1}\n`);
  console.log('SimplySign Desktop is logged in; the code signing certificate is ready.');
}

// --env: only reads CERTUM_OTP_URI and hands its parts to the login action through GITHUB_ENV, the Base32 secret masked first.
function toEnv() {
  const otp = parseOtpUri(process.env.CERTUM_OTP_URI || '');
  console.log(`::add-mask::${otp.secret}`);
  const algorithm = { sha1: 'SHA-1', sha256: 'SHA-256', sha512: 'SHA-512' }[otp.algorithm] || 'SHA-256';
  appendFileSync(process.env.GITHUB_ENV, `CERTUM_TOTP_SECRET=${otp.secret}\nCERTUM_TOTP_ALGORITHM=${algorithm}\nCERTUM_TOTP_DIGITS=${otp.digits}\nCERTUM_TOTP_PERIOD=${otp.period}\n`);
  console.log(`SimplySign token: ${algorithm}, ${otp.digits} digits, every ${otp.period} s.`);
}

// Not hasCert: a PowerShell 7 step leaves powershell.exe without the Cert: drive it reads.
const inStore = sha1 => storeCerts().some(cert => cert.Thumbprint.toUpperCase() === sha1);

// --ready: after the login script, waits for the certificate and turns signing on, without a word about whose it is.
export async function ready({ sha1, envFile }, { has = inStore, wait = () => sleep(3000), tries = 40 } = {}) {
  const wanted = String(sha1 || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
  if (!wanted) throw new Error('CERTUM_CERT_SHA1 is needed.');
  console.log(`::add-mask::${wanted}`);
  for (let i = 0; !has(wanted); i++) { if (i >= tries) throw new Error('The code signing certificate never reached CurrentUser\\My.'); await wait(); }
  appendFileSync(envFile, `REXDESK_SIGN=1\nREXDESK_SIGN_THUMBPRINT=${wanted}\n`);
  console.log('The code signing certificate is ready.');
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('certum-login.mjs')) {
  try { if (process.argv.includes('--env')) toEnv(); else if (process.argv.includes('--ready')) await ready({ sha1: process.env.CERTUM_CERT_SHA1, envFile: process.env.GITHUB_ENV }); else await main(); } catch (error) { console.error(error.message); process.exit(1); }
}
