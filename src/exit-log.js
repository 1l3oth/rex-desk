import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { forgetDoings, lastDoings, noteDoings } from './before-stop.js';
// The server writes a small "alive" file at start and removes it on a clean exit. When the next start finds it left over
// and that process gone, the last server was stopped from outside (Task Manager, a kill, Windows, power) with no line of
// its own, so this says so, with what that server did just before (doings: the file of before-stop.js). A crash or exit from inside says why on its way out.
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
export function exitLog({ file, doings = '', version = '', write = line => console.error(line), proc = process } = {}) {
  const stamp = () => new Date().toISOString();
  try {
    const last = JSON.parse(readFileSync(file, 'utf8'));
    if (last?.pid && last.pid !== proc.pid && !alive(last.pid)) {
      write(`${stamp()} The last Rex Desk server (pid ${last.pid}, app ${last.version || '?'}, started ${last.at}) ended without a line of its own: it was stopped from outside (Task Manager, a kill, Windows shutting it) or the computer lost power`);
      for (const line of doings ? lastDoings(doings) : []) write(`${stamp()} Before that stop: ${line}`);
    }
  } catch {}
  try { writeFileSync(file, JSON.stringify({ pid: proc.pid, version, at: stamp() })); } catch {}
  if (doings) noteDoings(doings);
  let reason = '';
  proc.on('uncaughtException', error => { reason = 'crash'; write(`${stamp()} Rex Desk server crashed: ${error?.stack || error}`); proc.exit(1); });
  for (const signal of ['SIGHUP', 'SIGBREAK']) proc.on(signal, () => { reason = signal; write(`${stamp()} Rex Desk server got ${signal} (its console was closed) and stops`); proc.exit(0); });
  proc.on('exit', code => { write(`${stamp()} Rex Desk server exits with code ${code}${reason ? ` (${reason})` : ''}`); leave(); });
  // The server that takes over from this one has written its own by now: that one stays.
  function leave() { try { if (JSON.parse(readFileSync(file, 'utf8')).pid !== proc.pid) return; rmSync(file, { force: true }); if (doings) forgetDoings(); } catch { /* gone already */ } }
  return { because(text) { reason = text; } };
}
