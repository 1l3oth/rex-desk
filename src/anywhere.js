import { execFile } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Jev was removed. An older version could start its tray helper (Ctrl+Alt+J) at Windows sign-in through the per-user Run
// key, or keep the server running from login on macOS with a LaunchAgent. This takes those away once, on the person's own
// Rex Desk, so nothing of Jev starts again.
const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', runName = 'Rex Desk Jev', macAgentLabel = 'com.rexdesk.server';
const run = (command, args) => new Promise(resolve => execFile(command, args, { windowsHide: true, timeout: 10000 }, error => resolve({ ok: !error })));

export async function removeJevAnywhere({ dataRoot, platform = process.platform, home = os.homedir(), runner = run } = {}) {
  // A helper still running from before stops at the next sign-in; its old process number is not trusted to stop it now.
  rmSync(path.join(dataRoot, 'jev-anywhere.pid'), { force: true });
  if (platform === 'win32') return (await runner('reg.exe', ['delete', runKey, '/v', runName, '/f'])).ok;
  const macAgent = path.join(home, 'Library', 'LaunchAgents', `${macAgentLabel}.plist`);
  if (platform === 'darwin' && existsSync(macAgent)) { rmSync(macAgent, { force: true }); return true; }
  return false;
}
