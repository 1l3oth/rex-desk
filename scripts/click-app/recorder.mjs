// Pictures of the whole screen: one for each step, and two a second for the video that is kept when the test fails.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GRAB = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing
function Save-Screen([string]$file) { $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $i.Save($file,$(if($file -like '*.png'){[Drawing.Imaging.ImageFormat]::Png}else{[Drawing.Imaging.ImageFormat]::Jpeg})); $g.Dispose(); $i.Dispose() }
`;
const once = { win32: file => ['powershell.exe', ['-NoProfile', '-Command', `${GRAB}Save-Screen '${file}'`]], linux: file => ['import', ['-window', 'root', file]], darwin: file => ['screencapture', ['-x', ...(file.endsWith('.jpg') ? ['-t', 'jpg'] : []), file]] }[process.platform];
export const shoot = file => { const [command, args] = once(file); execFileSync(command, args, { timeout: 30000, windowsHide: true }); };
export function record(folder) {
  mkdirSync(folder, { recursive: true });
  const child = process.platform === 'win32' ? spawn('powershell.exe', ['-NoProfile', '-Command', `${GRAB}for($n=0;$n -lt 2400;$n++){ try { Save-Screen ('${folder}\\{0:d5}.jpg' -f $n) } catch {}; Start-Sleep -Milliseconds 400 }`], { windowsHide: true })
    : spawn('bash', ['-c', `for n in $(seq -f '%05g' 0 2400); do ${once(`${folder}/$n.jpg`).flat().join(' ')}; sleep 0.4; done`]);
  return { stop: () => child.kill(), video: file => {
    const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || { win32: path.join(process.env.LOCALAPPDATA || '', 'ms-playwright'), linux: path.join(os.homedir(), '.cache/ms-playwright'), darwin: path.join(os.homedir(), 'Library/Caches/ms-playwright') }[process.platform];
    const home = existsSync(cache) && readdirSync(cache).find(name => name.startsWith('ffmpeg-'));
    if (!home) throw new Error('no ffmpeg in the Playwright cache');
    const ffmpeg = path.join(cache, home, readdirSync(path.join(cache, home)).find(name => name.startsWith('ffmpeg')));
    const frames = Buffer.concat(readdirSync(folder).sort().map(name => readFileSync(path.join(folder, name))));
    execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'image2pipe', '-r', '2', '-c:v', 'mjpeg', '-i', 'pipe:0', '-y', '-an', '-c:v', 'libvpx-vp9', '-qmin', '0', '-qmax', '50', '-crf', '40', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '400k', file], { input: frames, maxBuffer: 1 << 28, timeout: 180000 });
  } };
}
