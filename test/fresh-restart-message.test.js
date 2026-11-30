import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { TelegramBridge } from '../src/telegram.js';

// An automatic fresh start (a new task given to a heavy chat) ran without marking the chat as starting. A message
// sent meanwhile was set as the old session's next prompt and the fresh start then wiped it, or the old session took it and was
// stopped: it showed in the chat, but the new session never got it. Every message sent during the restart must reach the new
// session exactly once, in order, with its room or Telegram reply target.
const temporary = label => mkdtempSync(path.join(process.env.REX_TEST_TMP || os.tmpdir(), `rex-desk-${label}-`));
const waitFor = async (check, what) => { for (let i = 0; i < 500; i++) { const value = check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`Timed out waiting for ${what}`); };
const OLD = 'old-session';

// context: what each turn reports as its context size.
function setup({ context = () => 1000 } = {}) {
  const store = new Store(temporary('fresh-msg')), turns = [];
  const desk = new Desk(store, { root: temporary('fresh-msg-root'), memoryDirectory: temporary('fresh-msg-memory'), runnerFactory: options => ({ async start(prompt) {
    const turn = { runId: options.run.id, prompt, session: options.run.sessionId || '', roomTurn: options.run.roomTurn || null, replyTo: store.get('tgturn', options.run.id) || null };
    turns.push(turn);
    options.event('session', { sessionId: `new-${turns.length}` });
    options.event('context', { used: context(turn, turns.length) });
    await new Promise(resolve => setTimeout(resolve, 30));
    options.event('agent-text', { text: 'ok' });
  }, async interrupt() {} }) });
  // The fresh start is held half-way (while it gathers the handoff facts) so messages land inside it; the rest is the real code.
  let release = () => {}, entered = 0, gate = Promise.resolve();
  const facts = desk.handoffFacts.bind(desk);
  desk.handoffFacts = async (...args) => { entered++; await gate; return facts(...args); };
  const hold = () => { gate = new Promise(resolve => { release = resolve; }); };
  return { store, desk, turns, hold, release: () => release(), entered: () => entered };
}
const settled = (store, desk) => store.list('run').every(run => !desk.live.has(run.id) && run.state !== 'queued' && !(run.queued || []).length);
const heavyChat = (store, agent, { idleMinutes = 0 } = {}) => {
  const at = new Date(Date.now() - idleMinutes * 60000).toISOString();
  store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', sessionId: OLD, contextUsed: 130000, createdAt: at, updatedAt: at, endedAt: at });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: 'chat' });
  // The last task is done, so a new one may start in a fresh chat (L125).
  store.put('team-task', 'last', { id: 'last', workerId: agent.id, state: 'done' });
};
// Turns of the new session that carried this text (a turn of the old session does not count: it was stopped or never existed).
const fresh = (turns, text, runId = 'chat') => turns.filter(turn => turn.runId === runId && turn.session !== OLD && turn.prompt.includes(text));
const inOrder = (turns, texts, runId = 'chat') => {
  const all = turns.filter(turn => turn.runId === runId && turn.session !== OLD).map(turn => turn.prompt).join('\n');
  return texts.every((text, index) => index === 0 || all.indexOf(texts[index - 1]) < all.indexOf(text));
};
const shownOnce = (store, texts, runId = 'chat') => texts.every(text => store.events(runId, { visible: true }).filter(event => event.kind === 'human-message' && event.text === text).length === 1);

for (const count of [1, 3]) {
  test(`${count} message(s) sent while a new task restarts the chat reach the new session once, in order`, async () => {
    const { store, desk, turns, hold, release, entered } = setup();
    try {
      const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' }); heavyChat(store, agent);
      const task = await desk.localTasks.create({ title: 'Fix the cart', project: '' });
      hold(); const given = desk.assignTask({ specialistId: agent.id, taskId: task.id });
      await waitFor(() => entered() === 1, 'the fresh start to begin');
      const texts = Array.from({ length: count }, (_, index) => `Note ${index + 1} during the restart.`);
      for (const text of texts) await desk.say('chat', text);
      release(); await given;
      await waitFor(() => settled(store, desk), 'all turns to end');
      assert.equal(store.events('chat', { visible: true }).filter(event => event.kind === 'chat-cleared').length, 1, 'one fresh start');
      for (const text of texts) assert.equal(fresh(turns, text).length, 1, `"${text}" reached the new session once`);
      assert.ok(inOrder(turns, texts), 'in the order sent');
      assert.ok(shownOnce(store, texts), 'each shows once in the chat');
      assert.equal(fresh(turns, 'Fix the cart').length, 1, 'the task itself reached the new session');
      assert.equal(turns.filter(turn => turn.session === OLD).length, 0, 'the old session took nothing');
    } finally { await desk.shutdown(); store.close(); }
  });
}

test('a message sent while an idle heavy chat restarts for a new task waits for it: still one fresh start', async () => {
  const { store, desk, turns, hold, release, entered } = setup();
  try {
    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' }); heavyChat(store, agent, { idleMinutes: 60 });
    const task = await desk.localTasks.create({ title: 'Fix the cart', project: '' });
    hold(); const given = desk.assignTask({ specialistId: agent.id, taskId: task.id });
    await waitFor(() => entered() === 1, 'the fresh start to begin');
    await desk.resume('chat', { prompt: 'Note while idle.' });
    release(); await given;
    await waitFor(() => settled(store, desk), 'all turns to end');
    assert.equal(entered(), 1, 'one handoff written');
    assert.equal(readdirSync(path.join(store.directory, 'handoffs')).length, 1, 'one handoff file');
    assert.equal(fresh(turns, 'Note while idle.').length, 1, 'the message reached the new session once');
  } finally { await desk.shutdown(); store.close(); }
});

test('a fresh start for a new task that fails keeps the message sent meanwhile', async () => {
  const { store, desk, turns, hold, release, entered } = setup();
  try {
    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' }); heavyChat(store, agent);
    const held = desk.handoffFacts;
    desk.handoffFacts = async (...args) => { await held(...args); throw new Error('disk full'); };
    const task = await desk.localTasks.create({ title: 'Fix the cart', project: '' });
    hold(); const given = desk.assignTask({ specialistId: agent.id, taskId: task.id });
    await waitFor(() => entered() === 1, 'the fresh start to begin');
    await desk.say('chat', 'Note during a failing restart.');
    release(); await given;
    await waitFor(() => settled(store, desk), 'all turns to end');
    assert.equal(turns.filter(turn => turn.prompt.includes('Note during a failing restart.')).length, 1, 'the message reached the agent once');
  } finally { await desk.shutdown(); store.close(); }
});

test('a fresh start for a new task that is stopped keeps the message sent meanwhile', async () => {
  const { store, desk, turns, hold, release, entered } = setup();
  try {
    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' }); heavyChat(store, agent);
    const task = await desk.localTasks.create({ title: 'Fix the cart', project: '' });
    hold(); const given = desk.assignTask({ specialistId: agent.id, taskId: task.id });
    await waitFor(() => entered() === 1, 'the fresh start to begin');
    await desk.say('chat', 'Note before the stop.');
    await desk.stop('chat').catch(() => {});
    release(); await given;
    await waitFor(() => !store.list('run').some(run => desk.live.has(run.id)), 'the turns to end');
    await new Promise(resolve => setTimeout(resolve, 200));
    // Stopped: the message is kept, never dropped; if it has not gone in yet, the next send takes it along.
    if (!turns.some(turn => turn.prompt.includes('Note before the stop.'))) {
      assert.ok((store.get('run', 'chat').queued || []).includes('Note before the stop.'), 'kept for the next turn');
      await desk.say('chat', 'Next message.');
      await waitFor(() => settled(store, desk) && turns.some(turn => turn.prompt.includes('Note before the stop.')), 'the next turns');
    }
    assert.equal(turns.filter(turn => turn.prompt.includes('Note before the stop.')).length, 1, 'the message reached the agent once');
  } finally { await desk.shutdown(); store.close(); }
});

test('a Telegram message during a restart for a new task reaches the new session once, still answering that Telegram chat', async () => {
  const { store, desk, turns, hold, release, entered } = setup();
  try {
    desk.telegram = new TelegramBridge(desk, {});
    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' }); heavyChat(store, agent);
    const task = await desk.localTasks.create({ title: 'Fix the cart', project: '' });
    hold(); const given = desk.assignTask({ specialistId: agent.id, taskId: task.id });
    await waitFor(() => entered() === 1, 'the fresh start to begin');
    await desk.telegram.routeToAgent(agent.id, 'Telegram note during the restart.', { link: { id: 'link-1' }, values: { chatId: 42, chatName: 'Rex' } });
    release(); await given;
    await waitFor(() => settled(store, desk), 'all turns to end');
    const got = fresh(turns, 'Telegram note during the restart.');
    assert.equal(got.length, 1, 'the Telegram message reached the new session once');
    assert.equal(got[0].replyTo?.chatId, '42', 'its reply goes back to that Telegram chat');
    assert.equal(fresh(turns, 'Fix the cart')[0].replyTo?.chatId, undefined, 'the task turn does not answer in Telegram');
  } finally { await desk.shutdown(); store.close(); }
});
