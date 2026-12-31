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
  Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'rex-desk|node|msiexec|setup|uninstall|^Un_|^Au_|powershell|playwright' } |
    ForEach-Object { Write-Host ('{0} {1} {2}' -f $_.ProcessId, $_.Name, $_.CommandLine) }
  $logs = @(Get-ChildItem $data -Filter 'server*.log' -ErrorAction SilentlyContinue) + @(Get-ChildItem (Split-Path $exeHome), (Join-Path $data 'updates') -Filter 'install-update.log' -ErrorAction SilentlyContinue)
  $logs | ForEach-Object { Write-Host "--- $($_.FullName)"; Get-Content $_.FullName -Tail 40 | ForEach-Object { Write-Host $_ } }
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
# Closing the window is not enough: the server and the Chromium download Rex Desk starts on first open (programs in the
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
# Where the data lies is written down outside of it. A wrong note opens an empty desk at the next start.
function Assert-Folder([string]$label) {
  $note = "$(Get-Content (Join-Path $HOME '.rexdesk\data-folder.txt') -ErrorAction SilentlyContinue)"
  if ($note -ne $data) { throw "$label`: the data folder is noted as '$note', not '$data'." }
  Say "$label`: the data folder is noted right"
}
function Assert-Marker([string]$label) { if (-not (Test-Path (Join-Path $data 'try-marker.txt'))) { throw "$label`: data written before the upgrade is gone." }; Say "$label`: data kept" }

$exeFolder = Split-Path $exeHome
$versions = Join-Path $exeFolder 'versions'
$ownFolder = Join-Path $versions $version
# Beside the version that was built a second one is needed, and there is only one build: a copy under a lower number is as good.
$earlier = '0.0.9'
$earlierFolder = Join-Path $versions $earlier

function Wait-Until([string]$label, [scriptblock]$check, [int]$seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) { if (& $check) { Say $label; return } Start-Sleep -Seconds 1 }
  Show-State "$label`: not within $seconds seconds"
  throw "$label`: not within $seconds seconds."
}
# The server that answers can still be the one from before the update.
function Wait-Running([string]$number, [string]$label) {
  Wait-Until "$label`: the server of $number runs" { (Get-Content (Join-Path $data 'server.version') -ErrorAction SilentlyContinue) -eq $number } 240
  Wait-Server $label
}
function Set-Current([string]$number) { Set-Content (Join-Path $versions 'current') $number -NoNewline }
function Assert-Layout([string]$label) {
  $current = Get-Content (Join-Path $versions 'current') -Raw
  if ($current -ne $version) { throw "$label`: versions\current names $current, not $version." }
  $programs = @(Get-ChildItem $ownFolder -Recurse -Filter '*.exe' | ForEach-Object { $_.Name })
  if (($programs -join ',') -ne 'rex-desk-engine.exe') { throw "$label`: the version folder holds other programs than ours: $($programs -join ', ')" }
  Say "$label`: one program in versions\$version, and it is ours"
}
# A stand-in for an agent at work: it writes the time twice a second, and its last word when it is told to end.
function Start-Agent([string]$engine, [string]$folder, [string]$name) {
  $at = Join-Path $work $name
  New-Item -ItemType Directory -Force $at | Out-Null
  $agent = @{ Beats = (Join-Path $at 'beats.txt'); End = (Join-Path $at 'end'); Said = (Join-Path $at 'answer.txt') }
  $script = Join-Path $at 'agent.mjs'
  Set-Content $script "import { appendFileSync, existsSync, writeFileSync } from 'node:fs'; const [beats, end, said] = process.argv.slice(2); setInterval(() => { appendFileSync(beats, Date.now() + '\n'); if (existsSync(end)) { writeFileSync(said, 'finished'); process.exit(0); } }, 500);"
  $agent.Process = Start-Process $engine -ArgumentList (@($script, $agent.Beats, $agent.End, $agent.Said) | ForEach-Object { "`"$_`"" }) -WorkingDirectory $folder -WindowStyle Hidden -PassThru
  Wait-Until "agent $name`: at work" { Test-Path $agent.Beats } 30
  return $agent
}
function Assert-Agent($agent, [string]$label) {
  if ($agent.Process.HasExited) { throw "$label`: the agent at work was ended." }
  $times = @(Get-Content $agent.Beats | ForEach-Object { [long]$_ })
  $longest = 0
  for ($at = 1; $at -lt $times.Count; $at++) { $longest = [Math]::Max($longest, $times[$at] - $times[$at - 1]) }
  if ($longest -gt 5000) { throw "$label`: the agent at work stood still for $longest ms." }
  Say "$label`: the agent works on (longest pause $longest ms)"
}
function Stop-Agent($agent, [string]$label) {
  Set-Content $agent.End ''
  Wait-Until "$label`: the agent gives its answer" { (Test-Path $agent.Said) -and $agent.Process.HasExited } 30
}
# As Rex Desk starts it: with a window, over the running app, which opens again at the end.
function Update-Exe([string]$label) {
  $env:REX_INSTALL_LOG = Join-Path $data 'updates\install-update.log'
  New-Item -ItemType Directory -Force (Split-Path $env:REX_INSTALL_LOG) | Out-Null
  $code = Invoke-Capped $newExe.FullName @('/P', '/R', "/D=$exeFolder") $label
  if ($code -ne 0) { Show-State "$label ended with $code"; throw "$label`: the installer ended with $code." }
  Wait-Running $version $label
}

if ($upgrade) {
  $old = Get-Live '-setup\.exe$'
  Install-Exe $old "exe-old $($live.version)"
  Open-RexDesk $exeHome "exe $($live.version)"
  Set-Marker
  if (Test-Path (Join-Path $exeFolder 'payload')) {
    # Agents of 0.1.8 and older work from a copy in the data folder, and one of their tools can stand in the program folder.
    $copy = Join-Path $data 'workspaces\try\runtime\node'
    New-Item -ItemType Directory -Force $copy | Out-Null
    Copy-Item (Join-Path $exeFolder 'payload\node\node.exe') $copy
    $agent = Start-Agent (Join-Path $copy 'node.exe') $copy 'live-agent'
    $tool = Start-Agent (Join-Path $copy 'node.exe') (Join-Path $exeFolder 'payload\app') 'live-tool'
  } else {
    $folder = Join-Path $versions $live.version
    $agent = Start-Agent (Join-Path $folder 'rex-desk-engine.exe') (Join-Path $folder 'app') 'live-agent'
    $tool = $null
  }
  Update-Exe "update from $($live.version)"
  Assert-Agent $agent "update from $($live.version)"
  Stop-Agent $agent "update from $($live.version)"
  if ($tool) { Assert-Agent $tool 'its tool'; Stop-Agent $tool 'its tool' }
  Assert-Marker 'exe'
} else {
  Install-Exe $newExe.FullName "exe-new $version"
  Open-RexDesk $exeHome "exe $version"
}
Assert-Version $exeHome 'exe'
Assert-Layout 'exe'
Assert-Folder 'exe'
Stop-RexDesk

# The next update: this version stands in for the one from before.
Move-Item $ownFolder $earlierFolder
Set-Current $earlier
Open-RexDesk $exeHome "exe $earlier"
Wait-Running $earlier 'the version before'
$agent = Start-Agent (Join-Path $earlierFolder 'rex-desk-engine.exe') (Join-Path $earlierFolder 'app') 'agent'
Update-Exe 'the next update'
Assert-Layout 'the next update'
Assert-Folder 'the next update'
Assert-Agent $agent 'the next update'
if (-not (Test-Path (Join-Path $earlierFolder 'app\src\server.js'))) { throw 'the next update: the version an agent works from was taken away.' }
Stop-Agent $agent 'the next update'
Stop-RexDesk
Open-RexDesk $exeHome "exe $version again"
Wait-Until 'the older versions are cleared away' { -not (Test-Path $earlierFolder) -and -not (Test-Path (Join-Path $exeFolder 'payload')) } 180
Stop-RexDesk

# A new version that never has its desk open gives way to the one from before.
$mark = Join-Path $ownFolder '.rex-desk-answered'
$server = Join-Path $ownFolder 'app\src\server.js'
$whole = [IO.File]::ReadAllText($server)
$reasons = Join-Path $data 'updates\install-update.log'
function Test-WayBack([string]$label, [string]$broken, [switch]$Answers) {
  # What an earlier start left there would pass for this one.
  foreach ($file in $mark, $reasons, (Join-Path $data 'server.version')) { Remove-Item $file -ErrorAction SilentlyContinue }
  [IO.File]::WriteAllText($server, $broken)
  Start-Process $exeHome | Out-Null
  if ($Answers) { Wait-Running $version "$label, at first" }
  Wait-Running $earlier $label
  Wait-Until "$label`: the version from before is the one in use again" { (Get-Content (Join-Path $versions 'current') -Raw) -eq $earlier } 30
  if (-not (Select-String -Path $reasons -Pattern "Rex Desk $([regex]::Escape($version)) did not start" -Quiet)) { throw "$label`: the reason is not written down." }
  if (Test-Path $mark) { throw "$label`: it counts as a version that had its desk open." }
  Stop-RexDesk
  [IO.File]::WriteAllText($server, $whole)
  Set-Current $version
}
Copy-Item -Recurse $ownFolder $earlierFolder
Test-WayBack 'a version that does not start' 'process.exit(3);'
# The real server, whose desk is never done opening, and which ends a while after it answers.
$opens = '{ opened: app.opened }'
if (-not $whole.Contains($opens)) { throw "The server of $version does not say $opens any more: this check has to be written again." }
Test-WayBack 'a version that ends before its desk is open' ($whole.Replace($opens, '{ opened: new Promise(() => {}) }') + "`nsetTimeout(() => process.exit(3), 15000);`n") -Answers

Open-RexDesk $exeHome "exe $version before the uninstall"
$null = Start-Agent (Join-Path $ownFolder 'rex-desk-engine.exe') (Join-Path $ownFolder 'app') 'last-agent'
$atSignIn = Join-Path ([Environment]::GetFolderPath('Startup')) 'Rex Desk server.lnk'
$null = Invoke-Capped $exeHome @('--rex-autostart', "`"$atSignIn`"") 'start at sign-in'
if (-not (Test-Path $atSignIn)) { throw 'start at sign-in: Rex Desk wrote no entry for it.' }
# The uninstaller copies itself to a temp folder, starts that copy and ends at once: the copy is waited for by its result.
$null = Invoke-Capped (Join-Path $env:LOCALAPPDATA 'Rex Desk\uninstall.exe') @('/S') 'exe uninstall'
$deadline = (Get-Date).AddMinutes(2)
while ((Get-Date) -lt $deadline -and ((Test-Path $exeHome) -or (Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(Au_|Un_[A-Z]?)$' }))) { Start-Sleep -Seconds 1 }
if (Test-Path $exeFolder) { Show-State 'exe uninstall'; throw "exe: the uninstaller left behind: $((Get-ChildItem $exeFolder -Recurse -File | Select-Object -First 10 -ExpandProperty FullName) -join ', ')" }
if (Test-Path 'HKCU:\Software\Classes\rexdesk') { throw 'exe: the uninstaller left the rexdesk link in the registry.' }
if (Test-Path $atSignIn) { throw 'exe: the uninstaller left the entry that starts Rex Desk at sign-in.' }
$left = @(Get-Leftovers)
if ($left.Count) { throw "exe: still running after the uninstall: $(($left | ForEach-Object { $_.Name }) -join ', ')" }
Say 'exe: uninstalled, nothing left'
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
foreach ($item in $msiHome, (Join-Path (Split-Path $msiHome) 'versions')) { if (Test-Path $item) { throw "msi: the uninstall left $item behind." } }
Say 'msi: uninstalled'
Say 'All Windows installer checks passed.'
