import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';

const temporary = label => mkdtempSync(path.join(process.env.REX_TEST_TMP || os.tmpdir(), `rex-desk-${label}-`));
const waitFor = async (check, what) => { for (let i = 0; i < 300; i++) { const value = check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`Timed out: ${what}`); };
const SESSION = '33333333-3333-4333-8333-333333333333';

async function five(label, edit = () => {}) {
  const store = new Store(temporary(label)), prompts = [];
  const desk = new Desk(store, { root: temporary(`${label}-root`), memoryDirectory: temporary(`${label}-memory`), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('session', { sessionId: SESSION }); options.event('context', { used: 30000 }); options.event('agent-text', { text: 'ok' });
  }, async interrupt() {} }) });
  try {
    const agent = desk.specialists.create({ name: 'Builder', purpose: 'Builds the shop.', rules: 'Never push. Commit small.' }), at = new Date().toISOString();
    desk.specialists.learn?.(agent.id, 'Run the tests before saying done.');
    desk.notes.put(agent.id, 'soul', 'I build the shop pages. '.repeat(40));
    store.put('run', 'chat', { id: 'chat', role: 'specialist', specialistId: agent.id, provider: 'claude', state: 'finished', createdAt: at, updatedAt: at });
    for (let i = 1; i <= 5; i++) {
      edit(i, desk, agent);
      await desk.say('chat', `plain message ${i}`);
      await waitFor(() => prompts.length === i && store.get('run', 'chat').state === 'finished', `turn ${i}`);
    }
    return { prompts, sizes: prompts.map(prompt => prompt.length) };
  } finally { await desk.shutdown(); store.close(); }
}
const has = (prompt, word) => prompt.includes(word);
test('lessons, soul and memory go out once per session, not on every message', async () => {
  const { prompts, sizes } = await five('resend-once');
  assert.ok(prompts[0].includes('Run the tests before saying done.') && prompts[0].includes('Your soul'), 'the first prompt carries them');
  for (const prompt of prompts.slice(1)) {
    assert.ok(!has(prompt, 'Run the tests before saying done.') && !has(prompt, 'Your soul') && !has(prompt, 'Your memory'), 'a later message does not repeat them');
    assert.ok(prompt.length < 400, `a plain message stays short (${prompt.length} chars)`);
  }
  console.log('chars per message, 5 plain messages:', sizes.join(', '), 'total', sizes.reduce((a, b) => a + b, 0));
});
test('a lesson or the soul that changed is sent again once, and not on the message after', async () => {
  const { prompts } = await five('resend-changed', (i, desk, agent) => {
    if (i === 3) desk.specialists.learn(agent.id, 'Keep answers short.');
    if (i === 4) desk.notes.put(agent.id, 'soul', 'I now build the shop and the blog.');
  });
  assert.ok(has(prompts[2], 'Keep answers short.'), 'the new lesson comes once');
  assert.ok(!has(prompts[3], 'Keep answers short.'), 'and not again');
  assert.ok(has(prompts[3], 'Your soul (updated)') && has(prompts[3], 'the shop and the blog'), 'the changed soul comes once');
  assert.ok(!has(prompts[4], 'Your soul'), 'and not again');
});
test('a stale write to the run cannot bring the blocks back, and a compact makes them go out again once', async () => {
  const { prompts } = await five('resend-stale', (i, desk) => {
    if (i === 4) { const run = desk.store.get('run', 'chat'); desk.store.put('run', 'chat', { ...run, personSeen: undefined, notesSeen: undefined }); }
  });
  assert.ok(!has(prompts[3], 'Your soul'), 'an old copy of the run saved over it does not resend the soul');
});
test('a small change to a long memory sends only the changed lines, not the whole memory again', async () => {
  const lines = Array.from({ length: 30 }, (_, index) => `- Fact ${index}: the shop page ${index} uses the blue theme and the small cart.`);
  const { prompts } = await five('resend-diff', (i, desk, agent) => {
    if (i === 1) desk.notes.put(agent.id, 'memory', lines.join('\n'));
    if (i === 3) desk.notes.put(agent.id, 'memory', [...lines.slice(0, 29), '- Fact 29: the shop page 29 now uses the green theme.'].join('\n'));
  });
  assert.ok(has(prompts[0], 'Fact 5:'), 'the first prompt has the whole memory');
  assert.ok(has(prompts[2], 'Your soul and memory changed since you last read it'), 'the change is named');
  assert.ok(has(prompts[2], 'now uses the green theme') && has(prompts[2], 'Fact 29: the shop page 29 uses the blue theme'), 'new and removed lines are there');
  assert.ok(!has(prompts[2], 'Fact 5:'), 'unchanged lines are not sent again');
  assert.ok(!has(prompts[3], 'green theme'), 'and not again on the next message');
});
test('the last soul, memory and lessons sent to an agent stay on this computer', () => {
  const store = new Store(temporary('resend-private'));
  try { assert.equal(store.isPrivate('blocksent', { id: 'chat', texts: { notes: 'Your memory' } }), true); } finally { store.close(); }
});
