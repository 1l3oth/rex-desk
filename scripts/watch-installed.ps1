# For a test computer only: writes down every program that starts and every file that comes while the installed Rex Desk stands idle,
# and while it updates. It judges nothing and never fails a build: a person reads report.md, and report.json holds every line.
# Run it as administrator: Windows tells the start of a program to nobody else.
#   ./scripts/watch-installed.ps1 -Out report [-Minutes 10] [-Update Rex.Desk_0.2.0_x64-setup.exe]
param([Parameter(Mandatory = $true)][string]$Out, [double]$Minutes = 10, [string]$Update = '')
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $Out | Out-Null
$install = Join-Path $env:LOCALAPPDATA 'Rex Desk'
$data = Join-Path $env:APPDATA 'Rex Desk'
$app = Join-Path $install 'rex-desk.exe'
if (-not (Test-Path $app)) { throw "Rex Desk is not installed in $install." }
# What a protection program looks at first: a new file that can run.
$runs = '.exe', '.dll', '.node', '.js', '.mjs', '.cjs', '.ps1', '.bat', '.cmd', '.vbs', '.msi'

function Test-Inside([string]$path, [string]$folder) { return $path -and $path.StartsWith("$folder\", [StringComparison]::OrdinalIgnoreCase) }
# A line can carry a key: nothing long and without spaces is written down.
function Hide-Keys([string]$line) {
  $line = $line -replace '[A-Za-z0-9_\-+/=]{40,}', '***'
  if ($line.Length -gt 300) { return $line.Substring(0, 300) + '...' }
  return $line
}
function Register-Watch {
  Register-CimIndicationEvent -Query 'SELECT * FROM Win32_ProcessStartTrace' -SourceIdentifier 'rex-start'
  $at = 0
  foreach ($folder in $install, $data, $env:TEMP) {
    if (-not (Test-Path $folder)) { continue }
    $watcher = [IO.FileSystemWatcher]::new($folder)
    $watcher.IncludeSubdirectories = $true
    $watcher.InternalBufferSize = 65536
    foreach ($kind in 'Created', 'Renamed', 'Error') { Register-ObjectEvent $watcher $kind -SourceIdentifier "rex-file-$at-$kind" }
    $watcher.EnableRaisingEvents = $true
    $at++
    $watcher
  }
}
# Ours: a program from our folders, and whatever such a program starts.
function Add-Start($event, $ours, $list) {
  $new = $event.SourceEventArgs.NewEvent
  if ($new.ParentProcessID -eq $PID) { return }
  $more = Get-CimInstance Win32_Process -Filter "ProcessId=$($new.ProcessID)" -ErrorAction SilentlyContinue
  $mine = $ours.ContainsKey([int]$new.ParentProcessID) -or (Test-Inside $more.ExecutablePath $install) -or (Test-Inside $more.ExecutablePath $data)
  if ($mine) { $ours[[int]$new.ProcessID] = $new.ProcessName }
  $list.Add([pscustomobject]@{
    at = $event.TimeGenerated.ToString('HH:mm:ss'); name = $new.ProcessName; ours = $mine
    startedBy = $(if ($ours.ContainsKey([int]$new.ParentProcessID)) { $ours[[int]$new.ParentProcessID] } else { '' })
    file = "$($more.ExecutablePath)"; line = $(if ($more) { Hide-Keys $more.CommandLine } else { 'it had ended before it could be asked' })
  })
}
function Add-File($event, $list) {
  if ($event.SourceIdentifier -like '*-Error') { $list.Add([pscustomobject]@{ at = ''; path = 'Some files were missed: too many at once.'; bytes = 0; runs = $false }); return }
  $path = $event.SourceEventArgs.FullPath
  $file = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
  if ($file -is [IO.DirectoryInfo]) { return }
  $list.Add([pscustomobject]@{ at = $event.TimeGenerated.ToString('HH:mm:ss'); path = $path; bytes = [long]$file.Length; runs = [IO.Path]::GetExtension($path) -in $runs })
}
function Watch-Phase([string]$name, [double]$minutes, [scriptblock]$begin) {
  Write-Host "$name`: $minutes minutes"
  $started = [Collections.Generic.List[object]]::new()
  $files = [Collections.Generic.List[object]]::new()
  $ours = @{}
  Get-CimInstance Win32_Process | Where-Object { Test-Inside $_.ExecutablePath $install } | ForEach-Object { $ours[[int]$_.ProcessId] = $_.Name }
  $watchers = @(Register-Watch)
  try {
    if ($begin) { & $begin }
    $end = (Get-Date).AddMinutes($minutes)
    while ((Get-Date) -lt $end) {
      foreach ($event in @(Get-Event | Where-Object { $_.SourceIdentifier -like 'rex-*' })) {
        if ($event.SourceIdentifier -eq 'rex-start') { Add-Start $event $ours $started } else { Add-File $event $files }
        Remove-Event -EventIdentifier $event.EventIdentifier
      }
      Start-Sleep -Milliseconds 100
    }
  } finally {
    Get-EventSubscriber | Where-Object { $_.SourceIdentifier -like 'rex-*' } | Unregister-Event
    $watchers | ForEach-Object { $_.Dispose() }
  }
  return [pscustomobject]@{ phase = $name; minutes = $minutes; programs = $started; files = $files }
}
function Get-Report($phase) {
  $mine = @($phase.programs | Where-Object { $_.ours })
  $others = @($phase.programs | Where-Object { -not $_.ours })
  "## $($phase.phase) ($($phase.minutes) minutes)", ''
  "Programs Rex Desk started: $($mine.Count). Others: $($others.Count).", ''
  foreach ($group in $mine | Group-Object name, startedBy, line | Sort-Object Count -Descending) { $first = $group.Group[0]; "- $($group.Count) x $($first.name), started by $($first.startedBy), first at $($first.at): ``$($first.line)``" }
  ''
  $size = ($phase.files | Measure-Object bytes -Sum).Sum / 1MB
  "New files in the folders of Rex Desk and in the temp folder: $($phase.files.Count) ($([Math]::Round($size, 1)) MB). Of them can run:", ''
  foreach ($file in $phase.files | Where-Object { $_.runs }) { "- $($file.at) $($file.path) ($($file.bytes) bytes)" }
  ''
}

if (-not (Get-Process rex-desk -ErrorAction SilentlyContinue)) { Start-Process $app; Start-Sleep -Seconds 60 }
$phases = @(Watch-Phase 'Idle' $Minutes $null)
if ($Update) {
  $installer = (Resolve-Path $Update).Path
  $phases += Watch-Phase 'Update' 4 { Start-Process $installer -ArgumentList '/P', '/R', "/D=$install" }
}
$phases | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $Out 'report.json')
$text = @('# What the installed Rex Desk starts and writes', '') + @($phases | ForEach-Object { Get-Report $_ })
$text | Set-Content (Join-Path $Out 'report.md')
$text | ForEach-Object { Write-Host $_ }
