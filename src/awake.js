import { spawn } from 'node:child_process';
import os from 'node:os';
import { nativeProgram } from './native.js';

// Keeps the computer from going to sleep while Rex Desk has a reason to stay reachable: an agent is working,
// or the person turned on connecting from other devices. The screen may still lock and turn off.
// A small helper process holds the request and lets go when it ends or when this server is gone,
// so a crashed server never leaves the computer awake for good.
// On Windows the helper is the app's own program (native.js), never PowerShell: PowerShell compiling kernel32 calls runs
// in the background on its own, and company antivirus treats that as an attack. A run from a checkout has no program.
export function awakeCommand(platform = process.platform, ownerPid = process.pid, program = nativeProgram(process.env, platform)) {
  if (platform === 'win32') return program ? [program, ['--rex-awake', String(Number(ownerPid))]] : null;
  if (platform === 'darwin') return ['caffeinate', ['-i', '-w', String(ownerPid)]];
  return null;
}

export class Awake {
  constructor({ platform = process.platform, spawner = spawn, ownerPid = process.pid, program = nativeProgram(process.env, platform) } = {}) {
    Object.assign(this, { platform, spawner, ownerPid, program, child: null });
  }
  get on() { return Boolean(this.child); }
  set(wanted) {
    if (Boolean(wanted) === this.on) return this.on;
    if (!wanted) { const child = this.child; this.child = null; try { child.kill(); } catch {} return false; }
    const command = awakeCommand(this.platform, this.ownerPid, this.program);
    if (!command) return false;
    try {
      const child = this.spawner(command[0], command[1], { stdio: 'ignore', windowsHide: true });
      child.on?.('error', () => { if (this.child === child) this.child = null; });
      child.on?.('exit', () => { if (this.child === child) this.child = null; });
      this.child = child;
    } catch { this.child = null; }
    return this.on;
  }
}

// Keeps the server's memory in RAM. When the computer runs short of memory for a while (a local model loading, a
// browser, a big build), Windows moves an idle server's memory to the page file; on a hard drive, reading it back
// takes minutes, and all that time the window is black and no agent can reply, even after the memory is free again.
// A hard minimum working set (set once from a helper; it holds after the helper ends) tells Windows not to take the
// server's memory below that size. Normal users may set it. Not Windows, or a run without the app's program: nothing to do.
export function keepInMemoryCommand(platform = process.platform, ownerPid = process.pid, bytes = Math.min(384 * 1024 * 1024, Math.floor(os.totalmem() / 8)), program = nativeProgram(process.env, platform)) {
  if (platform !== 'win32' || !program) return null;
  return [program, ['--rex-memory', String(Number(ownerPid)), String(Math.floor(bytes))]];
}

export function keepInMemory({ platform = process.platform, spawner = spawn, ownerPid = process.pid, program = nativeProgram(process.env, platform) } = {}) {
  const command = keepInMemoryCommand(platform, ownerPid, undefined, program);
  if (!command) return false;
  try { const child = spawner(command[0], command[1], { stdio: 'ignore', windowsHide: true }); child.on?.('error', () => {}); child.unref?.(); return true; } catch { return false; }
}
