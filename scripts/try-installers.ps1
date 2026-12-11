param([Parameter(Mandatory = $true)][string]$Built)
$ErrorActionPreference = 'Stop'
$work = Join-Path $env:RUNNER_TEMP 'try-installers'
New-Item -ItemType Directory -Force $work | Out-Null

function Get-Version([string]$name) { if ($name -match '_(\d+\.\d+\.\d+)_') { return $Matches[1] } throw "No version in $name" }
function Test-Newer([string]$a, [string]$b) { return ([version]$a) -gt ([version]$b) }

$newExe = Get-ChildItem $Built -Recurse -Filter '*-setup.exe' | Select-Object -First 1
$newMsi = Get-ChildItem $Built -Recurse -Filter '*.msi' | Select-Object -First 1
if (-not $newExe -or -not $newMsi) { throw 'The build has no -setup.exe or no .msi.' }
$version = Get-Version $newExe.Name
Write-Host "New build: $version ($($newExe.Name), $($newMsi.Name))"

$live = Invoke-RestMethod "https://downloads.rexdesk.dev/stable/latest.json?nc=$(Get-Random)"
$upgrade = Test-Newer $version $live.version
Write-Host ("Live stable: {0}. {1}" -f $live.version, ($(if ($upgrade) { 'Testing the upgrade from it.' } else { 'Not older than the build: fresh installs only.' })))

$data = Join-Path $env:APPDATA 'Rex Desk'

function Stop-RexDesk {
  Get-Process rex-desk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  $lock = Join-Path $data 'runtime.lock'
  if (Test-Path $lock) { Stop-Process -Id ([int](Get-Content $lock -Raw).Trim()) -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 3
}
function Wait-Server([string]$label) {
  $deadline = (Get-Date).AddMinutes(4)
  while ((Get-Date) -lt $deadline) {
    try { $r = Invoke-WebRequest 'http://127.0.0.1:4317/api/boot' -UseBasicParsing -TimeoutSec 5; Write-Host "$label`: server answered ($($r.StatusCode))"; return } catch { Start-Sleep -Seconds 3 }
  }
  Get-ChildItem $data -Filter 'server*.log' -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "--- $($_.Name)"; Get-Content $_.FullName -Tail 40 }
  throw "$label`: the server did not answer within 4 minutes."
}
function Open-RexDesk([string]$exe, [string]$label) {
  if (-not (Test-Path $exe)) { throw "$label`: $exe is not there." }
  Start-Process $exe | Out-Null
  Wait-Server $label
}
function Get-Live([string]$pattern) {
  $file = $live.downloads | Where-Object { $_.name -match $pattern } | Select-Object -First 1
  if (-not $file) { throw "The live release has no file like $pattern." }
  $path = Join-Path $work $file.name
  Invoke-WebRequest $file.url -OutFile $path -UseBasicParsing
  if ((Get-FileHash $path -Algorithm SHA256).Hash.ToLower() -ne $file.sha256) { throw "$($file.name) does not match its checksum." }
  return $path
}
function Assert-Version([string]$exe, [string]$label) {
  $installed = (Get-Item $exe).VersionInfo.ProductVersion
  if (-not $installed.StartsWith($version)) { throw "$label`: installed version is $installed, expected $version." }
  Write-Host "$label`: installed version $installed"
}
function Set-Marker { New-Item -ItemType Directory -Force $data | Out-Null; Set-Content (Join-Path $data 'try-marker.txt') 'kept' }
function Assert-Marker([string]$label) { if (-not (Test-Path (Join-Path $data 'try-marker.txt'))) { throw "$label`: data written before the upgrade is gone." }; Write-Host "$label`: data kept" }

# Start-Process -Wait in PowerShell 7 also waits for every process the installer started (a relaunched app, a server),
# which once hung this job for 35 minutes. Wait for the installer process alone, with a limit, and say what was left running.
function Invoke-Setup([string]$file, [string[]]$arguments, [string]$label, [int]$minutes = 5) {
  Write-Host "$label`: $([IO.Path]::GetFileName($file)) $($arguments -join ' ')"
  $p = Start-Process $file -ArgumentList $arguments -PassThru
  if (-not $p.WaitForExit($minutes * 60000)) {
    Get-Process | Where-Object { $_.ProcessName -match 'rex-desk|node|msiexec|setup|Au_|un_' } | Format-Table Id, ProcessName, Path -AutoSize | Out-String | Write-Host
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    throw "$label`: did not finish within $minutes minutes."
  }
  return $p.ExitCode
}
# The NSIS uninstaller copies itself to a temp folder and returns at once: wait until the app is really gone.
function Wait-Gone([string]$path, [string]$label) {
  $deadline = (Get-Date).AddMinutes(2)
  while ((Test-Path $path) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
  if (Test-Path $path) { throw "$label`: the uninstaller left $([IO.Path]::GetFileName($path)) behind." }
}

$exeHome = Join-Path $env:LOCALAPPDATA 'Rex Desk\rex-desk.exe'
if ($upgrade) {
  $old = Get-Live '-setup\.exe$'
  $null = Invoke-Setup $old @('/S') "exe $($live.version) install"
  Open-RexDesk $exeHome "exe $($live.version)"
  Set-Marker
  Stop-RexDesk
}
$null = Invoke-Setup $newExe.FullName @('/S') "exe $version install"
Assert-Version $exeHome 'exe'
Open-RexDesk $exeHome "exe $version"
if ($upgrade) { Assert-Marker 'exe' }
Stop-RexDesk
$null = Invoke-Setup (Join-Path $env:LOCALAPPDATA 'Rex Desk\uninstall.exe') @('/S') 'exe uninstall'
Wait-Gone $exeHome 'exe'
Write-Host 'exe: uninstalled'
Remove-Item -Recurse -Force $data -ErrorAction SilentlyContinue

# The MSI may take its folder from one a past install left in the registry, so where it lands is read from its own log.
$msiHome = $null
function Install-Msi([string]$file, [string]$label) {
  $log = Join-Path $work "$label.log"
  $code = Invoke-Setup msiexec.exe @('/i', "`"$file`"", '/qn', '/norestart', '/l*v', "`"$log`"") "$label install"
  if ($code -ne 0) { Get-Content $log -Tail 60; throw "$label`: msiexec ended with $code." }
  $dir = Select-String -Path $log -Pattern 'Property\(S\): INSTALLDIR = (.+)$' | Select-Object -Last 1
  if (-not $dir) { throw "$label`: the msiexec log names no INSTALLDIR." }
  $script:msiHome = Join-Path $dir.Matches[0].Groups[1].Value.Trim() 'rex-desk.exe'
  Write-Host "$label`: installed in $(Split-Path $script:msiHome)"
}
if ($upgrade) {
  $oldMsi = Get-Live '\.msi$'
  Install-Msi $oldMsi 'msi-old'
  Open-RexDesk $msiHome "msi $($live.version)"
  Set-Marker
  Stop-RexDesk
}
Install-Msi $newMsi.FullName 'msi-new'
Assert-Version $msiHome 'msi'
$entries = Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq 'Rex Desk' }
Write-Host ("msi: {0} entr{1} in Apps & features: {2}" -f @($entries).Count, $(if (@($entries).Count -eq 1) { 'y' } else { 'ies' }), (($entries | ForEach-Object { $_.DisplayVersion }) -join ', '))
if (@($entries).Count -ne 1) { throw 'msi: the upgrade should leave exactly one Rex Desk in Apps & features.' }
Open-RexDesk $msiHome "msi $version"
if ($upgrade) { Assert-Marker 'msi' }
Stop-RexDesk
$code = Invoke-Setup msiexec.exe @('/x', "`"$($newMsi.FullName)`"", '/qn', '/norestart') 'msi uninstall'
if ($code -ne 0) { throw "msi: uninstall ended with $code." }
if (Test-Path $msiHome) { throw 'msi: the uninstall left rex-desk.exe behind.' }
Write-Host 'msi: uninstalled'
Write-Host 'All Windows installer checks passed.'
