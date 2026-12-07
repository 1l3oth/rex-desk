import { execFile } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', runName = 'Rex Desk Jev', macAgentLabel = 'com.rexdesk.server';
const run = (command, args) => new Promise(resolve => execFile(command, args, { windowsHide: true, timeout: 10000 }, error => resolve({ ok: !error })));

export async function removeJevAnywhere({ dataRoot, platform = process.platform, home = os.homedir(), runner = run } = {}) {
  rmSync(path.join(dataRoot, 'jev-anywhere.pid'), { force: true });
  if (platform === 'win32') return (await runner('reg.exe', ['delete', runKey, '/v', runName, '/f'])).ok;
  const macAgent = path.join(home, 'Library', 'LaunchAgents', `${macAgentLabel}.plist`);
  if (platform === 'darwin' && existsSync(macAgent)) { rmSync(macAgent, { force: true }); return true; }
  return false;
}
