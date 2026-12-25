import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import path from 'node:path';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { callAccountApi } from '../src/rexdesk-account.js';
import { failReason, prepareNetwork, reach } from '../src/reach.js';
import { temporary } from './helpers.js';

const API = 'https://accounts.test';
const failed = (code, extra = {}) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code, ...extra }) });
const OFFICE = `-----BEGIN CERTIFICATE-----
MIIDHzCCAgegAwIBAgIUSBlT0Y73pMGYTDUhfSurC2oUznkwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MB4XDTI2MTIyMzAxNDkwNFoXDTI2MTIy
NTAxNDkwNFowFDESMBAGA1UEAwwJbG9jYWxob3N0MIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAjFu/5eAdPaYmobzhmroqigoiD7r4hsvVUilK7FFTAQIt
zXOxRskPHMOjbs23dF/mT0kfr39CHQ/iB33ZcupsLf2pqXDfAulxExl4DkxdJfh1
0c9a/gwuXTRKnswwCRVVuU3o5ABz5XmykPxAgk+1uTcenUfdZ/LEQfydDv2MIzno
Nxsc5lq3rmjBb8TlbhQHFWcDJcYOnp3q82LlPThECX2B3hiWFTFiIQMpPKoWcQjL
1LV2py4nLV1WuIia6yjYVpRuPdC6NPDUZVsffPC6fw0KN6lt4qWOA1/c+AJQ4NhD
Rm/o1mbPqOqGoitTALZam9xoaxTadIfrtvgwm8hoRQIDAQABo2kwZzAdBgNVHQ4E
FgQUHq1APek0XCdhwnhZ0TDdwX25GDUwHwYDVR0jBBgwFoAUHq1APek0XCdhwnhZ
0TDdwX25GDUwDwYDVR0TAQH/BAUwAwEB/zAUBgNVHREEDTALgglsb2NhbGhvc3Qw
DQYJKoZIhvcNAQELBQADggEBAEK42QqkVUN8kyTlGs4vGWZDY4zykayoT3DNMHi6
IsBKlX4GBPeSJYPkMXhDFjEm3Qg8LOAV7rm9btPz/emcaJVF7TOMf8oMMcRt3Y/E
GdfTdhWcUncfIFCsywaKjIlRJIUsR0eKeVUJ8Tm8K5J3k0wrCgF6GvDJq6TF+b2z
ViYokwieCWHXMeURAi959sde/tgIFoNqUO4X8VJ37Cyvprwm/47bdFGzcfBRoZoc
eKkyVX9UZmpdfpEpPEymErBXq8gEDPp1xf6/AFfjpWSt+hrQ8kXxf3QOLI7kRKSH
6LEthPELw7NLAmk0iPY2TE+IHobNN6kRV9i506Y3bJ2bskg=
-----END CERTIFICATE-----
`;

test('a slow line gets 5 seconds for each address, and this computer\'s own certificates are trusted next to the usual ones', () => {
  const before = { wait: net.getDefaultAutoSelectFamilyAttemptTimeout(), certs: tls.getCACertificates('default') };
  try {
    prepareNetwork({ system: [OFFICE] });
    assert.equal(net.getDefaultAutoSelectFamilyAttemptTimeout(), 5000);
    const print = item => new X509Certificate(item).fingerprint256, now = tls.getCACertificates('default').map(print);
    assert.ok(now.includes(print(OFFICE)), 'the office certificate is trusted');
    assert.ok(before.certs.every(item => now.includes(print(item))), 'and none of the usual ones is lost');
  } finally { net.setDefaultAutoSelectFamilyAttemptTimeout(before.wait); tls.setDefaultCACertificates(before.certs); }
});

test('a call that never left is sent once more; one that may have arrived is never sent twice', async () => {
  let sent = 0;
  assert.equal(await reach(async () => { if (++sent === 1) throw failed('ENOTFOUND'); return 'answer'; }, { wait: 1 }), 'answer'); assert.equal(sent, 2);
  for (const error of [failed('ECONNRESET'), failed('ETIMEDOUT', { syscall: 'read' }), new DOMException('timeout', 'TimeoutError'), failed('SELF_SIGNED_CERT_IN_CHAIN')]) {
    sent = 0; await assert.rejects(reach(async () => { sent++; throw error; }, { wait: 1 })); assert.equal(sent, 1, failReason(error));
  }
});

test('a failed call says why, in the error and in the log, and never writes a file name or a key', async () => {
  const lines = [], log = console.error; console.error = line => lines.push(String(line));
  try { await assert.rejects(callAccountApi(async () => { throw failed('CERT_UNTRUSTED'); }, API, 'GET', '/v1/files/private-name.txt', { token: 'secret-key' }), error => error.reason === 'CERT_UNTRUSTED'); }
  finally { console.error = log; }
  assert.equal(lines.length, 1); assert.match(lines[0], /GET \/v1\/files CERT_UNTRUSTED/); assert.doesNotMatch(lines[0], /private-name|secret-key/);
  const both = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new AggregateError([Object.assign(new Error('x'), { code: 'ENETUNREACH' })]), { code: undefined }) });
  assert.equal(failReason(both), 'ENETUNREACH');
});

test('when only Rex Desk cannot connect, the sign-in never says the person is offline, in any language, and Try again signs in', async () => {
  let blocked = true;
  const codes = new Map(), reply = (status, data) => ({ status, ok: status < 300, json: async () => data });
  const accountFetcher = async (url, options = {}) => {
    const route = `${options.method || 'GET'} ${String(url).replace(API, '')}`;
    if (blocked) throw failed('SELF_SIGNED_CERT_IN_CHAIN');
    if (route === 'POST /desktop/exchange') { const { code, verifier } = JSON.parse(options.body); if (codes.get(code) !== createHash('sha256').update(verifier).digest('base64url')) return reply(400, { error: { message: 'bad code' } }); return reply(200, { token: 'session-1', expiresAt: new Date(Date.now() + 86400000).toISOString(), user: { id: 'u1', email: 'person@example.com', name: 'Test Person', image: null } }); }
    if (route === 'GET /v1/me') return reply(200, { user: { id: 'u1', email: 'person@example.com' }, plan: 'free', sync: { on: false } });
    return reply(404, { error: { message: 'nothing here' } });
  };
  const previous = process.env.REX_DATA_DIR; process.env.REX_DATA_DIR = temporary('reach-signin');
  let app; try { app = await createApp({ port: 0, requireAccount: true, accountFetcher, accountApi: API }); } finally { if (previous === undefined) delete process.env.REX_DATA_DIR; else process.env.REX_DATA_DIR = previous; }
  const browser = await chromium.launch(), shots = process.env.REACH_SHOTS || '';
  if (shots) mkdirSync(shots, { recursive: true });
  try {
    for (const [lang, title] of [['en', /could not connect/], ['km', /មិនអាចភ្ជាប់បានទេ/], ['ko', /연결하지 못했어요/]]) for (const [size, viewport] of [['computer', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]]) {
      blocked = true;
      const context = await browser.newContext({ viewport }); 
      await context.addInitScript(code => { localStorage.setItem('rex-lang', code); window.open = () => null; }, lang); // a real sign-in window would leave this page asleep behind it
      const page = await context.newPage(); await page.goto(`${app.address}/signin`);
      const signIn = async () => {
        const started = page.waitForResponse(answer => answer.url().endsWith('/api/auth/account-start'));
        await page.locator('[data-provider="google"]').click();
        const link = new URL((await (await started).json()).url), code = `code-${codes.size + 1}`; codes.set(code, link.searchParams.get('challenge'));
        await fetch(`http://127.0.0.1:${link.searchParams.get('port')}/?${new URLSearchParams({ code, state: link.searchParams.get('state') })}`);
      };
      await signIn();
      const card = page.locator('#signin'); await card.getByText(title).first().waitFor();
      const text = await card.innerText(); assert.doesNotMatch(text, /offline|needs the internet|គ្មានអ៊ីនធឺណិត|오프라인/i, lang); assert.match(text, /SELF_SIGNED_CERT_IN_CHAIN/);
      assert.ok(await page.evaluate(() => { const box = document.querySelector('#signin .door-words').getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; }), `${lang} ${size}: the page fits`);
      if (shots) await page.screenshot({ path: path.join(shots, `${size}-${lang}.png`) });
      blocked = false;
      await card.locator('[data-do="again"]').click(); await signIn();
      await page.locator('#si-form[data-mode="create"]').waitFor();
      await page.locator('[data-do="not-you"]').click(); await page.locator('[data-provider="google"]').waitFor(); // signed out again for the next one
      await context.close();
    }
  } finally { await browser.close(); await app.close(); }
});
