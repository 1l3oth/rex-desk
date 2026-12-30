import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { AiUsage } from '../src/ai-usage/desk.js';
import { FIELDS, dayOf } from '../src/ai-usage/count.js';
import { accountsHere } from '../src/ai-usage/accounts.js';
import { logRoots } from '../src/ai-usage/job.js';
import { Notes, noted } from '../src/ai-usage/notes.js';
import { accountId } from '../src/ai-usage/read.js';
import { Store } from '../src/store.js';
import { temporary } from './helpers.js';

const NOW = new Date().toISOString(), TODAY = dayOf(NOW);
const list = async () => ({ ok: true, json: async () => ({ data: [{ id: 'maker/model-1', pricing: { prompt: '0.000002', completion: '0.00001' } }] }) });
const line = more => FIELDS.map(key => ({ chat: '', task: '', project: '', ai: 'claude', model: 'model-1', account: '', pay: 'plan', over: 0, fast: 0, in: 0, out: 0, read: 0, w5: 0, w1: 0, answers: 1, ...more })[key]);
function setup(options = {}) {
  const store = new Store(temporary('usage-desk')); store.nodeId ||= 'pc-one';
  const desk = { store, usesLocalModel: () => false, stepTask: () => 'local:5' };
  return { store, desk, usage: new AiUsage(desk, { fetcher: list, roots: [], accounts: async () => ({ 'claude|abc': [''] }), ...options }) };
}
const waitFor = async (met, end = Date.now() + 10000) => { for (;;) { try { if (met()) return; } catch { /* not written yet */ } if (Date.now() > end) throw new Error('waited too long'); await new Promise(done => setTimeout(done, 20)); } };
const read = file => readFileSync(file, 'utf8').trim().split('\n').map(row => JSON.parse(row));

test('a count from the logs to the report: read in a process of its own, saved by day and agent, shown with names and dollars', async () => {
  const logs = temporary('logs'), project = path.join(logs, 'D--code-shop'); mkdirSync(project, { recursive: true });
  const answer = (id, session, output) => ({ type: 'assistant', timestamp: NOW, sessionId: session, cwd: 'D:\\code\\shop', requestId: id, message: { id, model: 'model-1', usage: { input_tokens: 0, output_tokens: output } } });
  writeFileSync(path.join(project, 'a.jsonl'), [answer('m1', 's1', 100000), answer('m1', 's1', 100000), answer('m2', 'elsewhere', 50000)].map(row => `${JSON.stringify(row)}\n`).join(''));
  const { store, usage } = setup({ roots: [{ path: logs, log: 'claude', ai: 'claude' }] });
  store.put('specialist', 'agent-1', { id: 'agent-1', name: 'Shop agent', slug: 'shop-agent', projectSlug: 'shop' });
  store.put('specialist', 'clone-1', { id: 'clone-1', name: 'Shop agent, clone', shadowOf: 'agent-1' });
  store.put('task', 'local:5', { id: 'local:5', local: true, taskNumber: 'L5', title: 'Fix the shop' });
  store.put('run', 'run-1', { id: 'run-1', role: 'specialist', specialistId: 'clone-1', sessionId: 's1', title: 'Shop chat', provider: 'claude' });
  usage.turn('run-1', 's1'); await waitFor(() => read(usage.notes.file).length);
  const moved = read(usage.notes.file).map(row => ({ ...row, at: '2020-01-01T00:00:00.000Z' })); writeFileSync(usage.notes.file, moved.map(row => `${JSON.stringify(row)}\n`).join(''));
  await Promise.all([usage.count(), usage.count()]);
  const answered = await usage.report(), seen = { ...answered.ranges.today, names: answered.names, state: answered.state, prices: answered.prices };
  assert.deepEqual(Object.keys(answered.ranges).sort(), ['30', '7', '90', 'all', 'today']); assert.deepEqual(answered.accounts, { 'claude|abc': [''] });
  assert.deepEqual(seen.days, [{ day: TODAY, tokens: 150000, dollars: 1.5, by: { claude: { tokens: 150000, dollars: 1.5 } } }]);
  assert.equal(seen.total.tokens, 150000); assert.equal(seen.total.dollars, 1.5); assert.equal(seen.total.by.claude.answers, 2);
  assert.deepEqual(seen.agents.map(item => [item.id, item.dollars]), [['agent-1', 1], ['', 0.5]]); assert.equal(seen.names.agents['agent-1'], 'Shop agent');
  assert.deepEqual(seen.names.tasks, { 'local:5': { number: 'L5', title: 'Fix the shop' } }); assert.equal(seen.names.chats['run-1'], 'Shop chat');
  assert.equal(seen.state.running, false); assert.ok(seen.state.at); assert.ok(seen.prices);
  store.close();
});

test('two computers of one person add up, and an agent kept out of the cloud stays on this one', async () => {
  const { store, usage } = setup(), other = { id: `pc-two|${TODAY}|agent-1`, day: TODAY, agentId: 'agent-1', by: 'z', rows: [line({ in: 5 })], node: 'pc-two', _v: '0zzzzzzzz.0001.pc-two' };
  store.applyRemote('aiday', other.id, other);
  assert.equal(usage.save([{ day: TODAY, agent: 'agent-1', mark: 1, by: 'a', rows: [line({ in: 7 })] }]).length, 1);
  const { today } = (await usage.report()).ranges; assert.equal(today.total.tokens, 12); assert.equal(today.agents.length, 1);
  store.put('specialist', 'agent-2', { id: 'agent-2', name: 'Quiet', cloud: false }); store.privateAgents = new Set(['agent-2']);
  assert.equal(store.isPrivate('aiday', { agentId: 'agent-2' }), true); assert.equal(store.isPrivate('aiday', { agentId: '' }), false);
  store.close();
});

test('a counter that starts again from nothing replaces whole days at its end, never by less, and a past day never loses an agent', async () => {
  const { store, usage } = setup(), day = (date, agent, by, input) => ({ day: date, agent, mark: 1, by, rows: [line({ in: input })] }), tokens = async () => (await usage.report()).ranges.all.days.map(item => [item.day, item.tokens]);
  usage.save([day('2026-01-01', 'one', 'a', 10), day('2026-01-02', 'one', 'a', 10), day('2026-01-02', 'two', 'a', 10)]);
  assert.equal(usage.save([day('2026-01-02', 'one', 'b', 25)]).length, 0, 'in the middle of a count nothing is taken');
  assert.equal(usage.save([day('2026-01-01', 'one', 'b', 4), day('2026-01-02', 'one', 'b', 25)], true).length, 2);
  assert.deepEqual(await tokens(), [['2026-01-01', 10], ['2026-01-02', 20]], 'a day whose logs are gone in part keeps its numbers and both agents');
  usage.save([day('2026-01-02', 'one', 'b', 90)], true); assert.deepEqual((await usage.report()).ranges.all.agents.map(item => [item.id, item.tokens]), [['one', 20], ['two', 10]], 'also when one agent alone gets bigger later');
  usage.save([day('2026-01-02', 'one', 'b', 90), day('2026-01-02', 'two', 'b', 11)], true); assert.deepEqual((await tokens())[1], ['2026-01-02', 101], 'a full count of the day takes its place');
  usage.save([day('2026-01-02', 'one', 'b', 95)]); assert.deepEqual((await tokens())[1], ['2026-01-02', 106]);
  usage.save([day(TODAY, 'one', 'a', 10), day(TODAY, 'two', 'a', 10)]); usage.save([day(TODAY, 'one', 'b', 25)], true);
  assert.deepEqual((await tokens()).at(-1), [TODAY, 25], 'the logs of today are all there: work now known as another agent\'s is not counted twice');
  store.close();
});

// Three ways a file goes bad: no database any more, a bad spot met at the start, and one met in the middle of a log.
for (const [how, hurt] of Object.entries({
  'is no database any more': file => { writeFileSync(file, Buffer.alloc(20000, 'x')); },
  'is malformed from its second page on': file => { const bytes = readFileSync(file); bytes.fill(255, 4096); writeFileSync(file, bytes); },
  'has a bad spot in the list of logs': file => { const db = new DatabaseSync(file), page = db.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'file'").get().rootpage, size = db.prepare('PRAGMA page_size').get().page_size; db.close(); const bytes = readFileSync(file); bytes.fill(255, (page - 1) * size, page * size); writeFileSync(file, bytes); },
})) test(`the counter's own file ${how}: it is made anew by itself, and a day whose log is gone stays`, async context => {
  const logs = temporary('logs'), project = path.join(logs, 'D--code-shop'); mkdirSync(project, { recursive: true });
  const answer = (id, at, output) => `${JSON.stringify({ type: 'assistant', timestamp: at, sessionId: `s-${id}`, cwd: 'D:\\code\\shop', requestId: id, message: { id, model: 'model-1', usage: { input_tokens: 0, output_tokens: output } } })}\n`;
  const before = new Date(Date.now() - 3 * 86400000).toISOString(), now = path.join(project, 'now.jsonl'), old = path.join(project, 'old.jsonl');
  writeFileSync(now, answer('m1', NOW, 100)); writeFileSync(old, answer('m2', before, 40));
  const { store, usage } = setup({ roots: [{ path: logs, log: 'claude', ai: 'claude' }] }), days = async () => (await usage.report()).ranges.all.days.map(item => [item.day, item.tokens]), said = context.mock.method(console, 'error', () => {});
  await usage.count(); assert.deepEqual(await days(), [[dayOf(before), 40], [TODAY, 100]]); assert.equal(said.mock.callCount(), 0);
  hurt(usage.file); rmSync(old); writeFileSync(now, answer('m1', NOW, 100) + answer('m3', NOW, 5));
  await usage.count(); assert.deepEqual(await days(), [[dayOf(before), 40], [TODAY, 105]]);
  assert.equal(said.mock.callCount(), 1, 'one line in the log'); assert.match(said.mock.calls[0].arguments[0], /AI usage: the counter's own file was damaged/);
  await usage.count(); assert.deepEqual((await days())[1], [TODAY, 105], 'and nothing is counted twice'); assert.equal(said.mock.callCount(), 1);
  store.close();
});

test('the desk notes whose turn it is once, and what an AI without a log used; never a word of it', async () => {
  const notes = new Notes(temporary('notes')), of = { chat: 'c', agent: 'a', task: '', project: '', ai: 'gemini' };
  notes.turn('s1', of); notes.turn('s1', { ...of }); notes.turn('s1', { ...of, task: 't' }); notes.turn('', of);
  notes.used({ ...of, model: 'g-1' }, { input: 5, output: 6, cacheRead: 7, cacheWrite: 0 }); notes.used({ ...of, model: 'g-1' }, null);
  const body = { model: 'maker/model-1', choices: [{ message: { content: 'a secret word' } }], usage: { prompt_tokens: 100, completion_tokens: 9, prompt_tokens_details: { cached_tokens: 40 } } };
  const ask = noted(async () => new Response(JSON.stringify(body)), notes), answer = await ask('https://openrouter.ai/api/v1/chat/completions', { body: '{}' });
  assert.equal((await answer.json()).choices.length, 1, 'the caller still reads the answer');
  await noted(async () => new Response(JSON.stringify(body)), notes)('https://example.com/', { body: '{}' });
  await waitFor(() => read(notes.file).length >= 4); const rows = read(notes.file);
  assert.equal(rows.filter(row => row.turn).length, 2); assert.equal(rows.filter(row => row.used).length, 2);
  const router = rows.find(row => row.ai === 'openrouter'); assert.deepEqual([router.in, router.read, router.out, router.pay, router.model], [60, 40, 9, 'key', 'maker/model-1']);
  assert.ok(!readFileSync(notes.file, 'utf8').includes('secret'));
});

test('the logs of every account are looked for, and OpenRouter ones count as paid by a key', () => {
  const roots = logRoots({ directory: path.join('data', 'desk') }, { homes: { home: 'home' }, profiles: provider => [{ profile: '' }, { profile: path.join('more', provider) }] });
  assert.deepEqual(roots.filter(root => root.ai === 'claude').map(root => root.path), [path.join('home', '.claude', 'projects'), path.join('more', 'claude', 'projects')]);
  assert.equal(roots.filter(root => root.ai === 'codex').length, 4); assert.equal(roots.find(root => root.ai === 'openrouter').pay, 'key');
});

test('an account in the sums is found again among the account folders, by a hash and nothing else', async () => {
  const home = temporary('home'), other = path.join(home, 'second'), codex = path.join(home, '.codex'); mkdirSync(other); mkdirSync(codex);
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'acc-1', emailAddress: 'someone@example.com' } })); writeFileSync(path.join(other, '.claude.json'), '{}');
  writeFileSync(path.join(codex, 'auth.json'), JSON.stringify({ tokens: { account_id: 'acc-9', access_token: 'secret-token' } }));
  const found = await accountsHere({ home, profiles: ai => [{ profile: '' }, ...(ai === 'claude' ? [{ profile: other }] : [])] });
  assert.deepEqual(found, { [`claude|${accountId('acc-1')}`]: [''], [`codex|${accountId('acc-9')}`]: [''] });
});

// How long nothing else had a turn while this ran, and how many turns there were.
async function watched(work) {
  let last = performance.now(), longest = 0, turns = 0, on = true;
  const look = () => { const at = performance.now(); longest = Math.max(longest, at - last); last = at; turns += 1; };
  const again = () => { if (!on) return; look(); setImmediate(again); }; setImmediate(again);
  const value = await work(); on = false; look();
  return { value, longest: Math.round(longest), turns };
}
test('a very long history: the desk goes on with everything else while the report is worked out', async context => {
  const { store, usage } = setup(), date = back => dayOf(new Date(Date.now() - back * 86400000).toISOString()), id = (...parts) => parts.join('-').padStart(36, '0');
  const records = Array.from({ length: 1800 }, (_, index) => ({ day: date(index % 90), agent: id('agent', Math.floor(index / 90)), mark: 1, by: 'a', rows: Array.from({ length: 36 }, (_, row) => line({ chat: id('chat', index, row % 6), task: id('task', index % 300, row % 3), project: `project-${row % 5}`, ai: row % 2 ? 'claude' : 'codex', account: `account-${row % 4}`, over: row, in: 10, out: 5 })) }));
  store.putMany(records.map(({ agent, mark, ...item }) => ({ kind: 'aiday', id: `pc-one|${item.day}|${agent}`, value: { id: `pc-one|${item.day}|${agent}`, agentId: agent, ...item } })));
  store.clearListCache(); await new Promise(done => setTimeout(done, 100));
  for (const name of ['first', 'after a change']) {
    const from = performance.now(), { value, longest, turns } = await watched(() => usage.report()), all = Math.round(performance.now() - from);
    context.diagnostic(`64,800 rows, ${name}: ${all} ms in all, the desk stood still for ${longest} ms at most, ${turns} turns`);
    assert.equal(value.ranges.all.total.tokens, 64800 * 15); assert.ok(turns >= 10 && longest * 3 < all, `${turns} turns, still for ${longest} of ${all} ms`);
    store.emit('change', { kind: 'aiday', id: '' });
  }
  store.close();
});

// A counting process that ends when the test says so.
function pretend() {
  const made = [];
  const start = () => {
    const child = Object.assign(new EventEmitter(), { connected: true, send() {}, kill() { child.stopped = true; child.emit('exit', null); } });
    child.done = () => { child.emit('message', { done: { problems: 0 } }); child.emit('exit', 0); };
    made.push(child); return child;
  };
  return { made, start };
}
const settled = () => new Promise(done => { setTimeout(done, 60); });

test('it counts only while somebody looks, at once, and not again before its time', async () => {
  const { made, start } = pretend(); let at = Date.now();
  const { store, usage } = setup({ start, now: () => at, leaves: 40 }), runs = async count => { await waitFor(() => made.length === count); await settled(); assert.equal(made.length, count); };
  await settled(); assert.equal(made.length, 0, 'nobody looked yet');
  usage.look(60000); assert.equal((await usage.report()).state.running, true, 'the page knows at once that new numbers come');
  usage.look(60000); await runs(1); made[0].done(); await usage.running; assert.equal((await usage.report()).state.running, false);
  at += 59000; usage.look(60000); await runs(1);
  at += 2000; usage.look(); await runs(1); usage.look(60000); await runs(2);
  at += 41; await usage.running; assert.equal(made[1].stopped, true, 'nobody looks any more');
  usage.look(60000); await runs(3); made[2].done(); await usage.running;
  at += 600000; usage.look(); await runs(4); usage.close(); assert.equal(made[3].stopped, true); store.close();
});

test('off stops a count, starts none and opens no file of an AI, and what was counted stays', async () => {
  const { made, start } = pretend(), asked = [], { store, usage } = setup({ start, accounts: async () => { asked.push(1); return {}; } });
  usage.save([{ day: TODAY, agent: 'agent-1', mark: 1, by: 'a', rows: [line({ in: 7 })] }]);
  usage.look(); await waitFor(() => made.length === 1); usage.switchOn(false); await usage.running; assert.equal(made[0].stopped, true);
  usage.look(0); await usage.count(); await settled(); assert.equal(made.length, 1);
  const { state, ranges } = await usage.report(); assert.deepEqual([state.on, state.running, ranges.today.total.tokens, asked.length], [false, false, 7, 0]);
  assert.equal(new AiUsage({ store }, {}).on, false, 'also after the next start');
  usage.switchOn(true); usage.look(60000); await waitFor(() => made.length === 2); assert.equal((await usage.report()).state.on, true); usage.close(); store.close();
});
