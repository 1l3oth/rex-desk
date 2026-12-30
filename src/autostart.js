import path from 'node:path';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const link = () => path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Rex Desk server.lnk');

export function autostartStatus() {
  const supported = process.platform === 'win32' && Boolean(process.env.APPDATA);
  return { supported, enabled: supported && existsSync(link()) };
}

export async function setAutostart(enabled, root, { run = exec } = {}) {
  if (!autostartStatus().supported) throw new Error('Starting at sign-in is available on Windows.');
  if (!enabled) { if (existsSync(link())) unlinkSync(link()); return autostartStatus(); }
  if (!process.env.REX_DESK_EXE && existsSync(link())) return autostartStatus();
  await writeShortcut(root, run);
  return autostartStatus();
}

export async function repairAutostart(root, { run = exec } = {}) {
  if (!autostartStatus().enabled) return false;
  // A shortcut keeps its text as UTF-16 or single bytes.
  const bytes = readFileSync(link()), text = `${bytes.toString('latin1')}\n${bytes.toString('utf16le')}\n${bytes.subarray(1).toString('utf16le')}`.toLowerCase();
  if (!text.includes('powershell') || text.includes('conhost.exe')) return false;
  if (!process.env.REX_DESK_EXE && !text.includes(path.join(root, 'Start-RexDesk.ps1').toLowerCase())) return false;
  await writeShortcut(root, run);
  return true;
}

async function writeShortcut(root, run) {
  // The app writes the shortcut to itself.
  if (process.env.REX_DESK_EXE) { await run(process.env.REX_DESK_EXE, ['--rex-autostart', link()], { windowsHide: true, timeout: 20000 }); return; }
  // A hidden PowerShell window alone still appears at sign-in, so a checkout runs it in a console that is never shown.
  const script = [
    '$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($env:REX_LINK)',
    '$shortcut.TargetPath = Join-Path $env:SystemRoot "System32\\conhost.exe"',
    '$shortcut.Arguments = "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$env:REX_SCRIPT`" -NoBrowser"',
    '$shortcut.WorkingDirectory = $env:REX_ROOT',
    '$shortcut.WindowStyle = 7',
    '$shortcut.Save()',
  ].join('; ');
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 20000,
    env: { ...process.env, REX_LINK: link(), REX_SCRIPT: path.join(root, 'Start-RexDesk.ps1'), REX_ROOT: root } });
}
