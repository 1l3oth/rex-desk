// Test browsers take turns across this whole computer. Several agents and clones each running browser tests started a
// Chromium per test file at the same time and held the processor at 100%. A browser now takes one of a few shared slots
// (files in one folder every process on this computer sees, one by default) before it starts, and gives it back when it
// closes; the others wait their turn and say so. A slot whose process has died is taken back, so a crash never blocks the queue.
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, writeFileSync, readFileSync, unlinkSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const WAITING_TEXT = 'Waiting for a free test browser';
// REXDESK_ (not REX_) names: the test setup clears every REX_ setting the live app hands an agent.
export const turnsFolder = (env = process.env) => env.REXDESK_BROWSER_TURNS_DIR || path.join(os.homedir(), '.rexdesk', 'browser-turns');
export const turnSlots = (env = process.env) => Math.max(1, Number.parseInt(env.REXDESK_BROWSER_SLOTS, 10) || 1);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
// Slots this process holds, by holder: every browser of one holder shares its slot, so a test file that opens a second
// browser while its first is still open never waits on itself.
const held = new Map();
const inside = new AsyncLocalStorage();
let cleanupArmed = false;

function armCleanup() {
  if (cleanupArmed) return; cleanupArmed = true;
  process.once('exit', () => { for (const entry of held.values()) if (entry.file) try { unlinkSync(entry.file); } catch { /* gone */ } });
}

// Takes a slot back when its process has ended. A file still being written (empty for a moment) counts as taken.
function freeIfStale(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return; }
  let owner = null; try { owner = JSON.parse(text); } catch { /* being written */ }
  const stale = owner ? !alive(owner.pid) : (() => { try { return Date.now() - statSync(file).mtimeMs > 10000; } catch { return false; } })();
  if (!stale) return;
  // Read again right before removing it, so a slot another process just took over is never removed.
  try { if (readFileSync(file, 'utf8') === text) unlinkSync(file); } catch { /* someone else took it back first */ }
}

function owners(folder, slots) {
  const list = [];
  for (let index = 0; index < slots; index++) try { list.push(JSON.parse(readFileSync(path.join(folder, `slot-${index}.json`), 'utf8'))); } catch { /* free or being written */ }
  return list;
}

async function claim(holder, { folder, slots, onWait, label, maxWaitMs, pollMs }) {
  mkdirSync(folder, { recursive: true });
  const started = Date.now(); let told = false;
  for (;;) {
    for (let index = 0; index < slots; index++) {
      const file = path.join(folder, `slot-${index}.json`);
      try { writeFileSync(file, JSON.stringify({ pid: process.pid, holder, label, since: new Date().toISOString() }), { flag: 'wx' }); return file; }
      catch (error) { if (error.code !== 'EEXIST') throw error; freeIfStale(file); }
    }
    if (!told) { told = true; onWait?.(`${WAITING_TEXT}: ${slots === 1 ? 'one browser runs' : `${slots} browsers run`} at a time on this computer, and another agent or test is using it.`, owners(folder, slots)); }
    if (maxWaitMs && Date.now() - started > maxWaitMs) {
      const error = new Error(`No test browser came free in ${Math.round(maxWaitMs / 60000)} minutes: other agents or tests on this computer are using it. Try again in a few minutes.`);
      error.code = 'BROWSER_TURN_TIMEOUT'; throw error;
    }
    await sleep(pollMs + Math.floor(Math.random() * pollMs));
  }
}

const forget = entry => { for (const [key, value] of held) if (value === entry) held.delete(key); };
// Waits for a slot and returns a function that gives it back (safe to call more than once).
export async function takeTurn(holder = `pid-${process.pid}`, options = {}) {
  const settings = { folder: turnsFolder(), slots: turnSlots(), pollMs: 250, maxWaitMs: 0, label: holder, ...options };
  armCleanup();
  // A process holding its whole-process slot (a browser check or a browser test file, holder pid-<pid>) shares it with every
  // browser it starts (L448): a run's recording browser started inside the check would otherwise wait on its own process forever.
  let entry = held.get(holder) || held.get(`pid-${process.pid}`);
  if (entry && !held.has(holder)) held.set(holder, entry);
  if (!entry) { entry = { count: 0 }; entry.ready = claim(holder, settings).then(file => (entry.file = file)); held.set(holder, entry); }
  entry.count++;
  try { await entry.ready; }
  catch (error) { if (--entry.count === 0) forget(entry); throw error; }
  let given = false;
  return () => {
    if (given) return; given = true;
    if (--entry.count > 0) return;
    forget(entry);
    try { unlinkSync(entry.file); } catch { /* already gone */ }
  };
}

// Starts a browser (or Electron app) in its turn; the slot is given back when it closes or its process goes away.
// A start nested inside another one (a wrapped launch called from an already waiting caller) does not wait twice.
export async function inTurn(start, { holder, ...options } = {}) {
  if (inside.getStore()) return start();
  const release = await takeTurn(holder, options);
  try {
    const target = await inside.run(true, start);
    for (const event of ['disconnected', 'close']) target?.once?.(event, release);
    return target;
  } catch (error) { release(); throw error; }
}

// Makes every launch of a Playwright browser type (chromium, firefox, webkit, _electron) wait for its turn.
export function takeTurns(type, options = {}) {
  if (!type || type.__rexTurns) return type;
  for (const name of ['launch', 'launchPersistentContext']) {
    if (typeof type[name] !== 'function') continue;
    const original = type[name].bind(type);
    type[name] = (...args) => inTurn(() => original(...args), options);
  }
  Object.defineProperty(type, '__rexTurns', { value: true });
  return type;
}
