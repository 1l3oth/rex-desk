import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { temporary } from './helpers.js';

const script = path.resolve('scripts/try-installers.ps1');
const source = readFileSync(script, 'utf8');
const workflow = readFileSync('.github/workflows/desktop.yml', 'utf8').replace(/\r\n/g, '\n');
const jobs = Object.fromEntries(workflow.slice(workflow.indexOf('\njobs:\n') + 7).split(/^(?= {2}[\w-]+:$)/m).slice(1).map(text => [text.match(/^ {2}([\w-]+):/)[1], text]));
const needs = job => (jobs[job].match(/^ {4}needs: \[?([^\]\n]*)\]?$/m)?.[1] || '').split(',').map(name => name.trim()).filter(Boolean);
const waitsFor = job => new Set(needs(job).flatMap(name => [name, ...waitsFor(name)]));

const each = ['windows', 'linux', 'macos'], ships = Object.keys(jobs).filter(name => /^(build|try|click)-/.test(name));
const when = job => jobs[job].match(/^ {4}if: "?(.*?)"?$/m)[1];

test('each system reaches people after its own build, try and click test, and waits for no other system', () => {
  assert.ok(ships.length >= 8, ships.join());
  for (const system of each) for (const job of [`publish-${system}`, `release-${system}`]) {
    const own = ships.filter(name => name.endsWith(`-${system}`)), waits = [...waitsFor(job)].filter(name => name !== 'check' && name !== `ready-${system}`);
    assert.ok(own.includes(`click-${system}`) && own.length >= 2, system);
    assert.deepEqual(waits.sort(), own.sort(), job);
    assert.deepEqual(own.filter(name => !needs(job).includes(name)), [], `${job} names each of them itself`);
    const only = system === 'macos' ? "(success() || (always() && inputs.without_mac_clicks && needs.ready-macos.result == 'success')) && " : 'success() && ';
    assert.ok(when(job).startsWith(only), `${job} runs only after every check passed, or "ready-macos" allowed the missing Mac clicks`);
    assert.doesNotMatch(when(job).slice(only.length), /\|\||always\(|failure\(|cancelled\(/, job);
    assert.match(jobs[job], new RegExp(`^ {4}env:\\n {6}SYSTEM: ${system}$`, 'm'), job);
  }
  assert.deepEqual(needs('ready-macos').sort(), ['build-macos', 'click-macos']);
  assert.match(workflow, /without_mac_clicks:\n.*\n {8}required: false\n {8}type: boolean\n {8}default: false\n/);
  for (const name of [...ships, 'ready-macos']) assert.doesNotMatch(jobs[name], /continue-on-error/, name);
});

test('only a run on master gets the release key, one system at a time per channel, and never in a queue shared with another', () => {
  for (const system of each) {
    assert.ok(when(`publish-${system}`).endsWith("github.event_name == 'workflow_dispatch' && inputs.channel != 'none' && github.ref == 'refs/heads/master'"), system);
    assert.match(jobs[`publish-${system}`], new RegExp(`group: desktop-publish-\\$\\{\\{ inputs\\.channel \\}\\}-${system}\\n {6}cancel-in-progress: false`));
  }
  assert.deepEqual(Object.keys(jobs).filter(name => /REX_RELEASE_KEY_PEM/.test(jobs[name].replace(/^\s*#.*$/gm, ''))), ['publish-windows'], 'the other two repeat its steps');
  assert.match(jobs['publish-windows'], /steps: &publish-steps/); assert.match(jobs['publish-windows'], /--system "\$SYSTEM"/);
  for (const system of ['linux', 'macos']) { assert.match(jobs[`publish-${system}`], /steps: \*publish-steps/); assert.match(jobs[`release-${system}`], /steps: \*release-steps/); }
});

test('a run for one system builds only that one, is refused early when it has the version, and stops no other run', () => {
  assert.match(workflow, /system:\n.*\n {8}type: choice\n {8}options: \[all, windows, macos, linux\]\n {8}default: all\n/);
  for (const system of each) assert.equal(when(`build-${system}`), `!inputs.notes_only && ((inputs.system || 'all') == 'all' || inputs.system == '${system}')`);
  for (const name of ships.filter(name => !name.startsWith('build-'))) assert.doesNotMatch(jobs[name], /^ {4}if: .*always\(/m, `${name} is skipped with its build`);
  assert.match(jobs.check, /if: .*inputs\.system != 'all'.*\n[\s\S]*--check --system "\$SYSTEM"/);
  assert.match(workflow, /^concurrency:\n {2}group: desktop-\$\{\{ github\.ref \}\}-\$\{\{ inputs\.notes_only && 'notes' \|\| inputs\.system \|\| 'all' \}\}$/m);
});

test('each system is tried as soon as its own build is ready', () => {
  for (const name of Object.keys(jobs).filter(name => /^(try|click)-/.test(name))) assert.deepEqual(needs(name), [name.replace(/^(try|click)-/, 'build-')]);
});

test('the pictures of a click test never go out with a release', () => {
  for (const job of ['publish-windows', 'release-windows']) assert.match(jobs[job], /download-artifact@v4\n {8}with:\n {10}name: rex-desk-\$\{\{ env\.SYSTEM \}\}\n/, job);
  for (const system of ['windows', 'linux', 'macos']) { assert.match(jobs[`click-${system}`], new RegExp(`name: tried-${system}\\n`)); assert.match(jobs[`click-${system}`], /^ {4}timeout-minutes: \d+$/m); assert.doesNotMatch(jobs[`click-${system}`], /secrets\./); }
});

test('a notes correction waits for no build', () => { assert.deepEqual([...waitsFor('notes')], ['check']); });

test('the upgrade check starts from the version Windows has, not from the newest of any system', () => {
  assert.match(source, /stable\/latest-windows\.json[\s\S]*-notin 403, 404\) \{ throw \}[\s\S]*stable\/latest\.json/);
});

test('the check of a version whose desk never opens still finds the place in the server where that is said', () => {
  const [, opens] = source.match(/^\$opens = '(.+)'$/m); assert.equal(readFileSync('src/server.js', 'utf8').split(opens).length, 2, opens);
});

test('the installer check never waits without a limit', () => {
  // Linux also downloads about 70 Ubuntu packages, and that alone once took over 10 minutes.
  for (const [job, step, whole, check] of [['try-windows', 'Try the Windows installers', 30, 22], ['try-linux', 'Try the Linux packages', 30, 25]]) {
    assert.match(jobs[job], new RegExp(`^ {4}timeout-minutes: ${whole}$`, 'm'));
    assert.match(jobs[job], new RegExp(`- name: ${step}\\n\\s*timeout-minutes: ${check}\\n`));
  }
  assert.doesNotMatch(source.replace(/^\s*#.*$/gm, ''), /Start-Process[^\n]*-Wait\b/i, 'Start-Process -Wait also waits for every program the installer leaves running');
  for (const call of source.match(/Invoke-(?:WebRequest|RestMethod)[^\n]*/g)) assert.match(call, /@net|OperationTimeoutSeconds/, call);
  assert.match(source, /\$net = @\{[^}]*ConnectionTimeoutSeconds = \d+[^}]*OperationTimeoutSeconds = \d+/);
  assert.match(source, /\$h\.Path -eq \$item\.ExecutablePath\) \{ try \{ \$h\.Kill\(\) \}/, 'a program is stopped only after its path is checked again under the same handle');
});

const harness = `param($Script, $File, $Arguments, $Seconds)
$ErrorActionPreference = 'Stop'
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$null, [ref]$errors)
if ($errors.Count) { throw "parse: $($errors[0].Message)" }
$started = Get-Date; $data = $env:TEMP; $exeHome = Join-Path $env:TEMP 'none\\rex-desk.exe'
foreach ($f in $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)) { if ($f.Name -in 'Say', 'Show-State', 'Invoke-Capped') { . ([scriptblock]::Create($f.Extent.Text)) } }
try { $code = Invoke-Capped $File ($Arguments -split '\\|') 'fake installer' ([int]$Seconds); Write-Output "CODE=$code" } catch { Write-Output "THROWN=$($_.Exception.Message)" }
`;
const run = (dir, file, args, seconds) => {
  const runner = path.join(dir, 'harness.ps1');
  writeFileSync(runner, harness);
  return execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runner, '-Script', script, '-File', file, '-Seconds', String(seconds), `-Arguments:${args.join('|')}`], { encoding: 'utf8', timeout: 60000, windowsHide: true });
};

test('an installer that leaves a program running is not waited on past its own end', { skip: process.platform !== 'win32' }, () => {
  const dir = temporary('try-installers'), pidFile = path.join(dir, 'child.pid'), launcher = path.join(dir, 'installer.ps1');
  writeFileSync(launcher, `param($PidFile)\n$c = Start-Process powershell.exe -ArgumentList '-NoProfile','-Command','Start-Sleep 60' -WindowStyle Hidden -PassThru\nSet-Content -Path $PidFile -Value $c.Id\nexit 0\n`);
  const at = Date.now();
  try {
    const out = run(dir, 'powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', `"${launcher}"`, `"${pidFile}"`], 30);
    assert.match(out, /CODE=0/, out);
    assert.ok(Date.now() - at < 25000, `took ${Date.now() - at} ms`);
  } finally {
    if (existsSync(pidFile)) try { process.kill(Number(readFileSync(pidFile, 'utf8').trim())); } catch {}
  }
});

test('an installer that does not end is stopped at its limit and the check fails', { skip: process.platform !== 'win32' }, () => {
  const dir = temporary('try-installers');
  const out = run(dir, 'powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', 'Start-Sleep 60'], 2);
  assert.match(out, /THROWN=fake installer: did not end within 2 seconds\./, out);
  assert.match(out, /fake installer did not end within 2 seconds\. Programs running now:/, out);
});

// L768: closing Rex Desk stops everything still running from its folder (the Chromium download kept going and froze an MSI
// upgrade), and leaves every other program alone.
test('closing Rex Desk stops every program left in its folder and nothing outside it', { skip: process.platform !== 'win32' }, () => {
  const dir = temporary('try-installers'), home = path.join(dir, 'Rex Desk'), runner = path.join(dir, 'close.ps1');
  const harness = `param($Script, $Folder)
$ErrorActionPreference = 'Stop'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$null, [ref]$null)
$started = Get-Date; $data = $env:TEMP; $exeHome = Join-Path $Folder 'rex-desk.exe'; $script:msiHome = $null
foreach ($f in $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)) { if ($f.Name -in 'Say', 'Show-State', 'Get-Leftovers', 'Stop-RexDesk') { . ([scriptblock]::Create($f.Extent.Text)) } }
New-Item -ItemType Directory -Force $Folder | Out-Null
Copy-Item "$env:SystemRoot\\System32\\PING.EXE" (Join-Path $Folder 'node.exe')
$inside = Start-Process (Join-Path $Folder 'node.exe') -ArgumentList '-n','60','127.0.0.1' -WindowStyle Hidden -PassThru
$outside = Start-Process "$env:SystemRoot\\System32\\PING.EXE" -ArgumentList '-n','60','127.0.0.1' -WindowStyle Hidden -PassThru
try { Stop-RexDesk; Start-Sleep -Milliseconds 300; Write-Output "INSIDE=$((Get-Process -Id $inside.Id -ErrorAction SilentlyContinue) -ne $null) OUTSIDE=$((Get-Process -Id $outside.Id -ErrorAction SilentlyContinue) -ne $null)" }
finally { Stop-Process -Id $inside.Id, $outside.Id -Force -ErrorAction SilentlyContinue }
`;
  writeFileSync(runner, harness);
  const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runner, '-Script', script, '-Folder', home], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  assert.match(out, /Rex Desk closed, nothing left running from its folder/, out);
  assert.match(out, /INSIDE=False OUTSIDE=True/, out);
});
