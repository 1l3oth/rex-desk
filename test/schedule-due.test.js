// A schedule whose time has come starts its agent. All data is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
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

test('an agent that is really working gets it when it is free, once, and the chat says why it is late', async () => {
  const { store, desk, sent, agentOf, lines } = setup(), agent = agentOf('Mai');
  store.put('run', 'Mai-chat', { ...store.get('run', 'Mai-chat'), state: 'running' }); desk.live.set('Mai-chat', {});
  desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
  await desk.schedules.tick(at(22, '19:29')); assert.equal(lines('Mai-chat').length, 0, 'a short wait says nothing');
  await desk.schedules.tick(at(22, '19:45')); await desk.schedules.tick(at(22, '19:50'));
  assert.equal(sent.length, 0); assert.equal(lines('Mai-chat').length, 1); assert.match(lines('Mai-chat')[0], /19:29.*still working/);
  desk.live.clear(); store.put('run', 'Mai-chat', { ...store.get('run', 'Mai-chat'), state: 'finished' });
  await desk.schedules.tick(at(22, '20:00')); await desk.schedules.tick(at(22, '20:01'));
  assert.equal(sent.length, 1);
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
  await run('19:29', 10);
  assert.ok(tries >= 3 && tries <= 6, `no endless fast retry: ${tries}`); assert.equal(lines('Mai-chat').length, 1); assert.match(lines('Mai-chat')[0], /could not start.*No network/);
  desk.specialistTurn = turn; await run('19:40', 6);
  assert.equal(sent.length, 1, 'started once when it worked again'); assert.equal(store.get('schedmsg', once.id).on, false);
  desk.specialistTurn = async () => { throw new Error('No network.'); };
  const daily = desk.schedules.create(agent.id, { text: 'Round', repeat: 'daily', time: '20:00' }, at(22, '19:50'));
  await run('20:00', 90);
  const left = store.get('schedmsg', daily.id);
  assert.equal(left.on, true, 'one bad evening does not end a daily round'); assert.equal(new Date(left.nextAt).getTime(), at(23, '20:00').getTime());
  assert.match(lines('Mai-chat').at(-1), /20:00.*did not start/);
});

test('missed for three days while the computer slept or Rex Desk was closed: started once', async () => {
  const directory = temporary('due'), one = setup(directory), agent = one.agentOf('Mai');
  one.desk.schedules.create(agent.id, { text: 'Round', repeat: 'daily', time: '09:30' }, at(20, '08:00')); one.store.close();
  const two = setup(directory);
  for (const time of ['10:00', '10:01', '10:02']) await two.desk.schedules.tick(at(23, time));
  assert.equal(two.sent.length, 1); assert.equal(new Date(two.desk.schedules.list()[0].nextAt).getTime(), at(24, '09:30').getTime()); two.store.close();
});

test('the agent moved on before the other computer saw the message: it is taken back and starts here, once', async () => {
  const { store, desk, sent, agentOf, lines } = setup(), agent = agentOf('Mai');
  desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
  store.put('specialist', agent.id, { ...agent, node: 'other-computer' });
  for (const time of ['19:29', '19:32', '19:35']) await desk.schedules.tick(at(22, time));
  assert.equal(sent.length, 0); assert.equal(store.list('peercmd').length, 1); assert.equal(lines('Mai-chat').length, 1); assert.match(lines('Mai-chat')[0], /other computer/);
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), node: store.nodeId });
  await desk.schedules.tick(at(22, '19:40')); await desk.schedules.tick(at(22, '19:41'));
  assert.equal(sent.length, 1); assert.equal(store.list('peercmd')[0].done, true, 'the other computer does not start it as well');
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
