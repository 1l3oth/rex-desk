// What Rex Desk starts or cleans up by free memory, on pretended computers.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { Computer } from '../src/computer.js';
import { freeMemory, pretendMemory } from '../src/free-memory.js';
import { tidyDatabase } from '../src/db-tidy.js';
import { temporary } from './helpers.js';

const MB = 2 ** 20, GB = 2 ** 30;
const MAC = { platform: 'darwin', empty: 300 * MB, giveable: 6 * GB }, FULL_MAC = { ...MAC, giveable: 400 * MB }, OLD_MAC = { ...MAC, giveable: 0 };
const WINDOWS = { platform: 'win32', empty: 300 * MB, giveable: 6 * GB }, LINUX = { ...WINDOWS, platform: 'linux' }, FREE_WINDOWS = { platform: 'win32', empty: 6 * GB, giveable: 1 };
// [the computer, whether it has memory to give]
const COMPUTERS = [['a Mac that can give 6 GB', MAC, true], ['a full Mac', FULL_MAC, false], ['a Mac that cannot tell', OLD_MAC, false], ['Windows with 300 MB', WINDOWS, false], ['Linux with 300 MB', LINUX, false], ['Windows with 6 GB', FREE_WINDOWS, true]];
const total = os.totalmem; os.totalmem = () => 16 * GB;
test.after(() => { os.totalmem = total; pretendMemory(); });
function open(t) {
  const store = new Store(temporary('free-memory')), desk = new Desk(store, { root: temporary('free-memory-root'), memoryDirectory: temporary('free-memory-notes'), runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  t.after(async () => { pretendMemory(); await desk.shutdown(); store.close(); });
  return { store, desk };
}

test('the helper: a Mac says what it can give, every other computer what is empty, as before', () => {
  assert.equal(freeMemory(MAC), 6 * GB); assert.equal(freeMemory(OLD_MAC), 300 * MB); assert.equal(freeMemory(WINDOWS), 300 * MB); assert.equal(freeMemory(LINUX), 300 * MB);
  const real = os.freemem; os.freemem = () => 1234;
  try { assert.equal(freeMemory({ platform: 'win32' }), 1234); assert.equal(freeMemory({ platform: 'linux' }), 1234); assert.notEqual(freeMemory({ platform: 'darwin' }), 1234, 'Node counts it for a Mac'); }
  finally { os.freemem = real; }
});

test('the round of an "Always on" agent starts', async t => {
  const { store, desk } = open(t), rounds = [], agent = desk.specialists.create({ name: 'Builder', purpose: 'Tests' });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), taskSources: ['local'], loop: { on: true, every: 30, hours: { on: false } } });
  desk.specialists.status = () => ({ state: 'idle' }); desk.specialists.ownTasks = () => [{ id: 't1', status: 'todo' }]; desk.runLoop = async id => { rounds.push(id); }; desk.idleCheck.tick = async () => {};
  for (const [name, computer, gives] of COMPUTERS) { rounds.length = 0; pretendMemory(computer); await desk.loopTick(Date.now()); assert.deepEqual(rounds, gives ? [agent.id] : [], name); }
});

test('a new clone starts', t => {
  const { desk } = open(t), agent = desk.specialists.create({ name: 'Builder', purpose: 'Tests' });
  for (const [name, computer, gives] of COMPUTERS) { pretendMemory(computer); const why = desk.shadow.room(agent.id); if (gives) assert.equal(why, '', name); else assert.match(why, /low on free memory/, name); }
});

test('the clean-up stays quiet, and the Memory page and the agents see the same number', async t => {
  const { desk } = open(t), cleaned = [], monitor = desk.monitor; monitor.clean = async input => { cleaned.push(input.reason); };
  for (const [name, computer, gives] of COMPUTERS) { cleaned.length = 0; pretendMemory(computer); await monitor.tick(); assert.deepEqual(cleaned, gives ? [] : ['memory was low'], name); }
  pretendMemory(MAC); assert.equal((await monitor.snapshot({ fresh: true })).freeMb, 6144); assert.equal((await new Computer({ platform: process.platform, directory: temporary('free-memory-screen') }).systemInfo()).memoryFreeGB, 6);
});

test('a database that is made smaller is read ahead first', async () => {
  for (const [name, computer, gives] of COMPUTERS) {
    const file = path.join(temporary('free-memory-db'), 'desk.sqlite'), db = new DatabaseSync(file);
    db.exec("CREATE TABLE records (kind TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(kind,id)); CREATE TABLE events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, kind TEXT, visible INTEGER, value TEXT, created_at TEXT, uid TEXT, pushed INTEGER); INSERT INTO events(run_id, kind, visible, value) VALUES('r', 'agent-text', 1, '{}')"); db.close();
    const result = await tidyDatabase(file, { options: { memory: computer } });
    assert.equal(result.error, undefined, name); assert.equal(result.compacted, true, name); assert.equal(result.warmed, gives, name);
  }
});
