import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { checkRun, leaks } from '../desktop/check-log.mjs';

const folder = '.github/workflows', files = readdirSync(folder).filter(name => /\.ya?ml$/.test(name));

// Steps that would put a signing identity or a secret into a public build log.
function risky(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n'), hidden = new Set(['REXDESK_SIGN_THUMBPRINT', 'REXDESK_SIGN_SUBJECT']);
  for (const line of lines) { const name = line.match(/^\s*(\w+): .*\$\{\{[^}]*\bsecrets\.\w+ *(?:\|\|[^}]*)?\}\}/)?.[1]; if (name) hidden.add(name); }
  const value = new RegExp(String.raw`\$\{\{[^}]*(?:secrets\.|thumbprint|subject)|\$(?:env:|\{(?:env:)?)?(?:CERTUM_(?!READY)\w+|${[...hidden].join('|')})\b|\.(?:Thumbprint|Subject)\b`, 'i');
  // GitHub masks a secret itself in the header of later steps, not what is worked out from it, like a certificate's name.
  const identity = /thumbprint|subject/i;
  return lines.flatMap((line, at) => {
    // { echo a; echo b; } >> file: every echo in the group goes to the file.
    const code = line.replace(/^\s*#.*$/, '').replace(/\{ ((?:echo [^;]*; )+)\} *(>+ *\S+)/g, (_, said, to) => said.replaceAll(';', ` ${to};`)), found = [];
    if (/\bverify\b.*\s[/-]v\b/i.test(code)) found.push('signtool details');
    if (/\bcertutil\b|\bCert:|Get-AuthenticodeSignature|security find-certificate/i.test(code)) found.push('certificate dump');
    if (/uses: *["']?jay0lee\/certum-cloud-code-sign/i.test(code)) found.push('an action that prints the certificate');
    if (/\bprintenv\b|\bset -[a-z]*x|(?:Get-ChildItem|gci|dir|ls) env:/i.test(code)) found.push('all variables');
    for (const [, words, rest] of code.matchAll(/\b(?:echo|printf|Write-Host|Write-Output|Out-Host)\b((?:"[^"]*"|'[^']*'|[^|>;"'])*)(\|(?!\|)|>+ *\S+)?/gi)) {
      if (value.test(words) && (!rest || /GITHUB_/.test(rest) && identity.test(words))) found.push('a secret said aloud');
    }
    if (/^\s*(?:- run: *|run: *)?"[^"]*"\s*>> *\$env:GITHUB_(?:ENV|OUTPUT|STEP_SUMMARY)/.test(code) && identity.test(code)) found.push('a secret handed to later steps');
    return found.map(what => `${at + 1}: ${what}`);
  });
}

test('no workflow step can print who signs, or a secret, into the public log', () => {
  assert.ok(files.includes('desktop.yml'));
  for (const file of files) assert.deepEqual(risky(readFileSync(`${folder}/${file}`, 'utf8')), [], file);
});

test('a planted step that prints the certificate or a secret is caught', () => {
  const clean = readFileSync(`${folder}/desktop.yml`, 'utf8');
  for (const bad of [
    'foreach ($file in $files) { & $signtool.FullName verify /pa /v $file }', 'signtool.exe verify -v app.exe', 'certutil -dump app.cer', 'Get-ChildItem Cert:\\CurrentUser\\My',
    'Get-AuthenticodeSignature app.exe', 'uses: jay0lee/certum-cloud-code-sign@v1', 'echo "$CERTUM_CERT_SUBJECT"', 'Write-Host "Signed by $($cert.Subject)"', 'Write-Host $env:CERTUM_CERT_SHA1',
    'echo ${{ secrets.CERTUM_CERT_SHA1 }}', 'echo "$P12_PASSWORD"', 'echo "SIGNER=$CERTUM_CERT_SUBJECT" >> "$GITHUB_ENV"', '"T=${{ steps.certum.outputs.cert-thumbprint }}" >> $env:GITHUB_ENV', 'printenv', 'set -x', 'Get-ChildItem env:',
  ]) assert.equal(risky(`${clean}\n          ${bad}\n`).length, 1, bad);
});

// Built from pieces, so no scanner takes this file for a real leak.
const signer = { subject: 'CN="Open Source Developer Dara Example", O=Open Source Developer, C=KH', thumbprints: ['AB12'.repeat(10)] };
const planted = {
  'signing name': 'by dara example', thumbprint: 'SHA1 hash: AB 12 '.padEnd(14) + 'ab12'.repeat(9), 'certificate details': 'Subject: CN=Someone, O=Else', 'private key': '-----BEGIN RSA ' + 'PRIVATE KEY-----',
  'one-time code address': 'otpauth' + '://totp/x?secret=1', token: 'gh' + 'p_' + 'a1B2'.repeat(9),
};

test('the last job finds each kind of leak in a log and says only how often', async () => {
  const quiet = 'REXDESK_SIGN_THUMBPRINT: ***\nSigned: rex-desk.exe\nCERTUM_OTP_URI is not an otpauth:// URI with a secret.';
  assert.deepEqual(Object.values(leaks(quiet, signer)), [0, 0, 0, 0, 0, 0]);
  const job = { id: 1, name: 'build windows', status: 'completed', conclusion: 'success', runner_id: 5 }, look = (log, extra = {}) => { const said = []; return checkRun({ jobs: [job], readLog: async () => log, signer, say: line => said.push(line), ...extra }).then(problems => ({ problems, said: said.join('\n') })); };
  assert.deepEqual((await look(quiet)).problems, []);
  for (const [what, text] of Object.entries(planted)) {
    const { problems, said } = await look(`${quiet}\n${text}`);
    assert.deepEqual(problems, [`"build windows" shows a ${what} 1 times`]);
    assert.ok(!said.includes(text) && !/dara/i.test(said + problems), what);
  }
});

test('the last job never passes on logs or a signer it could not read', async () => {
  const say = () => {}, job = { id: 1, name: 'build', status: 'completed', conclusion: 'failure', runner_id: 5 };
  assert.match((await checkRun({ jobs: [job], readLog: async () => { throw new Error('404'); }, signer, say }))[0], /could not be read/);
  assert.match((await checkRun({ jobs: [job], readLog: async () => '', signer, say }))[0], /is empty/);
  assert.match((await checkRun({ jobs: [], readLog: async () => 'x', signer, say }))[0], /no finished job/);
  assert.match((await checkRun({ jobs: [job], readLog: async () => 'x', signer: {}, mustKnowSigner: true, say }))[0], /signer could not be read/);
  assert.deepEqual(await checkRun({ jobs: [job, { ...job, name: 'no machine', runner_id: 0 }, { ...job, conclusion: 'skipped' }], readLog: async () => 'x', signer, say }), []);
});

test('the log check runs last, whatever happened before it', () => {
  const workflow = readFileSync(`${folder}/desktop.yml`, 'utf8').replace(/\r\n/g, '\n'), jobs = [...workflow.slice(workflow.indexOf('\njobs:\n')).matchAll(/^ {2}([\w-]+):$/gm)].map(found => found[1]);
  const last = workflow.slice(workflow.indexOf('\n  check-logs:'));
  assert.equal(jobs.at(-1), 'check-logs');
  assert.deepEqual(last.match(/needs: \[(.*)\]/)[1].split(', ').sort(), jobs.slice(0, -1).sort());
  assert.match(last, /^ {4}if: always\(\)$/m);
});
