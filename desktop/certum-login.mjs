// Logs SimplySign Desktop in on a GitHub Windows runner with no person present, so the Certum cloud certificate shows up in
// CurrentUser\My and signtool can sign with it. The one-time code is made here from CERTUM_OTP_URI (the otpauth:// URI of the
// SimplySign token) and typed into the login window, the way a person would. Nothing secret is ever printed: the code is
// masked in the log first. When the certificate is there, REXDESK_SIGN=1 and its thumbprint go to GITHUB_ENV for build.mjs.
import { createHmac } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';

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
const focus = id => ps(`$w = New-Object -ComObject WScript.Shell; [void]$w.AppActivate(${Number(id)})`);
const hasCert = sha1 => ps(`[bool](Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.Thumbprint -eq '${sha1}' -and $_.HasPrivateKey })`) === 'True';

async function main() {
  const { CERTUM_OTP_URI: uri, CERTUM_USERNAME: user, CERTUM_CERT_SHA1: rawSha1, SIMPLYSIGN_EXE: exe = 'C:\\Program Files\\Certum\\SimplySign Desktop\\SimplySignDesktop.exe' } = process.env;
  if (!uri || !user || !rawSha1) throw new Error('CERTUM_OTP_URI, CERTUM_USERNAME and CERTUM_CERT_SHA1 are all needed.');
  const sha1 = rawSha1.replace(/[^0-9a-f]/gi, '').toUpperCase(), otp = parseOtpUri(uri);
  for (let attempt = 1; attempt <= 3 && !hasCert(sha1); attempt++) {
    // The first start runs SimplySign in the tray; a second start opens its login window.
    for (let i = 0; i < 2; i++) { spawn(exe, [], { detached: true, stdio: 'ignore' }).unref(); await sleep(4000); }
    let id = ''; for (let i = 0; i < 10 && !(id = loginWindow()); i++) await sleep(1000);
    if (!id) { console.log(`SimplySign login window did not open (try ${attempt}).`); continue; }
    const left = otp.period - Math.floor(Date.now() / 1000) % otp.period;
    if (left < 12) await sleep((left + 1) * 1000);
    const code = totp(otp); console.log(`::add-mask::${code}`);
    focus(id); await sleep(400);
    send('^a'); send(literal(user)); await sleep(200);
    send('{TAB}'); send('^a'); send(code); await sleep(200);
    focus(id); send('{ENTER}');
    for (let i = 0; i < 30 && !hasCert(sha1); i++) await sleep(2000);
    if (!hasCert(sha1)) { console.log(`The certificate is not in CurrentUser\\My yet (try ${attempt}).`); send('{ENTER}'); send('{ESC}'); }
  }
  if (!hasCert(sha1)) throw new Error('SimplySign Desktop did not log in: the certificate never reached CurrentUser\\My.');
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `REXDESK_SIGN=1\nREXDESK_SIGN_THUMBPRINT=${sha1}\n`);
  console.log('SimplySign Desktop is logged in; the code signing certificate is ready.');
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('certum-login.mjs')) main().catch(error => { console.error(error.message); process.exit(1); });
