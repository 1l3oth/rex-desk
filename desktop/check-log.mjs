// The last job of the desktop build: reads the logs of this run's own finished jobs and fails when one shows who signs, a
// key or a token. The signer is read from the installer this run built, never from the repository. Only counts are printed.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SHAPES = {
  'certificate details': /Issued to: |\bCN=[^,\r\n]+, ?(?:O|OU|L|S|ST|C|SERIALNUMBER)=|Developer ID Application: \S/g,
  'private key': /-----BEGIN [A-Z ]*PRIVATE KEY/g,
  'one-time code address': /otpauth:\/\/\w+\//gi,
  token: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|npm_[A-Za-z0-9]{30,}|sk-[\w-]{20,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|xox[a-z]-[\w-]{10,}|eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,})/g,
};
const squash = text => text.toLowerCase().replace(/[\s:-]/g, '');
const count = (text, word) => word ? text.split(word).length - 1 : 0;

// signer: { subject, thumbprints }. An open source certificate puts "Open Source Developer" before the person's name.
export function leaks(log, { subject = '', thumbprints = [] } = {}) {
  const name = subject.match(/CN="?([^",]+)/)?.[1].trim() || '', person = name.replace(/^Open Source Developer,? */i, '');
  const found = { 'signing name': count(log.toLowerCase(), (person || name).toLowerCase()) };
  const flat = squash(log), prints = [...new Set(thumbprints.map(squash).filter(Boolean))];
  found.thumbprint = prints.reduce((sum, print) => sum + count(flat, print), 0);
  for (const [what, shape] of Object.entries(SHAPES)) found[what] = [...log.matchAll(shape)].length;
  return found;
}

// Read through .NET: a PowerShell 7 step leaves powershell.exe without its signature commands.
function signerOf(file) {
  const script = "$c = [System.Security.Cryptography.X509Certificates.X509Certificate]::CreateFromSignedFile($env:SIGNED_FILE); ConvertTo-Json @{ subject = $c.Subject; thumbprint = $c.GetCertHashString() }";
  const { subject, thumbprint } = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: { ...process.env, SIGNED_FILE: path.resolve(file) }, stdio: ['ignore', 'pipe', 'ignore'] }));
  if (!subject || !thumbprint) throw new Error('no signer');
  return { subject, thumbprint };
}

export async function checkRun({ jobs, readLog, signer, mustKnowSigner, say = console.log }) {
  const problems = [];
  if (!signer?.subject) { say('The signer of this run is not known, so only the shape of a certificate, key or token is looked for.'); if (mustKnowSigner) problems.push('the signer could not be read from the installer'); }
  // A job GitHub skipped, or never found a machine for, has no log.
  const ran = jobs.filter(job => job.status === 'completed' && job.conclusion !== 'skipped' && job.runner_id);
  if (!ran.length) problems.push('no finished job to read');
  for (const job of ran) {
    const title = job.name.replace(/\s+/g, ' ').slice(0, 40);
    let log; try { log = await readLog(job); } catch { problems.push(`the log of "${title}" could not be read`); continue; }
    if (!log.trim()) { problems.push(`the log of "${title}" is empty`); continue; }
    const found = leaks(log, signer);
    say(`${title}: ${Object.entries(found).map(([what, times]) => `${what} ${times}`).join(', ')}`);
    for (const [what, times] of Object.entries(found)) if (times) problems.push(`"${title}" shows a ${what} ${times} times`);
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: run, GITHUB_TOKEN: token, CERTUM_CERT_SHA1: sha1 = '' } = process.env, folder = process.argv[2];
  const api = async route => { const answer = await fetch(`https://api.github.com/repos/${repository}/actions/${route}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(60_000) }); if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`); return answer; };
  // GitHub hands out a log a little after its job ends.
  const readLog = async job => { for (let tries = 1; ; tries++) { try { return await (await api(`jobs/${job.id}/logs`)).text(); } catch (error) { if (tries >= 6) throw error; await new Promise(resolve => setTimeout(resolve, 10_000)); } } };
  const { jobs } = await (await api(`runs/${run}/jobs?per_page=100`)).json();
  const built = existsSync(folder) ? readdirSync(folder, { recursive: true }).find(name => name.endsWith('.exe')) : '';
  let signer = { subject: '', thumbprints: [sha1] };
  if (built) try { const { subject, thumbprint } = signerOf(path.join(folder, built)); signer = { subject, thumbprints: [sha1, thumbprint] }; } catch { /* said by checkRun */ }
  const problems = await checkRun({ jobs, readLog, signer, mustKnowSigner: Boolean(sha1 && built) });
  for (const problem of problems) console.error(`::error::${problem}`);
  if (problems.length) process.exit(1);
  console.log('No signer, key or token in the logs of this run.');
}
