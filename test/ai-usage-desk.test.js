import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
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

test('a counter that starts again from nothing replaces whole days at its end, and never by less', async () => {
  const { store, usage } = setup(), day = (date, agent, by, input) => ({ day: date, agent, mark: 1, by, rows: [line({ in: input })] }), tokens = async () => (await usage.report()).ranges.all.days.map(item => [item.day, item.tokens]);
  usage.save([day('2026-01-01', 'one', 'a', 10), day('2026-01-02', 'one', 'a', 10), day('2026-01-02', 'two', 'a', 10)]);
  assert.equal(usage.save([day('2026-01-02', 'one', 'b', 25)]).length, 0, 'in the middle of a count nothing is taken');
  assert.equal(usage.save([day('2026-01-01', 'one', 'b', 4), day('2026-01-02', 'one', 'b', 25)], true).length, 2);
  assert.deepEqual(await tokens(), [['2026-01-01', 10], ['2026-01-02', 25]], 'the day whose logs are gone keeps its number, and nobody counts twice');
  usage.save([day('2026-01-02', 'one', 'b', 30)]); assert.deepEqual((await tokens())[1], ['2026-01-02', 30]);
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
