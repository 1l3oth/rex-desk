import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { signArgs, pickCert, findSigntool, TIMESTAMP } from '../desktop/build.mjs';
import { temporary } from './helpers.js';

const certs = [
  { Thumbprint: 'AA11', Subject: 'CN=Old Developer', NotAfter: '2020-01-01T00:00:00Z' },
  { Thumbprint: 'BB22', Subject: 'CN=Open Source Developer Example, O=Open Source Developer', NotAfter: '2027-06-01T00:00:00Z' },
  { Thumbprint: 'CC33', Subject: 'CN=Open Source Developer Example, O=Open Source Developer', NotAfter: '2028-06-01T00:00:00Z' },
];
const fakes = { storeCerts: () => certs, findSigntool: () => 'C:\\Kits\\signtool.exe' };
const now = Date.parse('2026-12-10');

test('signing off leaves the tauri build untouched, on any platform', () => {
  const store = () => { throw new Error('store read while signing is off'); };
  assert.deepEqual(signArgs({}, 'win32', { storeCerts: store, findSigntool: store }), []);
  assert.deepEqual(signArgs({ REXDESK_SIGN: '0', REXDESK_SIGN_THUMBPRINT: 'BB22' }, 'win32', { storeCerts: store, findSigntool: store }), []);
  assert.deepEqual(signArgs({ REXDESK_SIGN: '1', REXDESK_SIGN_THUMBPRINT: 'BB22' }, 'darwin', { storeCerts: store, findSigntool: store }), []);
});

test('signing on hands tauri a store signtool command with a SHA256 Certum timestamp', () => {
  const args = signArgs({ REXDESK_SIGN: '1', REXDESK_SIGN_THUMBPRINT: 'bb 22' }, 'win32', fakes);
  assert.equal(args[0], '--config');
  assert.deepEqual(JSON.parse(args[1]).bundle.windows.signCommand, {
    cmd: 'C:\\Kits\\signtool.exe',
    args: ['sign', '/sha1', 'BB22', '/fd', 'sha256', '/tr', TIMESTAMP, '/td', 'sha256', '%1'],
  });
  assert.equal(TIMESTAMP, 'http://time.certum.pl');
  assert.doesNotMatch(args[1], /\.pfx|\/f\b|\/p\b/i);
});

test('the certificate is picked by thumbprint, or by subject as the one valid longest, never an expired one', () => {
  assert.equal(pickCert(certs, { thumbprint: 'cc33' }, now).Thumbprint, 'CC33');
  assert.equal(pickCert(certs, { subject: 'open source developer example' }, now).Thumbprint, 'CC33');
  assert.throws(() => pickCert(certs, { thumbprint: 'AA11' }, now), /SimplySign/);
  assert.throws(() => pickCert(certs, { subject: 'Old Developer' }, now), /SimplySign/);
  assert.throws(() => pickCert([], { subject: 'Example' }, now), /SimplySign/);
  assert.throws(() => pickCert(certs, {}, now), /REXDESK_SIGN_THUMBPRINT or REXDESK_SIGN_SUBJECT/);
});

test('a missing certificate stops the build without printing which one was asked for', () => {
  assert.throws(() => signArgs({ REXDESK_SIGN: '1', REXDESK_SIGN_SUBJECT: 'Secret Name' }, 'win32', { ...fakes, storeCerts: () => [] }), error => !error.message.includes('Secret Name'));
  assert.throws(() => signArgs({ REXDESK_SIGN: '1', REXDESK_SIGN_THUMBPRINT: 'DEAD' }, 'win32', { ...fakes, storeCerts: () => [] }), error => !error.message.includes('DEAD'));
});

test('signtool comes from REXDESK_SIGNTOOL, else the newest Windows SDK', () => {
  const kits = temporary('kits');
  for (const version of ['10.0.17134.0', '10.0.19041.0', '10.0.22621.0']) mkdirSync(path.join(kits, version, 'x64'), { recursive: true });
  for (const version of ['10.0.17134.0', '10.0.19041.0']) writeFileSync(path.join(kits, version, 'x64', 'signtool.exe'), '');
  assert.equal(findSigntool({}, kits), path.join(kits, '10.0.19041.0', 'x64', 'signtool.exe'));
  const own = path.join(kits, 'own.exe'); writeFileSync(own, '');
  assert.equal(findSigntool({ REXDESK_SIGNTOOL: own }, kits), own);
  assert.throws(() => findSigntool({}, path.join(kits, 'none')), /signtool\.exe not found/);
});

test('the CI login makes the same one-time code as the RFC 6238 SHA-256 example, from an otpauth URI', async () => {
  const { totp, parseOtpUri } = await import('../desktop/certum-login.mjs');
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bytes = Buffer.from('12345678901234567890123456789012');
  let bits = '', secret = ''; for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) secret += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  const otp = parseOtpUri(`otpauth://totp/Certum:me?secret=${secret}&algorithm=SHA256&digits=8&period=30&issuer=Certum`);
  assert.equal(totp(otp, 59_000), '46119246');
  assert.equal(totp(otp, 1111111109_000), '68084774');
  assert.equal(totp({ ...parseOtpUri(`otpauth://totp/x?secret=${secret}`) }, 59_000), '119246');
  assert.throws(() => parseOtpUri('https://example.com/?secret=AB'), /otpauth/);
});

test('the signature check says signed or not per file, fails on one unsigned file, and never names the certificate', async () => {
  const { checkSigned } = await import('../desktop/check-signed.mjs');
  const said = [], say = line => said.push(line);
  checkSigned(['a/app.exe', 'a/setup.msi'], { run: () => 0, say });
  assert.deepEqual(said, ['Signed: app.exe', 'Signed: setup.msi']);
  assert.throws(() => checkSigned(['app.exe', 'setup.msi'], { run: file => file === 'app.exe' ? 0 : 1, say }), /Not signed: setup\.msi/);
  assert.throws(() => checkSigned(['app.exe'], { run: () => null, say }), /Not signed/);
  assert.throws(() => checkSigned([], { say }), /No files/);
});

test('the real signtool turns down an unsigned file and says nothing itself', t => {
  try { findSigntool(); } catch { t.skip('no Windows SDK here'); return; }
  const release = temporary('unsigned');
  for (const file of ['rex-desk.exe', 'bundle/nsis/setup.exe', 'bundle/msi/setup.msi']) { mkdirSync(path.dirname(path.join(release, file)), { recursive: true }); writeFileSync(path.join(release, file), 'MZ not signed'); }
  const ran = spawnSync(process.execPath, ['desktop/check-signed.mjs', release], { encoding: 'utf8' });
  assert.equal(ran.status, 1);
  assert.deepEqual(ran.stdout.trim().split(/\r?\n/), ['NOT signed: rex-desk.exe', 'NOT signed: setup.exe', 'NOT signed: setup.msi']);
  assert.equal(ran.stderr.trim(), '::error::Not signed: rex-desk.exe, setup.exe, setup.msi');
});

test('signing turns on once the certificate is there, and stops with its identity unsaid when it never comes', async () => {
  const { ready } = await import('../desktop/certum-login.mjs');
  const envFile = path.join(temporary('sign-env'), 'env'); let looks = 0;
  await ready({ sha1: 'aa 11', envFile }, { has: () => ++looks > 2, wait: () => {} });
  assert.equal(readFileSync(envFile, 'utf8'), 'REXDESK_SIGN=1\nREXDESK_SIGN_THUMBPRINT=AA11\n');
  await assert.rejects(ready({ sha1: 'AA11', envFile }, { has: () => false, wait: () => {}, tries: 2 }), error => !error.message.includes('AA11'));
});

test('the build workflow has no step that prints the certificate', () => {
  const workflow = readFileSync('.github/workflows/desktop.yml', 'utf8');
  assert.doesNotMatch(workflow, /verify \/pa/);
  assert.doesNotMatch(workflow, /uses: jay0lee\/certum-cloud-code-sign/);
  assert.match(workflow, /node desktop\/check-signed\.mjs desktop\/src-tauri\/target\/release/);
});
