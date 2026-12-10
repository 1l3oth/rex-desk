import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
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
