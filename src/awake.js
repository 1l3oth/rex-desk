import { spawn } from 'node:child_process';
import os from 'node:os';
import { nativeProgram } from './native.js';

// Windows helper is the app's own program, never PowerShell: antivirus treats its background kernel32 compiling as an attack.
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

// Hard minimum working set: otherwise Windows pages an idle server out and reading it back from a hard drive takes minutes.
export function keepInMemoryCommand(platform = process.platform, ownerPid = process.pid, bytes = Math.min(384 * 1024 * 1024, Math.floor(os.totalmem() / 8)), program = nativeProgram(process.env, platform)) {
  if (platform !== 'win32' || !program) return null;
  return [program, ['--rex-memory', String(Number(ownerPid)), String(Math.floor(bytes))]];
}

export function keepInMemory({ platform = process.platform, spawner = spawn, ownerPid = process.pid, program = nativeProgram(process.env, platform) } = {}) {
  const command = keepInMemoryCommand(platform, ownerPid, undefined, program);
  if (!command) return false;
  try { const child = spawner(command[0], command[1], { stdio: 'ignore', windowsHide: true }); child.on?.('error', () => {}); child.unref?.(); return true; } catch { return false; }
}
