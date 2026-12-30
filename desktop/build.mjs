import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const desktop = path.dirname(fileURLToPath(import.meta.url));
export const TIMESTAMP = 'http://time.certum.pl';
const KITS = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';

export function signCommand(signtool, thumbprint) {
  return { cmd: signtool, args: ['sign', '/sha1', thumbprint, '/fd', 'sha256', '/tr', TIMESTAMP, '/td', 'sha256', '%1'] };
}

// The certificate's identity comes only from the environment (GitHub secrets in Actions) and is never printed.
export function pickCert(certs, { thumbprint, subject }, now = Date.now()) {
  if (!thumbprint && !subject) throw new Error('REXDESK_SIGN=1 needs REXDESK_SIGN_THUMBPRINT or REXDESK_SIGN_SUBJECT.');
  const usable = certs.filter(cert => new Date(cert.NotAfter).getTime() > now);
  const wanted = thumbprint && thumbprint.replace(/[^0-9a-f]/gi, '').toUpperCase();
  const matches = wanted ? usable.filter(c => c.Thumbprint.toUpperCase() === wanted) : usable.filter(c => c.Subject.toLowerCase().includes(subject.toLowerCase()));
  if (!matches.length) throw new Error('No valid code signing certificate matching REXDESK_SIGN_THUMBPRINT or REXDESK_SIGN_SUBJECT in CurrentUser\\My. Is SimplySign Desktop logged in?');
  return matches.sort((a, b) => new Date(b.NotAfter) - new Date(a.NotAfter))[0];
}

export function findSigntool(env = process.env, kits = KITS) {
  if (env.REXDESK_SIGNTOOL) {
    if (!existsSync(env.REXDESK_SIGNTOOL)) throw new Error(`REXDESK_SIGNTOOL does not exist: ${env.REXDESK_SIGNTOOL}`);
    return env.REXDESK_SIGNTOOL;
  }
  const versions = existsSync(kits) ? readdirSync(kits).filter(name => /^10\./.test(name)) : [];
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const version of versions) {
    const tool = path.join(kits, version, 'x64', 'signtool.exe');
    if (existsSync(tool)) return tool;
  }
  throw new Error('signtool.exe not found: install the Windows SDK or set REXDESK_SIGNTOOL.');
}

export function storeCerts() {
  // Only certificates usable for code signing (EKU 1.3.6.1.5.5.7.3.3) whose key is reachable; SimplySign exposes its cloud key this way.
  // The store is read through .NET, not the Cert: drive: a PowerShell 7 step hands its module path to powershell.exe, which then has no Cert: drive.
  const script = "$s = New-Object System.Security.Cryptography.X509Certificates.X509Store('My', 'CurrentUser'); $s.Open('ReadOnly'); @($s.Certificates | Where-Object { $_.HasPrivateKey -and ($_.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' -and $_.EnhancedKeyUsages.Value -contains '1.3.6.1.5.5.7.3.3' }) } | Select-Object Thumbprint, Subject, @{n='NotAfter';e={$_.NotAfter.ToString('o')}}) | ConvertTo-Json";
  const env = { ...process.env }; delete env.PSModulePath;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env }).trim();
  if (!out) return [];
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? parsed : [parsed];
}

export function signArgs(env = process.env, platform = process.platform, find = { storeCerts, findSigntool }) {
  if (env.REXDESK_SIGN !== '1' || platform !== 'win32') return [];
  const cert = pickCert(find.storeCerts(), { thumbprint: env.REXDESK_SIGN_THUMBPRINT, subject: env.REXDESK_SIGN_SUBJECT });
  const signtool = find.findSigntool(env);
  console.log('Signing the Windows app and installer with the certificate from the Windows store.');
  return ['--config', JSON.stringify({ bundle: { windows: { signCommand: signCommand(signtool, cert.Thumbprint) } } })];
}

// On Windows every version lies in a folder of its own beside rex-desk.exe (src-tauri/src/versions.rs reads them), so an update never
// touches the one that runs. An installer is told where files go by the settings alone.
export function buildSettings(sign, version, platform = process.platform) {
  const settings = sign.length ? JSON.parse(sign[1]) : {};
  if (platform === 'win32') settings.bundle = { ...settings.bundle, resources: { 'payload/': `versions/${version}/` } };
  return Object.keys(settings).length ? ['--config', JSON.stringify(settings)] : [];
}

// Programs and native files that go into the app beside rex-desk.exe: Windows may refuse one without a signature (Smart App Control).
export function signFiles(files, { env = process.env, platform = process.platform, find, run = spawnSync } = {}) {
  const sign = signArgs(env, platform, find);
  if (!sign.length) return;
  const { cmd, args } = JSON.parse(sign[1]).bundle.windows.signCommand;
  // signtool's own words name the certificate, so they stay out of the log.
  for (const file of files) if (run(cmd, args.map(arg => arg === '%1' ? file : arg), { stdio: 'ignore' }).status !== 0) throw new Error(`Could not sign ${path.basename(file)}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tauri = path.join(desktop, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  const sign = signArgs(), { version } = JSON.parse(readFileSync(path.join(desktop, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const result = spawnSync(process.execPath, [tauri, 'build', ...buildSettings(sign, version), ...process.argv.slice(2)], { cwd: desktop, stdio: 'inherit' });
  // tauri signs rex-desk.exe before packing it, then writes the unpatched, unsigned copy back; the portable zip takes that one, so sign it again.
  if (result.status === 0 && sign.length) {
    const { cmd, args } = JSON.parse(sign[1]).bundle.windows.signCommand;
    const exe = path.join(process.env.CARGO_TARGET_DIR || path.join(desktop, 'src-tauri', 'target'), 'release', 'rex-desk.exe');
    const again = spawnSync(cmd, args.map(arg => arg === '%1' ? exe : arg), { stdio: 'inherit' });
    if (again.status !== 0) process.exit(again.status ?? 1);
  }
  process.exit(result.status ?? 1);
}
