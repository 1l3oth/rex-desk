// One server per data folder: runtime.lock holds the number of the server's process, and nothing else, because the window and older versions read it too.
// After a hard stop the lock stays, and the system can give its number to any other program. When it is not clear whose number it is, it counts as Rex Desk.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readlinkSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isNode } from './engine.js';
import { nativeProgram, programsHere } from './native.js';

export const ALREADY = 'Rex Desk is already running with this data folder. Use the window that is open. If none opens, restart the computer and open Rex Desk again.';
// Some disks write times in steps of two seconds.
const STEP_MS = 2000;
const held = new Set();

const ask = (command, args, env = process.env) => new Promise(resolve => execFile(command, args, { encoding: 'utf8', windowsHide: true, timeout: 20000, env }, (error, text) => resolve(error ? '' : text)));
// No rights to it still means that it is there.
const isAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const ownerOf = lock => { try { const pid = Number(readFileSync(lock, 'utf8')); return Number.isInteger(pid) && pid > 0 ? pid : 0; } catch (error) { if (error.code === 'ENOENT') return 0; throw error; } };

const oneOf = async (program, pid) => (await programsHere({ program, pid }).catch(() => []))[0];
const OWN_PROGRAM = program => ({
  async name(pid) { return (await oneOf(program, pid))?.name || ''; },
  async more(pid) { const found = await oneOf(program, pid); return found ? { command: found.cmd, started: found.started } : {}; },
});
// A source checkout has no program of our own to ask.
const WINDOWS = {
  // The quick question first; the second one takes a second or two and is asked only about a Node program.
  async name(pid) { return new RegExp(`^"([^"]+)","${pid}"`, 'm').exec(await ask('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV']))?.[1] || ''; },
  async more(pid) {
    const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($p) { ConvertTo-Json -Compress @{ command = [string]$p.CommandLine; started = $p.CreationDate.ToUniversalTime().ToString('o') } }`;
    try { const { command, started } = JSON.parse(await ask('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])); return { command, started: Date.parse(started) }; } catch { return {}; }
  },
};
const LINUX = {
  // The program's file, not its short name: newer Node calls itself MainThread there.
  async name(pid) { try { return path.posix.basename(readlinkSync(`/proc/${pid}/exe`)); } catch { try { const short = readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); return /MainThread/.test(short) ? 'node' : short; } catch { return ''; } } },
  async more(pid) {
    try {
      const ticks = Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1).split(' ')[19]), up = Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
      return { command: readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' '), started: Date.now() - (up - ticks / 100) * 1000 };
    } catch { return {}; }
  },
};
const MAC = {
  async name(pid) { return path.posix.basename((await ask('/bin/ps', ['-p', String(pid), '-o', 'comm='])).trim()); },
  async more(pid) { const text = (await ask('/bin/ps', ['-p', String(pid), '-ww', '-o', 'lstart=,command='], { ...process.env, LC_ALL: 'C' })).trim(); return { command: text.slice(24).trim(), started: Date.parse(text.slice(0, 24)) }; },
};
const SYSTEM = { win32: WINDOWS, linux: LINUX, darwin: MAC };
export const systemHere = (program = nativeProgram()) => (program ? OWN_PROGRAM(program) : SYSTEM[process.platform]);

// Certain only: a program that is not Node, or a Node program that runs something else and began after the lock was written.
export async function isOther(pid, writtenAt, system = systemHere()) {
  const name = await system?.name(pid); if (!name) return false;
  if (!/node/i.test(name) && !isNode(name)) return true;
  const { command, started } = await system.more(pid);
  return Boolean(command) && !/server\.js/i.test(command) && started > writtenAt + STEP_MS;
}

// Takes the folder for this process, or throws when a Rex Desk has it. restartAfter: the server this one takes over from, which gets a minute to end.
export async function takeFolder(folder, { restartAfter = 0, other = isOther } = {}) {
  const lock = path.join(folder, 'runtime.lock');
  for (let turn = 0; turn < 5; turn++) {
    if (!existsSync(lock)) {
      try { writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); } catch (error) { if (error.code === 'EEXIST') continue; throw error; }
      held.add(lock); return () => { held.delete(lock); unlinkSync(lock); };
    }
    const owner = ownerOf(lock);
    if (owner && owner === restartAfter) for (let i = 0; i < 240 && isAlive(owner); i++) await new Promise(resolve => setTimeout(resolve, 250));
    // This very process can have been given the number of the one before.
    if (owner === process.pid ? held.has(lock) : owner && isAlive(owner)) {
      let written; try { written = statSync(lock).mtimeMs; } catch { continue; }
      if (owner === process.pid || (!await other(owner, written) && isAlive(owner))) throw new Error(ALREADY);
    }
    // Asking takes a moment: another start can have taken the folder meanwhile.
    if (ownerOf(lock) === owner) try { unlinkSync(lock); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  throw new Error(ALREADY);
}
