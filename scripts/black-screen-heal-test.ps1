# Test desk only: port 4337, data in rel206/.local, WebView2 data com.rexdesk.blacktest. Never touches 4317.
param([string]$Exe = 'D:\tmp\black\target\debug\rex-desk.exe', [string]$Out = 'D:\tmp\black\run')
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public class N {
 [DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);
 [DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);
 [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(int a, bool i, int pid);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
 [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, int f, int e);
 public struct RECT { public int L, T, R, B; } }
'@
function Shot($name, $h) { $r = New-Object N+RECT; [void][N]::GetWindowRect($h, [ref]$r); $w=[Math]::Min(1600,$r.R-$r.L); $ht=[Math]::Min(1000,$r.B-$r.T); $b = New-Object Drawing.Bitmap $w,$ht; $g=[Drawing.Graphics]::FromImage($b); $g.CopyFromScreen([Math]::Max(0,$r.L),[Math]::Max(0,$r.T),0,0,$b.Size); $b.Save("$Out\$name.png"); $g.Dispose(); $b.Dispose() }
function Gpu { Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -match 'com.rexdesk.blacktest' -and $_.CommandLine -match '--type=gpu-process' } | Select-Object -First 1 }
function Front($h) { [N]::keybd_event(0x12,0,0,0); [N]::keybd_event(0x12,0,2,0); [void][N]::ShowWindow($h,9); [void][N]::SetForegroundWindow($h) }
$log = 'D:\dev\products\rex-desk-work\rel206\.local\window-events.log'
$env:REX_DESK_TEST_PORT = '4337'; $env:REX_DESK_HOME = 'D:\dev\products\rex-desk-work\rel206'
$p = Start-Process $Exe -PassThru
"shell pid $($p.Id)"
$deadline = (Get-Date).AddSeconds(240)
do { Start-Sleep 3; try { $ok = (Invoke-WebRequest http://127.0.0.1:4337/api/boot -UseBasicParsing -TimeoutSec 3).StatusCode } catch { $ok = 0 } } until ($ok -eq 200 -or (Get-Date) -gt $deadline)
"server 4337: $ok"
Start-Sleep 8
$p.Refresh(); $h = (Get-Process -Id $p.Id).MainWindowHandle
Front $h; Start-Sleep 3
Shot '1-before' $h
$g = Gpu; "gpu before: $($g.ProcessId)"
$hp = [N]::OpenProcess(0x0800, $false, [int]$g.ProcessId)   # PROCESS_SUSPEND_RESUME
[void][N]::NtSuspendProcess($hp); "suspended gpu $($g.ProcessId) at $(Get-Date -Format HH:mm:ss)"
# Force a repaint need: restore-minimize-restore, like the person coming back to the window.
[void][N]::ShowWindow($h,6); Start-Sleep 1; Front $h; Start-Sleep 3
Shot '2-hung' $h
$healed = $null
for ($i=0; $i -lt 20; $i++) { Start-Sleep 2; Front $h; $now = Gpu; if ($now -and $now.ProcessId -ne $g.ProcessId) { $healed = $now.ProcessId; break } }
"gpu after: $healed  (waited $([int]($i*2+2))s)"
Start-Sleep 4; Front $h; Start-Sleep 2
Shot '3-after' $h
if (Test-Path $log) { "--- window-events.log"; Get-Content $log }
if (-not $healed) { [void][N]::NtResumeProcess($hp) }
