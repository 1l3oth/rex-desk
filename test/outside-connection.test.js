// The connection to Rex Desk in the settings of other AI programs. No real program is started, and only throwaway folders are read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isOutdated, mendConnections, ownConnection, savedScript } from '../src/outside-connection.js';
import { temporary } from './helpers.js';

const put = (file, text = 'x') => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); return file; };
const place = () => {
  const install = temporary('connected'), own = path.join(install, 'versions', '0.3.0');
  return { install, own, versions: path.dirname(own), app: path.join(own, 'app'), program: path.join(install, 'rex-desk.exe') };
};
const claude = (folder, ...args) => put(path.join(folder, '.claude.json'), JSON.stringify({ mcpServers: { rex_desk: { command: 'node', args } } }));

test('installed on Windows the entry names the program that finds the version in use, and never a version', () => {
  const here = place();
  for (const provider of ['claude', 'codex']) assert.deepEqual(ownConnection(provider, here), [here.program, '--rex-connect']);
  for (const [provider, where] of [['gemini', here], ['claude', null]]) {
    const [node, script] = ownConnection(provider, where);
    assert.equal(node, process.execPath); assert.equal(path.basename(script), 'stdio.js');
  }
});

test('the script of an entry is read as Claude Code and Codex write it', () => {
  const profile = temporary('profile'), script = 'C:\\Rex Desk\\payload\\app\\src\\stdio.js';
  assert.equal(savedScript('claude', profile), ''); assert.equal(savedScript('codex', profile), '');
  claude(profile, script); assert.equal(savedScript('claude', profile), script);
  const other = name => `[mcp_servers.${name}]\nargs = ["no.js"]\n`;
  const toml = entry => put(path.join(profile, 'config.toml'), `model = "x"\n${other('other')}[mcp_servers.rex_desk]\ncommand = 'node'\n${entry}\n${other('last')}`);
  toml(`args = [${JSON.stringify(script)}]`); assert.equal(savedScript('codex', profile), script);
  toml(`args = ['${script}']`); assert.equal(savedScript('codex', profile), script);
  toml('enabled = true'); assert.equal(savedScript('codex', profile), '');
  put(path.join(profile, '.claude.json'), '{ half'); assert.equal(savedScript('claude', profile), '');
});

test('an entry is out of date when it names a version of this install, or one that is gone; a checkout of Rex Desk is left alone', () => {
  const here = place(), elsewhere = temporary('elsewhere');
  assert.equal(isOutdated(put(path.join(here.install, 'payload', 'app', 'src', 'stdio.js')), here), true);
  assert.equal(isOutdated(put(path.join(here.app, 'src', 'stdio.js')), here), true, 'this version too: it is gone after the next update');
  assert.equal(isOutdated(path.join(elsewhere, 'app', 'src', 'stdio.js'), here), true, 'nothing there any more');
  assert.equal(isOutdated(put(path.join(elsewhere, 'other', 'app', 'src', 'stdio.js')), here), false, 'another install that still works');
  for (const script of ['', '--rex-connect', path.join(elsewhere, 'rex-desk', 'src', 'stdio.js')]) assert.equal(isOutdated(script, here), false, script);
});

test('at the start only the entries that are out of date are written anew, one program after the other', async () => {
  const here = place(), home = temporary('home'), old = path.join(here.install, 'payload', 'app', 'src', 'stdio.js'), ran = [], prepared = [];
  const codex = path.join(home, 'codex-second'); put(path.join(codex, 'config.toml'), `[mcp_servers.rex_desk]\nargs = ['${old}']\n`);
  claude(home, '--rex-connect');
  const agents = { selected: provider => provider === 'codex' ? codex : '', mcpInstalled: provider => provider === 'gemini' };
  const run = async (command, args, options) => ran.push({ args, profile: options.env.CODEX_HOME, hidden: options.windowsHide });
  const mend = where => mendConnections(agents, { place: where, home, run, prepare: options => prepared.push(options.geminiDir) });
  await mend(null); assert.deepEqual([ran, prepared], [[], []], 'nothing in a checkout');
  await mend(here);
  const mine = ran.filter(item => item.profile === codex);
  assert.equal(mine.length, 2); assert.ok(mine.every(item => item.hidden));
  assert.deepEqual(mine[0].args.slice(-3), ['mcp', 'remove', 'rex_desk']);
  assert.deepEqual(mine[1].args.slice(-6), ['mcp', 'add', 'rex_desk', '--', here.program, '--rex-connect']);
  assert.ok(prepared.includes(path.join(home, '.gemini')));
});
