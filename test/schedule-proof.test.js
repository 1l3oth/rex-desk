import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store, now } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp, DEFERRED_TOOLS } from '../src/mcp.js';
import { guardTool } from '../src/app-guard.js';
import { AntigravityRunner } from '../src/antigravity.js';
import { WAIT_RULE } from '../src/waits.js';
import { temporary } from './helpers.js';

const accept = (desk, prompt) => { for (const item of desk.store.list('delivery').filter(entry => entry.state === 'waiting' && String(prompt).includes(entry.text))) desk.setDelivery(item.id, { state: 'taken' }); };
async function connect(desk, scope) {
  const server = createMcp(desk, scope), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  return client;
}
function setup() {
  const store = new Store(temporary('sched-proof')), desk = new Desk(store, { root: temporary('proof-root'), memoryDirectory: temporary('proof-memory') });
  const agent = desk.specialists.create({ name: 'Boss', purpose: 'Manager' });
  store.put('run', 'boss-chat', { id: 'boss-chat', role: 'specialist', specialistId: agent.id, state: 'done', createdAt: now() });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: 'boss-chat' });
  const sent = []; desk.specialistTurn = async (agentId, input) => { sent.push({ agentId, ...input }); accept(desk, input.prompt); return { id: 'boss-chat' }; };
  return { store, desk, agent: store.get('specialist', agent.id), sent };
}

test('desk_schedule is loaded up front, saves a real row, posts Rex Desk\'s own "Scheduled:" line in the chat, and fires a turn at that time', async () => {
  const { store, desk, agent, sent } = setup();
  assert.equal(DEFERRED_TOOLS.has('desk_schedule'), false);
  const client = await connect(desk, { role: 'specialist', runId: 'boss-chat' });
  try {
    const tools = (await client.listTools()).tools.map(tool => tool.name);
    assert.ok(tools.includes('desk_schedule'), 'listed without desk_find');
    assert.match((await client.listTools()).tools.find(tool => tool.name === 'desk_schedule').description, /^The only way to schedule anything/);
    const answer = await client.callTool({ name: 'desk_schedule', arguments: { action: 'create', repeat: 'weekly', days: [5], time: '18:00', text: 'Send me the week in three lines' } });
    assert.notEqual(answer.isError, true, answer.content[0].text);
    const made = JSON.parse(answer.content[0].text);
    const row = store.get('schedmsg', made.id);
    assert.equal(row.agentId, agent.id); assert.equal(row.on, true); assert.equal(new Date(row.nextAt).getDay(), 5);
    const proof = store.events('boss-chat', { visible: true }).filter(event => event.kind === 'schedule-set' && /^Scheduled: /.test(event.message));
    assert.equal(proof.length, 1, 'one visible line from Rex Desk');
    assert.match(proof[0].message, /^Scheduled: every Fri at 18:00, next Fri \d+ \w+,? 18:00\. "Send me the week in three lines"$/);
    await desk.schedules.tick(new Date(Date.parse(row.nextAt) + 1000));
    assert.equal(sent.length, 1, 'the turn starts at that time');
    assert.match(sent[0].prompt, /^Scheduled message you set for yourself/);
    assert.equal(store.get('schedmsg', made.id).sent, 1);
    assert.match(store.events('boss-chat', { visible: true }).find(event => event.kind === 'schedule-fired')?.message || '', /^Scheduled message started this turn: "Send me the week in three lines"$/, 'the chat shows it started');
  } finally { await client.close(); }
});

test('the AI\'s own session timers are refused with the desk_schedule hint, for Claude and Gemini; other tools pass', async () => {
  for (const name of ['CronCreate', 'ScheduleWakeup', 'RemoteTrigger', 'schedule']) assert.match(guardTool(name, { cron: '0 9 * * *', prompt: 'x' }), /Use the rex_desk tool desk_schedule instead/, name);
  for (const name of ['CronList', 'mcp__morningmate__flow_create_schedule', 'mcp__rex_desk__desk_schedule', 'Bash']) assert.equal(guardTool(name, { command: 'ls' }), '', name);
  const events = [], options = [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }];
  const gemini = new AntigravityRunner({ run: { permissionMode: 'bypassPermissions' }, ask: async () => ({ action: 'accept' }), event: (kind, data) => events.push({ kind, data }) });
  const answer = await gemini.request('session/request_permission', { toolCall: { name: 'schedule', title: 'schedule', rawInput: { DurationSeconds: 120, Prompt: 'Check the render' } }, options });
  assert.equal(answer.outcome.optionId, 'deny', 'refused even in full access');
  assert.match(events[0].data.text, /desk_schedule/);
  assert.match(WAIT_RULE, /use desk_schedule: it is the only schedule that outlives your turn/, 'every provider is told, Codex included');
});

test('a due message that cannot go yet says why on its row, and one missed while Rex Desk was closed says so after it is sent', async () => {
  const { store, desk, agent, sent } = setup();
  store.put('specialist', agent.id, { ...agent, loop: { ...(agent.loop || {}), hours: { on: true, start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5] } } });
  const monday = new Date(2026, 11, 14, 8, 0);
  const item = desk.schedules.create(agent.id, { text: 'Morning check', repeat: 'daily', time: '08:30' }, monday);
  await desk.schedules.tick(new Date(2026, 11, 14, 8, 31));
  assert.equal(store.get('schedmsg', item.id).held, 'hours'); assert.equal(sent.length, 0);
  await desk.schedules.tick(new Date(2026, 11, 14, 9, 0));
  assert.equal(sent.length, 1);
  assert.equal(store.get('schedmsg', item.id).held, undefined, 'cleared once sent');
  assert.equal(store.get('schedmsg', item.id).missed, undefined, 'held by work hours is not "closed"');
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), loop: { hours: { on: false } } });
  const late = desk.schedules.create(agent.id, { text: 'Lunch check', repeat: 'daily', time: '12:00' }, monday);
  await desk.schedules.tick(new Date(2026, 11, 14, 15, 0));
  assert.equal(sent.length, 2, 'sent once when Rex Desk is back');
  assert.equal(store.get('schedmsg', late.id).missed, new Date(2026, 11, 14, 12, 0).toISOString());
  const limited = desk.schedules.create(agent.id, { text: 'Limit check', repeat: 'daily', time: '16:00' }, monday);
  desk.idleCheck.limited = () => true;
  await desk.schedules.tick(new Date(2026, 11, 14, 16, 1));
  assert.equal(store.get('schedmsg', limited.id).held, 'limit'); assert.equal(sent.length, 2);
});

test('an agent repeat whose next time is under 5 minutes away starts at the time after it; a one-off that soon is still refused', () => {
  const { desk, agent } = setup();
  const local = new Date(2026, 11, 18, 17, 57), tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const made = desk.schedules.create(agent.id, { repeat: 'weekly', days: [local.getDay()], time: '18:00', tz, text: 'Week in three lines', by: 'agent' }, local);
  assert.equal(new Date(made.nextAt).getTime(), new Date(2026, 11, 25, 18, 0).getTime(), 'next week, not refused');
  assert.throws(() => desk.schedules.create(agent.id, { repeat: 'once', date: '2026-12-18', time: '18:00', tz, text: 'Soon', by: 'agent' }, local), /at least 5 minutes away/);
});
