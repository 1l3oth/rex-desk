// The connection to Rex Desk (MCP over stdin and stdout, src/stdio.js) that other AI programs keep in their own settings.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { discoverProfiles, profileEnvironment } from './agents.js';
import { agyCommand, prepareAntigravity } from './antigravity.js';
import { resolveCommand } from './processes.js';
import { APP_ROOT, ownPlace } from './versions.js';

const start = promisify(execFile);

// Installed on Windows it is the program of the window, which finds the version in use: a path with a version in it would be dead after
// the next update. Not for Gemini: that program is closed by every update, and agy, which reads this from its settings for our own agents
// too, would lose Rex Desk's tools in the middle of its work. Its entry is written anew at each turn and at each start.
export function ownConnection(provider, place = ownPlace()) {
  return place && provider !== 'gemini' ? [place.program, '--rex-connect'] : [process.execPath, path.join(APP_ROOT, 'src', 'stdio.js')];
}

async function ask(provider, profile, words, run) {
  const { command, args } = provider === 'gemini' ? { command: agyCommand(), args: [] } : resolveCommand(provider);
  await run(command, [...args, 'mcp', ...words], { env: profileEnvironment(provider, profile), windowsHide: true, timeout: 30000 });
}
const scope = provider => provider === 'claude' ? ['--scope', 'user'] : [];
// Antigravity takes the server command right after its name; the others want -- before it.
const add = (provider, profile, { run = start, place } = {}) =>
  ask(provider, profile, ['add', ...scope(provider), 'rex_desk', ...(provider === 'gemini' ? [] : ['--']), ...ownConnection(provider, place)], run);

// An agent started from any profile folder must read tasks, so every profile gets the entry.
export async function connectAll(agents, provider) {
  const results = [];
  for (const { profile, label } of discoverProfiles(provider, { configured: agents.selected(provider) })) {
    if (agents.mcpInstalled(provider, profile)) { results.push({ label, installed: true, already: true }); continue; }
    try {
      await add(provider, profile);
      results.push({ label, installed: agents.mcpInstalled(provider, profile) });
    } catch (error) { results.push({ label, installed: false, error: String(error.stderr || error.message).trim().split('\n').at(-1) }); }
  }
  return results;
}

// The file our entry starts, as Claude Code and Codex keep it. Empty when there is none.
export function savedScript(provider, profile, home = os.homedir()) {
  try {
    if (provider === 'claude') return String(JSON.parse(readFileSync(path.join(profile || home, '.claude.json'), 'utf8')).mcpServers?.rex_desk?.args?.at(-1) || '');
    const entry = readFileSync(path.join(profile || path.join(home, '.codex'), 'config.toml'), 'utf8').split('[mcp_servers.rex_desk]')[1]?.split(/^\[/m)[0] || '';
    const text = /^args\s*=\s*\[\s*("(?:[^"\\]|\\.)*"|'[^']*')/m.exec(entry)?.[1] || '""';
    return text.startsWith('"') ? JSON.parse(text) : text.slice(1, -1);
  } catch { return ''; }
}

// An entry of an installed Rex Desk that names a version: of this install, or of one that is not there any more.
export function isOutdated(script, place) {
  if (!/[\\/]app[\\/]src[\\/]stdio\.js$/i.test(script)) return false;
  const inside = path.relative(place.install, script);
  return !existsSync(script) || (!inside.startsWith('..') && !path.isAbsolute(inside));
}

// At each start. Only an entry that is out of date starts a program.
export async function mendConnections(agents, { place = ownPlace(), run = start, home = os.homedir(), prepare = prepareAntigravity } = {}) {
  if (!place) return;
  const profilesOf = provider => discoverProfiles(provider, { configured: agents.selected(provider) }).map(item => item.profile);
  for (const provider of ['claude', 'codex']) for (const profile of profilesOf(provider)) {
    if (!isOutdated(savedScript(provider, profile, home), place)) continue;
    try {
      await ask(provider, profile, ['remove', ...scope(provider), 'rex_desk'], run);
      await add(provider, profile, { run, place });
    } catch (error) { console.error(`The connection of ${provider} was not renewed: ${error.message}`); }
  }
  for (const profile of profilesOf('gemini')) if (agents.mcpInstalled('gemini', profile)) prepare({ geminiDir: path.join(profile || home, '.gemini'), skillFolders: [] });
}
