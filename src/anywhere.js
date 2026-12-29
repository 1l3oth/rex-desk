import { execFile } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', runName = 'Rex Desk Jev', macAgentLabel = 'com.rexdesk.server';
const run = (command, args) => new Promise(resolve => execFile(command, args, { windowsHide: true, timeout: 10000 }, error => resolve({ ok: !error })));

// done: a file that says it was tried, so the registry is changed once for a data folder and not at every start.
export async function removeJevAnywhere({ dataRoot, done = '', platform = process.platform, home = os.homedir(), runner = run } = {}) {
  rmSync(path.join(dataRoot, 'jev-anywhere.pid'), { force: true });
  if (platform === 'win32' && done) { if (existsSync(done)) return false; try { writeFileSync(done, new Date().toISOString()); } catch { return false; } }
  if (platform === 'win32') return (await runner('reg.exe', ['delete', runKey, '/v', runName, '/f'])).ok;
  const macAgent = path.join(home, 'Library', 'LaunchAgents', `${macAgentLabel}.plist`);
  if (platform === 'darwin' && existsSync(macAgent)) { rmSync(macAgent, { force: true }); return true; }
  return false;
}
