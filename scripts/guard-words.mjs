// Takes a shell command apart (Bash and PowerShell) into its single commands, for scripts/agent-guard.mjs. It never runs anything.
import path from 'node:path';

const LONG_TEXT = [
  [/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|\)|$)/g, '$3'],
  [/@(['"])\r?\n[\s\S]*?\n\1@/g, '\'\''],
];
/** The command without the texts it only writes somewhere. */
export const withoutTexts = command => LONG_TEXT.reduce((text, [shape, instead]) => text.replace(shape, instead), command);

// One piece at a time: a text in quotes, the end of a command, a space, or a plain sign.
const PIECE = /"((?:[^"\\`]|[\\`][\s\S])*)"|'([^']*)'|(\$\(|&&|\|\||[;|&()]|\{(?=\s)|\}|\r?\n)|((?:[ \t]|[\\`]\r?\n)+)|(\$\{\w+\}|[^\s"';|&()}]|[\s\S])/g;

/** [{ words, end }]: end is what stands behind the command, so a pipe can be followed; with $( the rest of its words is not known. */
export function commandsIn(command) {
  const commands = [];
  let words = [], word = null;
  const close = () => { if (word !== null) words.push(word); word = null; };
  const finish = end => { close(); if (words.length) commands.push({ words, end }); words = []; };
  for (const [, double, single, stop, space, plain] of withoutTexts(command).replace(/(^|\s)#[^\n]*/g, '$1').matchAll(PIECE)) {
    // `2>&1` and `*.{md,js}` are one word.
    if (word !== null && ((stop === '&' && /[<>]$/.test(word)) || (stop === '}' && word.includes('{')))) word += stop;
    else if (stop) finish(stop);
    else if (space) close();
    else word = (word ?? '') + (double ?? single ?? plain);
  }
  finish('');
  return commands;
}

const LEADS = new Set(['then', 'do', 'else', 'if', 'while', 'until', '!', 'time', 'exec', 'nohup', 'command', 'call', 'env', 'export']);
const SET = /^\$?(?:env:)?(\w+)=([\s\S]*)$/i, SET_APART = /^\$(?:env:)?(\w+)$/i;
const fill = (text, known) => text.replace(/\$\{(\w+)\}|\$(?:env:)?(\w+)/gi, (whole, braces, plain) => known.get(braces || plain) ?? whole);

function timeoutWords([, second = '']) {
  if (/^-[ks]$/.test(second)) return 4;
  return second.startsWith('-') ? 3 : 2;
}
// How many words in front of the program only prepare it: `env -u A B=1 timeout 100 node x`.
function leading(words, known) {
  const [first = '', second = ''] = words;
  if (LEADS.has(first)) return 1;
  if (first === '-u') return 2;
  if (first === 'timeout') return timeoutWords(words);
  const [, name, value] = SET.exec(first) || [];
  if (name) { known.set(name, fill(value, known)); return 1; }
  if (!SET_APART.test(first) || second !== '=') return 0;
  known.set(SET_APART.exec(first)[1], fill(words[2] || '', known));
  return 3;
}
function bare(words, known) {
  let left = words;
  for (let count = leading(left, known); count; count = leading(left, known)) left = left.slice(count);
  return left.map(word => fill(word, known));
}

/** A path as Windows writes it, whole: /d/x and D:\x are D:/x. Null when a part of it is not known here. */
export function placeOf(text, folder) {
  if (/[$~]|^\/dev\//.test(text)) return null;
  const given = text.replaceAll('\\', '/').replace(/^\/([a-z])(?=\/|$)/i, '$1:');
  const whole = /^(?:[a-z]:|\/)/i.test(given) ? given : folder && `${folder}/${given}`;
  return whole ? path.posix.normalize(whole).replace(/(.)\/$/, '$1') : null;
}

const INNER = new Set(['bash', 'sh', 'powershell', 'pwsh', 'cmd']);
// The text behind bash -c, powershell -Command and cmd /c is a command of its own.
function innerOf(name, words) {
  if (!INNER.has(name)) return '';
  const at = words.findIndex(word => /^(?:-l?c|-command|\/\/?c)$/i.test(word));
  return at < 0 ? '' : words.slice(at + 1).join(' ');
}
const nameOf = program => program.replaceAll('\\', '/').split('/').at(-1).replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
const isMove = name => /^(?:cd|chdir|pushd|set-location|sl)$/.test(name);

/** Every single command as { name, words, folder, end, known }: the program's plain name, its words, the folder it runs in (null: not known), and the settings made before it. */
export function steps(command, start, known = new Map()) {
  const found = [];
  let folder = placeOf(start || '.', null);
  for (const { words, end } of commandsIn(command)) {
    const [program = '', ...rest] = bare(words, known), name = nameOf(program), inner = innerOf(name, rest);
    if (isMove(name)) folder = placeOf(rest.find(word => !/^(?:-\w+|\/d)$/i.test(word)) || '~', folder);
    else if (inner) found.push(...steps(inner, folder || '~', new Map(known)));
    else if (name) found.push({ name, words: rest, folder, end, known: new Map(known) });
  }
  return found;
}
