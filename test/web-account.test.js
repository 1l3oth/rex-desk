import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebAccount, SignedInBrowsers, setupScript, removeScript, elevatedCommand, webAccountPaths, webStamp, browserParts, WEB_TASK } from '../src/web-account.js';
import { runBroker } from '../src/web-broker.js';
import { WebBrowsers } from '../src/web-browser.js';

// Signed-in websites in a separate hidden Windows account. The account itself is not made here (that needs Rex's OK and an
// admin prompt): the admin script is checked as text, and the helper runs in this process as this user, against a real
// Chromium and local fake sites, through the same one-time-key connection Rex Desk uses with the real account.
const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const serve = handler => new Promise(resolve => { const server = http.createServer(handler); server.listen(0, '127.0.0.1', () => resolve(server)); });
const OWNER = 'S-1-5-21-1111111111-2222222222-3333333333-1001';

function fakePaths() {
  const browsers = temporary('pw-browsers');
  for (const name of ['chromium-1200', 'chromium-1248', 'chromium_headless_shell-1248', 'ffmpeg-1011', 'winldd-1007']) mkdirSync(path.join(browsers, name));
  return webAccountPaths({ node: 'C:\\Program Files\\nodejs\\node.exe', browsers, handoff: path.join(temporary('handoff'), 'web', 'account'), runtime: 'C:\\Program Files\\Rex Desk Web', electron: false });
}

test('the admin script: a hidden plain account, its password only for Windows, the helper copied where only admins can change it', () => {
  const paths = fakePaths();
  assert.deepEqual(paths.parts, ['chromium-1248', 'chromium_headless_shell-1248', 'winldd-1007'], 'only the newest browser parts, no video tools');
  const script = setupScript({ owner: OWNER, paths, stamp: 'abc' });
  assert.match(script, /New-LocalUser -Name \$user/);
  for (const [, text] of script.matchAll(/-(?:Description|FullName) '([^']*)'/g)) assert.ok(text.length <= 48, `Windows takes at most 48 characters: ${text}`); assert.match(script, /Winlogon\\SpecialAccounts\\UserList/, 'hidden from the sign-in screen');
  assert.match(script, /Remove-LocalGroupMember -SID 'S-1-5-32-544'/, 'never an admin'); assert.doesNotMatch(script, /Add-LocalGroupMember/);
  assert.match(script, /RandomNumberGenerator/); assert.doesNotMatch(script, /Set-Content[^\n]*\$plain|Out-File|Write-Output \$plain|\$plain\s*\|/, 'the password is never written anywhere');
  assert.ok(script.includes('RegisterTaskDefinition($task, $definition, 6, "$env:COMPUTERNAME\\$user", $plain, 1, $sddl)'), 'given only to the scheduled task');
  assert.match(script, /\(A;;GRGX;;;\$owner\)/, 'the person may read and start the task, not change it'); assert.match(script, /\$owner = 'S-1-5-21-1111111111/);
  assert.match(script, /icacls \$rt \/inheritance:r \/grant:r '\*S-1-5-18:\(OI\)\(CI\)F' '\*S-1-5-32-544:\(OI\)\(CI\)F' \("\*\$userSid" \+ ':\(OI\)\(CI\)RX'\) \("\*\$owner" \+ ':\(OI\)\(CI\)RX'\)/, 'the copy: admins change it, the account and the person only read it');
  assert.match(script, /\/setowner '\*S-1-5-32-544'/);
  assert.match(script, /'SeBatchLogonRight = \*' \+ \$userSid/, 'the one right Windows needs to start the task as that account');
  assert.match(script, /\$inf = "\$rt\\rights\.inf"/, 'its policy file sits in the admin-only folder');
  assert.doesNotMatch(script, /Se(?:Debug|TakeOwnership|Backup|Restore|Interactive)\w*Right/, 'no other right');
  for (const part of paths.parts) assert.ok(script.includes(`robocopy '${path.join(paths.browsers, part)}' '${path.join(paths.helperBrowsers, part)}'`), part);
  assert.ok(!script.includes('ffmpeg') && !script.includes('chromium-1200'));
  assert.ok(script.includes(`$action.Path = 'C:\\Program Files\\Rex Desk Web\\node\\node.exe'`), 'the task runs the copy, never a file the person can edit');
  assert.ok(script.includes(`--hello "${paths.hello}" --browsers "C:\\Program Files\\Rex Desk Web\\browsers"`));
  assert.throws(() => setupScript({ owner: 'S-1-5-32-544', paths, stamp: 'x' }), /which Windows account/);
  assert.throws(() => setupScript({ owner: OWNER, paths: { ...paths, parts: [] }, stamp: 'x' }), /browser for web tasks is not installed/);
  assert.match(removeScript(), /Remove-LocalUser/); assert.match(removeScript(), /schtasks \/delete \/tn 'RexDeskWebBrowser'/);
});

test('the admin step runs only the exact script Rex Desk made: a file swapped on disk is refused (the starter run for real, not as admin)', { skip: process.platform !== 'win32' }, async () => {
  const { execFileSync } = await import('node:child_process');
  const folder = temporary('elevated'), scriptFile = path.join(folder, 'setup.ps1'), marker = path.join(folder, 'ran.txt'), errorFile = path.join(folder, 'error.txt');
  const { body, command } = elevatedCommand(`Set-Content -LiteralPath '${marker}' -Value 'ran'`, { scriptFile, errorFile });
  assert.match(command, /-Verb RunAs/);
  const encoded = command.match(/-EncodedCommand (\S+?)'/)[1];
  assert.ok(encoded.length < 1800, `short enough for Windows' admin prompt (${encoded.length})`);
  // The starter, run directly instead of through the admin prompt.
  const start = () => { try { execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true }); return 0; } catch (error) { return error.status; } };
  writeFileSync(scriptFile, `${body}\n# one more line`, 'utf8');
  assert.equal(start(), 3, 'a changed script is refused'); assert.ok(!existsSync(marker));
  writeFileSync(scriptFile, body, 'utf8');
  assert.equal(start(), 0); assert.equal(readFileSync(marker, 'utf8').trim(), 'ran', 'the exact script runs');
  // A failing step leaves its reason for the person.
  const failing = elevatedCommand("throw 'disk full'", { scriptFile, errorFile }); writeFileSync(scriptFile, failing.body, 'utf8');
  try { execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', failing.command.match(/-EncodedCommand (\S+?)'/)[1]], { windowsHide: true }); } catch { /* exit 1 */ }
  assert.match(readFileSync(errorFile, 'utf8'), /disk full/);
});

test('status: not set up, ready, or out of date after Rex Desk changed (one more admin prompt)', async () => {
  const paths = fakePaths(); let task = false; const calls = [];
  let script = '';
  const account = new WebAccount({ paths, platform: 'win32', run: async (file, args) => { calls.push([file, ...args].join(' '));
    if (file === 'powershell') { const folder = path.dirname(paths.handoff); script = readdirSync(folder).filter(name => name.startsWith('setup-')).map(name => readFileSync(path.join(folder, name), 'utf8')).join(''); } if (/whoami\.exe$/i.test(file)) return { ok: true, stdout: `"pc\\rex","${OWNER}"` }; return { ok: file === 'schtasks' ? task : true, stdout: '', stderr: '' }; } });
  assert.equal((await account.status({ fresh: true })).state, 'none');
  task = true;
  const stampAt = path.join(temporary('rt'), 'stamp.txt'); account.paths = { ...paths, stampFile: stampAt };
  writeFileSync(stampAt, webStamp(account.paths));
  assert.equal((await account.status({ fresh: true })).state, 'ready');
  writeFileSync(stampAt, 'older');
  assert.equal((await account.status({ fresh: true })).state, 'outdated');
  await account.setup();
  assert.ok(!readdirSync(path.dirname(paths.handoff)).some(name => name.startsWith('setup-')), 'the script file is gone after the step');
  assert.ok(script.includes(`$owner = '${OWNER}'`), 'the person\'s own account id, from whoami');
  assert.equal((await new WebAccount({ paths, platform: 'linux' }).status()).state, 'unsupported');
  assert.ok(calls.some(line => line === `schtasks /query /tn ${WEB_TASK}`));
});

test('through the helper: sign-ins are kept between tasks, each task opens only its allowed sites and asks before sending, nothing hands out the profile', async () => {
  const shop = await serve((request, response) => {
    response.setHeader('content-type', 'text/html');
    if (request.url === '/login') { response.setHeader('set-cookie', 'session=abc; Max-Age=86400; Path=/'); return response.end('<title>Signed in</title>'); }
    if (request.method === 'POST') return response.end('<title>Sent</title>');
    response.end(`<title>${/session=abc/.test(request.headers.cookie || '') ? 'Still signed in' : 'Signed out'}</title><form method="post" action="/order"><button>Place order</button></form>`);
  });
  const lookup = async name => name === 'shop.test' || name === 'evil.test' ? [{ address: '93.184.216.34' }] : [];
  const dial = () => ['127.0.0.1', shop.address().port];
  const directory = temporary('web-account'), profile = path.join(temporary('web-user'), 'profile');
  let helperDone = null, hello = null;
  // The helper starts like Windows would start it: reading the one-time key from the hand-off folder.
  const start = paths => { hello = JSON.parse(readFileSync(paths.hello, 'utf8')); helperDone = runBroker({ hello, profile, lookup, dial }); return { ok: true }; };
  const account = new WebAccount({ directory, platform: 'win32', start, run: async () => ({ ok: true, stdout: '' }) });
  account.status = async () => ({ state: 'ready' }); account.state = { state: 'ready' };
  const sites = { a: ['shop.test'], b: ['shop.test'] }, asked = [];
  const browsers = new SignedInBrowsers({ account, local: new WebBrowsers({ directory: temporary('local') }), sitesOf: runId => sites[runId] || [],
    askOk: async (runId, request) => { asked.push(`${runId} ${request.what}`); return true; }, askSite: (runId, site) => asked.push(`${runId} site ${site}`) });
  try {
    // The person signs in through their view (any public site, forms allowed): the sign-in is kept in the account's profile.
    assert.match((await browsers.signIn('open', { url: 'http://shop.test/login' })).title, /Signed in/);
    const picture = await browsers.signIn('shot'); assert.ok(picture.picture.length > 100, 'the person sees a picture of the page');
    await assert.rejects(browsers.open('a', 'http://shop.test/'), /signing in to a site right now/, 'no task while the person signs in');
    await browsers.signIn('close');
    assert.ok(!existsSync(account.paths.hello), 'the one-time key is gone once the helper is in');
    // Task a: still signed in; the form waits for the OK.
    assert.match((await browsers.open('a', 'http://shop.test/')).title, /Still signed in/);
    await assert.rejects(browsers.open('b', 'http://shop.test/'), /busy with another web task/, 'one task at a time on the kept profile');
    const page = await browsers.view('a'), order = page.items.findIndex(item => /Place order/.test(item)) + 1;
    assert.match((await browsers.click('a', order)).title, /Sent/);
    assert.deepEqual(asked, ['a click "Place order" (a button or form) on shop.test']);
    // A site the task was not given is asked about, not opened.
    assert.match((await browsers.open('a', 'http://evil.test/')).asked, /not allowed/);
    await browsers.close('a');
    assert.ok(existsSync(profile), 'closing a task keeps the profile in the other account');
    // Task b, later: still signed in.
    assert.match((await browsers.open('b', 'http://shop.test/')).title, /Still signed in/);
    // Nothing in the helper hands out cookies or the profile.
    await assert.rejects(account.helper.call('cookies', { runId: 'b' }), /Unknown call/);
    await assert.rejects(account.helper.call('storageState', { runId: 'b' }), /Unknown call/);
  } finally { await browsers.closeAll(); await helperDone; shop.close(); }
});

test('a helper without the one-time key is refused', async () => {
  const net = await import('node:net');
  const directory = temporary('web-key'); let wrong = null;
  const account = new WebAccount({ directory, platform: 'win32', connectTimeoutMs: 1500, run: async () => ({ ok: true }),
    start: paths => { const { port } = JSON.parse(readFileSync(paths.hello, 'utf8')); wrong = net.connect({ host: '127.0.0.1', port }, () => wrong.write(`${JSON.stringify({ hello: 'x'.repeat(43) })}\n`)); wrong.on('error', () => {}); return { ok: true }; } });
  await assert.rejects(account.connect({ ask: async () => null }), /did not start/);
  assert.equal(account.helper, null); wrong.destroy();
  assert.ok(browserParts(path.join(directory, 'none')).length === 0);
});
