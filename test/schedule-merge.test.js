// The copies two computers have of one schedule are put together when a computer starts. All data is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { TursoSync } from '../src/turso.js';
import { Schedules as Schedules218 } from './fixtures/schedules-0.0.218.js';
import { fakeTurso } from './fake-cloud.js';
import { temporary } from './helpers.js';

const at = (day, time) => { const [hour, minute] = time.split(':').map(Number); return new Date(2030, 0, day, hour, minute); };
const iso = (day, time) => at(day, time).toISOString();
const OWN = ['pending', 'held', 'tries', 'rounds', 'failing', 'retryAt', 'told', 'saidAt', 'waits', 'fired'];
const plain = item => { if (!item) return item; const { sync, ...rest } = item; for (const key of OWN) delete rest[key]; return JSON.parse(JSON.stringify(rest)); };

function computer(folder, hub) {
  const store = new Store(folder); store.cloud = new TursoSync(store, { clientFactory: hub.clientFactory, retryMs: 3600000 });
  const desk = new Desk(store, { root: temporary('merge-root'), memoryDirectory: temporary('merge-memory'), runnerFactory: () => ({ start: async () => {}, interrupt: async () => {} }) }), sent = [];
  desk.specialistTurn = async (agentId, { prompt }) => { sent.push(prompt); for (const item of store.list('delivery').filter(entry => entry.state === 'waiting' && prompt.includes(entry.text))) desk.setDelivery(item.id, { state: 'taken' }); return { id: '' }; };
  const side = { store, desk, sent, schedules: desk.schedules, get: id => store.get('schedmsg', id), lines: () => store.events('chat', { visible: true }).filter(event => event.kind === 'schedule-late').map(event => event.message) };
  // The line in the chat is that of the new version, which this computer gets with the update that puts the copies together.
  const line = store.cloud.onSchedulesOff, now = desk.schedules; side.old = () => { side.schedules = desk.schedules = new Schedules218(store, desk); store.cloud.onSchedulesOff = items => { desk.schedules = now; line?.(items); desk.schedules = side.schedules; }; return side; };
  side.updated = () => { side.schedules = desk.schedules = now; store.cloud.onSchedulesOff = line; };
  side.clock = minutes => { const stamp = store.stamp.bind(store), real = Date.now; store.stamp = () => { Date.now = () => real() + minutes * 60000; try { return stamp(); } finally { Date.now = real; } }; };
  return side;
}
// Two computers, one cloud. Both have the schedule; the agent works on b. old: which of them run the schedule code of 0.0.218.
async function pair(t, { input = {}, old = '', paused = false } = {}) {
  const hub = fakeTurso(), folders = [temporary('merge-a'), temporary('merge-b')], join = async (side, first) => {
    if (first) await side.store.cloud.connect({ url: 'libsql://rex-test.example.invalid', authToken: 'made-up' }); else await side.store.cloud.open();
    t.after(async () => { await side.store.cloud.close(); side.store.close(); }); return side;
  };
  const a = computer(folders[0], hub); await join(a, true); if (old.includes('a')) a.old();
  a.store.put('specialist', 'mai', { id: 'mai', name: 'Mai', kind: 'specialist', runId: 'chat', node: 'b' }); a.store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: 'mai', state: 'finished' });
  const { id } = a.schedules.create('mai', { text: 'Ping', repeat: 'daily', time: '19:29', workHours: false, ...input }, at(1, '08:00')); if (paused) a.schedules.toggle(id, false); await a.store.cloud.flush();
  for (const file of ['workspace.id', 'vault.key', 'turso.connection']) copyFileSync(path.join(folders[0], file), path.join(folders[1], file));
  const b = computer(folders[1], hub); await join(b); if (old.includes('b')) b.old(); await b.store.cloud.pullLatest();
  a.desk.peers.owns = () => false; b.desk.peers.owns = () => true;
  assert.deepEqual(plain(b.get(id)), plain(a.get(id)), 'both start with the same');
  // Every computer uploads what it has, in the order given, and then starts again; the last start sees everything.
  const meet = async order => { for (const side of order) { const item = side.get(id); if (item) side.store.put('schedmsg', id, item); await side.store.cloud.flush(); } for (const side of [...order, ...order]) { const pulled = await side.store.cloud.pullLatest(); assert.equal(pulled.pulled, true, pulled.reason); await side.store.cloud.flush(); } };
  return { hub, a, b, id, meet };
}
// The same story twice, with the other computer uploading and starting first the second time: the outcome is the same on both computers and both times.
async function both(t, options, story, check) {
  const seen = [];
  for (const turn of ['a first', 'b first']) {
    const two = await pair(t, options); await story(two); await two.meet(turn === 'a first' ? [two.a, two.b] : [two.b, two.a]);
    const [left, right] = [two.a, two.b].map(side => { const item = plain(side.get(two.id)); if (item?.on) delete item.error; return item; }); assert.deepEqual(left, right, `the same on both, ${turn}`); await check(two, turn);
    const { id, createdAt, updatedAt, error, ...rest } = plain(two.b.get(two.id)) || {}; seen.push(rest);
  }
  assert.deepEqual(seen[0], seen[1], 'the same in both orders');
}
const tick = async (side, day, time) => { await side.schedules.tick(at(day, time)); };
const LATER = { repeat: 'daily', time: '21:00', workHours: false };

for (const old of ['', 'ab', 'a', 'b']) {
  const who = { '': 'both new', ab: 'both copies from 0.0.218', a: '0.0.218 on the other computer', b: "0.0.218 on the agent's computer" }[old];

  test(`${who}: text and times come from the latest edit`, async t => {
    await both(t, { old }, ({ a, b, id }) => { b.schedules.update(id, { ...LATER, time: '18:00', text: 'First edit' }, at(1, '09:00')); a.schedules.update(id, { ...LATER, text: 'Second edit' }, at(1, '10:00')); },
      ({ b, id }, turn) => { const item = b.get(id); assert.equal(item.text, 'Second edit', turn); assert.deepEqual(item.rule.times, ['21:00'], turn); assert.equal(item.nextAt, iso(1, '21:00'), turn); assert.equal(item.on, true); });
  });

  test(`${who}: an edit here and a send there both count, and the time that was sent does not come again`, async t => {
    await both(t, { old }, async ({ a, b, id }) => { a.schedules.update(id, { repeat: 'daily', time: '19:29', text: 'New words', workHours: false }, at(1, '19:00')); await tick(b, 1, '19:29'); assert.equal(b.sent.length, 1); },
      async ({ b, id }, turn) => { const item = b.get(id); assert.equal(item.text, 'New words', turn); assert.equal(item.nextAt, iso(2, '19:29'), turn); assert.equal(item.sent, 1, turn);
        await tick(b, 1, '19:30'); assert.equal(b.sent.length, 1, turn); await tick(b, 2, '19:29'); assert.match(b.sent[1], /New words/); });
  });

  test(`${who}: a one-time one that was sent there is finished here too, without a line`, async t => {
    await both(t, { old, input: { repeat: 'once', date: '2030-01-01' } }, async ({ b }) => { await tick(b, 1, '19:29'); },
      async ({ a, b, id }, turn) => { assert.equal(a.get(id).on, false, turn); assert.equal(b.sent.length, 1); a.desk.peers.owns = () => true; await tick(a, 1, '19:31'); assert.equal(a.sent.length, 0, turn); assert.deepEqual([...a.lines(), ...b.lines()], [], turn); });
  });

  test(`${who}: one paused on the other computer is off, with one line in the chat of the agent`, async t => {
    await both(t, { old }, ({ a, id }) => { a.schedules.toggle(id, false); },
      async ({ a, b, id, meet }, turn) => { assert.equal(b.get(id).on, false, turn); await tick(b, 2, '19:29'); assert.equal(b.sent.length, 0); assert.equal(b.lines().length, 1, turn); assert.match(b.lines()[0], /Ping.*is off now, because it was off on your other computer/); assert.equal(a.lines().length, 0);
        await meet([a, b]); assert.equal(b.lines().length, 1, 'once'); });
  });

  test(`${who}: one removed on either computer stays removed, also when the other one wrote on it since`, async t => {
    // 0.0.218 leaves no note that it removed one, so there only a copy that was not changed since goes.
    for (const by of ['a', 'b']) await both(t, { old }, async ({ a, b, id }) => {
      const gone = by === 'a' ? a : b, other = by === 'a' ? b : a, noted = !old.includes(by); gone.schedules.remove(id); await gone.store.cloud.flush();
      if (noted) { other.store.put('schedmsg', id, { ...other.get(id), held: 'busy' }); await other.store.cloud.flush(); } else await other.store.cloud.pullLatest();
    }, async ({ hub, a, b, id }, turn) => { assert.ok(!a.get(id), `${by}, ${turn}`); assert.ok(!b.get(id), `${by}, ${turn}`); assert.equal(hub.remote.prepare("SELECT COUNT(*) AS n FROM rex_records WHERE kind='schedmsg'").get().n, 0); });
  });

  test(`${who}: what a computer notes while it sends stays its own`, async t => {
    const own = { pending: { runId: 'chat', delivery: 'd', due: iso(1, '19:29') }, held: 'busy', tries: 2, rounds: 1, failing: iso(1, '19:00'), retryAt: iso(1, '20:00'), told: iso(1, '19:29') };
    for (const by of ['a', 'b']) { let notes; await both(t, { old }, ({ a, b, id }) => { const side = by === 'a' ? a : b; side.store.put('schedmsg', id, { ...side.get(id), ...own, error: 'No network.' }); notes = by; },
      ({ a, b, id }, turn) => { const [mine, theirs] = notes === 'a' ? [a.get(id), b.get(id)] : [b.get(id), a.get(id)];
        for (const key of OWN) { assert.deepEqual(mine[key], own[key], `${key}, ${turn}`); assert.equal(theirs[key], undefined, `${key}, ${turn}`); } assert.equal(mine.on, true); assert.equal(theirs.error, undefined); }); }
  });
}

test('both new: the newest change decides on or off, so one that was turned on again stays on', async t => {
  await both(t, {}, async ({ a, b, id }) => { a.schedules.toggle(id, false); await a.store.cloud.flush(); await b.store.cloud.pullLatest(); b.schedules.toggle(id, true); },
    ({ b, id }, turn) => { assert.equal(b.get(id).on, true, turn); });
});

test('one side without stamps: off beats on and the later time wins, whichever was last', async t => {
  await both(t, { old: 'a' }, async ({ a, b, id }) => { a.schedules.toggle(id, false); b.schedules.toggle(id, true); await tick(b, 1, '19:29'); },
    ({ b, id }, turn) => { assert.equal(b.get(id).on, false, turn); assert.equal(b.lines().length, 1, turn); });
});

test('a one-time one moved to a later time on one computer while the other one sent it goes out at the new time too', async t => {
  await both(t, { input: { repeat: 'once', date: '2030-01-01' } }, async ({ a, b, id }) => { a.schedules.update(id, { repeat: 'once', date: '2030-01-03', time: '08:00', workHours: false }, at(1, '19:28')); await tick(b, 1, '19:29'); },
    async ({ b, id }, turn) => { assert.equal(b.get(id).on, true, turn); await tick(b, 3, '08:00'); assert.equal(b.sent.length, 2, turn); assert.equal(b.get(id).on, false); });
});

test('the schedule code of 0.0.218 sends, edits, pauses and removes what the new version wrote', async t => {
  const { hub, a, b, id } = await pair(t, { old: 'b' }); assert.ok(b.get(id).sync, 'written by the new version');
  await tick(b, 1, '19:29'); assert.equal(b.sent.length, 1); assert.equal(b.get(id).nextAt, iso(2, '19:29')); await b.store.cloud.flush();
  await a.store.cloud.pullLatest(); assert.equal(a.get(id).sent, 1); a.schedules.update(id, { ...LATER, text: 'From the new one' }, at(2, '08:00')); await a.store.cloud.flush();
  // 0.0.218 takes the cloud's row as it is.
  b.store.db.prepare("UPDATE records SET value=? WHERE kind='schedmsg' AND id=?").run(hub.remote.prepare("SELECT value FROM rex_records WHERE kind='schedmsg' AND id=?").get(id).value, id); b.store.rewritten();
  await tick(b, 2, '21:00'); assert.match(b.sent[1], /From the new one/);
  assert.equal(b.schedules.toggle(id, false).on, false); assert.equal(b.schedules.toggle(id, true).on, true); b.schedules.remove(id); assert.ok(!b.get(id));
});

test('a new computer gets the schedules without what another one noted while it sent', async t => {
  const { hub, a, id } = await pair(t); a.store.put('schedmsg', id, { ...a.get(id), held: 'busy', tries: 2 }); await a.store.cloud.flush();
  const folder = temporary('merge-new'); for (const file of ['workspace.id', 'vault.key', 'turso.connection']) copyFileSync(path.join(a.store.directory, file), path.join(folder, file));
  const store = new Store(folder); store.fresh = true; store.cloud = new TursoSync(store, { clientFactory: hub.clientFactory, retryMs: 3600000 }); t.after(async () => { await store.cloud.close(); store.close(); });
  await store.cloud.open(); const item = store.get('schedmsg', id); assert.equal(item.text, 'Ping'); assert.equal(item.held, undefined); assert.equal(item.tries, undefined);
});

test('a schedule kept off the cloud is not changed by a copy that is there', async t => {
  const { hub, a, id } = await pair(t); a.store.put('specialist', 'mai', { ...a.store.get('specialist', 'mai'), noCloud: true }); await a.store.cloud.flush(); const before = JSON.stringify(a.get(id));
  hub.remote.prepare("UPDATE rex_records SET value=json_set(value,'$.text','Other') WHERE kind='schedmsg'").run(); await a.store.cloud.pullLatest(); assert.equal(JSON.stringify(a.get(id)), before);
});

// Made by 0.0.218 on both computers; one of them has the update when the person changes it there. The other one never touched its copy, and may be updated or not.
const MONTHLY = { repeat: 'custom', rule: { freq: 'months', every: 1, times: ['19:29'], month: { by: 'day', day: 20 } }, workHours: false };
for (const by of ['a', 'b']) for (const still of [true, false]) {
  const who = `${by === 'a' ? 'the other computer' : "the agent's computer"} is updated first${still ? ', the second one not yet' : ', then the second one'}`;
  const story = change => two => { two[by].updated(); if (!still) two[by === 'a' ? 'b' : 'a'].updated(); return change(two[by], two); };
  const settled = async ({ a, b, id, meet }, turn, check) => { check(b.get(id), turn); await meet([b, a]); await meet([a, b]); check(b.get(id), `${turn}, later`); check(a.get(id), `${turn}, later`); assert.deepEqual([...a.lines(), ...b.lines()], [], turn); };

  test(`${who}: a paused one that is turned on stays on, and nothing says it was off`, async t => {
    for (const how of ['toggle', 'update']) await both(t, { old: 'ab', paused: true }, story((side, { id }) => { if (how === 'toggle') side.schedules.toggle(id, true); else side.schedules.update(id, { ...LATER, text: 'Again' }, at(1, '09:00')); }),
      (two, turn) => settled(two, turn, item => assert.equal(item.on, true, `${how}, ${turn}`)));
  });
  test(`${who}: one that is paused there stays off`, async t => {
    await both(t, { old: 'ab' }, story((side, { id }) => { side.schedules.toggle(id, false); }), async ({ a, b, id, meet }, turn) => { await meet([b, a]); assert.equal(a.get(id).on, false, turn); assert.equal(b.get(id).on, false, turn); });
  });
  test(`${who}: one moved to an earlier day runs then`, async t => {
    await both(t, { old: 'ab', input: { repeat: 'once', date: '2030-01-26' } }, story((side, { id }) => { side.schedules.update(id, { repeat: 'once', date: '2030-01-05', time: '08:00', workHours: false }, at(2, '08:00')); }),
      async (two, turn) => { await settled(two, turn, item => { assert.equal(item.nextAt, iso(5, '08:00'), turn); assert.equal(item.on, true, turn); }); await tick(two.b, 5, '08:00'); assert.equal(two.b.sent.length, 1, turn); });
  });
  test(`${who}: monthly changed to daily starts the next day, also when the old one was sent meanwhile`, async t => {
    for (const sent of [false, true]) await both(t, { old: 'ab', input: MONTHLY }, story(async (side, { b, id }) => { if (sent && by === 'a') await tick(b, 20, '19:29'); side.schedules.update(id, { repeat: 'daily', time: '21:00', workHours: false }, at(20, '20:00')); if (sent && by === 'b') await tick(b, 20, '21:00'); }),
      (two, turn) => settled(two, turn, item => { assert.equal(item.nextAt, iso(sent && by === 'b' ? 21 : 20, '21:00'), `${sent}, ${turn}`); assert.equal(item.sent, sent ? 1 : 0, turn); }));
  });
}

test('one that was turned on here without having seen that 0.0.218 paused it is off, with the line, and so is one paused there after that', async t => {
  const edited = ({ a, b, id }) => { a.schedules.update(id, { ...LATER, text: 'There' }, at(1, '08:30')); a.schedules.toggle(id, false); b.updated(); b.schedules.toggle(id, false); b.schedules.update(id, { ...LATER, text: 'Here' }, at(1, '09:00')); };
  await both(t, { old: 'ab' }, edited, ({ a, b, id }, turn) => { assert.equal(b.get(id).on, false, turn); assert.equal(b.get(id).text, 'Here', turn); assert.equal(a.lines().length, 0); assert.equal(b.lines().length, 1, turn); });
  await both(t, { old: 'ab' }, async two => { edited(two); const { hub, a, b, id } = two; await b.store.cloud.flush(); await a.store.cloud.flush();
    b.store.put('schedmsg', id, b.get(id)); await b.store.cloud.flush(); a.store.db.prepare("UPDATE records SET value=? WHERE kind='schedmsg' AND id=?").run(hub.remote.prepare("SELECT value FROM rex_records WHERE kind='schedmsg' AND id=?").get(id).value, id); a.store.rewritten(); a.schedules.toggle(id, false); },
  ({ b, id }, turn) => { assert.equal(b.get(id).on, false, turn); assert.equal(b.lines().length, 1, turn); });
});

// One computer has the update, the other one still runs 0.0.218: it takes the cloud's copy as it is when it starts, and what it changes after that is the latest.
const take218 = (side, hub, id) => { side.store.db.prepare("UPDATE records SET value=? WHERE kind='schedmsg' AND id=?").run(hub.remote.prepare("SELECT value FROM rex_records WHERE kind='schedmsg' AND id=?").get(id).value, id); side.store.rewritten(); };
const ONCE = { repeat: 'once', date: '2030-01-26' }, MOVED = { repeat: 'once', date: '2030-01-05', time: '08:00', workHours: false };
for (const old of ['a', 'b']) for (const [name, options, here, there, right, line] of [
  ['paused with the update, then turned on again there: on', {}, side => side.schedules.toggle(side.id, false), side => side.schedules.toggle(side.id, true), item => item.on === true, 0],
  ['turned on with the update, then paused there: off', { paused: true }, side => side.schedules.toggle(side.id, true), side => side.schedules.toggle(side.id, false), item => item.on === false, old === 'a' ? 1 : 0],
  ['edited with the update, then moved to an earlier day there: runs then', { input: ONCE }, side => side.schedules.update(side.id, { ...ONCE, time: '19:29', text: 'New words', workHours: false }, at(1, '09:00')), side => side.schedules.update(side.id, { ...MOVED, text: 'New words' }, at(2, '08:00')), item => item.nextAt === iso(5, '08:00') && item.on, 0],
  ['paused with the update, there turned on, paused and turned on: on', {}, side => side.schedules.toggle(side.id, false), side => { for (const on of [true, false, true]) side.schedules.toggle(side.id, on); }, item => item.on === true, 0],
]) test(`0.0.218 on ${old === 'a' ? 'the other computer' : "the agent's computer"}; ${name}`, async t => {
  await both(t, { ...options, old }, async two => {
    const { hub, id } = two, late = two[old], updated = two[old === 'a' ? 'b' : 'a']; late.id = updated.id = id;
    here(updated); await updated.store.cloud.flush(); take218(late, hub, id); there(late); await late.store.cloud.flush();
    // The updated one starts, the other one starts with what it finds, and the updated one starts again.
    for (let turn = 0; turn < 2; turn++) { await updated.store.cloud.pullLatest(); await updated.store.cloud.flush(); assert.ok(right(updated.get(id)), `updated, start ${turn}`); take218(late, hub, id); assert.ok(right(late.get(id)), `0.0.218, start ${turn}`); }
  }, async ({ a, b, id, meet }, turn) => { const check = when => { assert.ok(right(a.get(id)) && right(b.get(id)), `${turn}, ${when}`); assert.equal(b.lines().length, line, `${turn}, ${when}`); assert.equal(a.lines().length, 0); }; check('both updated'); await meet([b, a]); check('a second restart'); });
});

test('0.0.218 changes it back after its change was taken in: the last one still counts', async t => {
  await both(t, { old: 'a' }, async ({ hub, a, b, id }) => {
    const start = async () => { await b.store.cloud.pullLatest(); await b.store.cloud.flush(); };
    b.schedules.toggle(id, false); await b.store.cloud.flush(); take218(a, hub, id);
    for (const on of [true, false, true, false]) { a.schedules.toggle(id, on); await a.store.cloud.flush(); await start(); assert.equal(b.get(id).on, on); }
  }, ({ a, b, id }, turn) => { assert.equal(b.get(id).on, false, turn); assert.equal(a.get(id).on, false, turn); });
});

test('paused on 0.0.218 without having seen that it was turned on with the update: off, with one line', async t => {
  await both(t, { old: 'a', paused: true }, async ({ a, b, id }) => { a.schedules.update(id, { ...LATER, text: 'There' }, at(1, '09:00')); a.schedules.toggle(id, false); b.schedules.toggle(id, true); },
    async ({ a, b, id, meet }, turn) => { for (const when of ['first', 'second']) { assert.equal(b.get(id).on, false, `${turn}, ${when}`); assert.equal(a.get(id).on, false); assert.equal(b.lines().length, 1, `${turn}, ${when}`); await meet([a, b]); } });
});

for (const [slow, name] of [['b', "the agent's computer is 10 minutes behind"], ['a', 'the other computer is 10 minutes behind']]) test(`${name}: the last change still counts, whoever makes it`, async t => {
  const fast = slow === 'a' ? 'b' : 'a';
  for (const [first, last] of [[false, true], [true, false]]) await both(t, { old: 'ab', paused: first }, async two => {
    two.a.updated(); two.b.updated(); two[slow].clock(-10); const { id } = two, see = async side => { await side.store.cloud.pullLatest(); await side.store.cloud.flush(); };
    two[fast].schedules.toggle(id, first); await two[fast].store.cloud.flush(); await see(two[slow]); assert.equal(two[slow].get(id).on, first);
    two[slow].schedules.toggle(id, last);
  }, async ({ a, b, id, meet }, turn) => { assert.equal(b.get(id).on, last, turn); await meet([b, a]); assert.equal(a.get(id).on, last, turn); });
  // The time that was sent, too: a send on the slow clock counts for the settings it was made with.
  await both(t, {}, async two => { two[slow].clock(-10); const { a, b, id } = two; a.schedules.update(id, { ...LATER, time: '20:00' }, at(1, '19:00')); await a.store.cloud.flush(); await b.store.cloud.pullLatest(); await tick(b, 1, '20:00'); assert.equal(b.sent.length, 1); },
    async ({ b, id }, turn) => { assert.equal(b.get(id).nextAt, iso(2, '20:00'), turn); await tick(b, 1, '20:01'); assert.equal(b.sent.length, 1, turn); });
});

test('paused and turned on again while its message waits: the next time is not taken as sent', async t => {
  for (const order of ['ab', 'ba']) {
    const two = await pair(t, {}), { a, b, id, meet } = two, turn = b.desk.specialistTurn; t.mock.timers.enable({ apis: ['Date'], now: at(1, '19:30').getTime() });
    b.desk.specialistTurn = async (agentId, { prompt }) => { b.sent.push(prompt); b.store.put('run', 'chat', { ...b.store.get('run', 'chat'), state: 'queued' }); return b.store.get('run', 'chat'); };
    await tick(b, 1, '19:29'); assert.ok(b.get(id).pending); b.schedules.toggle(id, false); b.schedules.toggle(id, true); assert.equal(b.get(id).nextAt, iso(2, '19:29'));
    for (const item of b.store.list('delivery')) b.desk.setDelivery(item.id, { state: 'taken' }); b.store.put('run', 'chat', { ...b.store.get('run', 'chat'), state: 'finished' });
    await tick(b, 1, '19:31'); assert.equal(b.get(id).pending, undefined); assert.equal(b.get(id).sync.due, iso(1, '19:29')); t.mock.timers.reset();
    a.schedules.update(id, { repeat: 'daily', time: '19:29', text: 'New words', workHours: false }, at(1, '19:32'));
    await meet([...order].map(name => two[name])); await meet([a, b]); assert.equal(b.get(id).nextAt, iso(2, '19:29'), order); assert.equal(a.get(id).nextAt, iso(2, '19:29'), order);
    b.desk.specialistTurn = turn; await tick(b, 2, '19:29'); assert.equal(b.sent.length, 2, order);
  }
});
