import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { temporary } from './helpers.js';

const script = path.resolve('scripts/try-installers.ps1');
const source = readFileSync(script, 'utf8');
const workflow = readFileSync('.github/workflows/desktop.yml', 'utf8');

test('the installer check never waits without a limit', () => {
  const tryJob = workflow.slice(workflow.indexOf('\n  try:'));
  assert.match(tryJob, /runs-on: \$\{\{ matrix\.os \}\}\r?\n(?:\s*#.*\r?\n)?\s*timeout-minutes: 20\r?\n/);
  for (const step of ['Try the Windows installers', 'Try the Linux packages']) assert.match(tryJob, new RegExp(`- name: ${step}\\r?\\n\\s*timeout-minutes: 12\\r?\\n`));
  assert.doesNotMatch(source.replace(/^\s*#.*$/gm, ''), /Start-Process[^\n]*-Wait\b/i, 'Start-Process -Wait also waits for every program the installer leaves running');
  for (const call of source.match(/Invoke-(?:WebRequest|RestMethod)[^\n]*/g)) assert.match(call, /@net|OperationTimeoutSeconds/, call);
  assert.match(source, /\$net = @\{[^}]*ConnectionTimeoutSeconds = \d+[^}]*OperationTimeoutSeconds = \d+/);
  assert.match(source, /ExecutablePath -like '\*\\payload\\node\\node\.exe'\) \{ Stop-Process -Id \$id/, 'only a Rex Desk server is stopped by the number in runtime.lock');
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
