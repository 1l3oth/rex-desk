// Holds the terminals, apart from the server: a crash in their native part takes neither the server nor an agent with it. It lives as
// long as the server's line (channel 3); when that is gone, every terminal ends. src/terminals.js is the other side.
import { execFile } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';
import pty from 'node-pty';

const [, , job = '', app = ''] = process.argv, windows = process.platform === 'win32', run = promisify(execFile);
const FORCE_MS = 3000, CLOSED_MS = 6000, terminals = new Map(), line = new net.Socket({ fd: 3, readable: true, writable: true });
let leaving = false, rest = '';
const say = what => { if (line.writable) line.write(`${JSON.stringify(what)}\n`); };
const wait = ms => new Promise(done => setTimeout(done, ms));

const does = {
  open({ id, file, args, cwd, env, cols, rows }) {
    if (leaving) return;
    try {
      const pseudo = pty.spawn(file, args, { name: 'xterm-256color', cols, rows, cwd, env }), ended = new Promise(done => pseudo.onExit(done)), terminal = { pseudo, ended };
      terminals.set(id, terminal);
      // Windows knows the number only a moment after the start.
      let pid = 0; const number = () => { if (pseudo.pid && pseudo.pid !== pid) say({ id, pid: pid = pseudo.pid }); };
      number(); pseudo.onData(text => { number(); say({ id, text }); });
      void ended.then(({ exitCode, signal }) => { terminals.delete(id); say({ id, ended: true, code: signal ? 128 + signal : exitCode }); });
    } catch (error) { say({ id, ended: true, code: -1, failed: error.message }); }
  },
  type: ({ id, text }) => terminals.get(id)?.pseudo.write(text),
  size: ({ id, cols, rows }) => terminals.get(id)?.pseudo.resize(cols, rows),
  // The page is behind: the program waits, instead of filling memory here.
  flow({ id, go }) { const pseudo = terminals.get(id)?.pseudo; if (go) pseudo?.resume(); else pseudo?.pause(); },
  end: ({ id, idle }) => end(id, idle),
  leave: ({ idle }) => leave(idle),
};

// Asks first, so a dev server can put its things in order; then by force.
async function end(id, idle = false) {
  const terminal = terminals.get(id);
  if (!terminal || terminal.ending) return terminal?.ended;
  terminal.ending = true;
  const { pseudo, ended } = terminal;
  pseudo.resume();
  if (windows) {
    if (!idle) { pseudo.write('\x03'); await Promise.race([ended, wait(FORCE_MS)]); }
    if (!terminals.has(id)) return ended;
    // Closing the console ends everything in it. node-pty would end the shell's number as well, 5 s later, and by then another program
    // can have it. Until the end of the shell is known, nobody can.
    const { _agent: agent } = pseudo; agent._getConsoleProcessList = async () => []; pseudo.kill();
    await Promise.race([ended, wait(CLOSED_MS)]);
    if (agent.exitCode === undefined) send([pseudo.pid], 'SIGKILL');
    return ended;
  }
  const tty = (await ps('-o', 'tty=', '-p', String(pseudo.pid))).trim(), first = /^[\w/]+$/.test(tty) ? await inside(tty) : new Map();
  if (!first.size && terminals.has(id)) first.set(pseudo.pid, NaN);
  send(first.keys(), 'SIGHUP'); send(first.keys(), 'SIGCONT');
  // The name of the terminal and the numbers are given out again once they are free: only who was there at first is meant.
  const left = async () => { const now = await inside(tty); return [...first].filter(([pid, since]) => Math.abs(now.get(pid) - since) <= 2000).map(([pid]) => pid); };
  for (const from = Date.now(); Date.now() - from < FORCE_MS && (await left()).length;) await wait(100);
  send([...await left(), ...(terminals.has(id) ? [pseudo.pid] : [])], 'SIGKILL');
  return ended;
}
// 0 would be this process itself.
const send = (pids, signal) => { for (const pid of pids) if (pid > 1) try { process.kill(pid, signal); } catch { /* gone already */ } };
const ps = async (...args) => (await run('ps', args, { windowsHide: true, env: { ...process.env, LC_ALL: 'C' } }).catch(() => ({ stdout: '' }))).stdout;
// What is in a terminal of Mac or Linux now: the numbers, and when each started.
const inside = async tty => new Map((await ps('-t', tty, '-o', 'pid=', '-o', 'lstart=')).split('\n').map(text => /^\s*(\d+)\s+(\S.*)$/.exec(text)).filter(found => Number(found?.[1]) > 1).map(([, pid, since]) => [Number(pid), Date.parse(since)]));

async function leave(idle = []) {
  if (leaving) return;
  leaving = true;
  await Promise.race([Promise.all([...terminals.keys()].map(id => end(id, idle.includes(id)))), wait(FORCE_MS + 1500)]);
  // Everything in the terminals has ended. A program with a window of its own that was opened from one goes on; when something is
  // left over, Windows ends it together with this process.
  if (job && !terminals.size) await run(app, ['--rex-let-go', job], { windowsHide: true, timeout: 3000 }).catch(() => {});
  process.exit(0);
}

line.setEncoding('utf8');
line.on('data', part => {
  const lines = (rest + part).split('\n'); rest = lines.pop();
  for (const text of lines) try { const what = JSON.parse(text); void does[what.do]?.(what); } catch (error) { say({ trouble: error.message }); }
});
for (const name of ['end', 'close', 'error']) line.on(name, () => void leave());
// One terminal that just ended must not take the others with it.
process.on('uncaughtException', error => say({ trouble: error.message }));
process.on('unhandledRejection', error => say({ trouble: String(error?.message || error) }));
say({ ready: true, pid: process.pid });
