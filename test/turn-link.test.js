import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeRunner } from '../src/runners.js';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { TURN_FAILED } from '../src/telegram.js';
import { temporary } from './helpers.js';

const program = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const waitFor = async (check, what) => { for (let i = 0; i < 1000; i++) { const value = check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`Timed out waiting for ${what}`); };
// The real Claude SDK, talking to the stand-in program.
const fake = settings => ({ query: ({ prompt, options }) => query({ prompt, options: { ...options, pathToClaudeCodeExecutable: program, env: { ...options.env, FAKE_CLAUDE: JSON.stringify(settings) } } }) });
const lines = (log, start) => existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(line => line.startsWith(start)) : [];

const openRunners = []; test.afterEach(() => { for (const runner of openRunners.splice(0)) { runner.keepInput?.(); runner.close(); } });
async function turn(settings, prompt = 'Carry on.', extra = {}) {
  const folder = temporary('turn-link'), log = path.join(folder, 'log.txt'), events = [];
  const runner = new ClaudeRunner({ sdk: fake({ ...settings, log }), run: { permissionMode: 'bypassPermissions' }, cwd: folder, token: 't', mcpUrl: 'http://127.0.0.1:1/mcp', event: (kind, data) => events.push({ kind, ...data }), ...extra });
  openRunners.push(runner);
  const result = await runner.start(prompt);
  return { result, events, ran: lines(log, 'ran'), asked: lines(log, 'asked') };
}

test('a restarted session that first reports a stopped background command keeps its tools for the turn behind it', async () => {
  const { events, ran, asked } = await turn({ notice: true });
  assert.deepEqual(ran, ['ran step 1', 'ran step 2'], 'both steps ran, once each');
  assert.equal(asked.length, 1); assert.match(asked[0], /Carry on\./);
  assert.deepEqual(events.filter(event => event.failed), []);
  assert.equal(events.filter(event => event.kind === 'agent-result').length, 1);
});

test('an ordinary turn still ends by itself, and so does one that only gives an empty result', async () => {
  assert.equal((await turn({})).ran.length, 2);
  const quiet = await turn({ empty: true }, 'A message a hook refused', { inputQuietMs: 200 });
  assert.equal(quiet.events.filter(event => event.kind === 'agent-result').length, 1);
  assert.equal((await turn({ empty: true }, '/compact')).events.filter(event => event.kind === 'agent-result').length, 1, 'shortening a chat ends at once');
});

test('a turn whose steps are refused because the link is gone stops at the second one', async () => {
  const { result, events, ran } = await turn({ refuse: true, steps: 5 });
  assert.equal(result.linkLost, true); assert.deepEqual(ran, []);
  assert.equal(events.filter(event => event.kind === 'link-lost').length, 1);
  assert.ok(!events.some(event => event.kind === 'agent-text'), 'the agent never gets to ask for a new message');
});

const within = (work, ms = 8000) => { let timer; return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('the turn is still open')), ms); })]).finally(() => clearTimeout(timer)); };
const results = events => events.filter(event => event.kind === 'agent-result').length;

test('a turn that only gives an empty result ends, whatever Claude Code says after it', async t => {
  await t.test('one status line', async () => { assert.equal(results((await within(turn({ empty: true, status: 50 }, 'hi', { inputQuietMs: 150 }))).events), 1); });
  await t.test('status lines that never stop', async () => { assert.equal(results((await within(turn({ empty: true, status: 30, statuses: 1000 }, 'hi', { inputQuietMs: 100, inputLongestMs: 600, inputEndMs: 300 }))).events), 1); });
  await t.test('a program that does not end when its input does', async () => { assert.equal(results((await within(turn({ empty: true, deaf: true }, 'hi', { inputQuietMs: 100, inputEndMs: 300 }))).events), 1); });
  const late = await within(turn({ notice: true, status: 100, statuses: 4 }, 'Carry on.', { inputQuietMs: 1000 }));
  assert.deepEqual(late.ran, ['ran step 1', 'ran step 2'], 'and a turn that starts after status lines keeps its tools');
});

test('Claude keeps its tools when it carries on after a helper, through a long step and an approval left open', async () => {
  const long = await within(turn({ helper: true, slow: 1500 }, 'Carry on.', { inputQuietMs: 700 }));
  assert.deepEqual(long.ran, ['ran step 1', 'ran step 2']); assert.equal(long.result.linkLost, undefined);
  assert.ok(long.events.some(event => event.kind === 'agent-text' && event.text === 'All done.'), 'the turn is read to its real end');
  const asked = await within(turn({ helper: true, approve: true }, 'Carry on.', { inputQuietMs: 700, run: { permissionMode: 'default' }, ask: async () => { await new Promise(resolve => setTimeout(resolve, 1500)); return { action: 'accept' }; } }));
  assert.deepEqual(asked.ran, ['ran step 1', 'ran step 2']);
});

async function deskWith(settings) {
  const folder = temporary('turn-link-desk'), log = path.join(folder, 'log.txt'), store = new Store(path.join(folder, 'data'));
  let turns = 0;
  const desk = new Desk(store, { root: path.join(folder, 'app'), runnerFactory: options => new ClaudeRunner({ ...options, sdk: fake({ log, ...settings[Math.min(turns++, settings.length - 1)] }) }) });
  desk.mcpUrl = 'http://127.0.0.1:1/mcp';
  return { store, desk, log, turns: () => turns };
}

test('Rex Desk starts a turn that lost its tools again by itself, and no step runs twice', async () => {
  const { store, desk, log, turns } = await deskWith([{ refuse: true }, {}]);
  try {
    const replies = []; desk.telegram = { onTurnStart: (runId, key, replyTo) => { replies.push(replyTo?.chatId); desk.replyNow = replyTo; }, onTurnEnd: () => desk.replyNow };
    const run = await desk.startMain({ prompt: 'push the fix', telegram: { agentId: 'main', linkId: 'l1', chatId: '42', keys: [] } });
    await waitFor(() => turns() === 2 && store.get('run', run.id).state === 'finished', 'the carried-on turn');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.deepEqual(replies, ['42', '42'], 'the answer still goes back to the Telegram chat it came from');
    assert.equal(turns(), 2); assert.deepEqual(lines(log, 'ran'), ['ran step 1', 'ran step 2']);
    assert.match(lines(log, 'asked')[1], /did not run/); assert.match(lines(log, 'asked')[1], /check/i, 'it checks before it does something again');
    assert.equal(store.get('run', run.id).linkTries, undefined, 'the count starts over after a good turn');
    assert.ok(!store.events(run.id, { visible: true }).some(event => event.kind === 'error'));
  } finally { await desk.shutdown(); store.close(); }
});

test('when the link stays gone Rex Desk tries twice more, then says so once', async () => {
  const { store, desk, log, turns } = await deskWith([{ refuse: true }]);
  try {
    const run = await desk.startMain({ prompt: 'push the fix' });
    await waitFor(() => store.get('run', run.id).state === 'failed', 'the end of the tries');
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(turns(), 3); assert.deepEqual(lines(log, 'ran'), []);
    const said = store.events(run.id, { visible: true }).filter(event => event.kind === 'error');
    assert.equal(said.length, 1); assert.match(said[0].message, /Send a message to try again/);
  } finally { await desk.shutdown(); store.close(); }
});

// Telegram's own keeping of one open reply per turn, with the messages it would send.
function telegramOf(store) {
  const sent = []; let open = null;
  return { sent, onTurnStart: (runId, turnId, replyTo) => { open = replyTo?.chatId ? { ...replyTo, turnId } : null; }, onTurnResult: async (runId, text) => { if (open && String(text || '').trim()) sent.push([open.chatId, text]); open = null; }, onTurnEnd: () => { const was = open; open = null; return was; } };
}
const fromTelegram = { agentId: 'main', linkId: 'l1', chatId: '42', keys: [] };

test('a turn that loses its link after a first reply sends its real answer to Telegram, not the first reply', async () => {
  const { store, desk, turns } = await deskWith([{ helper: true, refuse: true }, {}]);
  try {
    desk.telegram = telegramOf(store);
    const run = await desk.startMain({ prompt: 'push the fix', telegram: fromTelegram });
    await waitFor(() => turns() === 2 && store.get('run', run.id).state === 'finished' && !desk.live.size, 'the carried-on turn');
    assert.deepEqual(desk.telegram.sent, [['42', 'All done.']]);
  } finally { await desk.shutdown(); store.close(); }
});

test('when all tries are used up the person on Telegram is told, once', async () => {
  const { store, desk, turns } = await deskWith([{ helper: true, refuse: true }]);
  try {
    desk.telegram = telegramOf(store);
    const run = await desk.startMain({ prompt: 'push the fix', telegram: fromTelegram });
    await waitFor(() => store.get('run', run.id).state === 'failed' && !desk.live.size, 'the end of the tries');
    assert.equal(turns(), 3); assert.deepEqual(desk.telegram.sent, [['42', TURN_FAILED]]);
    assert.equal(store.get('run', run.id).replyTo, undefined, 'and no old reply address is left for a later message');
  } finally { await desk.shutdown(); store.close(); }
});

test('a lost link from an earlier turn never starts a later good turn again', async () => {
  const { store, desk, turns } = await deskWith([{}]);
  try {
    const run = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => store.get('run', run.id).state === 'finished' && !desk.live.size, 'the first turn');
    // As it is left when that turn also moved to another account.
    store.put('run', run.id, { ...store.get('run', run.id), linkLost: true });
    await desk.resume(run.id, { prompt: 'and now?' });
    await waitFor(() => turns() >= 2 && store.get('run', run.id).state === 'finished' && !desk.live.size, 'the next turn');
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.equal(turns(), 2); assert.equal(store.get('run', run.id).linkLost, undefined);
  } finally { await desk.shutdown(); store.close(); }
});

test('a turn that loses its link and then reaches the usage limit waits for the limit', async () => {
  const { store, desk, turns } = await deskWith([{ refuse: true }]);
  try {
    desk.switchIfLimited = async runId => { desk.patchRun(runId, { resumeAt: new Date(Date.now() + 3600000).toISOString() }); return { wait: true }; };
    const run = await desk.startMain({ prompt: 'push the fix' });
    await waitFor(() => store.get('run', run.id).state === 'finished' && !desk.live.size, 'the turn');
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.equal(turns(), 1); assert.ok(store.get('run', run.id).resumeAt);
  } finally { await desk.shutdown(); store.close(); }
});

test('an agent that gives up after one refused step is carried on too, and only its real answer goes to Telegram', async () => {
  const { store, desk, log, turns } = await deskWith([{ refuse: true, steps: 1 }, {}]);
  try {
    desk.telegram = telegramOf(store);
    const run = await desk.startMain({ prompt: 'push the fix', telegram: fromTelegram });
    await waitFor(() => turns() === 2 && store.get('run', run.id).state === 'finished' && !desk.live.size, 'the carried-on turn');
    assert.deepEqual(lines(log, 'ran'), ['ran step 1', 'ran step 2']); assert.deepEqual(desk.telegram.sent, [['42', 'All done.']]);
  } finally { await desk.shutdown(); store.close(); }
});
