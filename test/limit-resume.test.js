import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';

// Every account is out: a chat or team task that hits a usage limit waits, says when it tries again, and carries on by itself
// in the same place (team report, room, Telegram), without anyone resending it.
const temporary = label => mkdtempSync(path.join(process.env.REX_TEST_TMP || os.tmpdir(), `rex-desk-${label}-`));
const waitFor = async (check, what = 'it') => { for (let attempt = 0; attempt < 400; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`timed out waiting for ${what}`); };
const LIMITED = 'Claude AI usage limit reached.';
function setup(reply, { store = new Store(temporary('limit')) } = {}) {
  const turns = [];
  const desk = new Desk(store, { root: temporary('limit-root'), memoryDirectory: temporary('limit-memory'), runnerFactory: options => ({ async start(prompt) {
    turns.push({ run: { ...options.run, ...store.get('run', options.run.id) }, prompt });
    options.event('session', { sessionId: crypto.randomUUID() });
    await new Promise(resolve => setTimeout(resolve, 20));
    const text = reply(prompt, options.run, turns.length);
    if (text instanceof Error) throw text;
    options.event('agent-text', { text });
    options.event('agent-result', { result: text });
  }, async interrupt() {}, close() {} }) });
  desk.agents.alternative = async () => null;
  return { store, desk, turns };
}
const settled = (store, desk) => store.list('run').every(run => !desk.live.has(run.id) && !['queued', 'starting', 'running'].includes(run.state));
const waiting = (store, runId) => Boolean(store.get('run', runId)?.resumeAt);
const due = (store, runId) => Date.parse(store.get('run', runId).resumeAt) + 1000;
async function limitedChat(reply = (prompt, run, count) => count === 1 ? LIMITED : 'Done.', input = {}) {
  const made = setup(reply);
  const run = await made.desk.startMain({ prompt: 'Hello', ...input });
  await waitFor(() => waiting(made.store, run.id) && settled(made.store, made.desk), 'the limit wait');
  return { ...made, run };
}
const close = async ({ desk, store }) => { await waitFor(() => settled(store, desk), 'everything to settle').catch(() => {}); await new Promise(resolve => setTimeout(resolve, 100)); desk.closed = true; await desk.shutdown?.(); store.close(); };

test('a team task cut off by a usage limit waits instead of being reported done, then reports its real result', async () => {
  let limited = false;
  const made = setup(prompt => /Task \w+ from Rex Agent/.test(prompt) && !limited ? (limited = true, LIMITED) : /Continue exactly where you left off/.test(prompt) ? 'Built the login page.' : 'Noted.');
  const { store, desk } = made;
  try {
    desk.specialists.create({ name: 'Dev', purpose: 'Builds features' });
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => store.get('run', rex.id).state === 'finished', 'the first turn');
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Build the login page.', title: 'Login page' });
    const task = () => desk.team.tasks()[0];
    await waitFor(() => task().runId && waiting(store, task().runId) && settled(store, desk), 'the worker to hit the limit');
    assert.equal(task().state, 'working', 'not done with the limit notice as its answer');
    assert.ok(store.events(task().runId, { limit: 60 }).some(event => event.kind === 'account-limit' && event.resumeAt), 'the chat says when it tries again');
    await desk.team.check(Date.now() + 60 * 60000);
    assert.equal(task().state, 'working', 'the watch does not stall a task that waits on a limit');
    assert.ok(!task().nudgedAt, 'and does not nudge it');
    await desk.resumeTick(due(store, task().runId));
    await waitFor(() => task().state === 'done', 'the task to finish after the reset');
    assert.equal(task().answer, 'Built the login page.');
  } finally { await close(made); }
});

test('Stop while a chat waits on a usage limit cancels the automatic retry', async () => {
  const made = await limitedChat();
  try {
    await made.desk.stop(made.run.id);
    assert.ok(!made.store.get('run', made.run.id).resumeAt, 'no retry is left');
    await made.desk.resumeTick(Date.now() + 6 * 3600000);
    assert.equal(made.turns.length, 1, 'a stopped chat is not resumed later');
  } finally { await close(made); }
});

test('a Telegram message cut off by a usage limit gets its answer on Telegram after the reset, not a failure', async () => {
  const made = setup((prompt, run, count) => count === 1 ? LIMITED : 'Done.');
  const starts = [], results = [];
  let current = null;
  made.desk.telegram = { onTurnStart(runId, turnKey, replyTo) { starts.push(replyTo); current = replyTo; }, onTurnEnd() { const back = current; current = null; return back ? { ...back, keys: [] } : null; }, async onTurnResult(runId, text) { results.push(text); } };
  try {
    const run = await made.desk.startMain({ prompt: 'Hello', telegram: { agentId: 'main', linkId: 'l1', chatId: '42', keys: [] } });
    await waitFor(() => waiting(made.store, run.id) && settled(made.store, made.desk), 'the limit wait');
    assert.deepEqual(results, [], 'no failure is sent to Telegram while it waits');
    await made.desk.resumeTick(due(made.store, run.id));
    await waitFor(() => results.length === 1, 'the Telegram answer');
    assert.equal(starts.at(-1)?.chatId, '42', 'the resumed turn answers the same Telegram chat');
    assert.equal(results[0], 'Done.');
  } finally { await close(made); }
});

test('a room reply cut off by a usage limit keeps its room, so the resumed answer goes there', async () => {
  const made = setup((prompt, run, count) => count === 2 ? LIMITED : 'Done.');
  try {
    // The first turn runs clean; the room message is the one that hits the limit.
    const { store, desk } = made;
    const run = await desk.startMain({ prompt: 'Hello' });
    await waitFor(() => settled(store, desk), 'the first turn');
    await desk.resume(run.id, { prompt: 'From the room', silent: true, roomTurn: { roomId: 'room-1', messageId: 'm-1' } });
    await waitFor(() => waiting(store, run.id) && settled(store, desk), 'the room turn to wait');
    assert.equal(store.get('run', run.id).roomTurn?.roomId, 'room-1', 'the room target is kept while it waits');
    await desk.resumeTick(due(store, run.id));
    await waitFor(() => made.turns.length === 3 && settled(store, desk), 'the resumed turn');
    assert.equal(made.turns[2].run.roomTurn?.roomId, 'room-1', 'the resumed turn answers in the room');
  } finally { await close(made); }
});

test('a Gemini turn that runs out of quota waits and carries on by itself, with no account switch', async () => {
  const made = setup((prompt, run, count) => count === 1 ? 'RESOURCE_EXHAUSTED: You exceeded your current quota.' : 'Done.');
  made.desk.agents.alternative = async () => { throw new Error('Gemini has no account switch'); };
  try {
    const run = await made.desk.startMain({ prompt: 'Hello', provider: 'gemini' });
    await waitFor(() => waiting(made.store, run.id) && settled(made.store, made.desk), 'the Gemini limit wait');
    await made.desk.resumeTick(due(made.store, run.id));
    await waitFor(() => made.turns.length === 2 && settled(made.store, made.desk), 'the resumed Gemini turn');
  } finally { await close(made); }
});

test('choosing another account retries the waiting chats at once', async () => {
  const made = await limitedChat();
  try {
    made.desk.accountChanged('claude');
    await waitFor(() => made.turns.length === 2 && settled(made.store, made.desk), 'the retry on the new account');
    assert.ok(!made.store.get('run', made.run.id).resumeAt);
  } finally { await close(made); }
});

test('with no reset time known the retry backs off (30 minutes, then an hour) instead of a blind 5 hours, and a clean turn starts over', async () => {
  const made = await limitedChat((prompt, run, count) => count <= 2 ? LIMITED : 'Done.');
  const { store, desk, run } = made;
  try {
    const first = Date.parse(store.get('run', run.id).resumeAt) - Date.now();
    assert.ok(first > 25 * 60000 && first < 35 * 60000, `first retry in about 30 minutes, not ${Math.round(first / 60000)}`);
    await desk.resumeTick(due(store, run.id));
    await waitFor(() => made.turns.length === 2 && waiting(store, run.id) && settled(store, desk), 'the second limit');
    const second = Date.parse(store.get('run', run.id).resumeAt) - Date.now();
    assert.ok(second > 55 * 60000 && second < 65 * 60000, `second retry in about an hour, not ${Math.round(second / 60000)}`);
    await desk.resumeTick(due(store, run.id));
    await waitFor(() => made.turns.length === 3 && settled(store, desk), 'the clean turn');
    assert.ok(!store.get('run', run.id).limitTries, 'the try count starts over');
  } finally { await close(made); }
});

test('a reset time in the notice is used for the retry', async () => {
  const reset = Math.floor((Date.now() + 2 * 3600000) / 1000);
  const made = await limitedChat((prompt, run, count) => count === 1 ? `Claude AI usage limit reached|${reset}` : 'Done.');
  try {
    assert.equal(Date.parse(made.store.get('run', made.run.id).resumeAt), reset * 1000 + 60000, 'a minute after the reset Claude gave');
  } finally { await close(made); }
});

test('any new message, from a room too, takes over from the automatic retry', async () => {
  const made = await limitedChat();
  try {
    await made.desk.resume(made.run.id, { prompt: 'Room message', silent: true });
    await waitFor(() => made.turns.length === 2 && settled(made.store, made.desk), 'the new message turn');
    assert.ok(!made.store.get('run', made.run.id).resumeAt, 'the retry is cancelled');
    await made.desk.resumeTick(Date.now() + 6 * 3600000);
    assert.equal(made.turns.length, 2, 'no extra continue later');
  } finally { await close(made); }
});

test('a background job cut off by a usage limit does not report the limit notice as its result', async () => {
  const made = setup((prompt, run) => run.role === 'helper' && !/Continue exactly/.test(prompt) ? LIMITED : run.role === 'helper' ? 'Found 3 files.' : 'Noted.');
  const { store, desk } = made;
  try {
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => settled(store, desk), 'the first turn');
    desk.startHelper(rex.id, { task: 'Find the files' });
    const helper = () => store.list('run').find(run => run.role === 'helper');
    await waitFor(() => helper() && waiting(store, helper().id) && settled(store, desk), 'the job to wait');
    const reports = () => store.events(rex.id, { limit: 100 }).filter(event => event.kind === 'message' && event.job);
    assert.equal(reports().length, 0, 'no report while it waits');
    await desk.resumeTick(due(store, helper().id));
    await waitFor(() => reports().length === 1, 'the real report');
    assert.match(reports()[0].text, /Found 3 files/);
  } finally { await close(made); }
});

test('a wait survives a restart: a new desk on the same data resumes it', async () => {
  const made = await limitedChat();
  const { store, run } = made;
  made.desk.closed = true;
  const again = setup(() => 'Done.', { store });
  try {
    await again.desk.resumeTick(due(store, run.id));
    await waitFor(() => again.turns.length === 1 && settled(store, again.desk), 'the resumed turn after the restart');
    assert.match(again.turns[0].prompt, /Continue exactly where you left off/);
  } finally { await close(again); }
});
