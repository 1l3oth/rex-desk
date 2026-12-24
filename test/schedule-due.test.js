// A schedule whose time has come starts its agent. All data is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { TursoSync } from '../src/turso.js';
import { Schedules as Schedules218 } from './fixtures/schedules-0.0.218.js';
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
  const night = async day => { for (let step = 1; step < 22 * 60; step++) await desk.schedules.tick(new Date(at(day, '21:31').getTime() + step * 60000)); };
  await night(22); await run2(24, 90); await night(23); await run2(25, 90); const off = store.get('schedmsg', daily.id), before = tries;
  assert.equal(off.on, false, 'three bad evenings in a row turn it off'); assert.equal(lines('Mai-chat').length, 5, 'one line each evening, and the one that says it is off'); assert.match(lines('Mai-chat').at(-1), /3 times in a row, so this schedule is off now: No network/);
  await run2(26, 90); assert.equal(tries, before);
});

test('missed for three days while the computer slept or Rex Desk was closed: started once', async () => {
  const directory = temporary('due'), one = setup(directory), agent = one.agentOf('Mai');
  one.desk.schedules.create(agent.id, { text: 'Round', repeat: 'daily', time: '09:30' }, at(20, '08:00')); one.store.close();
  const two = setup(directory);
  for (const time of ['10:00', '10:01', '10:02']) await two.desk.schedules.tick(at(23, time));
  assert.equal(two.sent.length, 1); assert.equal(new Date(two.desk.schedules.list()[0].nextAt).getTime(), at(24, '09:30').getTime()); two.store.close();
});

test('a chat left on "queued" or "verifying" with no turn behind it does not hold a schedule for ever', async () => {
  for (const state of ['queued', 'verifying']) {
    const { store, desk, sent, agentOf } = setup(), agent = agentOf('Mai');
    store.put('run', 'Mai-chat', { ...store.get('run', 'Mai-chat'), state, updatedAt: at(1, '09:00').toISOString() });
    desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
    for (const time of ['19:29', '19:39', '19:40']) await desk.schedules.tick(at(22, time));
    assert.equal(sent.length, 1, state);
  }
});

test('a Telegram message left in a chat that never started gets its answer on Telegram, also the first one of a chat, and the schedule goes after it', async () => {
  for (const first of [false, true]) {
    const { store, desk, agentOf } = setup(), agent = agentOf('Mai'); delete desk.specialistTurn;
    const turns = [], replyTo = { agentId: agent.id, linkId: 'telegram-1', chatId: '555', keys: [] }; let open = '';
    desk.telegram = { onTurnStart: (runId, key, to) => { open = to?.chatId || ''; }, onTurnEnd: () => { open = ''; return null; } };
    desk.runnerFactory = options => ({ start: async prompt => { turns.push({ prompt: `${prompt || ''}${options.run.instructions || ''}${options.run.followUp || ''}`, chat: open }); }, interrupt: async () => {} });
    store.put('run', 'Mai-chat', { ...store.get('run', 'Mai-chat'), provider: 'claude', cwd: temporary('due-cwd'), state: 'queued', ...(first ? { instructions: 'Ship it?' } : { followUp: 'Ship it?', sessionId: 's-1' }), replyTo, updatedAt: at(1, '09:00').toISOString() });
    desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-22', time: '19:29' }, at(22, '19:10'));
    for (const time of ['19:29', '19:39', '19:40', '19:41']) { await desk.schedules.tick(at(22, time)); await waitFor(() => !desk.live.size, 'the turn ends'); }
    assert.equal(turns[0]?.chat, '555', 'the answer goes to Telegram'); assert.match(turns[0].prompt, /Ship it\?/); assert.doesNotMatch(turns[0].prompt, /Ping/);
    assert.equal(turns.filter(turn => /Ping/.test(turn.prompt)).length, 1); assert.equal(turns.at(-1).chat, '', 'the answer to the schedule does not');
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

test('fifty minutes without internet never turn off a repeat every 15 minutes', async () => {
  const { store, desk, sent, agentOf, lines } = setup(), agent = agentOf('Mai'), turn = desk.specialistTurn; desk.specialistTurn = async () => { throw new Error('No network.'); };
  const item = desk.schedules.create(agent.id, { text: 'Round', repeat: 'custom', rule: { freq: 'minutes', every: 15, window: { start: '08:00', end: '18:00' } } }, at(22, '09:50'));
  for (let step = 0; step <= 70 * 4; step++) { if (step === 50 * 4) desk.specialistTurn = turn; await desk.schedules.tick(new Date(at(22, '10:00').getTime() + step * 15000)); }
  assert.equal(store.get('schedmsg', item.id).on, true); assert.equal(sent.length, 1, 'at 11:00, the first time after it is back'); assert.equal(lines('Mai-chat').length, 1);
});

test('one kept for work hours over a weekend is not old on Monday, also when the agent is at its limit or busy then', async () => {
  for (const why of ['limit', 'busy']) {
    const { store, desk, sent, agentOf } = setup(), made = agentOf('Mai'); store.put('specialist', made.id, { ...made, loop: { ...made.loop, hours: { ...hours, days: [1, 2, 3, 4, 5] } } });
    const item = desk.schedules.create(made.id, { text: 'Ping', repeat: 'once', date: '2026-12-25', time: '19:29' }, at(25, '19:10'));
    for (const time of ['19:29', '19:32']) await desk.schedules.tick(at(25, time));
    const free = desk.specialists.status, limited = desk.idleCheck.limited;
    if (why === 'limit') desk.idleCheck.limited = () => true; else { desk.schedules.busy = () => true; }
    for (const time of ['10:00', '10:01', '10:02']) await desk.schedules.tick(at(28, time));
    assert.equal(sent.length, 0); assert.equal(store.get('schedmsg', item.id).on, true, why);
    desk.idleCheck.limited = limited; desk.specialists.status = free; delete desk.schedules.busy; await desk.schedules.tick(at(28, '11:00')); assert.equal(sent.length, 1, why);
    const late = desk.schedules.create(made.id, { text: 'Late', repeat: 'once', date: '2026-12-25', time: '19:29' }, at(25, '19:10'));
    await desk.schedules.tick(at(29, '10:30')); assert.equal(sent.length, 1, 'a day after the work hours began it is old'); assert.equal(store.get('schedmsg', late.id).on, false);
  }
});

test('an old one-time schedule saved before the repeat rule is switched off too', async () => {
  const { store, desk, sent, agentOf } = setup(), agent = agentOf('Mai');
  for (const repeat of ['once', undefined]) store.put('schedmsg', `old-${repeat}`, { id: `old-${repeat}`, agentId: agent.id, text: 'Old', repeat, time: '19:29', date: '2026-12-20', nextAt: at(20, '19:29').toISOString(), on: true, sent: 0 });
  await desk.schedules.tick(at(22, '19:29')); assert.equal(sent.length, 0); assert.ok(desk.schedules.list().every(item => item.on === false));
});

test('a signed-out agent with a repeat every 15 minutes: the message, its start and the error are in the chat once, and the repeat turns off', async () => {
  const { store, desk, agentOf, lines } = setup(), agent = agentOf('Mai'); delete desk.specialistTurn;
  let starts = 0; desk.runnerFactory = () => ({ start: async () => { starts++; throw new Error('Not signed in.'); }, interrupt: async () => {} });
  const item = desk.schedules.create(agent.id, { text: 'Round', repeat: 'custom', rule: { freq: 'minutes', every: 15, window: { start: '08:00', end: '18:00' } } }, at(22, '09:50'));
  for (let step = 0; step <= 7 * 240; step++) { await desk.schedules.tick(new Date(at(22, '10:00').getTime() + step * 15000)); await waitFor(() => !desk.live.size, 'the turn ends'); }
  const shown = store.events('Mai-chat', { visible: true }), count = kind => shown.filter(event => event.kind === kind).length;
  assert.ok(starts >= 20 && starts <= 32, `${starts} starts in 7 hours`); assert.equal(store.get('schedmsg', item.id).on, false);
  assert.deepEqual([count('human-message'), count('schedule-fired'), count('error')], [1, 1, 1]); assert.equal(lines('Mai-chat').length, 2); assert.match(lines('Mai-chat')[1], /off now: Not signed in/);
  await desk.specialistTurn(agent.id, { prompt: 'Hello' }); await waitFor(() => !desk.live.size, 'the turn ends');
  assert.equal(store.events('Mai-chat', { visible: true }).filter(event => event.kind === 'error').length, 2, 'the same error after a message of the person is shown');
});

const everyMinutes = every => ({ repeat: 'custom', rule: { freq: 'minutes', every, window: { start: '08:00', end: '22:00' } } });
const ticker = desk => async (day, from, minutes, each = 15) => { for (let step = 0; step * each <= minutes * 60; step++) await desk.schedules.tick(new Date(at(day, from).getTime() + step * each * 1000)); };

test('a night asleep, or a night with nothing to try, does not count as failing', async () => {
  for (const asleep of [true, false]) {
    const { store, desk, sent, agentOf, lines } = setup(), agent = agentOf('Mai'), turn = desk.specialistTurn, run = ticker(desk); desk.specialistTurn = async () => { throw new Error('No network.'); };
    const item = desk.schedules.create(agent.id, { text: 'Round', ...everyMinutes(15) }, at(22, '21:20'));
    await run(22, '21:30', 26); if (!asleep) await run(22, '21:56', 604, 60);
    await run(23, '08:00', 3); assert.equal(store.get('schedmsg', item.id).on, true, 'the internet is not back yet'); assert.equal(lines('Mai-chat').length, 1);
    desk.specialistTurn = turn; await run(23, '08:03', 15); assert.equal(sent.length, 1);
  }
});

test('one that told the chat it waits starts when the reason is gone, also days later and after a failed try', async () => {
  for (const why of ['limit', 'hours off', 'hours changed']) {
    const { store, desk, sent, agentOf, lines } = setup(), made = agentOf('Mai'), run = ticker(desk), week = days => ({ ...hours, days });
    const loop = value => store.put('specialist', made.id, { ...store.get('specialist', made.id), loop: { ...made.loop, hours: value } }); loop(why === 'limit' ? { on: false } : week([1, 2, 3, 4, 5]));
    const limited = desk.idleCheck.limited; if (why === 'limit') desk.idleCheck.limited = () => true;
    const item = desk.schedules.create(made.id, { text: 'Ping', repeat: 'once', date: '2026-12-25', time: '19:29' }, at(25, '19:10'));
    await run(25, '19:29', 10); await run(27, '12:00', 5); assert.equal(sent.length, 0, why); assert.equal(store.get('schedmsg', item.id).on, true, why);
    assert.equal(lines('Mai-chat').length, 1); assert.match(lines('Mai-chat')[0], why === 'limit' ? /waits for the usage limit/ : /waits for the work hours/);
    desk.idleCheck.limited = limited; if (why !== 'limit') loop(why === 'hours off' ? { on: false } : { ...week([0, 1, 2, 3, 4, 5, 6]), start: '06:00' });
    const turn = desk.specialistTurn; desk.specialistTurn = async () => { throw new Error('No network.'); }; await run(28, '07:00', 0); desk.specialistTurn = turn;
    await run(28, '07:01', 2); assert.equal(sent.length, 1, why); assert.equal(lines('Mai-chat').length, 1, why); assert.equal(store.get('schedmsg', item.id).on, false);
  }
});

test('the first good start after a failed round shows the message and its start in the chat, once', async () => {
  for (const how of ['the turn fails', 'the turn cannot begin']) {
    const { store, desk, agentOf } = setup(), agent = agentOf('Mai'); delete desk.specialistTurn; const real = desk.specialistTurn.bind(desk);
    store.put('run', 'Mai-chat', { ...store.get('run', 'Mai-chat'), provider: 'claude', cwd: temporary('due-cwd') });
    let broken = true; desk.runnerFactory = options => ({ start: async () => { if (broken) throw new Error('Not signed in.'); options.event('prompt-accepted', {}); options.event('agent-text', { text: 'On it.' }); }, interrupt: async () => {} });
    if (how === 'the turn cannot begin') desk.specialistTurn = (...input) => { if (broken) throw new Error('No network.'); return real(...input); };
    desk.schedules.create(agent.id, { text: 'Round', ...everyMinutes(15) }, at(22, '09:50'));
    const run = async (from, minutes) => { for (let step = 0; step < minutes * 4; step++) { await desk.schedules.tick(new Date(at(22, from).getTime() + step * 15000)); await waitFor(() => !desk.live.size, 'the turn ends'); } };
    const shown = () => store.events('Mai-chat', { visible: true }).map(event => event.kind).filter(kind => ['human-message', 'schedule-fired', 'agent-text'].includes(kind));
    await run('10:00', 20); const before = shown(); assert.deepEqual(before, how === 'the turn fails' ? ['human-message', 'schedule-fired'] : []);
    broken = false; await run('10:20', 12); assert.deepEqual(shown().slice(before.length), ['human-message', 'schedule-fired', 'agent-text'], how);
    assert.match(store.events('Mai-chat', { visible: true }).filter(event => event.kind === 'human-message').at(-1).text, /:\nRound$/);
    await run('10:45', 1); assert.deepEqual(shown().slice(before.length + 3).sort(), ['agent-text', 'human-message', 'schedule-fired'], 'the next one is a normal one');
  }
});

test('a repeat every 5 minutes that cannot start says so early, once', async () => {
  const { desk, agentOf, lines } = setup(), agent = agentOf('Mai'); desk.specialistTurn = async () => { throw new Error('No network.'); };
  desk.schedules.create(agent.id, { text: 'Round', ...everyMinutes(5) }, at(22, '09:59'));
  await ticker(desk)(22, '10:00', 60); assert.equal(lines('Mai-chat').length, 1);
  assert.match(lines('Mai-chat')[0], /10:00.*could not start: No network\. Rex Desk keeps trying, and turns this schedule off if that goes on for hours\./);
});

test('a schedule that never works says so again on later days, once a day at most, also on a computer that is on for a few minutes a day', async () => {
  for (const [how, repeat, minutes, days] of [['on for three minutes', 'daily', 3, 9], ['on for an hour', 'daily', 60, 2], ['on for three minutes', 'weekly', 3, 22], ['on all day', 'every 15 minutes', 5 * 60, 1]]) {
    const { store, desk, agentOf } = setup(), agent = agentOf('Mai'), run = ticker(desk), name = `${repeat}, ${how}`; desk.specialistTurn = async () => { throw new Error('No network.'); };
    const item = desk.schedules.create(agent.id, { text: 'Round', ...(repeat === 'every 15 minutes' ? everyMinutes(15) : { repeat, time: '09:00', ...(repeat === 'weekly' ? { days: [2] } : {}) }) }, at(1, '08:00'));
    const said = new Map(), count = () => store.events('Mai-chat', { visible: true }).filter(event => event.kind === 'schedule-late').map(event => event.message);
    for (let day = 1; day <= days; day++) { const before = count().length; await run(day, '09:00', minutes); said.set(day, count().slice(before)); }
    assert.equal(store.get('schedmsg', item.id).on, true, name);
    assert.ok([...said.values()].every(list => list.length <= 1), `${name}: at most one a day`);
    if (repeat === 'daily') assert.ok([...said.values()].every(list => list.length === 1), `${name}: every day, ${JSON.stringify([...said.values()].map(list => list.length))}`);
    if (repeat === 'weekly') assert.ok(count().length >= 3, `${name}: ${count().length} lines in three weeks`);
    assert.match(count()[0], / could not start: No network\./); for (const line of count().slice(1)) assert.match(line, /still could not start: No network\. Rex Desk keeps trying/);
  }
});

test('after a good start the next failure is a new one: said at once, not a day later', async () => {
  const { desk, agentOf, lines } = setup(), agent = agentOf('Mai'), good = desk.specialistTurn, bad = async () => { throw new Error('No network.'); }, run = ticker(desk);
  desk.schedules.create(agent.id, { text: 'Round', ...everyMinutes(60) }, at(22, '09:30'));
  desk.specialistTurn = bad; await run(22, '10:00', 5); desk.specialistTurn = good; await run(22, '10:06', 10); assert.equal(lines('Mai-chat').length, 1);
  desk.specialistTurn = bad; await run(22, '11:00', 5); assert.equal(lines('Mai-chat').length, 2); assert.doesNotMatch(lines('Mai-chat')[1], /still/);
});

test('a one-time message that starts days late says how late it is; after a week it does not start and the chat says so', async () => {
  for (const [day, time, days] of [[2, '20:00', 0], [3, '12:00', 0], [3, '20:00', 1], [5, '20:00', 3], [9, '19:00', 6], [9, '20:00', null], [30, '09:00', null]]) {
    const { store, desk, sent, agentOf, lines } = setup(), agent = agentOf('Mai'), limited = desk.idleCheck.limited; desk.idleCheck.limited = () => true;
    const item = desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-02', time: '19:29' }, at(2, '19:10'));
    await ticker(desk)(2, '19:29', 5); assert.equal(lines('Mai-chat').length, 1); desk.idleCheck.limited = limited;
    await desk.schedules.tick(at(day, time)); await desk.schedules.tick(new Date(at(day, time).getTime() + 15000));
    const name = `on day ${day} at ${time}`; assert.equal(sent.length, days === null ? 0 : 1, name); assert.equal(store.get('schedmsg', item.id).on, false, name);
    if (days === null) { assert.equal(lines('Mai-chat').length, 2, name); assert.match(lines('Mai-chat')[1], /2026-12-02 19:29.*did not start: its time was more than 7 days ago, so it is off now\. Set it again if it still matters\./); continue; }
    assert.equal(lines('Mai-chat').length, 1, name);
    if (days) assert.ok(sent[0].prompt.includes(`(set for 2026-12-02 19:29, ${days} ${days === 1 ? 'day' : 'days'} late: first check whether it still matters):\nPing`), sent[0].prompt);
    else assert.match(sent[0].prompt, /\(set for 2026-12-02 19:29\):\nPing$/);
  }
});

test('a one-time message still waiting after a week is switched off with one line, also while the reason is still there', async () => {
  const { store, desk, sent, agentOf, lines } = setup(), agent = agentOf('Mai'); desk.idleCheck.limited = () => true;
  const item = desk.schedules.create(agent.id, { text: 'Ping', repeat: 'once', date: '2026-12-02', time: '19:29' }, at(2, '19:10'));
  for (let day = 2; day <= 14; day++) await ticker(desk)(day, '19:29', 5);
  assert.equal(sent.length, 0); assert.equal(store.get('schedmsg', item.id).on, false); assert.equal(lines('Mai-chat').length, 2); assert.match(lines('Mai-chat')[1], /more than 7 days ago/);
});

test('a daily round that was missed for days has no late words', async () => {
  const { desk, sent, agentOf } = setup(), agent = agentOf('Mai'); desk.schedules.create(agent.id, { text: 'Round', repeat: 'daily', time: '09:30' }, at(2, '08:00'));
  await desk.schedules.tick(at(20, '10:00')); assert.equal(sent.length, 1); assert.doesNotMatch(sent[0].prompt, /late/);
});

// Computer A made the schedules, the agent works on B now, and both use one cloud database: B got its copy from there.
async function twoComputers(t, { repeat = 'once', old = '' } = {}) {
  const hub = fakeTurso(), folders = [temporary('due-a'), temporary('due-b')], join = async (side, first) => {
    side.store.cloud = new TursoSync(side.store, { clientFactory: hub.clientFactory, retryMs: 1000 });
    if (first) await side.store.cloud.connect({ url: 'libsql://rex-test.example.invalid', authToken: 'made-up' }); else await side.store.cloud.open();
    t.after(async () => { await side.store.cloud.close?.(); side.store.close(); }); return side;
  };
  const a = await join(setup(folders[0]), true), agent = a.agentOf('Mai');
  const item = a.desk.schedules.create(agent.id, { text: 'Ping', repeat, date: '2026-12-22', time: '19:29' }, at(22, '19:10')); await a.store.cloud.flush();
  for (const file of ['workspace.id', 'vault.key', 'turso.connection']) copyFileSync(path.join(folders[0], file), path.join(folders[1], file));
  const b = await join(setup(folders[1])); assert.ok(b.store.get('schedmsg', item.id), 'the cloud brought the copy');
  for (const [name, side] of [['a', a], ['b', b]]) { side.desk.peers.online = () => true; if (old === name) side.desk.schedules = new Schedules218(side.store, side.desk); }
  const moved = { ...a.store.get('specialist', agent.id), node: b.store.nodeId, movedAt: new Date().toISOString() };
  for (const side of [a, b]) { side.store.remote = true; side.store.put('run', 'Mai-chat', a.store.get('run', 'Mai-chat')); side.store.put('specialist', agent.id, moved); side.store.remote = false; }
  const run = async (from, minutes, day = 22) => { for (let step = 0; step <= minutes * 4; step++) { const when = new Date(at(day, from).getTime() + step * 15000); for (const side of [a, b]) { await side.desk.schedules.tick(when); await side.store.cloud.flush(); } } };
  return { hub, a, b, item, agent, run };
}
const raw = (store, id) => store.db.prepare("SELECT value FROM records WHERE kind='schedmsg' AND id=?").get(id)?.value;

for (const old of ['', 'a', 'b']) test(`two computers with one cloud copy${old ? `, ${old === 'b' ? "the agent's own" : 'the other one'} on 0.0.218` : ''}: a schedule starts once, on the agent's own computer`, async t => {
  for (const repeat of ['once', 'daily']) {
    const { a, b, run } = await twoComputers(t, { repeat, old }); await run('19:28', 6);
    assert.equal(a.sent.length, 0, repeat); assert.equal(b.sent.length, 1, repeat);
    await run('19:28', 6, 23); assert.equal(b.sent.length, repeat === 'daily' ? 2 : 1, repeat); assert.equal(a.sent.length, 0, repeat);
  }
});

test('a schedule of an agent that works on another computer stays byte for byte the same here, whatever the cloud says', async t => {
  const { hub, a, item, agent } = await twoComputers(t), put = (id, extra) => a.store.put('schedmsg', id, { ...item, id, ...extra });
  put('old', { nextAt: at(1, '09:00').toISOString() }); put('daily', { repeat: 'daily', rule: { freq: 'days', every: 1, times: ['19:29'], tz: item.rule.tz, anchor: '2026-12-20' } });
  put('sending', { pending: { runId: 'gone', delivery: 'gone', due: item.nextAt } }); put('held', { held: 'busy' }); put('failing', { tries: 2, error: 'No network.' }); put('moved', {}); put('removed', {}); put('gone-agent', { agentId: 'nobody' });
  await a.store.cloud.flush(); hub.remote.exec("DELETE FROM rex_records WHERE kind='schedmsg' AND id='removed'");
  hub.remote.prepare("UPDATE rex_records SET value=? WHERE kind='schedmsg' AND id='moved'").run(JSON.stringify({ ...item, id: 'moved', nextAt: at(30, '09:00').toISOString() }));
  const ids = a.store.list('schedmsg').map(one => one.id), before = ids.map(id => raw(a.store, id)); assert.equal(ids.length, 9);
  for (const online of [true, false]) { a.desk.peers.online = () => online; for (let step = 0; step < 400; step++) await a.desk.schedules.tick(new Date(at(online ? 22 : 24, '19:28').getTime() + step * (step < 200 ? 15000 : 600000))); }
  assert.deepEqual(ids.map(id => raw(a.store, id)), before); assert.equal(a.sent.length, 0); assert.equal(a.store.list('peercmd').length, 0); assert.deepEqual(a.lines('Mai-chat'), []); assert.ok(agent.id);
});
