import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Counter, FIELDS, dayOf } from '../src/ai-usage/count.js';
import { logFiles } from '../src/ai-usage/files.js';
import { accountId } from '../src/ai-usage/read.js';

const AT = '2026-12-05T10:00:00.000Z', DAY = dayOf(AT);
const temp = () => mkdtempSync(path.join(os.tmpdir(), 'usage-'));
const book = { empty: false, stepOf: (model, size) => (model === 'long-1' && size >= 1000 ? 1000 : 0) };
const lines = rows => rows.map(row => `${JSON.stringify(row)}\n`).join('');
const claude = (id, usage, more = {}) => ({ type: 'assistant', timestamp: AT, sessionId: 's1', cwd: 'D:\\code\\shop', gitBranch: 'main', requestId: `r-${id}`, message: { id, model: 'model-1', usage, content: [{ type: 'text', text: 'a secret word' }] }, ...more });
const used = (input, output, read = 0, w5 = 0, w1 = 0) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: w5 + w1, cache_creation: { ephemeral_5m_input_tokens: w5, ephemeral_1h_input_tokens: w1 } });
const codex = (type, payload) => ({ timestamp: AT, type, payload });
const setup = ({ who = {}, notes } = {}) => {
  const folder = temp(), root = path.join(folder, 'projects'), project = path.join(root, 'D--code-shop'); mkdirSync(project, { recursive: true });
  const map = { desk: '', agents: {}, slugs: {}, chats: {}, tasks: {}, projects: [], work: [], ...who };
  const open = (options = {}) => new Counter(path.join(folder, 'usage.sqlite'), { book, who: map, notes, ...options });
  return { folder, root, project, open, files: () => logFiles([{ path: root, log: 'claude', ai: 'claude' }]) };
};
const rowsOf = counter => counter.changed().flatMap(day => day.rows.map(row => ({ day: day.day, agent: day.agent, ...Object.fromEntries(FIELDS.map((key, index) => [key, row[index]])) })));
const total = counter => rowsOf(counter).reduce((sum, row) => { for (const key of ['in', 'out', 'read', 'w5', 'w1', 'answers']) sum[key] = (sum[key] || 0) + row[key]; return sum; }, {});

test('an answer written once for each of its parts, and again in a copied chat, counts once', async () => {
  const { project, open, files } = setup();
  writeFileSync(path.join(project, 's1.jsonl'), lines([{ type: 'session-owner', accountUuid: 'acc-1' }, claude('m1', used(10, 20, 300, 5, 7)), claude('m1', used(10, 20, 300, 5, 7)), claude('m2', used(1, 2))]));
  writeFileSync(path.join(project, 's2.jsonl'), lines([claude('m1', used(10, 20, 300, 5, 7), { sessionId: 's2' }), claude('m3', used(0, 0))]));
  const counter = open(); await counter.pass(await files());
  assert.deepEqual(total(counter), { in: 11, out: 22, read: 300, w5: 5, w1: 7, answers: 2 });
  assert.ok(rowsOf(counter).some(row => row.day === DAY && row.ai === 'claude' && row.model === 'model-1' && row.pay === 'plan'));
  assert.ok(!JSON.stringify(counter.changed()).includes('secret'));
  await counter.pass(await files()); assert.equal(total(counter).answers, 2);
  counter.close();
});

test('an answer first written before it was finished counts with its last numbers', async () => {
  const { project, open, files } = setup();
  writeFileSync(path.join(project, 's1.jsonl'), lines([claude('m1', used(10, 1)), claude('m1', used(10, 50))]));
  const counter = open(); await counter.pass(await files());
  assert.deepEqual(total(counter), { in: 10, out: 50, read: 0, w5: 0, w1: 0, answers: 1 }); counter.close();
});

test('a log is read on where it was left: an unfinished line waits, a restart and a shorter file count nothing twice', async () => {
  const { project, open, files } = setup(), log = path.join(project, 's1.jsonl'), second = lines([claude('m2', used(3, 4))]);
  writeFileSync(log, lines([{ type: 'session-owner', accountUuid: 'acc-1' }, claude('m1', used(1, 2))]) + second.slice(0, 80));
  let counter = open(); await counter.pass(await files()); assert.equal(total(counter).answers, 1); counter.close();
  appendFileSync(log, second.slice(80));
  counter = open(); await counter.pass(await files());
  assert.deepEqual(total(counter), { in: 4, out: 6, read: 0, w5: 0, w1: 0, answers: 2 });
  assert.ok(rowsOf(counter).every(row => row.account === accountId('acc-1')), 'the account is known from an earlier read');
  writeFileSync(log, second); await counter.pass(await files()); assert.equal(total(counter).answers, 2);
  counter.close();
});

test('a log is saved in steps, and a line longer than one step still gets read', async () => {
  const { project, open, files } = setup();
  writeFileSync(path.join(project, 's1.jsonl'), lines([claude('m1', used(1, 1)), { type: 'user', text: 'x'.repeat(900000) }, claude('m2', used(1, 1)), claude('m3', used(1, 1))]));
  const waits = [], counter = open({ most: 1, rest: async ms => { waits.push(ms); } }); await counter.pass(await files());
  assert.equal(total(counter).answers, 3); assert.ok(waits.length >= 4 && waits.every(ms => ms >= 0)); counter.close();
});

test('two accounts that share one folder of logs are read once', async () => {
  const { folder, root, project } = setup(), link = path.join(folder, 'other'); writeFileSync(path.join(project, 's1.jsonl'), '{}\n');
  symlinkSync(root, link, 'junction');
  const found = await logFiles([{ path: root, log: 'claude', ai: 'claude' }, { path: link, log: 'claude', ai: 'claude' }, { path: path.join(folder, 'gone'), log: 'claude', ai: 'claude' }]);
  assert.equal(found.length, 1); assert.equal(found[0].folder, 'D--code-shop');
});

test('the logs of today come first, the small ones before a very long chat', async () => {
  const { root, project } = setup(), put = (name, size, days) => { const file = path.join(project, name), at = Date.now() / 1000 - days * 86400 - 60; writeFileSync(file, 'x'.repeat(size)); utimesSync(file, at, at); };
  put('old.jsonl', 1, 9); put('long.jsonl', 5000, 0); put('small.jsonl', 10, 0.2);
  assert.deepEqual((await logFiles([{ path: root, log: 'claude', ai: 'claude' }])).map(file => path.basename(file.path)), ['small.jsonl', 'long.jsonl', 'old.jsonl']);
});

test('a helper of a chat counts for the account the chat ran on at that time', async () => {
  const { project, open, files } = setup(), helpers = path.join(project, 's1', 'subagents'), at = hour => `2026-12-05T${hour}:00:00.000Z`; mkdirSync(helpers, { recursive: true });
  writeFileSync(path.join(helpers, 'agent-1.jsonl'), lines([claude('h1', used(1, 0), { timestamp: at('08') }), claude('h2', used(2, 0), { timestamp: at('12') })]));
  writeFileSync(path.join(project, 's1.jsonl'), lines([{ type: 'session-owner', accountUuid: 'acc-1' }, claude('m1', used(4, 0), { timestamp: at('07') }), { type: 'session-owner', accountUuid: 'acc-2' }, claude('m2', used(8, 0), { timestamp: at('11') })]) + ' '.repeat(5000));
  const counter = open(); await counter.pass(await files());
  const by = {}; for (const row of rowsOf(counter)) by[row.account] = (by[row.account] || 0) + row.in;
  assert.deepEqual(by, { [accountId('acc-1')]: 5, [accountId('acc-2')]: 10 }); counter.close();
});

test('calls Claude Code writes no answer for count too, from its own sums, and the helpers\' answers are not counted again as such', async () => {
  const { project, open, files } = setup(), helpers = path.join(project, 's1', 'subagents'), log = path.join(project, 's1.jsonl'), at = minute => `2026-12-05T10:${minute}:00.000Z`; mkdirSync(helpers, { recursive: true });
  const sum = (start, models) => ({ type: 'cost-state', sessionId: 's1', startTime: Date.parse(at(start)), modelUsage: Object.fromEntries(Object.entries(models).map(([model, [input, output, read]]) => [model, { inputTokens: input, outputTokens: output, cacheReadInputTokens: read, cacheCreationInputTokens: 0 }])) });
  const old = file => { const time = Date.now() / 1000 - 3600; utimesSync(file, time, time); };
  writeFileSync(path.join(helpers, 'agent-1.jsonl'), lines([claude('h1', used(100, 0), { timestamp: at('22') })])); old(path.join(helpers, 'agent-1.jsonl'));
  writeFileSync(log, lines([claude('m0', used(7, 0), { timestamp: at('05') }),
    claude('m1', used(10, 0), { timestamp: at('20') }), sum('10', { 'model-1': [10, 0, 0] }),
    sum('10', { 'model-1': [15, 3, 40], 'small-1[1m]': [1, 0, 0] }),
    claude('m2', used(20, 0), { timestamp: at('21') }), sum('10', { 'model-1': [135, 3, 40], 'small-1[1m]': [1, 0, 0] })])); old(log);
  writeFileSync(path.join(project, 'copy.jsonl'), lines([sum('10', { 'model-1': [10, 0, 0] })])); old(path.join(project, 'copy.jsonl'));
  let counter = open(); await counter.pass(await files());
  assert.deepEqual(total(counter), { in: 7 + 135 + 1, out: 3, read: 40, w5: 0, w1: 0, answers: 4 });
  appendFileSync(log, lines([claude('m3', used(1, 0), { timestamp: at('40') }), sum('10', { 'model-1': [140, 3, 40], 'small-1[1m]': [1, 0, 0] })]));
  await counter.pass(await files()); assert.equal(total(counter).in, 7 + 135 + 1 + 1, 'the chat was just written to: its last part waits');
  counter.close(); old(log);
  counter = open(); await counter.pass(await files()); await counter.pass(await files());
  assert.deepEqual(total(counter), { in: 7 + 140 + 1, out: 3, read: 40, w5: 0, w1: 0, answers: 5 }); counter.close();
});

test('a chat whose copy was read first: its sums still know which answers were counted', async () => {
  const { project, open, files } = setup(), at = '2026-12-05T10:20:00.000Z', sum = { type: 'cost-state', sessionId: 's1', startTime: Date.parse('2026-12-05T10:10:00.000Z'), modelUsage: { 'model-1': { inputTokens: 12, outputTokens: 0 } } };
  const early = Date.now() / 1000 - 3600, put = (name, rows) => { const file = path.join(project, name); writeFileSync(file, lines(rows)); utimesSync(file, early, early); };
  put('s2.jsonl', [claude('m1', used(10, 0), { timestamp: at, sessionId: 's2' })]); put('s1.jsonl', [claude('m1', used(10, 0), { timestamp: at }), sum]);
  const counter = open(); await counter.pass(await files()); assert.deepEqual([total(counter).in, total(counter).answers], [12, 1]); counter.close();
});

// The old record: two answers of 1000, and 500 in calls without an answer, each with its own total. The copy takes the total along, then one answer and a title of 200.
const talk = { start: '2026-12-05T10:00:00.000Z', at: minute => `2026-12-05T10:${minute}:00.000Z` };
const totalOf = (session, input) => ({ type: 'cost-state', sessionId: session, startTime: Date.parse(talk.start), modelUsage: { 'model-1': { inputTokens: input, outputTokens: 0 } } });
const answerOf = (session, id, minute) => claude(id, used(1000, 0), { timestamp: talk.at(minute), sessionId: session });
const oldRecord = [answerOf('s1', 'm1', '05'), totalOf('s1', 1000), answerOf('s1', 'm2', '10'), ...[2000, 2100, 2200, 2300, 2400, 2500].map(sum => totalOf('s1', sum))];
const writtenAt = (file, rows, hours) => { writeFileSync(file, lines(rows)); const at = Date.now() / 1000 - hours * 3600; utimesSync(file, at, at); };

for (const [what, taken] of [['with the old answers', ['m1', 'm2']], ['shortened, without them', []], ['shortened to the last one', ['m2']]]) test(`a chat that goes on in a small copy, ${what}, counts nothing twice, whichever is read first`, async () => {
  const copy = [...taken.map(id => answerOf('s2', id, id === 'm1' ? '05' : '10')), answerOf('s2', 'm3', '20'), totalOf('s2', 3700)];
  for (const order of ['old first', 'copy first', 'old before the copy was made']) {
    const { project, open, files } = setup(), old = path.join(project, 's1.jsonl'), next = path.join(project, 's2.jsonl');
    writtenAt(old, oldRecord, order === 'old first' ? 2 : 3); let counter = open();
    if (order === 'old before the copy was made') { await counter.pass(await files()); assert.equal(total(counter).in, 2500, 'before'); counter.close(); counter = open(); }
    writtenAt(next, copy, order === 'old first' ? 3 : 2); await counter.pass(await files());
    assert.deepEqual([total(counter).in, total(counter).answers], [3700, 3], order);
    writtenAt(next, [...copy, answerOf('s2', 'm4', '30'), totalOf('s2', 4900)], 1); await counter.pass(await files());
    assert.deepEqual([total(counter).in, total(counter).answers], [4900, 4], `${order}, one more turn`); counter.close();
  }
});

test('a chat counted by the version before goes on in a small copy: its total is known from what was saved', async () => {
  const { project, open, files } = setup(); writtenAt(path.join(project, 's1.jsonl'), oldRecord, 3);
  let counter = open(); await counter.pass(await files()); counter.db.exec("DROP TABLE total; DELETE FROM about WHERE name = 'totals'"); counter.close();
  writtenAt(path.join(project, 's2.jsonl'), [answerOf('s2', 'm3', '20'), totalOf('s2', 3700)], 2);
  counter = open(); await counter.pass(await files()); assert.equal(total(counter).in, 3700); counter.close();
});

test('the old record and its copy both go on: each counts what it did itself', async () => {
  const { project, open, files } = setup(); writtenAt(path.join(project, 's1.jsonl'), [...oldRecord, answerOf('s1', 'm5', '40'), totalOf('s1', 3500)], 1);
  writtenAt(path.join(project, 's2.jsonl'), [answerOf('s2', 'm3', '20'), totalOf('s2', 3700)], 2);
  const counter = open(); await counter.pass(await files()); assert.equal(total(counter).in, 2500 + 1000 + 1200); counter.close();
});

test('Codex: the line per answer counts, the running sum only where that line is missing', async () => {
  const { folder, open } = setup(), sessions = path.join(folder, 'sessions', '2026'); mkdirSync(sessions, { recursive: true });
  const usage = (input, cached, output) => ({ input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output });
  const sum = (last, all) => codex('event_msg', { type: 'token_count', info: { last_token_usage: last, total_token_usage: all } });
  writeFileSync(path.join(sessions, 'new.jsonl'), lines([codex('session_meta', { id: 'c1', cwd: '/code/shop', creator_account_id: 'acc-2' }), codex('turn_context', { turn_id: 't1', model: 'gpt-1' }),
    codex('token_usage_record', { turn_id: 't1', response_id: 'a', usage: usage(100, 60, 5) }), sum(usage(100, 60, 5), usage(100, 60, 5)), codex('event_msg', { type: 'token_count', info: null })]));
  writeFileSync(path.join(sessions, 'old.jsonl'), lines([codex('session_meta', { id: 'c2', cwd: '/code/shop' }), codex('turn_context', { turn_id: 't2', model: 'gpt-1' }),
    sum(usage(10, 0, 1), usage(10, 0, 1)), sum(usage(10, 0, 1), usage(10, 0, 1)), sum(usage(20, 10, 2), usage(30, 10, 3))]));
  const counter = open(); await counter.pass(await logFiles([{ path: path.join(folder, 'sessions'), log: 'codex', ai: 'codex' }]));
  assert.deepEqual(total(counter), { in: 40 + 10 + 10, out: 5 + 1 + 2, read: 60 + 10, w5: 0, w1: 0, answers: 3 });
  assert.ok(rowsOf(counter).some(row => row.ai === 'codex' && row.account === accountId('acc-2'))); counter.close();
});

test('a long prompt is kept apart, because it can cost more', async () => {
  const { project, open, files } = setup(), long = (id, usage) => { const row = claude(id, usage); row.message.model = 'long-1'; return row; };
  writeFileSync(path.join(project, 's1.jsonl'), lines([long('m1', used(10, 5)), long('m2', used(10, 5, 995))]));
  const counter = open(); await counter.pass(await files());
  assert.deepEqual(rowsOf(counter).map(row => [row.over, row.in]).sort(), [[0, 10], [1000, 10]]); counter.close();
});

test('whose: the note of the turn first, then the chat, the clone folder, the agent folder; else outside Rex Desk', async () => {
  const id = '11111111-2222-3333-4444-555555555555', folder = temp(), notes = path.join(folder, 'notes.jsonl');
  const { root, open, files } = setup({ notes, who: { agents: { [id]: { agent: id, project: 'home-project', task: '' } }, slugs: { 'shop-dev': 'shop' }, chats: { s2: { chat: 'run-2', agent: 'two', task: '', ai: 'local' } }, tasks: { 77: 'local:77', 78: 'local:78' }, projects: [['d:/code/shop', 'shop']], work: [['two', '2026-12-05T09:00:00.000Z', '2026-12-05T11:00:00.000Z', 'local:9']] } });
  writeFileSync(notes, lines([{ turn: 's1', at: '2026-12-05T09:30:00.000Z', chat: 'run-1', agent: 'one', task: 'local:5', project: 'p', ai: 'claude' }, { turn: 's1', at: '2026-12-05T10:30:00.000Z', chat: 'run-1', agent: 'one', task: 'local:6', project: 'p', ai: 'claude' },
    { used: 1, id: 'u1', at: AT, agent: 'one', chat: 'run-1', task: '', project: '', ai: 'gemini', model: 'g', account: '', in: 7, out: 1, read: 0, w5: 0, w1: 0 }]));
  const put = (name, row) => { mkdirSync(path.join(root, name), { recursive: true }); appendFileSync(path.join(root, name, 'log.jsonl'), lines([row])); };
  put('a', claude('m1', used(1, 0), { sessionId: 's1' })); put('a', claude('m2', used(2, 0), { sessionId: 's1', timestamp: '2026-12-05T10:45:00.000Z' }));
  put('b', claude('m3', used(3, 0), { sessionId: 's2' }));
  put('D--work-clones-l77-shop-dev-abc123', claude('m4', used(4, 0), { sessionId: 's3', cwd: 'D:\\code\\shop-work\\clones\\l77-shop_dev-abc123' }));
  put(`C--me-agents-home-${id}`, claude('m5', used(5, 0), { sessionId: 's4', cwd: 'C:\\me', gitBranch: 'temp/L78/fix' }));
  put('D--elsewhere', claude('m6', used(6, 0), { sessionId: 's5', cwd: 'D:\\elsewhere' }));
  const counter = open({ notes }); await counter.pass(await files());
  const by = Object.fromEntries(rowsOf(counter).map(row => [row.in, [row.agent, row.chat, row.task, row.project, row.ai, row.pay]]));
  assert.deepEqual(by, { 1: ['one', 'run-1', 'local:5', 'p', 'claude', 'plan'], 2: ['one', 'run-1', 'local:6', 'p', 'claude', 'plan'], 3: ['two', 'run-2', 'local:9', 'shop', 'local', 'free'], 4: ['shop', '', 'local:77', 'shop', 'claude', 'plan'],
    5: [id, '', 'local:78', 'home-project', 'claude', 'plan'], 6: ['', '', '', '', 'claude', 'plan'], 7: ['one', 'run-1', '', '', 'gemini', 'plan'] });
  counter.close();
});

test('a day that changed is handed on until it was taken, also when it changes meanwhile', async () => {
  const { project, open, files } = setup(), log = path.join(project, 's1.jsonl'); writeFileSync(log, lines([claude('m1', used(1, 1))]));
  const counter = open(); await counter.pass(await files()); const [day] = counter.changed();
  appendFileSync(log, lines([claude('m2', used(1, 1))])); await counter.pass(await files());
  counter.sent(day); assert.equal(counter.changed().length, 1); counter.sent(counter.changed()[0]); assert.equal(counter.changed().length, 0); counter.close();
});

test('counted before a price list was known: counted anew once there is one', async () => {
  const { project, open, files } = setup(); writeFileSync(path.join(project, 's1.jsonl'), lines([claude('m1', used(1, 1))]));
  let counter = open({ book: { empty: true, stepOf: () => 0 } }); const first = counter.id; await counter.pass(await files()); assert.equal(total(counter).answers, 1); counter.close();
  counter = open(); assert.notEqual(counter.id, first); assert.equal(counter.changed().length, 0); await counter.pass(await files()); assert.equal(total(counter).answers, 1); counter.close();
});
