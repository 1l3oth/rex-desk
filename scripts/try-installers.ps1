param([Parameter(Mandatory = $true)][string]$Built)
$ErrorActionPreference = 'Stop'
$work = Join-Path $env:RUNNER_TEMP 'try-installers'
New-Item -ItemType Directory -Force $work | Out-Null
$started = Get-Date
function Say([string]$text) { Write-Host ('[{0:mm\:ss}] {1}' -f ((Get-Date) - $started), $text) }

function Get-Version([string]$name) { if ($name -match '_(\d+\.\d+\.\d+)_') { return $Matches[1] } throw "No version in $name" }
function Test-Newer([string]$a, [string]$b) { return ([version]$a) -gt ([version]$b) }

# Every network call has its own limit: without one, a stalled connection waits forever and the step never ends.
$net = @{ UseBasicParsing = $true; ConnectionTimeoutSeconds = 30; OperationTimeoutSeconds = 60 }

$newExe = Get-ChildItem $Built -Recurse -Filter '*-setup.exe' | Select-Object -First 1
$newMsi = Get-ChildItem $Built -Recurse -Filter '*.msi' | Select-Object -First 1
if (-not $newExe -or -not $newMsi) { throw 'The build has no -setup.exe or no .msi.' }
$version = Get-Version $newExe.Name
Say "New build: $version ($($newExe.Name), $($newMsi.Name))"

# Windows has its own update file; latest.json is asked only until the first release that writes one.
try { $live = Invoke-RestMethod "https://downloads.rexdesk.dev/stable/latest-windows.json?nc=$(Get-Random)" @net }
catch {
  if ([int]$_.Exception.Response.StatusCode -notin 403, 404) { throw }
  $live = Invoke-RestMethod "https://downloads.rexdesk.dev/stable/latest.json?nc=$(Get-Random)" @net
}
$upgrade = Test-Newer $version $live.version
Say ('Live stable: {0}. {1}' -f $live.version, ($(if ($upgrade) { 'Testing the upgrade from it.' } else { 'Not older than the build: fresh installs only.' })))

$data = Join-Path $env:APPDATA 'Rex Desk'
$exeHome = Join-Path $env:LOCALAPPDATA 'Rex Desk\rex-desk.exe'

function Show-State([string]$why) {
  Write-Host "--- $why. Programs running now:"
  Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'rex-desk|node|msiexec|setup|^Un_|^Au_|powershell|playwright' } |
    ForEach-Object { Write-Host ('{0} {1} {2}' -f $_.ProcessId, $_.Name, $_.CommandLine) }
  $logs = @(Get-ChildItem $data -Filter 'server*.log' -ErrorAction SilentlyContinue) + @(Get-ChildItem (Split-Path $exeHome) -Filter 'install-update.log' -ErrorAction SilentlyContinue)
  $logs | ForEach-Object { Write-Host "--- $($_.FullName)"; Get-Content $_.FullName -Tail 40 }
}
# Start-Process -Wait also waits for every program the installer starts, so one that stays open would hold the step forever:
# only the installer itself is waited for, and never longer than its limit.
function Invoke-Capped([string]$file, [string[]]$arguments, [string]$label, [int]$seconds = 300) {
  Say "$label`: started"
  $p = Start-Process $file -ArgumentList $arguments -PassThru
  $null = $p.Handle
  if (-not $p.WaitForExit($seconds * 1000)) {
    Show-State "$label did not end within $seconds seconds"
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    throw "$label`: did not end within $seconds seconds."
  }
  $p.WaitForExit()
  Say "$label`: ended with $($p.ExitCode)"
  return $p.ExitCode
}
# Closing the window is not enough: the server and the Chromium download Rex Desk starts on first open (node.exe from the
# install folder) keep running. An MSI upgrade that finds those files in use froze the whole CI runner (no log, no step
# limit firing, L768), so everything running from the install folder is stopped, and the check fails at once if any stays.
# Only programs whose file is inside the install folder are touched: a process number alone can belong to anything.
function Get-Leftovers {
  $homes = @((Split-Path $exeHome), $(if ($script:msiHome) { Split-Path $script:msiHome })) | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') + '\' } | Select-Object -Unique
  @(Get-CimInstance Win32_Process | Where-Object { $path = $_.ExecutablePath; $path -and @($homes | Where-Object { $path.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) }).Count })
}
function Stop-RexDesk {
  $deadline = (Get-Date).AddSeconds(30)
  do {
    $left = Get-Leftovers
    foreach ($item in $left) { $h = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue; if ($h -and $h.Path -eq $item.ExecutablePath) { try { $h.Kill() } catch {} } }
    if ($left.Count) { Start-Sleep -Milliseconds 500 }
  } while ($left.Count -and (Get-Date) -lt $deadline)
  $left = Get-Leftovers
  if ($left.Count) {
    Show-State 'Rex Desk programs still running after 30 seconds'
    throw ('Rex Desk did not close: still running from its folder: ' + (($left | ForEach-Object { "$($_.Name) $($_.ProcessId)" }) -join ', '))
  }
  Start-Sleep -Seconds 3
  Say 'Rex Desk closed, nothing left running from its folder'
}
function Wait-Server([string]$label) {
  $deadline = (Get-Date).AddMinutes(4)
  while ((Get-Date) -lt $deadline) {
    try { $r = Invoke-WebRequest 'http://127.0.0.1:4317/api/boot' -UseBasicParsing -ConnectionTimeoutSeconds 5 -OperationTimeoutSeconds 5; Say "$label`: server answered ($($r.StatusCode))"; return } catch { Start-Sleep -Seconds 3 }
  }
  Show-State "$label`: the server did not answer within 4 minutes"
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
  Say "Downloading $($file.name)"
  Invoke-WebRequest $file.url -OutFile $path @net
  if ((Get-FileHash $path -Algorithm SHA256).Hash.ToLower() -ne $file.sha256) { throw "$($file.name) does not match its checksum." }
  return $path
}
function Assert-Version([string]$exe, [string]$label) {
  $installed = (Get-Item $exe).VersionInfo.ProductVersion
  if (-not $installed.StartsWith($version)) { throw "$label`: installed version is $installed, expected $version." }
  Say "$label`: installed version $installed"
}
function Install-Exe([string]$file, [string]$label) {
  $code = Invoke-Capped $file @('/S') $label
  if ($code -ne 0) { Show-State "$label ended with $code"; throw "$label`: the installer ended with $code." }
}
function Set-Marker { New-Item -ItemType Directory -Force $data | Out-Null; Set-Content (Join-Path $data 'try-marker.txt') 'kept' }
function Assert-Marker([string]$label) { if (-not (Test-Path (Join-Path $data 'try-marker.txt'))) { throw "$label`: data written before the upgrade is gone." }; Say "$label`: data kept" }

if ($upgrade) {
  $old = Get-Live '-setup\.exe$'
  Install-Exe $old "exe-old $($live.version)"
  Open-RexDesk $exeHome "exe $($live.version)"
  Set-Marker
  Stop-RexDesk
}
Install-Exe $newExe.FullName "exe-new $version"
Assert-Version $exeHome 'exe'
Open-RexDesk $exeHome "exe $version"
if ($upgrade) { Assert-Marker 'exe' }
Stop-RexDesk
# The uninstaller copies itself to a temp folder, starts that copy and ends at once: the copy is waited for by its result.
$null = Invoke-Capped (Join-Path $env:LOCALAPPDATA 'Rex Desk\uninstall.exe') @('/S') 'exe uninstall'
$deadline = (Get-Date).AddMinutes(2)
while ((Get-Date) -lt $deadline -and ((Test-Path $exeHome) -or (Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(Au_|Un_[A-Z]?)$' }))) { Start-Sleep -Seconds 1 }
if (Test-Path $exeHome) { Show-State 'exe uninstall'; throw 'exe: the uninstaller left rex-desk.exe behind.' }
Say 'exe: uninstalled'
Remove-Item -Recurse -Force $data -ErrorAction SilentlyContinue

# The MSI may take its folder from one a past install left in the registry, so where it lands is read from its own log.
$msiHome = $null
function Install-Msi([string]$file, [string]$label) {
  $log = Join-Path $work "$label.log"
  $code = Invoke-Capped msiexec.exe @('/i', "`"$file`"", '/qn', '/norestart', '/l*v', "`"$log`"") $label
  if ($code -ne 0) { Get-Content $log -Tail 60; throw "$label`: msiexec ended with $code." }
  $dir = Select-String -Path $log -Pattern 'Property\(S\): INSTALLDIR = (.+)$' | Select-Object -Last 1
  if (-not $dir) { throw "$label`: the msiexec log names no INSTALLDIR." }
  $script:msiHome = Join-Path $dir.Matches[0].Groups[1].Value.Trim() 'rex-desk.exe'
  Say "$label`: installed in $(Split-Path $script:msiHome)"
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
Say ('msi: {0} entr{1} in Apps & features: {2}' -f @($entries).Count, $(if (@($entries).Count -eq 1) { 'y' } else { 'ies' }), (($entries | ForEach-Object { $_.DisplayVersion }) -join ', '))
if (@($entries).Count -ne 1) { throw 'msi: the upgrade should leave exactly one Rex Desk in Apps & features.' }
Open-RexDesk $msiHome "msi $version"
if ($upgrade) { Assert-Marker 'msi' }
Stop-RexDesk
$code = Invoke-Capped msiexec.exe @('/x', "`"$($newMsi.FullName)`"", '/qn', '/norestart') 'msi uninstall'
if ($code -ne 0) { throw "msi: uninstall ended with $code." }
if (Test-Path $msiHome) { throw 'msi: the uninstall left rex-desk.exe behind.' }
Say 'msi: uninstalled'
Say 'All Windows installer checks passed.'
