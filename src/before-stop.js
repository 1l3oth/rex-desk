import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// What the server did in its last two minutes: the programs it started and its big file jobs. When security software stops it, the next
// start puts these lines into the log (exit-log.js). Names only: never a command line, a folder, a file or a word of the person.
const KEEP = 120_000, EVERY = 1000, MOST = 40, BIG = 64 * 1024, STARTS = ' started', ENDS = ' ended', HERE = new URL('.', import.meta.url).href;
// They start programs for the others, so the one that asked them is named too.
const HELPERS = new Set(['processes.js', 'native.js', 'headless.js']);
let file = '', kept = [], waiting = [], timer = null, savedAt = 0, size = 0;

const timeOf = line => Date.parse(line.slice(0, 24)), nameOf = line => line.slice(25);

/** The lines of the last two minutes, and the start of each job that had not ended. */
function recent(lines) {
  const from = timeOf(lines.at(-1) || '') - KEEP, open = new Map();
  for (const line of lines) {
    const name = nameOf(line);
    if (name.startsWith('job: ') && name.endsWith(STARTS)) open.set(name.slice(0, -STARTS.length), line); else if (name.endsWith(ENDS)) open.delete(name.slice(0, -ENDS.length));
  }
  const running = new Set(open.values());
  return lines.filter(line => timeOf(line) >= from || running.has(line));
}

function save() {
  clearTimeout(timer); timer = null; savedAt = Date.now();
  const text = waiting.map(line => `${line}\n`).join(''); waiting = []; size += text.length;
  try {
    if (size <= BIG) { appendFileSync(file, text); return; }
    kept = recent(kept); const all = kept.map(line => `${line}\n`).join(''); size = all.length; writeFileSync(file, all);
  } catch { /* a full or missing drive: these notes are not worth a stop */ }
}

function note(what) {
  if (!file) return;
  const line = `${new Date().toISOString()} ${what}`; kept.push(line); waiting.push(line);
  // The first one is written before the program starts: it may be the very one that gets the server stopped.
  if (Date.now() - savedAt >= EVERY) save(); else if (!timer) { timer = setTimeout(save, EVERY); timer.unref(); }
}

/** Notes a big file job from its start to its end. name: fixed words of ours. */
export async function fileJob(name, work) {
  note(`job: ${name}${STARTS}`);
  try { return await work(); } finally { note(`job: ${name}${ENDS}`); }
}

const programName = (command, shell) => (shell ? 'a shell' : path.win32.basename(String(command || '')).replace(/[^\w.+-]/g, '_').slice(0, 40) || 'a program');

function askedBy() {
  const limit = Error.stackTraceLimit, seen = {}; Error.stackTraceLimit = 40; Error.captureStackTrace(seen, askedBy); const { stack } = seen; Error.stackTraceLimit = limit;
  const files = [];
  for (const line of stack.split('\n')) {
    const at = line.indexOf(HERE), name = at < 0 ? '' : /^[\w/-]+\.js/.exec(line.slice(at + HERE.length))?.[0];
    if (!name || name === 'before-stop.js' || files.includes(name)) continue;
    files.push(name); if (!HELPERS.has(name)) break;
  }
  return files.length ? `, asked by ${files.join(' for ')}` : '';
}
const program = (command, shell = false) => { try { note(`program: ${programName(command, shell)}${askedBy()}`); } catch { /* a start never fails because of its note */ } };

let watched = false;
function watchPrograms() {
  if (watched) return; watched = true;
  const { spawn } = childProcess.ChildProcess.prototype;
  childProcess.ChildProcess.prototype.spawn = function noted(options) { program(options?.file); return spawn.call(this, options); };
  for (const name of ['execFileSync', 'spawnSync', 'execSync']) {
    const start = childProcess[name];
    childProcess[name] = (...given) => { program(given[0], name === 'execSync' || Boolean(given.find(one => one && typeof one === 'object' && !Array.isArray(one))?.shell)); return start(...given); };
  }
  syncBuiltinESMExports();
}

/** What the last server noted, oldest first, at most 40 lines. */
export function lastDoings(from) {
  let text; try { text = readFileSync(from, 'utf8'); } catch { return []; }
  // Its last line may be cut off by the stop.
  return recent(text.split('\n').filter(line => /^\d{4}-\d\d-\d\dT[\d:.]{12}Z (?:job|program): [\w .,+/-]{1,160}$/.test(line))).slice(-MOST);
}

/** Starts the notes anew in this file. */
export function noteDoings(to) {
  clearTimeout(timer); timer = null; file = to; kept = []; waiting = []; savedAt = 0; size = 0;
  try { writeFileSync(file, ''); } catch { /* no notes then */ }
  watchPrograms();
}
export function forgetDoings() { clearTimeout(timer); timer = null; const last = file; file = ''; if (last) rmSync(last, { force: true }); }
