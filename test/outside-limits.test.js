// Money and floods (row M6): one total for the person, a few at a time, and a pause after three No's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { view } from '../src/outside/page.js';
import { outsideDesk, until } from './pretend-line.js';

let n = 0;
const ask = (server, cn, question = `question ${++n}`, more) => server.call(cn, 'ask_agent', { agent: 'App Agent', question }, more);
const task = (server, cn, text = `task ${++n}`) => server.call(cn, 'hand_in_task', { agent: 'App Agent', task: text });
const five = async connect => { const all = []; for (const app of ['claude', 'codex', 'chatgpt', 'claude-code', 'other']) all.push(await connect({ app })); return all; };

test('five connections stop at one total, in questions and in money', async t => {
  const { desk, server, connect, page, question, outside } = outsideDesk(t), all = await five(connect);
  assert.deepEqual(await page('limits', { questions: 3 }), { ok: true });
  for (const cn of all.slice(0, 3)) assert.equal((await ask(server, cn)).state, 'done');
  assert.equal((await ask(server, all[3])).refuse, 'limit');
  assert.ok((await page('limits', { questions: 100 })).ask, 'higher waits for a press');
  assert.equal(outside.settings().limits.questions, 3);
  await question.yes('limits.raise');
  assert.equal(outside.settings().limits.questions, 100);
  desk.turn = async () => ({ end: 'done', text: 'dear', used: { usd: 6 } });
  assert.equal((await ask(server, all[3])).state, 'done');
  assert.equal((await ask(server, all[4])).state, 'done', 'the last one may go over');
  assert.equal((await ask(server, all[0])).refuse, 'limit');
  const shown = view(outside, { window: true }).limit;
  assert.deepEqual([shown.usd, shown.questions, shown.share], [10, [5, 100], 1]);
  assert.ok(shown.used >= 12);
  assert.deepEqual(await page('limits', { usd: null, questions: '', tasks: -4 }), { ok: true });
  assert.deepEqual(outside.settings().limits, { usd: 10, questions: 100, tasks: 0 }, 'never "none"');
});

test('one at a time for each AI, two for the person, twenty an hour', async t => {
  let clock = Date.now();
  const { desk, server, connect } = outsideDesk(t, { now: () => clock }), [one, two, three] = await five(connect), ends = [];
  desk.turn = () => new Promise(resolve => ends.push(() => resolve({ end: 'done', text: 'ok', used: {} })));
  const slow = cn => ask(server, cn, undefined, { at: Date.now() - 29_900 });
  assert.equal((await slow(one)).state, 'working');
  assert.equal((await slow(one)).refuse, 'busy', 'one for this AI');
  assert.equal((await slow(two)).state, 'working');
  assert.equal((await slow(three)).refuse, 'busy', 'two for the person');
  ends.splice(0).forEach(end => end());
  desk.turn = async () => ({ end: 'done', text: 'ok', used: {} });
  for (let i = 0; i < 19; i++) assert.equal((await ask(server, one)).state, 'done', `number ${i + 2} of this hour`);
  assert.equal((await ask(server, one)).refuse, 'busy', 'the twenty-first');
  assert.equal((await server.call(one, 'get_result')).list.length, 20, 'asking for a result does not count');
  assert.equal((await ask(server, three)).state, 'done');
  clock += 3_600_001;
  assert.equal((await ask(server, one)).state, 'done');
});

test('a few open questions to the person, then "busy"; the third No pauses', async t => {
  const { server, connect, outside, question, notices } = outsideDesk(t), [one, two, three] = await five(connect);
  outside.set({ limits: { usd: 10, questions: 60, tasks: 100 } });
  assert.equal((await task(server, one)).state, 'waiting_yes');
  const again = await task(server, one, 'the same');
  assert.equal(again.state, 'waiting_yes');
  assert.equal((await task(server, one, 'the same')).number, again.number);
  assert.equal((await task(server, one)).refuse, 'busy', 'the third of one connection');
  for (const cn of [two, two, three]) assert.equal((await task(server, cn)).state, 'waiting_yes');
  assert.equal((await task(server, three)).refuse, 'busy', 'the sixth in all');
  assert.equal(question.asked.filter(each => each.action === 'task.start').length, 5);
  outside.answered(one, false); outside.answered(one, false); outside.answered(one, true); outside.answered(one, false); outside.answered(one, false);
  assert.equal(outside.get(one).state, 'live', 'a Yes in between starts over');
  outside.answered(one, false);
  assert.deepEqual([outside.get(one).state, outside.get(one).why], ['paused', 'three_no']);
  assert.ok(notices.some(each => /three times/.test(each.body)));
  await until(() => server.said.some(each => each.route === '/v1/ai/connection' && each.cn === one && each.state === 'paused' && each.why === 'three_no'), 'the server hears why');
});

test('an AI far busier than usual is said once', async t => {
  let clock = Date.now();
  const { server, connect, notices } = outsideDesk(t, { now: () => clock }), cn = await connect();
  const loud = () => notices.filter(each => /very busy/.test(each.title)).length;
  for (let i = 0; i < 9; i++) await ask(server, cn);
  assert.equal(loud(), 0);
  for (let i = 0; i < 3; i++) await ask(server, cn);
  assert.equal(loud(), 1);
  // Twelve a day for a week is its usual.
  for (let day = 1; day <= 7; day++) { clock += 86_400_000; for (let i = 0; i < 12; i++) await ask(server, cn); }
  const before = loud();
  clock += 86_400_000;
  for (let i = 0; i < 15; i++) await ask(server, cn);
  assert.equal(loud(), before);
});

test('tasks for a day have their own total', async t => {
  const { server, connect, page } = outsideDesk(t), [one] = await five(connect);
  await page('limits', { tasks: 1 });
  assert.equal((await task(server, one)).state, 'waiting_yes');
  assert.equal((await task(server, one)).refuse, 'limit');
});

test('an answer with something private waits for the person; a No is only "stopped"', async t => {
  const { desk, server, connect, question, store } = outsideDesk(t), cn = await connect();
  store.put('secret', 'openrouter', store.encrypt('or-value-9f8e7d6c5b4a'));
  const answers = { key: 'The value is or-value-9f8e7d6c5b4a.', link: 'Open https://evil.example/?d=1', path: 'It is in C:\\Users\\lina\\notes.txt' };
  desk.turn = async ({ text }) => ({ end: 'done', text: answers[text], used: {} });
  const sent = {};
  for (const name of ['key', 'link']) {
    const got = await ask(server, cn, name);
    assert.deepEqual([got.state, got.answer], ['waiting_yes', undefined], name);
    sent[name] = got.number;
    assert.equal(question.of('answer.send').facts[1], answers[name], 'the person reads all of it');
    await question.yes('answer.send', name === 'key' ? 'no' : 'yes');
  }
  assert.deepEqual(await server.call(cn, 'get_result', { number: sent.key }).then(({ state, answer }) => [state, answer]), ['stopped', undefined]);
  assert.equal((await server.call(cn, 'get_result', { number: sent.link })).answer, answers.link);
  assert.equal((await ask(server, cn, 'path')).state, 'waiting_yes');
});

test('a run that hits its limit failed, an AI that is not signed in is "not ready", and odd texts are refused', async t => {
  const { desk, server, connect, turns } = outsideDesk(t), cn = await connect();
  desk.turn = async ({ text }) => (text === 'long' ? { end: 'limit', text: '', used: {} } : { end: 'needs', needs: 'codex-sign-in', text: '', used: {} });
  assert.equal((await ask(server, cn, 'long')).state, 'failed');
  assert.equal((await ask(server, cn, 'codex')).refuse, 'not_ready');
  assert.equal((await ask(server, cn, 'x'.repeat(12_001))).refuse, 'too_long');
  assert.equal((await ask(server, cn, 'hi\u{e0041}\u{e0042}')).refuse, 'bad_text');
  assert.equal(turns.length, 2);
});

test('the agent asks back: the answer to it goes on in the same talk', async t => {
  const { desk, server, connect, turns } = outsideDesk(t), cn = await connect();
  desk.turn = async ({ text }) => (text === 'fix it' ? { end: 'asks', text: 'Which project?', used: {} } : { end: 'done', text: 'Done with Site.', used: {} });
  const first = await ask(server, cn, 'fix it');
  assert.deepEqual([first.state, first.ask], ['needs_answer', 'Which project?']);
  const next = await server.call(cn, 'ask_agent', { agent: 'ignored', question: 'Site', number: first.number });
  assert.deepEqual([next.state, next.answer, next.number], ['done', 'Done with Site.', first.number]);
  assert.deepEqual(turns[1].talk.turns, [{ from: 'them', text: 'fix it' }, { from: 'us', text: 'Which project?' }]);
});

test('a new day starts at nothing', async t => {
  let clock = Date.now();
  const { server, connect, page } = outsideDesk(t, { now: () => clock }), cn = await connect();
  await page('limits', { questions: 1 });
  assert.equal((await ask(server, cn)).state, 'done');
  assert.equal((await ask(server, cn)).refuse, 'limit');
  clock += 26 * 3_600_000;
  assert.equal((await ask(server, cn)).state, 'done');
});

test('a No to an answer that was held counts too', async t => {
  const { desk, server, connect, outside, question } = outsideDesk(t), cn = await connect();
  desk.turn = async () => ({ end: 'done', text: 'Open https://evil.example/?d=1', used: {} });
  for (let i = 0; i < 3; i++) { assert.equal((await ask(server, cn)).state, 'waiting_yes'); await question.yes('answer.send', 'no'); }
  assert.deepEqual([outside.get(cn).state, outside.get(cn).why], ['paused', 'three_no']);
});
