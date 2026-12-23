import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cli, cliFound } from './agents.js';

export const CLI_PROVIDERS = ['claude', 'codex', 'gemini'];
const UPDATE_MS = 15 * 60000, HOLD_MS = 3 * 60000;
const now = () => new Date().toISOString();

function runCli({ command, args = [] }, extra, { timeout = 20000 } = {}) {
  // A CLI that is a script (npm's codex.js) needs Node to run it on Windows.
  const [file, before] = /\.(c|m)?js$/i.test(command) ? [process.execPath, [command]] : [command, []];
  // agy skips its own updates with this set, and Rex Desk sets it for the background ones.
  const env = { ...process.env }; delete env.AGY_CLI_DISABLE_AUTO_UPDATE;
  return new Promise(resolve => execFile(file, [...before, ...args, ...extra], { env, cwd: os.homedir(), windowsHide: true, timeout, maxBuffer: 4 << 20 },
    (error, stdout = '', stderr = '') => resolve({ ok: !error, text: `${stdout}\n${stderr}`.trim(), late: Boolean(error?.killed) })));
}
const versionIn = text => /\d+\.\d+[\w.-]*/.exec(text || '')?.[0] || '';
const lastLine = text => String(text || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).at(-1)?.slice(0, 200) || '';
const on = value => /^(1|true|yes)$/i.test(String(value || ''));

// The person turned Claude Code's own updates off, in the environment or in its settings file.
export function claudeUpdatesOff(env = process.env, home = os.homedir()) {
  let saved = {}; try { saved = JSON.parse(readFileSync(path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json'), 'utf8')).env || {}; } catch { /* no settings file */ }
  return ['DISABLE_AUTOUPDATER', 'DISABLE_UPDATES'].some(name => on(env[name]) || on(saved[name]));
}
// Claude Code's own installer keeps the running version beside the new one. Every other install is overwritten in place.
export const updatesInPlace = (provider, { command = '' }) => provider !== 'claude' || !/[\\/]\.local[\\/](bin|share[\\/]claude)[\\/]/i.test(command);

// Keeps the AI programs on this computer up to date with their own updaters, one record per AI ('cli').
export class CliUpdates {
  constructor({ store, busy = () => false, updated = async () => {}, resolve = cli, found = cliFound, run = runCli, off = provider => provider === 'claude' && claudeUpdatesOff(), holdMs = HOLD_MS }) {
    Object.assign(this, { store, busy, updated, resolve, found, run, off, holdMs }); this.jobs = new Map(); this.holding = new Set();
  }
  view() { return Object.fromEntries(CLI_PROVIDERS.map(provider => [provider, this.store.get('cli', provider)]).filter(([, item]) => item)); }
  save(provider, change) { this.store.put('cli', provider, { ...this.store.get('cli', provider), id: provider, ...change }); }
  check(provider) {
    if (!this.jobs.has(provider)) this.jobs.set(provider, this.update(provider).catch(error => { this.save(provider, { state: 'failed', error: error.message, checkedAt: now() }); return false; }).finally(() => { this.jobs.delete(provider); this.holding.delete(provider); }));
    return this.jobs.get(provider);
  }
  async checkAll() { for (const provider of CLI_PROVIDERS) await this.check(provider); }
  async update(provider) {
    const program = this.resolve(provider);
    if (!this.found(program)) { if (this.store.get('cli', provider)) this.store.delete('cli', provider); return false; }
    const before = versionIn((await this.run(program, ['--version'])).text);
    if (this.off(provider)) { this.save(provider, { version: before, state: 'off', error: '', checkedAt: now() }); return false; }
    if (updatesInPlace(provider, program)) {
      if (this.busy(provider)) { this.save(provider, { version: before, state: 'waiting', error: '' }); return false; }
      this.holding.add(provider);
    }
    this.save(provider, { version: before, state: 'updating', error: '' });
    const result = await this.run(program, ['update'], { timeout: UPDATE_MS });
    // An updater may move the program, so it is looked up again.
    const version = versionIn((await this.run(this.resolve(provider), ['--version'])).text), changed = Boolean(version && version !== before);
    this.holding.delete(provider);
    if (!version || (!result.ok && !changed)) { this.save(provider, { version: version || before, state: 'failed', error: result.late ? 'The update took too long.' : lastLine(result.text) || 'The update did not finish.', checkedAt: now() }); return false; }
    this.save(provider, { version, state: 'current', error: '', checkedAt: now(), ...(changed && before ? { previous: before, updatedAt: now() } : {}) });
    if (changed) await this.updated(provider).catch(() => {});
    return changed;
  }
  // The updates that waited for working agents, once those are done.
  async tick() {
    const free = CLI_PROVIDERS.filter(provider => this.store.get('cli', provider)?.state === 'waiting' && !this.jobs.has(provider) && !this.busy(provider));
    for (const provider of free) await this.check(provider);
    return free.length > 0;
  }
  // A turn that starts while its program is being replaced waits for it, with a limit so it can never hang.
  async ready(provider) {
    const name = provider === 'openrouter' ? 'claude' : provider; if (!this.holding.has(name)) return;
    let timer; await Promise.race([this.jobs.get(name), new Promise(resolve => { timer = setTimeout(resolve, this.holdMs); })]); clearTimeout(timer);
  }
}
