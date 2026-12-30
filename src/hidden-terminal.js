import { EventEmitter } from 'node:events';
import { winArg } from './processes.js';
import { startHost } from './terminals.js';

const LEAVES_MS = 9000, ID = 'hidden';

/** Starts a program that works only in a real terminal, in one that nobody sees. A process like that of the person's terminals holds it,
 * for this one program. Answers as a started program does: `exit` with its number, -1 when it never ran. stop() ends it and what it started. */
export function hiddenTerminal(command, args, { cwd, env }, { host = startHost } = {}) {
  const program = new EventEmitter();
  let over = false;
  const leave = () => {
    holder.say({ do: 'leave', idle: [ID] });
    const late = setTimeout(() => holder.kill(), LEAVES_MS); late.unref();
    void holder.gone.then(() => clearTimeout(late));
  };
  const end = code => { if (over) return; over = true; leave(); program.emit('exit', code); };
  const holder = host({ onSay: what => { if (what.ended) end(what.code); }, onGone: () => end(-1) });
  // A bare name would find the file without an ending that npm puts beside its .cmd.
  const file = /\.\w+$/.test(command) ? command : `${command}.exe`;
  holder.say({ do: 'open', id: ID, file, args: args.map(winArg).join(' '), cwd, env, cols: 120, rows: 30 });
  program.stop = leave;
  return program;
}
