import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store, now } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { OrbitTriage, NO_KEY, listedObjects, readTask } from '../src/orbit-triage.js';
import { FEEDBACK_GOAL } from '../src/orbit-report.js';
import { typesafeEndpoint } from '../src/typesafe.js';
import { temporary } from './helpers.js';

const text = value => ({ content: [{ type: 'text', text: value }] });
const ids = { crash: '11111111-1111-4111-8111-111111111111', typo: '22222222-2222-4222-8222-222222222222', slow: '33333333-3333-4333-8333-333333333333', done: '44444444-4444-4444-8444-444444444444', ask: 'aaaaaaaa-0000-4000-8000-000000000001', reply: 'aaaaaaaa-0000-4000-8000-000000000002' };

// A fake Orbit that answers the way the real MCP server does: markdown text, not JSON.
function fakeOrbit() {
  const tasks = {
    [ids.crash]: { title: 'Bug: App closes when I open Settings', status: 'todo', end: '2026-12-08', body: '## Summary\nThe app closes.\n## Environment\nNot given.\n## Steps to reproduce\nNot given.' },
    [ids.typo]: { title: 'Bug: Typo on the Tasks page', status: 'todo', end: '', body: 'Version 0.0.166 desktop. Steps: open Tasks. Expected "Tasks", actual "Taks". Screenshot attached.' },
    [ids.slow]: { title: 'AI Agent Response Slow', status: 'todo', end: '', body: 'The status does not show what the agent is doing.' },
    [ids.done]: { title: 'Bug: Old fixed thing', status: 'done', end: '', body: 'Fixed.' },
  };
  const comments = { [ids.ask]: { task: ids.crash, author: 'Manager', body: 'Which version, and what are the steps?' } };
  const calls = [];
  const client = {
    async callTool({ name, arguments: args }) {
      calls.push({ name, args });
      if (name === 'recent_activity') { assert.equal(args.goal_id, FEEDBACK_GOAL); return text(`${Object.keys(tasks).length} recent object(s):\n${Object.entries(tasks).map(([id, task]) => `- [task] ${task.title}  (2026-12-07)  id: ${id}`).join('\n')}`); }
      if (name === 'get_backlinks') { const own = Object.entries(comments).filter(([, comment]) => comment.task === args.id); return text(`${own.length + 1} backlink(s):\n- [goal] RexDesk QA/VOC (belongs_to, structural)  id: ${FEEDBACK_GOAL}\n${own.map(([id, comment]) => `- [comment] Comment on ${tasks[comment.task].title} (belongs_to, structural)  id: ${id}`).join('\n')}`); }
      if (name === 'read_object') {
        const task = tasks[args.id]; if (task) return text(`# ${task.title}\n(type: task · path: goals/x/tasks/${args.id}.md)\n\n# ${task.title}\n${task.body}\n- Status: ${task.status}\n${task.end ? `- End: ${task.end}\n` : ''}\nGoal: [[RexDesk QA/VOC]]`);
        const comment = comments[args.id]; return text(`# Comment on ${tasks[comment.task].title}\n(type: comment)\n\n# Comment on ${tasks[comment.task].title}\n${comment.body}\n- Author: ${comment.author}\n\nTask: [[${tasks[comment.task].title}]]`);
      }
      throw new Error(`unexpected ${name}`);
    },
    async close() {},
  };
  return { tasks, comments, calls, connect: async () => client };
}
// A fake Jev: answers from the task text, and counts what it was asked.
function fakeJev() {
  const asked = [];
  const fetcher = async (url, options) => {
    assert.equal(url, typesafeEndpoint);
    const { state, questions } = JSON.parse(options.body); asked.push({ state, questions });
    const body = `${state.title}\n${state.description}\n${state.comments.map(comment => comment.text).join('\n')}`;
    const has = { version: /0\.0\./, steps: /steps:|open tasks|1\. /i, expected: /expected/i, actual: /actual|closes/i, screenshot: /screenshot/i };
    const answers = { severity: { type: 'score', score: /closes/.test(body) ? 4 : /typo/i.test(body) ? 1 : 2 } };
    for (const [field, pattern] of Object.entries(has)) answers[`has_${field}`] = { type: 'choice', choice: pattern.test(body) ? 'yes' : 'no' };
    if (questions.kind) answers.kind = { type: 'choice', choice: 'bug' };
    answers.enough = { type: 'choice', choice: Object.values(has).every(pattern => pattern.test(body)) ? 'yes' : 'no' };
    answers.duplicate = { type: 'choice', choice: 'none' };
    answers.when = { type: 'choice', choice: /closes/.test(body) ? 'this_week' : 'next_week' };
    if (questions.answered) answers.answered = { type: 'choice', choice: state.comments.some(comment => comment.new && /0\.0\./.test(comment.text)) ? 'yes' : 'no' };
    return new Response(JSON.stringify({ model: 'typesafe/jev', answers }), { status: 200 });
  };
  return { asked, fetcher };
}
const setup = () => {
  const store = new Store(temporary('triage')), orbit = fakeOrbit(), jev = fakeJev();
  const triage = new OrbitTriage({ store, account: () => ({ token: 'orbit-token', base: 'https://orbit.example' }), apiKey: () => 'or-key', connect: orbit.connect, fetcher: jev.fetcher });
  return { store, orbit, jev, triage };
};
const today = new Date('2026-12-07T08:00:00Z');

test('Orbit answers in markdown: task lists, backlinks and objects are read from the text', () => {
  assert.deepEqual(listedObjects(`- [task] Bug: A (b)  (2026-12-07)  id: ${ids.crash}\n- [comment] Comment on A (belongs_to, structural)  id: ${ids.ask}`, 'task'), [{ id: ids.crash, title: 'Bug: A (b)' }]);
  const task = readTask('# Bug: A\n(type: task · path: x)\n\n# Bug: A\nIt breaks.\n- Status: todo\n- End: 2026-12-09\n\nGoal: [[RexDesk QA/VOC]]');
  assert.deepEqual(task, { title: 'Bug: A', body: 'It breaks.', status: 'todo', end: '2026-12-09', start: '', author: '' });
});

test('triage gives a ranked list with missing-info flags, then only what changed on the next run', async () => {
  const { store, orbit, jev, triage } = setup();
  try {
    const first = await triage.run({ today });
    assert.equal(first.ok, true); assert.equal(first.open, 3, 'the done task is left out'); assert.equal(first.changed, 3);
    assert.deepEqual(first.items.map(item => item.title), ['Bug: App closes when I open Settings', 'AI Agent Response Slow', 'Bug: Typo on the Tasks page'], 'most severe first');
    const [crash, slow, typo] = first.items;
    assert.equal(crash.severity, 'Major'); assert.equal(crash.enoughInfo, false); assert.deepEqual(crash.missing, ['version', 'steps', 'expected', 'screenshot']); assert.match(crash.ask, /steps to reproduce/);
    assert.equal(crash.suggest, 'this week'); assert.equal(crash.isNew, true);
    assert.equal(slow.kind, 'bug', 'no prefix: Jev says which kind');
    assert.equal(typo.enoughInfo, true); assert.deepEqual(typo.missing, []); assert.equal(typo.ask, undefined); assert.equal(typo.suggest, 'next week');
    assert.match(first.lines[0], /^1\. \[Major\] Bug: App closes when I open Settings \(new\) - missing version, steps, expected, screenshot/);
    assert.equal(jev.asked.length, 3);
    assert.ok(jev.asked.every(item => item.questions.severity && item.questions.duplicate && item.questions.when));

    // Nothing changed: Jev is not asked at all.
    const quiet = await triage.run({ today });
    assert.equal(quiet.changed, 0); assert.equal(quiet.unchanged, 3); assert.deepEqual(quiet.lines, []); assert.equal(jev.asked.length, 3);

    // The reporter answers our question on one task, another task is closed: only those come back.
    orbit.comments[ids.reply] = { task: ids.crash, author: 'Reporter', body: 'Version 0.0.166 desktop. Steps: 1. open Settings. Expected Settings opens, actual it closes. Screenshot attached.' };
    orbit.tasks[ids.typo].status = 'done';
    const second = await triage.run({ today });
    assert.equal(second.changed, 1); assert.equal(second.items[0].id, ids.crash);
    assert.equal(second.items[0].newComments, 1); assert.equal(second.items[0].reporterAnswered, true); assert.equal(second.items[0].enoughInfo, true);
    assert.equal(second.items[0].isNew, false);
    assert.match(second.lines[0], /reporter answered - ready, this week/);
    assert.deepEqual(second.closedOrMoved, ['Bug: Typo on the Tasks page']);
    assert.equal(jev.asked.length, 4, 'one more question round, for the changed task only');
    assert.equal(jev.asked[3].state.comments.filter(comment => comment.new).length, 1, 'Jev sees which comment is new');
    assert.ok(!orbit.calls.some(call => /create|update|delete|complete/.test(call.name)), 'triage only reads');
  } finally { store.close(); }
});

test('without an OpenRouter key the tool says so in plain words and never touches Orbit', async () => {
  const store = new Store(temporary('triage-nokey')), orbit = fakeOrbit();
  try {
    const result = await new OrbitTriage({ store, account: () => ({ token: 't', base: 'https://orbit.example' }), apiKey: () => '', connect: orbit.connect }).run({ today });
    assert.equal(result.ok, false); assert.equal(result.needsKey, true); assert.equal(result.tellThePerson, NO_KEY);
    assert.match(NO_KEY, /Settings, AI, OpenRouter/); assert.match(NO_KEY, /Never ask for the key/);
    assert.equal(orbit.calls.length, 0);
    const signedOut = await new OrbitTriage({ store, account: () => null, apiKey: () => 'k', connect: orbit.connect }).run({ today });
    assert.equal(signedOut.needsOrbit, true); assert.match(signedOut.tellThePerson, /Settings, Connectors/);
  } finally { store.close(); }
});

test('a task Jev could not judge is not remembered, so it comes again next run', async () => {
  const { store, triage } = setup();
  try {
    let fail = true; const real = triage.fetcher;
    triage.fetcher = async (url, options) => fail && JSON.parse(options.body).state.title.includes('Slow') ? new Response('{"error":{"message":"busy"}}', { status: 503 }) : real(url, options);
    const first = await triage.run({ today });
    assert.equal(first.changed, 2); assert.equal(first.notJudged.length, 1); assert.match(first.notJudged[0].error, /busy/);
    fail = false;
    const second = await triage.run({ today });
    assert.equal(second.changed, 1); assert.equal(second.items[0].title, 'AI Agent Response Slow');
  } finally { store.close(); }
});

const callTool = async (desk, scope, use, input) => {
  const server = createMcp(desk, scope), client = new Client({ name: 'test', version: '1' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  try { const answer = await client.callTool({ name: 'desk_run', arguments: { use, input } }); const body = answer.content.map(item => item.text).join('\n'); return { error: answer.isError === true, body, data: (() => { try { return JSON.parse(body); } catch { return null; } })() }; }
  finally { await client.close(); }
};

test('desk_schedule: the manager sets a weekday 09:00 schedule for itself, and it wakes the manager with the triage message', async () => {
  const store = new Store(temporary('triage-sched')), desk = new Desk(store, { root: temporary('triage-root'), memoryDirectory: temporary('triage-memory') });
  try {
    const manager = desk.specialists.create({ name: 'Boss', purpose: 'Manager' }), other = desk.specialists.create({ name: 'Other', purpose: 'Other' });
    store.put('run', 'boss-chat', { id: 'boss-chat', role: 'specialist', specialistId: manager.id, state: 'done', createdAt: now() });
    store.put('run', 'other-chat', { id: 'other-chat', role: 'specialist', specialistId: other.id, state: 'done', createdAt: now() });
    const scope = { role: 'specialist', runId: 'boss-chat' };
    const made = await callTool(desk, scope, 'desk_schedule', { action: 'create', repeat: 'weekdays', time: '09:00', text: 'Run the Orbit triage (rex-orbit-triage skill).' });
    assert.equal(made.error, false, made.body);
    assert.equal(made.data.repeat, 'weekdays'); assert.equal(made.data.on, true);
    assert.ok(![0, 6].includes(new Date(made.data.nextAt).getDay()), 'next run is on a weekday');
    assert.equal(new Date(made.data.nextAt).getHours(), 9);
    const listed = await callTool(desk, scope, 'desk_schedule', { action: 'list' });
    assert.equal(listed.data.length, 1);
    assert.equal((await callTool(desk, { role: 'specialist', runId: 'other-chat' }, 'desk_schedule', { action: 'list' })).data.length, 0, 'each agent sees only its own');
    const refused = await callTool(desk, { role: 'specialist', runId: 'other-chat' }, 'desk_schedule', { action: 'remove', id: made.data.id });
    assert.equal(refused.error, true); assert.match(refused.body, /No schedule of yours/);
    assert.equal((await callTool(desk, scope, 'desk_schedule', { action: 'create', repeat: 'daily', time: '9am', text: 'x' })).error, true, 'a bad time is refused');

    // When it comes due, the manager gets a turn with the message.
    const sent = []; desk.specialistTurn = async (agentId, input) => { sent.push({ agentId, ...input }); for (const item of store.list('delivery').filter(entry => entry.state === 'waiting')) desk.setDelivery(item.id, { state: 'taken' }); return { id: 'turn-1' }; };
    const due = new Date(made.data.nextAt);
    await desk.schedules.tick(due);
    assert.equal(sent.length, 1); assert.equal(sent[0].agentId, manager.id);
    assert.match(sent[0].prompt, /^Scheduled message you set for yourself \(set for 09:00\):\nRun the Orbit triage/);
    const next = new Date(store.get('schedmsg', made.data.id).nextAt);
    assert.ok(next > due && ![0, 6].includes(next.getDay()), 'moves to the next weekday');
    assert.equal((await callTool(desk, scope, 'desk_schedule', { action: 'remove', id: made.data.id })).data.removed, true);
  } finally { await desk.shutdown?.(); store.close(); }
});

test('the rex-orbit-triage skill holds the daily routine', () => {
  const skill = readFileSync(path.join(import.meta.dirname, '..', 'skills', 'rex-orbit-triage', 'SKILL.md'), 'utf8');
  assert.match(skill, /^---\nname: rex-orbit-triage\n/);
  for (const part of ['desk_triage', 'desk_schedule', 'weekdays', 'needsKey', 'create_comment', 'rex-reschedule-tasks', 'reporterAnswered']) assert.ok(skill.includes(part), part);
  assert.ok(!/—/.test(skill), 'no em dashes');
});
