import { accessSync, constants, lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { withSettings } from './person-env.js';
import { winArg } from './processes.js';

// The command on a card: what the person reads there is what runs. One program, found in the folders of PATH and never in a folder where
// agents write files, started with its arguments and no shell in between. Looked at when an agent puts the card up, and again when the
// person presses.
const SIGNS = /[;|&<>`]|\$\(/, QUOTES = '“”„‟‘’‚‛‹›«»';
// Nothing to see, or another sign than it looks like: some Windows programs turn those back into the real one.
const UNSEEN = /[\p{C}\p{DI}\p{Zl}\p{Zp}]/u;
const lookalike = char => char > '\x7f' && (QUOTES.includes(char) || /[\x00-\x7f]/.test(char.normalize('NFKC')));
export const plainCommand = text => !SIGNS.test(text) && !UNSEEN.test(text) && ![...text].some(lookalike);

const SHELLS = /^(?:cmd|command|powershell(?:_ise)?|pwsh(?:-preview)?|wsl|git-bash|bash|sh|zsh|dash|ash|ksh|csh|tcsh|fish|nu|xonsh|elvish|wscript|cscript|mshta)[-.\d]*$/i;
const STARTERS = /^(?:env|sudo|doas|nohup|nice|time|busybox|winpty|script|xargs)$/i;
const nameOf = file => file.split(/[\\/]/).at(-1).replace(/\.(?:exe|com|cmd|bat)$/i, '');
// lstat too: a program from the Microsoft Store cannot be followed, but it starts.
const isFile = file => [statSync, lstatSync].some(read => { try { return read(file).isFile(); } catch { return false; } });
const isProgram = file => { if (!isFile(file)) return false; if (process.platform === 'win32') return true; try { accessSync(file, constants.X_OK); return true; } catch { return false; } };
const realName = file => { try { return realpathSync.native(file); } catch { return file; } };

export function cut(text, windows = process.platform === 'win32') {
  const words = []; let word = null, quote = '';
  for (const char of text) {
    if (quote) { if (char === quote) quote = ''; else word += char; }
    else if (char === '"' || char === '\'') { quote = char; word ??= ''; }
    else if (char === ' ') { if (word !== null) words.push(word); word = null; }
    else word = (word ?? '') + char;
  }
  if (quote || (!windows && text.includes('\\'))) throw new Error('Put plain "quotes" around a part that has a space in it. Nothing else can mark one.');
  if (word !== null) words.push(word);
  return words;
}

// What to start for a command. own: the folders agents write in. program is given back when the command names a file, so the card can show it.
export function startOf(text, { cwd, own = [], env = process.env, platform = process.platform, runs = isProgram, real = realName }) {
  if (!plainCommand(text)) throw new Error('Pass one single command, without ; & | < > ` or signs that only look like others.');
  const windows = platform === 'win32', at = windows ? path.win32 : path.posix, [name, ...args] = cut(text, windows);
  if (!name) throw new Error('Pass one single command.');
  if ([name, ...args].some(word => /^~|\$[\w{]|%[a-z_]\w*%/i.test(word))) throw new Error('No shell runs this, so ~, $NAME and %NAME% stay as they are. Write them out.');
  const under = (parent, folder) => { const rest = at.relative(parent, folder); return !rest || !(/^\.\.(?:[\\/]|$)/.test(rest) || at.isAbsolute(rest)); };
  const listed = Object.entries(env).find(([key]) => (windows ? key.toUpperCase() : key) === 'PATH')?.[1] || '';
  const folders = listed.split(windows ? ';' : ':').map(folder => (windows ? folder.replace(/^"|"$/g, '') : folder))
    .filter(folder => (windows ? /^[a-z]:[\\/]/i : /^\//).test(folder) && at.relative(cwd, folder) && !own.some(parent => under(parent, folder)));
  const named = (windows ? /[\\/]/ : /\//).test(name);
  // Windows drops a dot or a space at the end of a name, and a colon opens a hidden part of a file.
  const odd = windows && (/[. ]$/.test(name) || name.replace(/^[a-z]:[\\/]/i, '').includes(':') || /^[\\/]{2}/.test(name));
  const endings = !windows || /\.(?:exe|com|cmd|bat)$/i.test(name) ? [''] : ['.com', '.exe', '.bat', '.cmd'];
  const file = odd ? '' : (named ? [at.resolve(cwd, name)] : folders.map(folder => at.join(folder, name))).flatMap(base => endings.map(ending => base + ending)).find(file => runs(file));
  if (!file) throw new Error(`${name} was not found as a program on this computer. Install it first, or name its file with the whole path.`);
  const shell = word => SHELLS.test(nameOf(word));
  if (shell(file) || shell(real(file)) || (STARTERS.test(nameOf(file)) && args.some(shell))) throw new Error('A shell cannot be started from a card. Pass the program itself with its arguments.');
  const start = { file, args, env: withSettings(env, { PATH: folders.join(windows ? ';' : ':'), ...(windows ? { NoDefaultCurrentDirectoryInExePath: '1' } : {}) }), ...(named ? { program: file } : {}) };
  if (!windows) return start;
  // One text on Windows, quoted the way its programs read it. Without arguments a list: a text would send the file out without quotes.
  if (!/\.(?:cmd|bat)$/i.test(file)) return { ...start, args: args.length ? args.map(winArg).join(' ') : [] };
  if (args.some(arg => /[&|<>^%!"()]/.test(arg)) || /[%!^&]/.test(file)) throw new Error(`Command Prompt starts ${name}, and it reads some signs in its own way. Leave out & | < > ^ % ! " ( and ).`);
  const line = [`"${file}"`, ...args.map(arg => (/^$|\s/.test(arg) ? `"${arg.replace(/\\+$/, '$&$&')}"` : arg))].join(' ');
  const system = Object.entries(env).find(([key]) => key.toUpperCase() === 'SYSTEMROOT')?.[1] || 'C:\\Windows';
  return { ...start, file: at.join(system, 'System32', 'cmd.exe'), args: `/d /v:off /s /c "${line}"` };
}
