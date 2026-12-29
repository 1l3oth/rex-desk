import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';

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

test('with no reset time known it tries once soon (2 minutes), then backs off to 30 minutes, and a clean turn starts over', async () => {
  const made = await limitedChat((prompt, run, count) => count <= 2 ? LIMITED : 'Done.');
  const { store, desk, run } = made;
  try {
    const first = Date.parse(store.get('run', run.id).resumeAt) - Date.now();
    assert.ok(first > 90000 && first <= 2 * 60000 + 1000, `first retry in about 2 minutes, not ${Math.round(first / 1000)}s`);
    await desk.resumeTick(due(store, run.id));
    await waitFor(() => made.turns.length === 2 && waiting(store, run.id) && settled(store, desk), 'the second limit');
    const second = Date.parse(store.get('run', run.id).resumeAt) - Date.now();
    assert.ok(second > 25 * 60000 && second < 35 * 60000, `second retry in about 30 minutes, not ${Math.round(second / 60000)}`);
    await desk.resumeTick(due(store, run.id));
    await waitFor(() => made.turns.length === 3 && settled(store, desk), 'the clean turn');
    assert.ok(!store.get('run', run.id).limitTries, 'the try count starts over');
  } finally { await close(made); }
});

test('a team task that keeps hitting the limit waits however often it is tried, and is done when the limit is over', async () => {
  let over = false;
  const made = setup(prompt => /Task \w+ from Rex Agent|Continue exactly where you left off/.test(prompt) ? over ? 'Built the login page.' : LIMITED : 'Noted.');
  const { store, desk } = made;
  try {
    desk.specialists.create({ name: 'Dev', purpose: 'Builds features' });
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => store.get('run', rex.id).state === 'finished', 'the first turn');
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Build the login page.', title: 'Login page' });
    const task = () => desk.team.tasks()[0];
    await waitFor(() => task().runId && waiting(store, task().runId) && settled(store, desk), 'the first limit');
    const worker = task().runId, turns = () => made.turns.filter(turn => turn.run.id === worker).length;
    for (let wait = 1; wait <= 7; wait++) {
      await desk.resumeTick(due(store, worker));
      await waitFor(() => turns() === wait + 1 && waiting(store, worker) && settled(store, desk), `limit ${wait + 1}`);
      assert.equal(task().state, 'working', `still open after wait ${wait}`);
    }
    over = true; await desk.resumeTick(due(store, worker));
    await waitFor(() => task().state === 'done', 'the task after the limit');
    assert.equal(task().answer, 'Built the login page.');
  } finally { await close(made); }
});

test('nothing automatic starts a chat that waits for its limit: tasks, reports and wake-ups stay and are read once it is over', async () => {
  const made = await tidiedChat(async () => {}), { store, desk, chat } = made, dev = made.dev.id;
  try {
    store.put('run', chat, { ...made.run(), resumeAt: new Date(Date.now() + 3600000).toISOString(), resumeSetAt: new Date().toISOString() });
    await desk.team.delegate(made.rex.id, { agent: 'Dev', task: 'Do WORD-TASK', title: 'Shop' });
    store.put('team-report', 'r1', { id: 'r1', managerId: dev, roomId: '', taskId: 'x', at: new Date().toISOString(), prompt: 'WORD-REPORT' });
    assert.equal(desk.wake(chat, 'WORD-WAKE'), 'queued');
    for (let look = 1; look <= 4; look++) await desk.team.check(Date.now() + look * 5 * 60000);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.deepEqual(made.read(), [], 'no try while it waits'); assert.equal(desk.team.tasks()[0].state, 'queued');
    await desk.resumeTick(due(store, chat));
    await waitFor(() => made.order().length >= 3 && settled(store, desk), `all three, read: ${made.read()}`);
    assert.deepEqual(made.order().sort(), ['WORD-REPORT', 'WORD-TASK', 'WORD-WAKE'], 'each once');
  } finally { await close(made); }
});

test('a due retry is sent once, even when the timer fires twice', async () => {
  const made = await limitedChat();
  try {
    const at = due(made.store, made.run.id);
    await Promise.all([made.desk.resumeTick(at), made.desk.resumeTick(at)]);
    await waitFor(() => made.turns.length === 2 && settled(made.store, made.desk), 'the retry');
    await made.desk.resumeTick(at + 6 * 3600000);
    assert.equal(made.turns.length, 2, 'one retry, not two');
    assert.equal(made.store.events(made.run.id, { limit: 100 }).filter(event => event.kind === 'limit-resumed').length, 1);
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

// An agent with a chat that is tidied. What the first tidying does is up to the test; every later one works.
const SID = '11111111-2222-4333-8444-555555555555', OLD_LINE = "Error during compaction: You've hit your 5-hour limit";
async function tidiedChat(tidy) {
  const store = new Store(temporary('tidy')), turns = []; let tidied = 0;
  const desk = new Desk(store, { root: temporary('tidy-root'), memoryDirectory: temporary('tidy-memory'), runnerFactory: options => ({ async start(prompt) {
    turns.push(prompt); options.event('session', { sessionId: SID }); await new Promise(resolve => setTimeout(resolve, 20));
    if (prompt === '/compact') { if (++tidied === 1) return tidy(options); options.event('compacted', { before: 150000 }); return; }
    options.event('agent-text', { text: 'Read.' }); options.event('agent-result', { result: 'Read.' });
  }, async interrupt() {}, close() {} }) });
  desk.agents.alternative = async () => null;
  const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds features' }), rex = await desk.startMain({ prompt: 'hi' });
  await desk.specialistTurn(dev.id, { prompt: 'hello', quiet: true });
  await waitFor(() => settled(store, desk), 'both chats');
  const chat = store.get('specialist', dev.id).runId, from = turns.length;
  const start = () => { store.put('run', chat, { ...store.get('run', chat), compactTurn: 'idle' }); return desk.resume(chat, { prompt: '/compact', silent: true }); };
  const read = () => turns.slice(from), order = () => read().flatMap(prompt => prompt.match(/WORD-\w+/g) || []);
  return { store, desk, turns, rex, dev, chat, start, read, order, run: () => store.get('run', chat), limits: () => store.events(chat, { limit: 200 }).filter(event => event.kind === 'account-limit').length };
}
const cutOff = async options => { options.event('agent-text', { text: LIMITED }); };

test('a tidying cut off by the usage limit throws no message away: they are read in the order written', async () => {
  let go; const gate = new Promise(resolve => { go = resolve; }), made = await tidiedChat(async options => { await gate; await cutOff(options); });
  try {
    await made.start(); await waitFor(() => made.read().length === 1, 'the tidying');
    await made.desk.say(made.chat, 'WORD-ONE'); go();
    await waitFor(() => waiting(made.store, made.chat) && settled(made.store, made.desk), 'the limit wait');
    await made.desk.say(made.chat, 'WORD-TWO');
    await waitFor(() => made.order().length >= 2 && settled(made.store, made.desk), `both messages, read: ${made.read()}`);
    assert.deepEqual(made.order(), ['WORD-ONE', 'WORD-TWO'], 'each once'); assert.ok(!made.run().compactTurn, 'the tidying is over');
  } finally { await close(made); }
});

test('a task of another agent is read after a tidying that the usage limit cut off', async () => {
  const made = await tidiedChat(cutOff);
  try {
    await made.start(); await waitFor(() => waiting(made.store, made.chat) && settled(made.store, made.desk), 'the limit wait');
    await made.desk.team.delegate(made.rex.id, { agent: 'Dev', task: 'Do WORD-TASK', title: 'Shop' });
    assert.deepEqual(made.order(), [], 'it waits for the limit too');
    await made.desk.resumeTick(due(made.store, made.chat));
    await waitFor(() => made.desk.team.tasks()[0].state === 'done', `the task, read: ${made.read()}`);
    assert.deepEqual(made.order(), ['WORD-TASK']);
  } finally { await close(made); }
});

test('a tidying that the usage limit cut off is done after the reset, and the agent is not told to go on with work it did not have', async () => {
  const made = await tidiedChat(cutOff);
  try {
    await made.start(); await waitFor(() => waiting(made.store, made.chat) && settled(made.store, made.desk), 'the limit wait');
    await made.desk.resumeTick(due(made.store, made.chat)); await waitFor(() => made.read().length === 2 && settled(made.store, made.desk), 'the second try');
    assert.deepEqual(made.read(), ['/compact', '/compact']); assert.ok(!made.run().compactTurn);
  } finally { await close(made); }
});

for (const [how, left, picked] of [['left by an older version', {}, {}], ['and another AI is picked', {}, { provider: 'codex' }], ['and the sign-in had ended', { signInWait: { text: '/compact', account: '' }, resumeAt: '9999-01-01T00:00:00.000Z' }, {}]])
  test(`a chat that still carries the mark of a tidying reads its next message (${how})`, async () => {
    const made = await tidiedChat(cutOff);
    try {
      made.store.put('run', made.chat, { ...made.run(), compactTurn: 'limit', ...left });
      await made.desk.say(made.chat, 'WORD-NEXT', picked);
      await waitFor(() => made.read().length && settled(made.store, made.desk), 'the turn');
      assert.equal(made.order().filter(word => word === 'WORD-NEXT').length, 1, String(made.read()));
      assert.ok(!made.read()[0].startsWith('/compact'), 'Claude Code would take the message for a part of the command'); assert.ok(!made.run().compactTurn);
    } finally { await close(made); }
  });

for (const how of ['said', 'thrown']) test(`old limit lines that come once more after a tidying that worked are no new limit (${how})`, async () => {
  let go; const gate = new Promise(resolve => { go = resolve; });
  const made = await tidiedChat(async options => { options.event('compacted', { before: 150000 }); for (let n = 0; n < 4; n += 1) options.event('agent-text', { text: OLD_LINE }); options.event('agent-result', { result: OLD_LINE }); await gate; if (how === 'thrown') throw new Error(OLD_LINE); });
  try {
    await made.start(); await waitFor(() => made.read().length === 1, 'the tidying'); await made.desk.say(made.chat, 'WORD-ONE'); go();
    await waitFor(() => made.order().length && settled(made.store, made.desk), `the message, read: ${made.read()}`);
    assert.equal(made.limits(), 0, 'no limit is told'); assert.ok(!waiting(made.store, made.chat)); assert.equal(made.run().state, 'finished'); assert.deepEqual(made.order(), ['WORD-ONE']);
    assert.ok(!made.store.events(made.chat, { visible: true }).some(event => event.kind === 'error'), 'and no error');
  } finally { await close(made); }
});

test('a message kept at a usage limit is read before the one written after it', async () => {
  let go; const gate = new Promise(resolve => { go = resolve; }), made = await tidiedChat(cutOff), { store, desk, chat } = made, factory = desk.runnerFactory; let hit = false;
  desk.runnerFactory = options => { const runner = factory(options), start = runner.start; return { ...runner, async start(prompt) { if (hit || !/WORD-WORK/.test(prompt)) return start(prompt); hit = true; made.turns.push(prompt); await gate; await cutOff(options); } }; };
  try {
    await desk.say(chat, 'WORD-WORK'); await waitFor(() => hit, 'the work'); await desk.say(chat, 'WORD-ONE delete it'); go();
    await waitFor(() => waiting(store, chat) && settled(store, desk), 'the limit wait');
    await desk.say(chat, 'WORD-TWO no, leave it'); await waitFor(() => made.order().length > 2 && settled(store, desk), `both, read: ${made.read()}`);
    assert.deepEqual(made.order(), ['WORD-WORK', 'WORD-ONE', 'WORD-TWO']);
  } finally { await close(made); }
});

for (const kept of [false, true]) test(`a tidying that meets the limit while another Codex account is free leaves the new session its handoff (${kept ? 'a message was kept' : 'nothing was kept'})`, async () => {
  let go; const gate = new Promise(resolve => { go = resolve; }), made = await tidiedChat(async options => { await gate; options.event('agent-text', { text: "You've hit your 5-hour limit" }); }), { store, desk, chat } = made;
  try {
    store.put('specialist', made.dev.id, { ...store.get('specialist', made.dev.id), provider: 'codex' }); store.put('run', chat, { ...made.run(), provider: 'codex' });
    desk.agents.alternative = async () => ({ profile: temporary('second-account'), label: 'two', account: 'two' });
    await made.start(); await waitFor(() => made.read().length, 'the tidying'); if (kept) await desk.say(chat, 'WORD-ONE'); go();
    if (!kept) { await waitFor(() => made.run().handoffFile && settled(store, desk), 'the move'); assert.deepEqual(made.read(), ['/compact'], 'an empty session is not tidied'); await desk.say(chat, 'WORD-ONE'); }
    await waitFor(() => made.order().length && settled(store, desk), `the message, read: ${made.read()}`);
    assert.equal(made.read().length, 2, String(made.read())); assert.match(made.read()[1], /First read the handoff[\s\S]*WORD-ONE/); assert.ok(!made.run().compactTurn); assert.ok(!made.run().handoffFile);
  } finally { await close(made); }
});

test('what another AI had to read is given to it once, never again to a later session', async () => {
  const made = await tidiedChat(cutOff), { desk, store, chat } = made, turn = async (text, picked) => { const from = made.read().length; await desk.say(chat, text, picked); await waitFor(() => made.read().length > from && settled(store, desk), text); return made.read().at(-1); };
  try {
    assert.match(await turn('WORD-PUBLISH the page now', { provider: 'codex' }), /What was not read yet[^\n]*\nWORD-PUBLISH/);
    await desk.freshStart(chat); assert.doesNotMatch(await turn('WORD-NEXT'), /What was not read yet/);
    const back = await turn('WORD-BACK', { provider: 'claude' }); assert.equal(back.split('What was not read yet').length, 2); assert.match(back, /What was not read yet[^\n]*\nWORD-BACK/);
  } finally { await close(made); }
});

test('a short word to another AI is read also when the chat has it already', async () => {
  const made = await tidiedChat(cutOff), { desk, store, chat } = made;
  try { await desk.say(chat, 'hello', { provider: 'codex' }); await waitFor(() => made.read().length && settled(store, desk), 'the turn'); assert.match(made.read()[0], /What was not read yet[^\n]*\nhello$/); } finally { await close(made); }
});

// The first turn of another AI ends before it has a session. first: how it ends.
async function firstTurn(first, { from = 'claude', to = 'codex', other = false, onMade = null, text = 'WORD-PUBLISH the page now' } = {}) {
  const made = await tidiedChat(cutOff), { desk, store, chat } = made, factory = desk.runnerFactory, quiet = () => waitFor(() => settled(store, desk) && !desk.starting?.size, 'quiet'); let hit = false; onMade?.(made);
  if (from !== 'claude') { await desk.say(chat, 'hello there', { provider: from }); await waitFor(() => made.read().length === 1, 'the first change'); await quiet(); }
  const before = made.read().length;
  if (other) desk.agents.alternative = async () => ({ profile: temporary('second-account'), label: 'two', account: 'two' });
  desk.runnerFactory = options => { const runner = factory(options); return hit ? runner : { ...runner, async start(prompt) { hit = true; made.turns.push(prompt); await first(options); } }; };
  await desk.say(chat, text, { provider: to }); await waitFor(() => made.read().length > before, 'the first turn'); await quiet();
  const after = () => made.read().slice(before + 1), words = prompt => prompt.replace(/^\s*- .*$/gm, '').match(/WORD-\w+/g) || []; // not the notebook's "- Asked: ..."
  return { ...made, quiet, after, words, next: async () => { await waitFor(() => after().length, 'the next turn'); await quiet(); } };
}
const dies = async () => { throw new Error('The agent process ended without finishing its reply.'); }, limited = async () => { throw new Error("You've hit your 5-hour limit"); };
const notBegun = async () => { throw Object.assign(new Error('could not start'), { unread: true }); };
const tick = async made => { made.store.put('run', made.chat, { ...made.run(), resumeAt: new Date(Date.now() - 1000).toISOString(), resumeSetAt: new Date().toISOString() }); await made.desk.resumeTick(); };
const ANSWER = made => made.desk.say(made.chat, 'WORD-GO and?');
for (const [name, first, options, then, order] of [
  ['its program dies, the next message', dies, {}, ANSWER, ['WORD-PUBLISH', 'WORD-GO']],
  ['its program dies, Resume', dies, {}, made => made.desk.resume(made.chat, {}), ['WORD-PUBLISH']],
  ['a usage limit, nobody writes', limited, {}, tick, ['WORD-PUBLISH']],
  ['a usage limit, the next message', limited, {}, ANSWER, ['WORD-PUBLISH', 'WORD-GO']],
  ['a usage limit, another Claude account is free', limited, { from: 'codex', to: 'claude', other: true }, null, ['WORD-PUBLISH']],
  ['it did not begin, the next message', notBegun, {}, ANSWER, ['WORD-PUBLISH', 'WORD-GO']],
  ['it did not begin, Resume', notBegun, {}, made => made.desk.resume(made.chat, {}), ['WORD-PUBLISH']],
  ['a usage limit, another Codex account is free', limited, { other: true }, null, ['WORD-PUBLISH']],
]) test(`another AI whose first turn ends early still gets the message, once: ${name}`, async () => {
  const made = await firstTurn(first, options);
  try {
    if (then) await then(made); await made.next();
    assert.deepEqual(made.after().flatMap(made.words), order, `read: ${made.after()}`); assert.equal(made.run().notRead, undefined); assert.deepEqual(made.run().queued || [], []);
    await made.desk.say(made.chat, 'WORD-LATER'); await waitFor(() => made.after().some(prompt => /WORD-LATER/.test(prompt)), 'the later message'); await made.quiet();
    await made.desk.freshStart(made.chat); await made.desk.say(made.chat, 'WORD-NEXT'); await waitFor(() => made.after().some(prompt => /WORD-NEXT/.test(prompt)), 'the fresh session'); await made.quiet();
    assert.deepEqual(made.after().flatMap(made.words), [...order, 'WORD-LATER', 'WORD-NEXT'], 'and never again later');
  } finally { await close(made); }
});

test('the message for another AI stays through a second early end, a fresh start and a restart of Rex Desk', async () => {
  const made = await firstTurn(dies); let again = null;
  try {
    const { desk, store, chat } = made, factory = desk.runnerFactory; let fail = true;
    desk.runnerFactory = options => { const runner = factory(options); return { ...runner, async start(prompt) { if (!fail) return runner.start(prompt); fail = false; made.turns.push(prompt); await dies(); } }; };
    await desk.say(chat, 'WORD-GO and?'); await made.next(); assert.deepEqual(made.words(made.after()[0]), ['WORD-PUBLISH', 'WORD-GO']);
    await desk.freshStart(chat);
    desk.closed = true; await desk.shutdown?.();
    again = new Desk(store, { root: temporary('tidy-root'), memoryDirectory: temporary('tidy-memory'), runnerFactory: factory }); again.agents.alternative = async () => null;
    const from = made.turns.length; await again.say(chat, 'WORD-LAST'); await waitFor(() => made.turns.length > from && settled(store, again), 'the turn after the restart');
    assert.deepEqual(made.words(made.turns.at(-1)), ['WORD-PUBLISH', 'WORD-GO', 'WORD-LAST'], made.turns.at(-1)); assert.equal(made.run().notRead, undefined);
  } finally { await close({ desk: again || made.desk, store: made.store }); }
});

test('work of another agent that failed before the session is not kept: its sender gives it again', async () => {
  let made0 = null;
  const made = await firstTurn(async options => { made0.store.put('run', options.run.id, { ...made0.store.get('run', options.run.id), teamTurn: 'task-1' }); await dies(); }, { onMade: value => { made0 = value; } });
  try { made.store.put('run', made.chat, { ...made.run(), teamTurn: undefined }); await ANSWER(made); await made.next(); assert.deepEqual(made.after().flatMap(made.words), ['WORD-GO']); } finally { await close(made); }
});

test('a message the person stopped does not come back with the next one', async () => {
  for (const waiting of [false, true]) {
    let made0 = null;
    const made = await firstTurn(waiting ? limited : async options => { await made0.desk.stop(options.run.id); throw new Error('Run stopped.'); }, { onMade: value => { made0 = value; } });
    try {
      if (waiting) { assert.ok(made.run().resumeAt, 'it waits for the limit'); await made.desk.stop(made.chat); }
      assert.equal(made.run().notRead, undefined);
      await made.desk.say(made.chat, 'WORD-HELLO how is the weather'); await made.next(); assert.deepEqual(made.after().flatMap(made.words), ['WORD-HELLO'], waiting ? 'stopped while it waited' : 'stopped before the session');
    } finally { await close(made); }
  }
});

test('canceled work of another agent does not take an unread message of the person with it', async () => {
  const made = await firstTurn(dies), { desk, store, chat } = made, factory = desk.runnerFactory; let hit = false;
  try {
    desk.runnerFactory = options => { const runner = factory(options); return hit ? runner : { ...runner, async start(prompt) { hit = true; made.turns.push(prompt); store.put('run', chat, { ...made.run(), teamTurn: 'task-1' }); await desk.stop(chat, { keep: true }); throw new Error('Run stopped.'); } }; };
    await desk.say(chat, 'WORD-WORK'); await made.next(); store.put('run', chat, { ...made.run(), teamTurn: undefined });
    await ANSWER(made); await waitFor(() => made.after().length === 2, 'the next message'); await made.quiet(); assert.deepEqual(made.words(made.after()[1]), ['WORD-PUBLISH', 'WORD-GO']);
  } finally { await close(made); }
});

// said: what the person writes while the first turns fail, and then once more. read: what the AI has before it at the end.
for (const [name, said, read] of [
  ['the mind changed twice', ['delete it', 'no, leave it', 'delete it'], 'delete it\nno, leave it\ndelete it'],
  ['an answer that is one line of the message before', ['Which one do you like?\nblue\ngreen', 'blue'], 'Which one do you like?\nblue\ngreen\nblue'],
  ['an answer that is the last line of the message before', ['Which one do you like?\ngreen\nblue', 'blue'], 'Which one do you like?\ngreen\nblue\nblue'],
]) test(`words said before are read again when they are new: ${name}`, async () => {
  const made = await tidiedChat(cutOff), { desk, store, chat } = made, factory = desk.runnerFactory; let fails = said.length - 1;
  try {
    desk.runnerFactory = options => { const runner = factory(options); return { ...runner, async start(prompt) { if (fails-- <= 0) return runner.start(prompt); made.turns.push(prompt); await dies(); } }; };
    for (const [at, text] of said.entries()) { await desk.say(chat, text, at ? {} : { provider: 'codex' }); await waitFor(() => made.read().length === at + 1 && settled(store, desk), `turn ${at + 1}`); }
    assert.equal(made.read().at(-1).split(/What was not read yet[^\n]*\n/)[1], read);
  } finally { await close(made); }
});

test('a message joined behind a line of Rex Desk is read, without that line', async () => {
  const made = await firstTurn(limited), { desk } = made, factory = desk.runnerFactory; let fail = true;
  try {
    desk.runnerFactory = options => { const runner = factory(options); return { ...runner, async start(prompt) { if (!fail) return runner.start(prompt); made.turns.push(prompt); await notBegun(); } }; };
    await tick(made); await made.next(); assert.match(String(made.run().queued), /^You were cut off by a usage limit/); fail = false;
    const from = made.after().length; await ANSWER(made); await waitFor(() => made.after().length > from, 'the next message'); await made.quiet();
    assert.equal(made.after().at(-1).split(/What was not read yet[^\n]*\n/)[1], 'WORD-PUBLISH the page now\nWORD-GO and?'); assert.equal(made.run().notRead, undefined); assert.deepEqual(made.run().queued || [], []);
  } finally { await close(made); }
});

for (const [name, first] of [['dies', dies], ['does not begin', notBegun]]) test(`words of the person beside a message of another agent stay when that first turn ${name}`, async () => {
  const made = await firstTurn(first, { text: 'WORD-PERSON\nWORD-AGENT result', onMade: ({ desk, run }) => desk.expectDelivery('d1', { agentId: run().specialistId, text: 'WORD-AGENT result' }) });
  try {
    assert.equal(made.store.get('delivery', 'd1').state, 'lost', 'its sender hears of it and gives it again');
    await ANSWER(made); await made.next(); assert.deepEqual(made.after().flatMap(made.words), ['WORD-PERSON', 'WORD-GO']);
    assert.equal(made.run().notRead, undefined); assert.deepEqual(made.run().queued || [], []);
  } finally { await close(made); }
});
