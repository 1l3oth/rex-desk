import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Accounts } from '../src/accounts.js';
import { createDpapi } from '../src/native.js';

// Microsoft Defender for Endpoint raised a High "Suspicious DPAPI Activity" (credential access) incident on a company PC:
// node.exe src/server.js started powershell.exe, which loaded System.Security and called ProtectedData to seal "stay signed
// in". That is how password stealers read saved browser passwords. DPAPI and the kernel32 calls that ran on their own in the
// background now go through the app's own signed program, and nothing in src/ may bring them back to PowerShell.
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const files = readdirSync(src, { recursive: true }).filter(name => name.endsWith('.js')).map(name => [name, readFileSync(path.join(src, name), 'utf8')]);

test('nothing in src/ runs DPAPI, browser credential stores or background kernel32 calls through PowerShell', () => {
  const banned = [
    [/ProtectedData/, 'DPAPI through .NET ProtectedData'],
    [/AssemblyName\s+System\.Security\b/, 'loading System.Security (DPAPI) into PowerShell'],
    [/Crypt(?:Un)?ProtectData/, 'a DPAPI call (only the app program, desktop/src-tauri/src/native.rs, may make it)'],
    [/Login Data|encrypted_key|Web Data/, 'reading a browser password store'],
    [/DllImport\([^)]*kernel32/, 'kernel32 calls compiled into PowerShell (OpenProcess, working set, execution state)'],
  ];
  const found = files.flatMap(([name, text]) => banned.filter(([pattern]) => pattern.test(text)).map(([, what]) => `${name}: ${what}`));
  assert.deepEqual(found, []);
});

test('stay signed in on Windows seals through the app program, and a key sealed by an older version still opens', async () => {
  const calls = [];
  const run = async (program, args, data) => {
    calls.push([program, ...args]);
    if (args[0] === '--rex-seal') return Buffer.concat([Buffer.from('sealed:'), data]);
    if (!data.subarray(0, 7).equals(Buffer.from('sealed:'))) throw Object.assign(new Error('Windows could not open the key.'), { code: 3, refused: true });
    return data.subarray(7);
  };
  const root = mkdtempSync(path.join(os.tmpdir(), 'rex-desk-dpapi-'));
  const dpapi = createDpapi({ program: 'C:\\Rex Desk\\rex-desk.exe', run });
  const first = new Accounts(root, { platform: 'win32', dpapi });
  assert.equal(first.canRemember, true);
  const { entry, vaultKey } = first.create('win@example.com', 'correct horse battery');
  await first.remember(entry.id, vaultKey);
  const back = await new Accounts(root, { platform: 'win32', dpapi }).rememberedSession();
  assert.ok(back.vaultKey.equals(vaultKey), 'a restart opens the same key');
  assert.ok(calls.every(([program]) => program === 'C:\\Rex Desk\\rex-desk.exe'), 'never powershell.exe');
  // A run from a checkout has no program: it keeps the choice (does not forget it) and starts at the sign-in.
  const checkout = new Accounts(root, { platform: 'win32', dpapi: null });
  assert.equal(checkout.canRemember, false);
  assert.equal(await checkout.rememberedSession(), null);
  assert.ok(checkout.workspaces[0].remembered, 'still remembered for the installed app');
  // Only Windows refusing the key forgets it.
  const other = new Accounts(root, { platform: 'win32', dpapi });
  other.workspaces[0].remembered = Buffer.from('from another Windows user').toString('base64'); other.save();
  assert.equal(await new Accounts(root, { platform: 'win32', dpapi }).rememberedSession(), null);
  assert.equal(new Accounts(root, { platform: 'win32', dpapi }).workspaces[0].remembered, undefined);
});
