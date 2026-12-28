import { readFile, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// The files Claude Code reads when it starts, looked at by size and time. Only the CLAUDE.md files and rules are opened, for the files they name with "@".
export const mark = async file => { try { const at = await stat(file); return `${at.size}:${at.mtimeMs}`; } catch { return ''; } };
export const configOf = env => env?.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const SETTINGS = ['settings.json', 'settings.local.json'], SKIP = new Set(['node_modules', '.git']);
const listed = async folder => { try { return await readdir(folder, { withFileTypes: true }); } catch { return []; } };
// The settings folders: the account's own, and the .claude of the folder and of every folder above it.
function foldersOf(options) {
  const above = [];
  for (let folder = path.resolve(options.cwd); ; folder = path.dirname(folder)) { above.push(folder); if (path.dirname(folder) === folder) break; }
  return { above, settings: [...new Set([configOf(options.agentEnv), ...above.map(folder => path.join(folder, '.claude'))])] };
}
// Notes in a folder and the folders in it. A linked folder counts too; the depth ends a link that leads back to itself.
async function notesIn(folder, depth = 6) {
  const found = await Promise.all((await listed(folder)).map(entry => {
    const at = path.join(folder, entry.name);
    return /\.md$/i.test(entry.name) ? [at] : depth && !SKIP.has(entry.name) && (entry.isDirectory() || entry.isSymbolicLink()) ? notesIn(at, depth - 1) : [];
  }));
  return found.flat();
}
// Each skill is one folder with a SKILL.md. What else lies in it is read when the skill is used, so it is not looked at (there can be thousands).
async function skillsIn(folder, marks, depth = 3) {
  await Promise.all((await listed(folder)).map(async entry => {
    if (SKIP.has(entry.name) || !(entry.isDirectory() || entry.isSymbolicLink())) return;
    const at = path.join(folder, entry.name), skill = path.join(at, 'SKILL.md'), sign = await mark(skill);
    if (sign) marks.set(skill, sign); else if (depth) await skillsIn(at, marks, depth - 1);
  }));
}
// What a CLAUDE.md or a rule takes in with "@name". Kept until that file changes, so a waiting program costs no reading.
const known = new Map();
async function namedIn(file, sign) {
  const had = known.get(file); if (had?.sign === sign) return had.names;
  let names = [];
  try {
    if (Number(sign.split(':')[0]) < 2 ** 20) names = [...(await readFile(file, 'utf8')).matchAll(/(?:^|\s)@((?:[^\s\\]|\\.)+)/g)].map(([, name]) => name.replace(/\\ /g, ' ').replace(/#.*$/, '')).filter(Boolean)
      .map(name => /^~[\\/]/.test(name) ? path.join(os.homedir(), name.slice(2)) : path.resolve(path.dirname(file), name));
  } catch { /* a folder, or gone */ }
  known.delete(file); known.set(file, { sign, names }); if (known.size > 500) known.delete(known.keys().next().value);
  return names;
}
export async function filesNow(options, more = []) {
  const { above, settings } = foldersOf(options), marks = new Map();
  const look = async file => { if (marks.has(file)) return ''; marks.set(file, ''); const sign = await mark(file); marks.set(file, sign); return sign; };
  const followed = new Set();
  const follow = async file => { if (followed.has(file)) return; followed.add(file); const sign = await mark(file); marks.set(file, sign); if (sign) await Promise.all((await namedIn(file, sign)).map(follow)); };
  await Promise.all([
    ...[...more, path.join(settings[0], 'plugins', 'installed_plugins.json'), ...above.map(folder => path.join(folder, '.mcp.json')), ...settings.flatMap(folder => [...SETTINGS, 'skills', 'commands', 'agents', 'rules'].map(name => path.join(folder, name)))].map(look),
    ...[...settings, ...above].flatMap(folder => ['CLAUDE.md', 'CLAUDE.local.md'].map(name => follow(path.join(folder, name)))),
    ...settings.flatMap(folder => [skillsIn(path.join(folder, 'skills'), marks), notesIn(path.join(folder, 'rules')).then(files => Promise.all(files.map(follow))), ...['commands', 'agents'].map(name => notesIn(path.join(folder, name)).then(files => Promise.all(files.map(look))))]),
  ]);
  return [...marks].filter(([, sign]) => sign).sort(([a], [b]) => (a < b ? -1 : 1));
}
