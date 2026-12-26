import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk, COMPACTED_NOW_LINE } from '../src/coordinator.js';
import { CodexRunner } from '../src/codex.js';

const temporary = label => mkdtempSync(path.join(process.env.REX_TEST_TMP || os.tmpdir(), `rex-desk-${label}-`));
const waitFor = async (check, what) => { for (let i = 0; i < 300; i++) { const value = check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`Timed out waiting for ${what}`); };
const pause = (ms = 250) => new Promise(resolve => setTimeout(resolve, ms));
const SID = '11111111-2222-4333-8444-555555555555';

function harness(label, { provider = 'claude', size = { now: 150000, after: 30000 }, tokens = 120000, config = {}, during } = {}) {
  const store = new Store(temporary(label)), prompts = []; let interrupted = false;
  store.saveConfig({ ...store.publicConfig(), handoffTokens: tokens, ...config });
  const desk = new Desk(store, { root: temporary(`${label}-root`), memoryDirectory: temporary(`${label}-memory`), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('session', { sessionId: SID });
    if (prompt === '/compact') { options.event('compacted', { before: size.now }); size.now = size.after; return; }
    options.event('context', { used: size.now, window: 1000000 });
    if (during) await during(options);
    options.event('agent-text', { text: 'ok' });
  }, async interrupt() { interrupted = true; } }) });
  const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' }), at = new Date().toISOString();
  store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: agent.id, provider, state: 'finished', sessionId: SID, createdAt: at, updatedAt: at, endedAt: at });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: 'chat' });
  const idle = () => waitFor(() => !desk.live.has('chat') && store.get('run', 'chat').state === 'finished' && !store.get('run', 'chat').compactTurn && !(store.get('run', 'chat').queued || []).length, 'the chat to rest');
  const say = async text => { const before = prompts.length; await desk.say('chat', text); await waitFor(() => prompts.length > before, 'the turn to start'); await pause(80); await idle(); await pause(); };
  const cleared = () => store.events('chat', { visible: true }).filter(event => event.kind === 'chat-cleared').length;
  const end = async () => { await desk.shutdown(); store.close(); };
  return { store, desk, agent, prompts, say, idle, cleared, end, size, interrupted: () => interrupted };
}
const compacts = prompts => prompts.filter(prompt => prompt === '/compact').length;

for (const provider of ['claude', 'codex']) {
  test(`${provider}: past the number the chat is compacted in place after the reply: same session, one quiet line, no fresh start, nothing carries on`, async () => {
    const h = harness(`long-${provider}`, { provider });
    try {
      await h.say('build the cart');
      assert.equal(h.prompts.length, 2, 'the reply, then the compact, then nothing');
      assert.equal(h.prompts[1], '/compact');
      assert.equal(h.cleared(), 0, 'never a fresh start on a token count');
      assert.equal(h.store.get('run', 'chat').sessionId, SID, 'the same session');
      const lines = h.store.events('chat', { visible: true }).filter(event => event.kind === 'compacted');
      assert.deepEqual(lines.map(event => event.text), [COMPACTED_NOW_LINE]);
    } finally { await h.end(); }
  });
}

test('the compact waits for the reply to end: a long turn past the whole window is never cut', async () => {
  let steps = 0;
  const h = harness('long-midturn', { during: async options => { for (steps = 0; steps < 8; steps++) { options.event('context', { used: 800000 + 30000 * steps, window: 1000000 }); await pause(10); } assert.equal(h.prompts.length, 1, 'nothing started during the turn'); } });
  try {
    await h.say('a long job');
    assert.equal(h.interrupted(), false); assert.equal(steps, 8); assert.equal(h.cleared(), 0);
  } finally { await h.end(); }
});

test('Gemini has no compact to call: it is left alone, with no fresh start', async () => {
  const h = harness('long-gemini', { provider: 'gemini' });
  try { await h.say('build the cart'); assert.equal(h.prompts.length, 1); assert.equal(h.cleared(), 0); } finally { await h.end(); }
});

for (const [name, tokens, config] of [['the number set to Off', 0, {}], ['the handoff setting turned off', 120000, { autoHandoff: false }]]) {
  test(`Off means never (${name}): no compact after the reply and no fresh start, even for a new task after a done one`, async () => {
    const h = harness('long-off', { tokens, config, size: { now: 900000, after: 30000 } });
    try {
      await h.say('build the cart');
      h.store.put('team-task', 'last', { id: 'last', workerId: h.agent.id, state: 'done' });
      await h.desk.freshForTask({ ...h.agent, runId: 'chat' });
      assert.equal(h.prompts.length, 1); assert.equal(h.cleared(), 0);
    } finally { await h.end(); }
  });
}

test('a compact that cannot get under the number is not repeated after every reply, and works again once the chat was below it', async () => {
  const h = harness('long-nohelp', { size: { now: 150000, after: 140000 } });
  try {
    await h.say('one'); await h.say('two'); await h.say('three');
    assert.equal(compacts(h.prompts), 1, 'one try, no loop');
    h.size.now = 40000; await h.say('four');
    h.size.now = 150000; h.size.after = 30000; await h.say('five');
    assert.equal(compacts(h.prompts), 2);
    assert.equal(h.cleared(), 0);
  } finally { await h.end(); }
});

test('a message sent while the reply is still running goes in after the compact, once', async () => {
  let sent = false;
  const h = harness('long-queued', { during: async () => { if (!sent) { sent = true; await h.desk.say('chat', 'and the checkout too'); } } });
  try {
    await h.say('build the cart');
    await waitFor(() => h.prompts.length === 3, 'the waiting message');
    assert.equal(h.prompts[1], '/compact', 'compact first');
    assert.match(h.prompts[2], /and the checkout too/);
    await h.idle(); await pause();
    assert.equal(h.prompts.length, 3);
  } finally { await h.end(); }
});

test('a new task starts a fresh chat only when the last task is done', async () => {
  const h = harness('long-taskdone');
  try {
    h.store.put('run', 'chat', { ...h.store.get('run', 'chat'), contextUsed: 150000 });
    const give = () => h.desk.freshForTask({ ...h.agent, runId: 'chat' }, 'new-task');
    await give(); assert.equal(h.cleared(), 0, 'nothing known to be done: the chat is kept');
    const task = { id: 'old', local: true, taskNumber: 'L1', title: 'Cart', status: 'in_progress', chatWork: { agentId: h.agent.id, at: new Date().toISOString() } };
    h.store.put('task', 'old', task);
    await give(); assert.equal(h.cleared(), 0, 'the last task is still open');
    h.store.put('task', 'old', { ...task, status: 'done' });
    await give(); assert.equal(h.cleared(), 1);
    await pause(); assert.equal(h.prompts.length, 0, 'the fresh chat starts nothing by itself');
  } finally { await h.end(); }
});

test('the live notes are one rewritten file, and a fresh start reads them and git instead of the old conversation', async () => {
  const h = harness('long-notes', { tokens: 0 });
  try {
    h.store.event('chat', 'human-message', { text: 'OLD CHATTER from the start of the work' }, true);
    h.store.event('chat', 'agent-text', { text: 'OLD REPLY with a long explanation' }, true);
    await pause(1100);
    h.desk.saveWorkNotes('chat', { goal: 'Ship the cart', done: ['Model'], next: 'First next step' });
    const saved = h.desk.saveWorkNotes('chat', { goal: 'Ship the cart', done: ['Model', 'API'], decisions: ['SQLite, because it is already there'], next: 'Write the checkout test in test/cart.test.js', files: ['src/cart.js'] });
    assert.equal(readdirSync(path.dirname(saved.file)).length, 1);
    assert.doesNotMatch(readFileSync(saved.file, 'utf8'), /First next step/, 'rewritten, not appended');
    h.store.put('run', 'chat', { ...h.store.get('run', 'chat'), workNotes: { ...h.store.get('run', 'chat').workNotes, at: new Date(Date.now() + 61000).toISOString() } });
    const { handoff } = await h.desk.freshStart('chat'), text = readFileSync(handoff, 'utf8');
    assert.match(text, /## Next step\nWrite the checkout test in test\/cart\.test\.js/);
    assert.match(text, /SQLite, because it is already there/);
    assert.match(text, /## The person's last message\n\*\*The person\*\*.*OLD CHATTER/, 'only the last thing asked');
    assert.doesNotMatch(text, /OLD REPLY|The conversation so far/);
  } finally { await h.end(); }
});

test('live notes from weeks ago never lead a fresh start: the latest messages come first and the old notes are only pointed at', async () => {
  const h = harness('long-stale', { tokens: 0 });
  try {
    h.desk.saveWorkNotes('chat', { goal: 'OLD GOAL from weeks ago', next: 'OLD NEXT STEP from weeks ago' });
    h.store.put('run', 'chat', { ...h.store.get('run', 'chat'), workNotes: { ...h.store.get('run', 'chat').workNotes, at: new Date(Date.now() - 21 * 86400000).toISOString() } });
    for (let i = 0; i < 30; i++) h.store.event('chat', 'human-message', { text: `filler question ${i} ${'x'.repeat(300)}` }, true);
    h.store.event('chat', 'human-message', { text: 'CURRENT TOPIC: fix the login button' }, true);
    const { handoff } = await h.desk.freshStart('chat'), text = readFileSync(handoff, 'utf8');
    assert.match(text.split('\n## ')[1], /CURRENT TOPIC/, 'the latest messages are the first section');
    assert.doesNotMatch(text, /OLD GOAL|OLD NEXT STEP/, 'old notes are not presented as the current work');
    assert.match(text, /older live notes/i, 'the old notes are only pointed at');
    assert.doesNotMatch(h.desk.notes.text(h.agent.id, 'memory'), /OLD NEXT STEP/, 'memory does not get the old next step');
  } finally { await h.end(); }
});

test('a chat that never kept notes still hands over the recent conversation', async () => {
  const h = harness('long-nonotes', { tokens: 0 });
  try {
    h.store.event('chat', 'agent-text', { text: 'Half way through the cart' }, true);
    const { handoff } = await h.desk.freshStart('chat');
    assert.ok(existsSync(handoff)); assert.match(readFileSync(handoff, 'utf8'), /The conversation so far[\s\S]*Half way through the cart/);
  } finally { await h.end(); }
});

test('Codex: /compact on a reopened thread calls thread/compact/start, not a turn, and reports the compaction', async () => {
  const calls = [], events = []; let notify;
  const runner = new CodexRunner({ run: { sessionId: SID, permissionMode: 'plan' }, agentEnv: {}, cwd: process.cwd(), event: (kind, data) => events.push([kind, data]),
    clientFactory: ({ onNotification }) => { notify = onNotification; return { async open() {}, close() {}, async request(method, params) {
      calls.push([method, params]);
      if (method === 'account/read') return { account: { type: 'chatgpt' } };
      if (method === 'thread/resume') return { thread: { id: SID } };
      if (method === 'thread/compact/start') setTimeout(() => { notify('turn/started', { threadId: SID, turn: { id: 't1' } }); notify('item/completed', { threadId: SID, item: { id: 'c', type: 'contextCompaction' } }); notify('turn/completed', { threadId: SID, turn: { id: 't1', status: 'completed' } }); }, 10);
      return {};
    } }; } });
  assert.equal((await runner.start('/compact')).status, 'completed');
  assert.deepEqual(calls.map(call => call[0]), ['account/read', 'config/read', 'thread/resume', 'thread/compact/start']);
  assert.ok(events.some(([kind]) => kind === 'compacted'));
});
