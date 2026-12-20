# Read-only: logs Rex Desk's WebView2 child processes every 3s and any change (a killed or restarted process).
Add-Type @'
using System; using System.Runtime.InteropServices;
public class H { [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr h); }
'@
$log = 'D:/tmp/black/live-watch.log'
$prev = @{}
while ($true) {
  $now = @{}
  Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -match 'com.rexdesk.desktop' } | ForEach-Object {
    $t = if ($_.CommandLine -match '--type=([\w-]+)') { $matches[1] } else { 'browser' }
    if ($_.CommandLine -match '--utility-sub-type=([\w.]+)') { $t += ':' + $matches[1] }
    $now["$($_.ProcessId)"] = $t
  }
  $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  foreach ($k in $prev.Keys) { if (-not $now.ContainsKey($k)) { Add-Content $log "$stamp GONE $($prev[$k]) pid=$k" } }
  foreach ($k in $now.Keys) { if (-not $prev.ContainsKey($k)) { Add-Content $log "$stamp NEW  $($now[$k]) pid=$k" } }
  $w = Get-Process rex-desk -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($w -and [H]::IsHungAppWindow($w.MainWindowHandle)) { Add-Content $log "$stamp WINDOW-HUNG pid=$($w.Id)" }
  $prev = $now
  Start-Sleep 3
}
