import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { TelegramBridge } from '../src/telegram.js';

const temporary = label => mkdtempSync(path.join(process.env.REX_TEST_TMP || os.tmpdir(), `rex-desk-${label}-`));
const waitFor = async (check, what) => { for (let i = 0; i < 300; i++) { const value = check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`Timed out waiting for ${what}`); };

test('a chat whose context is nearly full writes its own handoff, starts fresh and carries on by itself', async () => {
  const store = new Store(temporary('handoff')), prompts = []; store.saveConfig({ ...store.publicConfig(), handoffTokens: 200000 });
  // Each turn: the agent reports how full its context is and says something. The fresh session (turn 3 on) is nearly empty.
  const desk = new Desk(store, { root: temporary('handoff-root'), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt);
    const turn = prompts.length;
    options.event('context', { used: turn === 1 ? 205000 : turn === 2 ? 210000 : 20000, window: 1000000 });
    options.event('agent-text', { text: turn === 2 ? 'HANDOFF: fixing the login page; next step is the test.' : `reply ${turn}` });
  }, async interrupt() {} }) });
  try {
    const run = await desk.startWebTask('fix the login page');
    await waitFor(() => store.events(run.id, { visible: true }).some(event => event.kind === 'chat-cleared'), 'the automatic fresh start');
    const after = store.get('run', run.id);
    assert.match(prompts[1], /context is nearly full/);
    assert.ok(after.contextUsed < 100000, 'the fresh session starts with a nearly empty context');
    assert.equal(after.autoHandoff, undefined);
    const folder = path.join(store.directory, 'handoffs'), handoff = readFileSync(path.join(folder, readdirSync(folder)[0]), 'utf8');
    assert.match(handoff, /automatically, because the conversation reached 205k tokens \(the limit is 200k\)/);
    assert.match(handoff, /HANDOFF: fixing the login page/);
    assert.ok(store.events(run.id, { visible: true }).find(event => event.kind === 'chat-cleared').auto);

    // Without anyone saying "continue", the fresh session reads the handoff first and carries on.
    await waitFor(() => prompts.length === 3, 'the fresh session carrying on');
    assert.match(prompts[2], /First read the handoff/);
    assert.match(prompts[2], /Carry on with the work from the handoff/);
    await waitFor(() => store.get('run', run.id).state === 'finished', 'the carried-on turn');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(prompts.length, 3, 'it carries on once, it does not loop');

    // The person's next message goes to the same fresh session.
    await desk.say(run.id, 'carry on');
    await waitFor(() => prompts.length === 4, 'the next turn');
    assert.match(prompts[3], /carry on/);
  } finally { await desk.shutdown(); store.close(); }
});

test('a fresh session that fills up again at once carries on at most three times, not for ever', async () => {
  const store = new Store(temporary('handoff-loop')), prompts = [];
  const desk = new Desk(store, { root: temporary('handoff-loop-root'), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('context', { used: 190000 });
  }, async interrupt() {} }) });
  try {
    const run = await desk.startWebTask('fix the login page');
    await waitFor(() => store.events(run.id, { visible: true }).filter(event => event.kind === 'chat-cleared').length === 4, 'four fresh starts');
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(prompts.filter(prompt => /Carry on with the work from the handoff/.test(prompt)).length, 3);
  } finally { await desk.shutdown(); store.close(); }
});

test('with autoContinue off, the fresh session waits for the next message', async () => {
  const store = new Store(temporary('handoff-wait')), prompts = [];
  const desk = new Desk(store, { root: temporary('handoff-wait-root'), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('context', { used: prompts.length === 1 ? 180000 : 185000 });
  }, async interrupt() {} }) });
  try {
    store.saveConfig({ ...store.publicConfig(), autoContinue: false });
    const run = await desk.startWebTask('fix the login page');
    await waitFor(() => store.events(run.id, { visible: true }).some(event => event.kind === 'chat-cleared'), 'the automatic fresh start');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(prompts.length, 2);
  } finally { await desk.shutdown(); store.close(); }
});

test('automatic handoff stays off below the threshold and when turned off', async () => {
  const store = new Store(temporary('handoff-off')); let turns = 0;
  const desk = new Desk(store, { root: temporary('handoff-off-root'), runnerFactory: options => ({ async start() { turns++; options.event('context', { used: 190000 }); }, async interrupt() {} }) });
  try {
    store.saveConfig({ ...store.publicConfig(), autoHandoff: false });
    const run = await desk.startWebTask('look at this');
    await waitFor(() => store.get('run', run.id).state === 'finished', 'the turn');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(turns, 1);
    assert.ok(!store.events(run.id, { visible: true }).some(event => event.kind === 'chat-cleared'));
  } finally { await desk.shutdown(); store.close(); }
});

test('on a 1M window the fresh start comes at 200k tokens, not at 85% of the window (L58)', async () => {
  const store = new Store(temporary('handoff-tokens')), prompts = [];
  const desk = new Desk(store, { root: temporary('handoff-tokens-root'), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('context', { used: prompts.length === 1 ? 210000 : prompts.length === 2 ? 215000 : 15000, window: 1000000 });
    options.event('agent-text', { text: prompts.length === 2 ? 'HANDOFF: next step is the test.' : 'ok' });
  }, async interrupt() {} }) });
  try {
    assert.equal(store.config().handoffTokens, 120000, '120k by default'); store.saveConfig({ ...store.publicConfig(), handoffTokens: 200000 });
    const run = await desk.startWebTask('fix the login page');
    await waitFor(() => store.events(run.id, { visible: true }).some(event => event.kind === 'chat-cleared'), 'the fresh start at 210k of 1M');
    assert.match(prompts[1], /context is nearly full/);
    const folder = path.join(store.directory, 'handoffs'), handoff = readFileSync(path.join(folder, readdirSync(folder)[0]), 'utf8');
    assert.match(handoff, /reached 210k tokens \(the limit is 200k\)/);
  } finally { await desk.shutdown(); store.close(); }
});

test('the token limit is a setting: 300k waits longer, and Off never hands off even at a high share (L58/hotfix)', async () => {
  const store = new Store(temporary('handoff-setting')); let turns = 0, used = 250000;
  const desk = new Desk(store, { root: temporary('handoff-setting-root'), runnerFactory: options => ({ async start() { turns++; options.event('context', { used, window: 1000000 }); }, async interrupt() {} }) });
  try {
    store.saveConfig({ ...store.publicConfig(), handoffTokens: 300000 });
    assert.equal(store.config().handoffTokens, 300000);
    const run = await desk.startWebTask('look at this');
    await waitFor(() => store.get('run', run.id).state === 'finished', 'the turn');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(turns, 1, 'no handoff below 300k');
    // Off, with the context filling most of the window: still no handoff. The dropdown is the only control.
    store.saveConfig({ ...store.publicConfig(), handoffTokens: '0' });
    assert.equal(store.config().handoffTokens, 0);
    used = 880000; await desk.say(run.id, 'again');
    await waitFor(() => store.get('run', run.id).state === 'finished' && turns === 2, 'the second turn');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(!store.events(run.id, { visible: true }).some(event => event.kind === 'chat-cleared'), 'Off never hands off, whatever the share');
  } finally { await desk.shutdown(); store.close(); }
});

test('a long turn far past the setting runs to its end and hands off only after the turn, never cut mid-turn (hotfix)', async () => {
  const store = new Store(temporary('handoff-mid')), prompts = []; store.saveConfig({ ...store.publicConfig(), handoffTokens: 300000 }); let cut = false, steps = 0;
  const desk = new Desk(store, { root: temporary('handoff-mid-root'), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt);
    if (prompts.length > 1) { options.event('context', { used: prompts.length === 2 ? 320000 : 12000, window: 1000000 }); options.event('agent-text', { text: prompts.length === 2 ? 'HANDOFF: half way.' : 'ok' }); return; }
    // A working turn well past the 300k setting but far below the 1M window: it is never cut mid-turn.
    for (let step = 1; step <= 8; step++) { steps = step; options.event('context', { used: 400000 + 10000 * step, window: 1000000 }); await new Promise(resolve => setTimeout(resolve, 10)); }
    options.event('agent-text', { text: 'done the long job' });
  }, async interrupt() { cut = true; } }) });
  try {
    const run = await desk.startWebTask('a long job');
    await waitFor(() => store.events(run.id, { visible: true }).some(event => event.kind === 'chat-cleared'), 'the fresh start after the turn ends');
    assert.ok(!cut, 'the turn was never interrupted mid-way');
    assert.equal(steps, 8, 'every step ran');
    assert.ok(!store.events(run.id, { visible: true }).some(event => event.kind === 'phase' && /almost the full window/.test(event.text)), 'no mid-turn overflow cut below the window');
    assert.match(prompts[1], /context is nearly full/);
    const folder = path.join(store.directory, 'handoffs'), handoff = readFileSync(path.join(folder, readdirSync(folder)[0]), 'utf8');
    assert.match(handoff, /reached 480k tokens \(the limit is 300k\)/);
    assert.equal(store.get('run', run.id).handoffMidTurn, undefined);
  } finally { await desk.shutdown(); store.close(); }
});

test('a late context report from the old session after a fresh start is ignored, and no second handoff fires (L60)', async () => {
  const store = new Store(temporary('handoff-stale')), prompts = [], reporters = [];
  const desk = new Desk(store, { root: temporary('handoff-stale-root'), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); reporters.push(options.event);
    options.event('context', { used: prompts.length === 1 ? 210000 : prompts.length === 2 ? 215000 : 40000, window: 1000000 });
    options.event('agent-text', { text: prompts.length === 2 ? `HANDOFF:\n${'a long line of notes\n'.repeat(2000)}` : 'ok' });
  }, async interrupt() {} }) });
  try {
    const run = await desk.startWebTask('fix the login page');
    await waitFor(() => prompts.length === 3 && store.get('run', run.id).state === 'finished', 'the fresh session carrying on');
    assert.equal(store.get('run', run.id).contextUsed, 40000, 'the ring shows the fresh session');
    // The old session's runner reports its size once more, after the reset (the cut turn, a late result).
    reporters[1]('context', { used: 447000, window: 1000000 });
    reporters[0]('context', { used: 447000, window: 1000000 });
    assert.equal(store.get('run', run.id).contextUsed, 40000, 'a stale report does not change the ring');
    await desk.say(run.id, 'next');
    await waitFor(() => prompts.length === 4 && store.get('run', run.id).state === 'finished', 'the next turn');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(store.events(run.id, { visible: true }).filter(event => event.kind === 'chat-cleared').length, 1, 'no second handoff');
    // The agent's own note is kept whole, never cut mid-sentence; only the conversation part is kept short.
    const folder = path.join(store.directory, 'handoffs'), handoff = readFileSync(path.join(folder, readdirSync(folder)[0]), 'utf8');
    assert.ok(handoff.includes('a long line of notes\n'.repeat(2000).trim()), 'the whole note');
    assert.doesNotMatch(handoff, /cut to keep the handoff short/);
    assert.equal(store.get('run', run.id).handoffMidTurn, undefined);
  } finally { await desk.shutdown(); store.close(); }
});

test('a working reply makes no hidden memory turn; the next real message carries the reminder in one line (L61)', async () => {
  const store = new Store(temporary('memory-fold')), prompts = [];
  const desk = new Desk(store, { root: temporary('memory-fold-root'), memoryDirectory: temporary('memory-fold-mem'), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt);
    options.event('session', { sessionId: '11111111-2222-4333-8444-555555555555' });
    options.event('context', { used: 30000 });
    if (prompts.length === 1) options.event('agent-tool', { id: 't1', tool: 'Bash', input: { command: 'git commit -m "fix"' } });
    options.event('agent-text', { text: 'done' });
  }, async interrupt() {} }) });
  try {
    const agent = desk.specialists.create({ name: 'Desky', purpose: 'Looks after the shop.' }), at = new Date().toISOString();
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', createdAt: at, updatedAt: at });
    await desk.say('chat', 'fix the checkout');
    await waitFor(() => prompts.length === 1 && store.get('run', 'chat').state === 'finished', 'the working turn');
    await new Promise(resolve => setTimeout(resolve, 2000));
    assert.equal(prompts.length, 1, 'no hidden memory-check turn after the reply');
    await desk.say('chat', 'thanks');
    await waitFor(() => prompts.length === 2, 'the next real turn');
    assert.match(prompts[1], /\(Memory: if your last work/);
    assert.doesNotMatch(prompts[1], /Quiet memory check/);
  } finally { await desk.shutdown(); store.close(); }
});

test('the window-overflow cut waits while a helper still runs, and comes once it is done (L117)', async () => {
  const store = new Store(temporary('handoff-helpers')), prompts = []; let cutAt = 0, step = 0;
  const desk = new Desk(store, { root: temporary('handoff-helpers-root'), runnerFactory: options => {
    let stopped = false;
    return { async start(prompt) {
      prompts.push(prompt);
      if (prompts.length > 1) { options.event('context', { used: prompts.length === 2 ? 700000 : 12000, window: 1000000 }); options.event('agent-text', { text: prompts.length === 2 ? 'HANDOFF: half way.' : 'ok' }); return; }
      options.event('helpers', { running: [{ id: 't1', type: 'local_agent', description: 'research' }] });
      // The window is near full the whole time (above the 92% overflow line, below the 95% all-but-full line), so the only
      // thing holding the cut is the running helper.
      for (step = 1; step <= 50 && !stopped; step++) {
        options.event('context', { used: 920000 + 2000 * step, window: 1000000 });
        if (step === 6) options.event('helpers', { running: [] });
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    }, async interrupt() { cutAt = step; stopped = true; } };
  } });
  try {
    const run = await desk.startWebTask('a long job with a helper');
    await waitFor(() => store.events(run.id, { visible: true }).some(event => event.kind === 'chat-cleared'), 'the fresh start');
    assert.equal(cutAt, 6, 'not while the helper ran, but right when it was done, with the window near full');
  } finally { await desk.shutdown(); store.close(); }
});

test('if the context is all but full, the cut goes ahead and the handoff lists the running helper (L117)', async () => {
  const store = new Store(temporary('handoff-forced')), prompts = []; let cutAt = 0, step = 0;
  const desk = new Desk(store, { root: temporary('handoff-forced-root'), runnerFactory: options => {
    let stopped = false;
    return { async start(prompt) {
      prompts.push(prompt);
      if (prompts.length > 1) { options.event('context', { used: prompts.length === 2 ? 960000 : 12000, window: 1000000 }); options.event('agent-text', { text: 'ok' }); return; }
      options.event('helpers', { running: [{ id: 't1', type: 'local_agent', description: 'audit the docs', outputFile: 'D:\\work\\audit.jsonl' }] });
      for (step = 1; step <= 20 && !stopped; step++) { options.event('context', { used: 100000 * step, window: 1000000 }); await new Promise(resolve => setTimeout(resolve, 10)); }
    }, async interrupt() { cutAt = step; stopped = true; } };
  } });
  try {
    const run = await desk.startWebTask('a long job');
    await waitFor(() => store.events(run.id, { visible: true }).some(event => event.kind === 'chat-cleared'), 'the fresh start');
    assert.equal(cutAt, 10, 'at 95% of the window');
    const folder = path.join(store.directory, 'handoffs'), handoff = readFileSync(path.join(folder, readdirSync(folder)[0]), 'utf8');
    assert.match(handoff, /sub-agent: audit the docs \(its output so far: D:\\work\\audit\.jsonl\)/);
  } finally { await desk.shutdown(); store.close(); }
});

test('every chat, the manager chat included, hands off at the person\'s own setting with no hidden cap, and Off stays off', () => {
  const store = new Store(temporary('handoff-limit')), desk = new Desk(store, { root: temporary('handoff-limit-root') });
  // The default and a chosen number apply to the manager/main chat exactly, with no secret 80k cap.
  assert.equal(desk.handoffLimit({ role: 'coordinator', main: true }), 120000);
  assert.equal(desk.handoffLimit({ role: 'specialist' }), 120000);
  store.saveConfig({ ...store.publicConfig(), handoffTokens: 300000 });
  assert.equal(desk.handoffLimit({ role: 'coordinator', main: true }), 300000, 'the manager chat uses the full setting, not a cap');
  assert.equal(desk.handoffLimit({ role: 'specialist' }), 300000);
  store.saveConfig({ ...store.publicConfig(), handoffTokens: 0 });
  assert.equal(desk.handoffLimit({ role: 'coordinator', main: true }), 0, 'Off is 0 for every chat');
});

test('with the setting at 300k, a main chat at 101k does not hand off; it hands off only once past 300k, after the turn ends', async () => {
  const store = new Store(temporary('handoff-main')), prompts = []; store.saveConfig({ ...store.publicConfig(), handoffTokens: 300000 });
  let used = 101000;
  const desk = new Desk(store, { root: temporary('handoff-main-root'), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('context', { used, window: 1000000 }); options.event('agent-text', { text: prompts.length === 2 ? 'HANDOFF: next step.' : 'ok' });
  }, async interrupt() {} }) });
  try {
    const at = new Date().toISOString();
    store.put('run', 'main', { id: 'main', role: 'coordinator', main: true, provider: 'claude', state: 'finished', sessionId: 's1', createdAt: at, updatedAt: at, endedAt: at });
    await desk.resume('main', { prompt: 'do a thing', silent: true });
    await waitFor(() => !desk.live.has('main') && store.get('run', 'main').state === 'finished', 'the 101k turn');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.ok(!store.events('main', { visible: true }).some(event => event.kind === 'chat-cleared'), 'a main chat at 101k does not hand off when the setting is 300k');
    // Now past 300k: the handoff comes between turns.
    used = 320000;
    await desk.resume('main', { prompt: 'another thing', silent: true });
    await waitFor(() => store.events('main', { visible: true }).some(event => event.kind === 'chat-cleared'), 'the fresh start past 300k');
  } finally { await desk.shutdown(); store.close(); }
});

test('a heavy chat that sat idle past the prompt cache starts fresh from its handoff, a recent one carries on', async () => {
  const store = new Store(temporary('handoff-idle')), prompts = [];
  const desk = new Desk(store, { root: temporary('handoff-idle-root'), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('context', { used: 60000 }); options.event('agent-text', { text: 'ok' });
  }, async interrupt() {} }) });
  try {
    const run = await desk.startWebTask('fix the login page');
    await waitFor(() => store.get('run', run.id)?.state === 'finished', 'the first turn');
    store.put('run', run.id, { ...store.get('run', run.id), sessionId: 'abc', contextUsed: 130000, endedAt: new Date().toISOString() });
    desk.live.delete(run.id);
    await desk.resume(run.id, { prompt: 'again', silent: true });
    await waitFor(() => store.get('run', run.id)?.state === 'finished', 'the quick turn');
    assert.ok(!store.events(run.id, { visible: true }).some(event => event.kind === 'chat-cleared'), 'a recent chat is reopened as it is');
    store.put('run', run.id, { ...store.get('run', run.id), sessionId: 'abc', contextUsed: 130000, endedAt: new Date(Date.now() - 20 * 60000).toISOString() });
    await desk.resume(run.id, { prompt: 'after a long break', silent: true });
    await waitFor(() => store.events(run.id, { visible: true }).some(event => event.kind === 'chat-cleared'), 'an idle heavy chat starts fresh');
    await waitFor(() => store.get('run', run.id).handoffFile, 'and reads its handoff');
  } finally { await desk.shutdown(); store.close(); }
});

// The idle limit follows the cache the chat really writes: the 1-hour cache stays warm for 50 minutes, the 5-minute one for 6.
// Logs on Rex's PC showed only 1-hour cache writes, and reopening after 6 to 55 minutes still came mostly from the cache.
const idleHarness = label => {
  const store = new Store(temporary(label)), turns = [];
  const desk = new Desk(store, { root: temporary(`${label}-root`), memoryDirectory: temporary(`${label}-memory`), runnerFactory: options => ({ async start(prompt) {
    turns.push({ runId: options.run.id, prompt, session: options.run.sessionId || '', roomTurn: options.run.roomTurn || null, replyTo: store.get('tgturn', options.run.id) || null });
    options.event('session', { sessionId: `new-${turns.length}` }); options.event('context', { used: 5000 });
    await new Promise(resolve => setTimeout(resolve, 20)); options.event('agent-text', { text: 'ok' });
  }, async interrupt() {} }) });
  let release = () => {}, entered = 0, gate = Promise.resolve();
  const facts = desk.handoffFacts.bind(desk);
  desk.handoffFacts = async (...args) => { entered++; await gate; return facts(...args); };
  const hold = () => { gate = new Promise(resolve => { release = resolve; }); };
  const settled = () => store.list('run').every(run => !desk.live.has(run.id) && run.state !== 'queued' && !(run.queued || []).length && !desk.starting?.has(run.id));
  const idleChat = (runId, minutes, cacheTtl, extra = {}) => { const at = new Date(Date.now() - minutes * 60000).toISOString(); store.put('run', runId, { ...store.get('run', runId), provider: 'claude', state: 'finished', sessionId: 'old-session', contextUsed: 130000, lastTokens: cacheTtl ? { cacheTtl, cacheWrite: 100, at } : undefined, cacheTtlSeen: undefined, updatedAt: at, endedAt: at, ...extra }); };
  return { store, desk, turns, hold, release: () => release(), entered: () => entered, settled, idleChat };
};
// What a turn was asked: the message part at the end of its prompt (a fresh chat's prompt also quotes the chat so far).
const asked = prompt => prompt.split(/answer this:\n|The person's new message:\n/).at(-1);
const freshTurns = (turns, text, runId) => turns.filter(turn => turn.runId === runId && turn.session !== 'old-session' && asked(turn.prompt).includes(text));

test('the idle limit follows the cache: a 1-hour cache chat reopens after 20 minutes, a 5-minute one starts fresh', async () => {
  const { store, desk, turns, settled, idleChat } = idleHarness('handoff-ttl');
  try {
    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' });
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: agent.id, createdAt: new Date().toISOString() });
    const cleared = () => store.events('chat', { visible: true }).filter(event => event.kind === 'chat-cleared').length;
    idleChat('chat', 20, 3600); await desk.resume('chat', { prompt: 'Back after 20 minutes.' }); await waitFor(() => settled() && turns.length === 1, 'the 20 minute turn');
    assert.equal(cleared(), 0, 'a 1-hour cache chat idle 20 minutes is reopened, its cache is still warm');
    assert.equal(turns.at(-1).session, 'old-session', 'in its old session');
    idleChat('chat', 55, 3600); await desk.resume('chat', { prompt: 'Back after 55 minutes.' }); await waitFor(() => settled() && cleared() === 1 && turns.length === 2, 'the 55 minute fresh start');
    assert.equal(freshTurns(turns, 'Back after 55 minutes.', 'chat').length, 1, 'past 50 minutes it starts fresh and gets the message once');
    idleChat('chat', 20, 300); await desk.resume('chat', { prompt: 'Back on the short cache.' }); await waitFor(() => settled() && cleared() === 2 && turns.length === 3, 'the 5-minute cache fresh start');
    assert.equal(freshTurns(turns, 'Back on the short cache.', 'chat').length, 1, 'a 5-minute cache chat idle 20 minutes starts fresh');
    idleChat('chat', 20, 0); await desk.resume('chat', { prompt: 'No cache seen yet.' }); await waitFor(() => settled() && cleared() === 3 && turns.length === 4, 'the unknown cache fresh start');
  } finally { await desk.shutdown(); store.close(); }
});

test('the cache a chat writes is kept: a turn that only read the cache does not turn a 1-hour chat into a 5-minute one', async () => {
  const store = new Store(temporary('handoff-ttl-seen')), tokens = [{ cacheTtl: 3600, cacheWrite: 5000, cacheRead: 0 }, { cacheTtl: 300, cacheWrite: 0, cacheRead: 9000 }, { cacheTtl: 300, cacheWrite: 400, cacheRead: 9000 }];
  let turn = 0;
  const desk = new Desk(store, { root: temporary('handoff-ttl-seen-root'), runnerFactory: options => ({ async start() { options.event('agent-result', { result: 'ok', subtype: 'success', tokens: tokens[turn++], steps: 1 }); }, async interrupt() {} }) });
  try {
    const run = await desk.startWebTask('fix the login page');
    const seen = [];
    for (let index = 0; index < 3; index++) {
      if (index) await desk.resume(run.id, { prompt: `turn ${index}`, silent: true });
      await waitFor(() => !desk.live.has(run.id) && store.get('run', run.id).state === 'finished' && turn === index + 1, `turn ${index}`);
      seen.push(store.get('run', run.id).cacheTtlSeen);
    }
    assert.deepEqual(seen, [3600, 3600, 300], 'a 1-hour write sets it, a read-only turn keeps it, a 5-minute write changes it');
  } finally { await desk.shutdown(); store.close(); }
});

test('a message to an idle heavy chat shows and is saved at once, the chat stays on screen, and a second message waits in order', async () => {
  const { store, desk, turns, hold, release, entered, settled, idleChat } = idleHarness('handoff-idle-first');
  try {
    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' });
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: agent.id, createdAt: new Date().toISOString() });
    store.event('chat', 'human-message', { text: 'An older message.' }, true);
    idleChat('chat', 70, 3600); hold();
    const started = Date.now(); await desk.resume('chat', { prompt: 'Back after lunch.' });
    assert.ok(Date.now() - started < 1000, 'the send returns before the handoff is written');
    await waitFor(() => entered() === 1, 'the fresh start to begin');
    const shown = store.events('chat', { visible: true }).filter(event => event.kind === 'human-message').map(event => event.text);
    assert.deepEqual(shown, ['An older message.', 'Back after lunch.'], 'the message shows at once, while the handoff is still being written');
    assert.deepEqual(store.get('run', 'chat').freshBatch, ['Back after lunch.'], 'and is saved on the chat, ready for a retry');
    await desk.resume('chat', { prompt: 'One more thing.' });
    release(); await waitFor(() => settled() && turns.some(turn => turn.prompt.includes('One more thing.')), 'both messages to be answered');
    const cleared = store.events('chat', { visible: true }).filter(event => event.kind === 'chat-cleared');
    assert.equal(cleared.length, 1, 'one fresh start'); assert.equal(cleared[0].keep, true, 'it keeps the earlier messages in view');
    assert.doesNotMatch(cleared[0].text, /nearly full/);
    assert.equal(freshTurns(turns, 'Back after lunch.', 'chat').length, 1, 'the first message reached the new session once');
    assert.equal(freshTurns(turns, 'One more thing.', 'chat').length, 1, 'the second too');
    const all = turns.filter(turn => turn.session !== 'old-session').map(turn => asked(turn.prompt)).join('\n');
    assert.ok(all.indexOf('Back after lunch.') < all.indexOf('One more thing.'), 'in the order sent');
    assert.equal(turns.filter(turn => turn.session === 'old-session').length, 0, 'the old session took nothing');
    assert.equal(store.events('chat', { visible: true }).filter(event => event.kind === 'human-message' && event.text === 'One more thing.').length, 1, 'each shows once');
  } finally { await desk.shutdown(); store.close(); }
});

test('a Telegram message to an idle heavy chat reaches the fresh session once and still answers that Telegram chat', async () => {
  const { store, desk, turns, settled, idleChat } = idleHarness('handoff-idle-telegram');
  try {
    desk.telegram = new TelegramBridge(desk, {});
    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' });
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: agent.id, createdAt: new Date().toISOString() });
    store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: 'chat' });
    idleChat('chat', 70, 3600);
    await desk.telegram.routeToAgent(agent.id, 'Telegram after a break.', { link: { id: 'link-1' }, values: { chatId: 42, chatName: 'Rex' } });
    await waitFor(() => settled() && turns.length, 'the Telegram turn');
    assert.equal(store.events('chat', { visible: true }).filter(event => event.kind === 'chat-cleared').length, 1, 'one fresh start');
    const got = freshTurns(turns, 'Telegram after a break.', 'chat');
    assert.equal(got.length, 1, 'the Telegram message reached the new session once');
    assert.equal(got[0].replyTo?.chatId, '42', 'its reply goes back to that Telegram chat');
  } finally { await desk.shutdown(); store.close(); }
});

test('room messages to an idle heavy room chat reach its fresh session once, in order, still answering in that room', async () => {
  const { store, desk, turns, hold, release, entered, settled, idleChat } = idleHarness('handoff-idle-room');
  try {
    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' });
    const room = desk.rooms.create('Shop', [agent.id]);
    await desk.rooms.post(room.id, { text: 'hello', to: ['Builder'] });
    await waitFor(() => settled() && turns.length === 1, 'the first room turn');
    const runId = store.list('run').find(run => run.roomAgent === agent.id && run.roomOf === room.id).id;
    idleChat(runId, 70, 3600); hold();
    const first = await desk.rooms.post(room.id, { text: 'room after a break', to: ['Builder'] });
    await waitFor(() => entered() === 1, 'the room chat\'s fresh start');
    const second = await desk.rooms.post(room.id, { text: 'room second note', to: ['Builder'] });
    release(); await waitFor(() => settled() && turns.some(turn => turn.prompt.includes('room second note')), 'both room turns');
    assert.equal(store.events(runId, { visible: true }).filter(event => event.kind === 'chat-cleared').length, 1, 'one fresh start');
    const one = freshTurns(turns, 'room after a break', runId), two = freshTurns(turns, 'room second note', runId);
    assert.equal(one.length, 1, 'the first room message reached the fresh session once'); assert.equal(two.length, 1, 'the second too');
    assert.equal(one[0].roomTurn?.roomId, room.id, 'the first reply goes to that room');
    assert.equal(two[0].roomTurn?.roomId, room.id, 'the second reply goes to that room');
    assert.ok([first?.id, second?.id].includes(two[0].roomTurn?.messageId), 'answering a message sent after the break');
  } finally { await desk.shutdown(); store.close(); }
});

test('a long worker brief survives a resume unchanged; only the manager chat is capped', async () => {
  const store = new Store(temporary('handoff-brief')), prompts = [];
  const desk = new Desk(store, { root: temporary('handoff-brief-root'), runnerFactory: options => ({ async start(prompt) { prompts.push(prompt); options.event('agent-text', { text: 'ok' }); }, async interrupt() {} }) });
  try {
    const brief = `Start of the brief. ${'Step detail. '.repeat(400)}THE MIDDLE RULE. ${'More detail. '.repeat(400)}End of the brief.`;
    const at = new Date().toISOString();
    for (const role of ['worker', 'web', 'helper']) {
      store.put('run', role, { id: role, role, provider: 'claude', state: 'finished', sessionId: 's1', instructions: brief, createdAt: at, updatedAt: at, endedAt: at });
      await desk.resume(role, { prompt: 'Carry on.' });
      const saved = store.get('run', role).instructions;
      assert.ok(saved.startsWith(brief), `${role}: the whole brief is kept`); assert.match(saved, /THE MIDDLE RULE/);
    }
    store.put('run', 'manager', { id: 'manager', role: 'coordinator', main: true, provider: 'claude', state: 'finished', sessionId: 's2', instructions: brief, prompt: 'hi', createdAt: at, updatedAt: at, endedAt: at });
    await desk.resume('manager', { prompt: 'Carry on.' });
    assert.ok(store.get('run', 'manager').instructions.length <= 6000, 'the manager chat stays capped');
  } finally { await desk.shutdown(); store.close(); }
});

test('the fresh-start setting is read back exactly as saved: a number stays after a reload, Off stays off (hotfix)', () => {
  const store = new Store(temporary('handoff-old-default'));
  try {
    store.put('config', 'main', { ...store.get('config', 'main'), handoffTokens: 200000 });
    assert.equal(store.config().handoffTokens, 200000, 'a saved 200000 stays 200000, never reset to a default');
    store.saveConfig({ ...store.publicConfig() });
    assert.equal(store.config().handoffTokens, 200000, 'saving the settings keeps it');
    store.saveConfig({ ...store.publicConfig(), handoffTokens: 300000 }); assert.equal(store.config().handoffTokens, 300000);
    store.saveConfig({ ...store.publicConfig(), handoffTokens: 0 }); assert.equal(store.config().handoffTokens, 0, 'Off stays off');
    store.saveConfig({ ...store.publicConfig(), handoffTokens: 200000 }); assert.equal(store.config().handoffTokens, 200000, 'a 200000 chosen now stays');
    // A fresh Store reading the same data gives the same value (a restart).
    const reopened = new Store(store.directory);
    assert.equal(reopened.config().handoffTokens, 200000, 'the value survives a reload'); reopened.close();
    const desk = new Desk(store, { root: temporary('handoff-old-default-root'), runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
    assert.equal(desk.handoffLimit({ role: 'coordinator', main: true }), 200000, 'the manager chat uses the setting, no 80k cap');
    desk.close?.();
  } finally { store.close(); }
});

test('two messages to an idle heavy chat at once start one fresh session, and the second waits for it', async () => {
  const store = new Store(temporary('handoff-twice')), prompts = [];
  const desk = new Desk(store, { root: temporary('handoff-twice-root'), runnerFactory: options => ({ async start(prompt) { prompts.push(prompt); options.event('agent-text', { text: 'ok' }); }, async interrupt() {} }) });
  try {
    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.' }), old = new Date(Date.now() - 60 * 60000).toISOString();
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', sessionId: 's1', contextUsed: 130000, createdAt: old, updatedAt: old, endedAt: old });
    await Promise.all([desk.resume('chat', { prompt: 'First message.' }), desk.resume('chat', { prompt: 'Second message.' })]);
    assert.equal(store.events('chat', { visible: true }).filter(event => event.kind === 'chat-cleared').length, 1, 'one fresh start');
    assert.equal(readdirSync(path.join(store.directory, 'handoffs')).length, 1, 'one handoff');
    assert.ok((store.get('run', 'chat').queued || []).includes('Second message.'), 'the second message waits for the fresh session');
  } finally { await desk.shutdown(); store.close(); }
});

test('a new task starts a chat fresh only when it is past the setting, with a message about saving usage, not a full context', async () => {
  const store = new Store(temporary('handoff-newtask'));
  const desk = new Desk(store, { root: temporary('handoff-newtask-root'), runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  try {
    const at = new Date().toISOString();
    // Setting 300k: a chat at 60k given a new task is NOT started fresh.
    store.saveConfig({ ...store.publicConfig(), handoffTokens: 300000 });
    const small = desk.specialists.create({ name: 'Small', purpose: 'Builds the shop.' });
    store.put('run', 'small', { id: 'small', role: 'specialist', specialistId: small.id, provider: 'claude', state: 'finished', sessionId: 's1', contextUsed: 60000, createdAt: at, updatedAt: at });
    await desk.freshForTask({ ...small, runId: 'small' });
    assert.ok(!store.events('small', { visible: true }).some(event => event.kind === 'chat-cleared'), 'a 60k chat is not started fresh when the setting is 300k');
    // A chat past the setting is started fresh, and the message is about saving usage, not a full context.
    store.saveConfig({ ...store.publicConfig(), handoffTokens: 120000 });
    const big = desk.specialists.create({ name: 'Big', purpose: 'Builds the shop.' });
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: big.id, provider: 'claude', state: 'finished', sessionId: 's2', contextUsed: 130000, createdAt: at, updatedAt: at });
    await desk.freshForTask({ ...big, runId: 'chat' });
    const cleared = store.events('chat', { visible: true }).find(event => event.kind === 'chat-cleared');
    assert.match(cleared.text, /fresh chat for the new task to save usage/); assert.doesNotMatch(cleared.text, /nearly full/);
  } finally { await desk.shutdown(); store.close(); }
});
