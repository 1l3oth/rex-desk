// A schedule whose time has come starts its agent. All data is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { TursoSync } from '../src/turso.js';
import { fakeTurso } from './fake-cloud.js';
import { temporary } from './helpers.js';

const at = (day, time) => { const [hour, minute] = time.split(':').map(Number); return new Date(2026, 11, day, hour, minute, 0, 0); };
const waitFor = async (predicate, what) => { for (let turn = 0; turn < 200; turn++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`timed out: ${what}`); };
const taken = (desk, prompt) => { for (const item of desk.store.list('delivery').filter(entry => entry.state === 'waiting' && prompt.includes(entry.text))) desk.setDelivery(item.id, { state: 'taken' }); };

function setup(directory = temporary('due')) {
  const projects = temporary('due-projects'), folder = path.join(projects, 'shop');
  mkdirSync(path.join(folder, '.git'), { recursive: true }); writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: 'shop' }));
  const store = new Store(directory), desk = new Desk(store, { root: temporary('due-root'), memoryDirectory: temporary('due-memory'), runnerFactory: () => ({ start: async () => {}, interrupt: async () => {} }) });
  desk.memory.scan({ roots: [projects] });
  const sent = [];
  desk.specialistTurn = async (agentId, { prompt }) => { sent.push({ agentId, prompt }); taken(desk, prompt); return { id: '' }; };
  const agentOf = (name, chat = `${name}-chat`) => {
    const agent = desk.specialists.create({ name, projectSlug: 'shop' });
    store.put('run', chat, { id: chat, role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: at(1, '08:00').toISOString() });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: chat }); return store.get('specialist', agent.id);
  };
  const lines = chat => store.events(chat, { visible: true }).filter(event => event.kind === 'schedule-late').map(event => event.message);
  return { store, desk, sent, agentOf, lines };
}
const hours = { on: true, start: '10:00', end: '19:00', days: [0, 1, 2, 3, 4, 5, 6] };

test('a follow-up an agent sets for 19:29 starts at 19:29, also when its work hours ended at 19:00', async () => {
  const { store, desk, sent, agentOf } = setup(), made = agentOf('Mai');
  store.put('specialist', made.id, { ...made, loop: { ...made.loop, hours } });
  const agent = store.get('specialist', made.id);
  await desk.schedules.forAgent(agent, agent, { action: 'create', date: '2026-12-22', time: '19:29', text: 'Look at the pull request' }, at(22, '19:10'));
  await desk.schedules.forAgent(agent, agent, { action: 'create', repeat: 'daily', time: '09:30', text: 'Morning round' }, at(22, '19:10'));
  await desk.schedules.tick(at(22, '19:29'));
  assert.deepEqual(sent.map(item => /Look at the pull request/.test(item.prompt)), [true], 'the turn starts at its time');
  await desk.schedules.tick(at(23, '09:30'));
  assert.equal(sent.length, 2, 'and the round at 09:30, not at 10:00');
});

test('a schedule kept to work hours on purpose waits, and the chat says so once', async () => {
  const { store, desk, sent, agentOf, lines } = setup(), made = agentOf('Mai');
  store.put('specialist', made.id, { ...made, loop: { ...made.loop, hours } });
  const agent = store.get('specialist', made.id);
  const item = await desk.schedules.forAgent(agent, agent, { action: 'create', date: '2026-12-22', time: '19:29', text: 'Look again', workHours: true }, at(22, '19:10'));
  for (const time of ['19:29', '19:32', '19:40', '21:00']) await desk.schedules.tick(at(22, time));
  assert.equal(sent.length, 0); assert.equal(lines('Mai-chat').length, 1); assert.match(lines('Mai-chat')[0], /19:29.*work hours/);
  const [shown] = await desk.schedules.forAgent(agent, agent, { action: 'list' });
  assert.equal(shown.id, item.id); assert.match(shown.waiting, /work hours/, 'the agent sees it in its list too');
  await desk.schedules.tick(at(23, '10:00')); await desk.schedules.tick(at(23, '10:01'));
  assert.equal(sent.length, 1, 'once, when the work hours start');
});

test('a chat left on "running" with nothing running in it does not hold the schedules of its agent', async () => {
  const { store, desk, sent, agentOf } = setup(), agent = agentOf('Mai');
  store.put('run', 'old-room', { id: 'old-room', role: 'specialist', specialistId: agent.id, roomAgent: agent.id, state: 'running', createdAt: at(1, '09:00').toISOString() });
  desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
  await desk.schedules.tick(at(22, '19:29'));
  assert.equal(sent.length, 1);
});

test('an agent that is really working gets it when it is free, and after ten minutes in the chat it is working in', async () => {
  const { store, desk, sent, agentOf, lines } = setup(), agent = agentOf('Mai');
  store.put('run', 'Mai-chat', { ...store.get('run', 'Mai-chat'), state: 'running' }); desk.live.set('Mai-chat', {});
  desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
  await desk.schedules.tick(at(22, '19:29')); assert.equal(lines('Mai-chat').length, 0, 'a short wait says nothing');
  await desk.schedules.tick(at(22, '19:38')); assert.equal(sent.length, 0);
  for (const time of ['19:39', '19:40', '19:50']) await desk.schedules.tick(at(22, time));
  assert.equal(sent.length, 1, 'never seen free, but it does not wait for ever'); assert.equal(lines('Mai-chat').length, 0);
});

test('one broken schedule or agent never stops the others, and its own chat says it could not start', async () => {
  for (const broken of ['agent', 'sent before']) {
    const { store, desk, sent, agentOf, lines } = setup(), bad = agentOf('Bad'), good = agentOf('Good');
    const first = desk.schedules.create(bad.id, { text: 'First', repeat: 'once', date: '2026-12-22', time: '19:20' }, at(22, '19:10'));
    desk.schedules.create(good.id, { text: 'Second', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
    if (broken === 'agent') store.put('specialist', bad.id, { ...bad, loop: { hours: { on: true, start: '10:00', end: '19:00' } } });
    else { store.put('schedmsg', first.id, { ...first, pending: { runId: 'Bad-chat', delivery: 'gone' } }); const state = desk.deliveryState.bind(desk); desk.deliveryState = (id, runId) => { if (id === 'gone') throw new Error('damaged record'); return state(id, runId); }; }
    for (const time of ['19:29', '19:30', '19:31']) await desk.schedules.tick(at(22, time)).catch(() => {});
    assert.equal(sent.filter(item => item.agentId === good.id).length, 1, broken);
    if (broken === 'sent before') { assert.equal(sent.length, 2, 'the leftover is dropped and the message goes out'); continue; }
    assert.equal(sent.length, 1);
    assert.equal(lines('Bad-chat').length, 1, broken); assert.match(lines('Bad-chat')[0], /19:20.*could not start/);
  }
});

test('a start that never answers does not stop the others, and the chat says so', async () => {
  const { desk, sent, agentOf, lines } = setup(), stuck = agentOf('Stuck'), good = agentOf('Good'), turn = desk.specialistTurn;
  desk.specialistTurn = (agentId, input) => agentId === stuck.id ? new Promise(() => {}) : turn(agentId, input);
  desk.schedules.create(stuck.id, { text: 'First', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
  desk.schedules.create(good.id, { text: 'Second', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
  void desk.schedules.tick(at(22, '19:29')); await new Promise(resolve => setTimeout(resolve, 20));
  await desk.schedules.tick(at(22, '19:30')); await desk.schedules.tick(at(22, '19:32')); await desk.schedules.tick(at(22, '19:33'));
  assert.deepEqual(sent.map(item => item.agentId), [good.id]); assert.equal(lines('Stuck-chat').length, 1);
});

test('a start that fails for a few minutes is tried again until it works; one that never works says so, and a repeat keeps its next time', async () => {
  const { store, desk, sent, agentOf, lines } = setup(), agent = agentOf('Mai'), turn = desk.specialistTurn; let tries = 0;
  desk.specialistTurn = async () => { tries++; throw new Error('No network.'); };
  const once = desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
  const run = async (from, minutes) => { for (let step = 0; step <= minutes * 4; step++) await desk.schedules.tick(new Date(at(22, from).getTime() + step * 15000)); };
  const run2 = async (day, minutes) => { for (let step = 0; step <= minutes * 4; step++) await desk.schedules.tick(new Date(at(day - 1, '20:00').getTime() + step * 15000)); };
  await run('19:29', 10);
  assert.ok(tries >= 3 && tries <= 6, `no endless fast retry: ${tries}`); assert.equal(lines('Mai-chat').length, 1); assert.match(lines('Mai-chat')[0], /could not start.*No network/);
  desk.specialistTurn = turn; await run('19:40', 6);
  assert.equal(sent.length, 1, 'started once when it worked again'); assert.equal(store.get('schedmsg', once.id).on, false);
  desk.specialistTurn = async () => { tries++; throw new Error('No network.'); }; tries = 0;
  const daily = desk.schedules.create(agent.id, { text: 'Round', repeat: 'daily', time: '20:00' }, at(22, '19:50'));
  await run('20:00', 90);
  const left = store.get('schedmsg', daily.id);
  assert.equal(left.on, true, 'one bad evening does not end a daily round'); assert.equal(new Date(left.nextAt).getTime(), at(23, '20:00').getTime());
  assert.equal(lines('Mai-chat').length, 2, 'one line, not one for each try');
  await run2(24, 90); await run2(25, 90); const off = store.get('schedmsg', daily.id), before = tries;
  assert.equal(off.on, false, 'three bad evenings in a row turn it off'); assert.equal(lines('Mai-chat').length, 3); assert.match(lines('Mai-chat').at(-1), /3 times in a row, so this schedule is off now: No network/);
  await run2(26, 90); assert.equal(tries, before);
});

test('missed for three days while the computer slept or Rex Desk was closed: started once', async () => {
  const directory = temporary('due'), one = setup(directory), agent = one.agentOf('Mai');
  one.desk.schedules.create(agent.id, { text: 'Round', repeat: 'daily', time: '09:30' }, at(20, '08:00')); one.store.close();
  const two = setup(directory);
  for (const time of ['10:00', '10:01', '10:02']) await two.desk.schedules.tick(at(23, time));
  assert.equal(two.sent.length, 1); assert.equal(new Date(two.desk.schedules.list()[0].nextAt).getTime(), at(24, '09:30').getTime()); two.store.close();
});

test('a chat left on "queued" or "verifying" with no turn behind it does not hold a schedule for ever, and keeps what it was going to be told', async () => {
  for (const state of ['queued', 'verifying']) {
    const { store, desk, sent, agentOf } = setup(), agent = agentOf('Mai');
    store.put('run', 'Mai-chat', { ...store.get('run', 'Mai-chat'), state, followUp: 'Earlier words', updatedAt: at(1, '09:00').toISOString() });
    desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
    for (const time of ['19:29', '19:39', '19:40']) await desk.schedules.tick(at(22, time));
    assert.equal(sent.length, 1, state); if (state === 'queued') assert.deepEqual(store.get('run', 'Mai-chat').queued, ['Earlier words']);
  }
});

test('a one-time schedule from more than a day ago is switched off with one line, and the agent is told the date of a late one', async () => {
  const { store, desk, sent, agentOf, lines } = setup(), agent = agentOf('Mai');
  const old = desk.schedules.create(agent.id, { text: 'Old', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
  store.put('schedmsg', old.id, { ...old, held: 'hours' });
  desk.schedules.create(agent.id, { text: 'Fresh', repeat: 'once', date: '2026-12-23', time: '20:00' }, at(22, '19:10'));
  await desk.schedules.tick(at(24, '09:00')); await desk.schedules.tick(at(24, '09:01'));
  assert.equal(sent.length, 1); assert.match(sent[0].prompt, /set for 2026-12-23 20:00\):\nFresh/);
  assert.equal(store.get('schedmsg', old.id).on, false); assert.equal(lines('Mai-chat').length, 1); assert.match(lines('Mai-chat')[0], /2026-12-22 19:29.*more than a day ago/);
});

test('a signed-out agent with a repeat every 15 minutes: the message, its start and the error are in the chat once, and the repeat turns off', async () => {
  const { store, desk, agentOf, lines } = setup(), agent = agentOf('Mai'); delete desk.specialistTurn;
  let starts = 0; desk.runnerFactory = () => ({ start: async () => { starts++; throw new Error('Not signed in.'); }, interrupt: async () => {} });
  const item = desk.schedules.create(agent.id, { text: 'Round', repeat: 'custom', rule: { freq: 'minutes', every: 15, window: { start: '08:00', end: '18:00' } } }, at(22, '09:50'));
  for (let step = 0; step <= 180 * 4; step++) { await desk.schedules.tick(new Date(at(22, '10:00').getTime() + step * 15000)); await waitFor(() => !desk.live.size, 'the turn ends'); }
  const shown = store.events('Mai-chat', { visible: true }), count = kind => shown.filter(event => event.kind === kind).length;
  assert.ok(starts >= 9 && starts <= 18, `${starts} starts in 3 hours`); assert.equal(store.get('schedmsg', item.id).on, false);
  assert.deepEqual([count('human-message'), count('schedule-fired'), count('error')], [1, 1, 1]); assert.equal(lines('Mai-chat').length, 2); assert.match(lines('Mai-chat')[1], /off now: Not signed in/);
  await desk.specialistTurn(agent.id, { prompt: 'Hello' }); await waitFor(() => !desk.live.size, 'the turn ends');
  assert.equal(store.events('Mai-chat', { visible: true }).filter(event => event.kind === 'error').length, 2, 'the same error after a message of the person is shown');
});

// How 0.0.218 sends: every computer sends its own copy of a schedule whose agent works on it, and knows nothing of the other's.
function old218(side) {
  const { store, desk } = side;
  side.tick = async when => {
    for (const item of store.list('schedmsg').filter(entry => entry.on && !entry.pending && Date.parse(entry.nextAt) <= when.getTime() && desk.peers.owns(entry.agentId))) {
      if (side.isBusy) { if (item.held !== 'busy') store.put('schedmsg', item.id, { ...item, held: 'busy' }); continue; }
      await desk.specialistTurn(item.agentId, { prompt: `Scheduled message from the person (set for ${item.time}):\n${item.text}` }); desk.schedules.clock = when; desk.schedules.sent(item.id, when);
    }
  };
}
// Computer A made the schedules, the agent works on B now, and both use one cloud database.
async function twoComputers(t, { repeat = 'once', copyOnB = true, oldB = false } = {}) {
  const hub = fakeTurso(), folders = [temporary('due-a'), temporary('due-b')], join = async (side, first) => {
    side.store.cloud = new TursoSync(side.store, { clientFactory: hub.clientFactory, retryMs: 1000 });
    if (first) await side.store.cloud.connect({ url: 'libsql://rex-test.example.invalid', authToken: 'made-up' }); else await side.store.cloud.open();
    side.desk.peers.online = () => side.other !== 'off'; side.tick = when => side.desk.schedules.tick(when);
    t.after(async () => { await side.store.cloud.close?.(); side.store.close(); }); return side;
  };
  const a = await join(setup(folders[0]), true), agent = a.agentOf('Mai');
  const item = a.desk.schedules.create(agent.id, { text: 'Ping', repeat, date: '2026-12-22', time: '19:29' }, at(22, '19:10')); await a.store.cloud.flush();
  for (const file of ['workspace.id', 'vault.key', 'turso.connection']) copyFileSync(path.join(folders[0], file), path.join(folders[1], file));
  const b = await join(setup(folders[1])); if (oldB) old218(b);
  for (const row of a.store.db.prepare("SELECT kind,id,value FROM records WHERE kind IN ('specialist','run','schedmsg')").all()) if (copyOnB || row.kind !== 'schedmsg') b.store.db.prepare('INSERT OR REPLACE INTO records(kind,id,value) VALUES(?,?,?)').run(row.kind, row.id, row.value);
  if (!copyOnB) b.store.db.exec("DELETE FROM records WHERE kind='schedmsg'"); // connecting brought one
  b.store.rewritten(); assert.equal(b.store.list('schedmsg').length, copyOnB ? 1 : 0);
  const moved = { ...b.store.get('specialist', agent.id), node: b.store.nodeId, movedAt: new Date().toISOString() };
  for (const side of [a, b]) { side.store.remote = true; side.store.put('specialist', agent.id, moved); side.store.remote = false; }
  const commands = async () => { await a.store.cloud.flush(); for (const command of a.store.list('peercmd').filter(entry => !entry.done)) { const sent = { ...command }; if (!b.store.get('peercmd', command.id)) b.store.put('peercmd', command.id, sent); await b.desk.peers.runCommand(b.store.get('peercmd', command.id)); a.store.put('peercmd', command.id, { ...sent, done: true, error: b.store.get('peercmd', command.id).error }); } };
  const run = async (from, minutes, day = 22) => { for (let step = 0; step <= minutes * 4; step++) { const when = new Date(at(day, from).getTime() + step * 15000); await a.tick(when); await b.tick(when); await b.store.cloud.flush(); await commands(); } };
  return { a, b, item, agent, run };
}

for (const oldB of [false, true]) test(`two computers with one cloud, the agent's own on ${oldB ? '0.0.218' : 'the new version'}: each schedule starts once, on that computer, with or without a copy there`, async t => {
  for (const repeat of ['once', 'daily']) for (const copyOnB of [true, false]) {
    const { a, b, item, run } = await twoComputers(t, { repeat, copyOnB, oldB }), what = `${repeat}, ${copyOnB ? 'a copy' : 'no copy'} there`;
    await run('19:28', 6);
    assert.equal(a.sent.length, 0, what); assert.equal(b.sent.length, 1, what);
    assert.equal(a.store.get('schedmsg', item.id).on, repeat === 'daily', what);
    if (repeat === 'daily') { await run('19:28', 6, 23); assert.equal(b.sent.length, 2, `${what}, the next day`); }
    assert.equal(a.sent.length, 0, what);
  }
});

for (const oldB of [false, true]) test(`the agent's own computer is busy${oldB ? ' and on 0.0.218' : ''}: this one does not send for it, also after a restart`, async t => {
  const { a, b, item, run } = await twoComputers(t, { oldB });
  b.isBusy = true; const free = b.desk.specialists.status; b.desk.specialists.status = agent => ({ ...free.call(b.desk.specialists, agent), state: 'replying', runId: '' });
  await run('19:28', 8); assert.equal(b.sent.length, 0); assert.equal(a.sent.length, 0); assert.equal(b.store.get('schedmsg', item.id).held, 'busy');
  await a.store.cloud.pullLatest(); a.desk.schedules.away = new Map(); await run('19:36', 1); assert.equal(b.sent.length, 0);
  b.isBusy = false; b.desk.specialists.status = free; await run('19:37', 5);
  assert.equal(b.sent.length, 1); assert.equal(a.sent.length, 0); assert.equal(a.store.get('schedmsg', item.id).on, false);
});

test('the other computer is off: it waits with one line, and starts there once when that one is back', async t => {
  const { a, b, run } = await twoComputers(t, { copyOnB: false });
  a.other = 'off'; await run('19:28', 20); assert.equal(b.sent.length, 0); assert.equal(a.store.list('peercmd').length, 0); assert.equal(a.lines('Mai-chat').length, 1); assert.match(a.lines('Mai-chat')[0], /other computer/);
  a.other = ''; await run('19:49', 4); assert.equal(b.sent.length, 1);
});

test('sent on the other computer and then the agent comes back: not started again here', async t => {
  const { a, b, agent, run } = await twoComputers(t);
  a.tick = async () => {}; await run('19:28', 3); assert.equal(b.sent.length, 1);
  a.store.put('specialist', agent.id, { ...a.store.get('specialist', agent.id), node: a.store.nodeId });
  await a.desk.schedules.tick(at(22, '20:30')); await a.desk.schedules.tick(at(22, '20:31')); assert.equal(a.sent.length, 0);
});

function handedOver() {
  const side = setup(), agent = side.agentOf('Mai'); side.desk.peers.online = () => true;
  const item = side.desk.schedules.create(agent.id, { text: 'Ping', repeat: 'daily', time: '19:29' }, at(22, '19:10'));
  side.store.put('specialist', agent.id, { ...agent, node: 'other-computer' }); return { ...side, agent, item, command: () => side.store.list('peercmd').at(-1) };
}
test('removing, pausing or changing a schedule takes back what the other computer has not seen yet', async () => {
  for (const act of ['remove', 'pause', 'change']) {
    const { desk, item, command } = handedOver(); await desk.schedules.tick(at(22, '19:29')); assert.equal(command().done, false);
    if (act === 'remove') desk.schedules.remove(item.id); else if (act === 'pause') desk.schedules.toggle(item.id, false); else desk.schedules.update(item.id, { text: 'Other', repeat: 'daily', time: '21:00' }, at(22, '19:30'));
    assert.equal(command().done, true, act);
  }
});

test('the agent moved on before the other computer saw the message: it is taken back and starts here, once', async () => {
  const { store, desk, sent, agent, command, item } = handedOver(); await desk.schedules.tick(at(22, '19:29'));
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), node: store.nodeId });
  await desk.schedules.tick(at(22, '19:40')); await desk.schedules.tick(at(22, '19:41'));
  assert.equal(sent.length, 1); assert.equal(command().done, true); assert.equal(store.get('schedmsg', item.id).sent, 1);
});

test('the agent moved to the other computer: its schedule starts it there, once, and never on both', async () => {
  const net = {}, wire = async (peer, method, route) => {
    const url = new URL(route, 'http://x'), desk = net[new URL(peer.url).hostname].desk;
    if (url.pathname === '/api/peer/hello') return desk.peers.self;
    if (url.pathname === '/api/peer/pull') return desk.peers.serve({ since: Number(url.searchParams.get('since')), filesSince: Number(url.searchParams.get('files')) });
    throw new Error(`no route ${route}`);
  };
  net.a = setup(); net.b = setup(); const { a, b } = net;
  a.desk.peers.transport = wire; b.desk.peers.transport = wire; b.desk.peers.join(a.desk.peers.key());
  const read = async (to, name) => { await to.desk.peers.pullFrom({ id: net[name].store.nodeId, url: `http://${name}` }); };
  const agent = a.agentOf('Mai');
  const item = a.desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
  await read(b, 'a'); b.store.put('specialist', agent.id, { ...b.store.get('specialist', agent.id), node: b.store.nodeId, movedAt: new Date().toISOString() });
  await read(a, 'b'); assert.ok(a.desk.peers.isRemote(a.store.get('specialist', agent.id)));
  await a.desk.schedules.tick(at(22, '19:29')); await a.desk.schedules.tick(at(22, '19:30'));
  await read(b, 'a'); await waitFor(() => b.sent.length, 'the agent starts on its own computer');
  await read(a, 'b'); await a.desk.schedules.tick(at(22, '19:31')); await read(b, 'a'); await a.desk.schedules.tick(at(22, '19:32'));
  await b.desk.schedules.tick(at(22, '19:33'));
  const old = a.desk.schedules.create(agent.id, { text: 'Old', repeat: 'once', date: '2026-12-22', time: '20:00' }, at(22, '19:40'));
  await a.desk.schedules.tick(at(28, '09:00')); await read(b, 'a'); assert.equal(a.store.get('schedmsg', old.id).on, false, 'one from days ago does not start out of the blue');
  assert.equal(a.sent.length, 0); assert.equal(b.sent.length, 1); assert.match(b.sent[0].prompt, /Ping/); assert.equal(a.store.get('schedmsg', item.id).on, false);
});
