import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

// The instant answer (ui/src/lib/answer.ts) and the chat's answer line (answeredItems in ui/src/lib/chat.ts), loaded without the app around them.
const source = file => readFileSync(new URL(`../ui/src/lib/${file}`, import.meta.url), 'utf8').replace(/\r/g, '');
function load(call) {
  const answer = source('answer.ts'), chat = source('chat.ts');
  const now = stripTypeScriptTypes(answer.slice(answer.indexOf('type Item'), answer.lastIndexOf('}') + 1)).replace(/export function/g, 'function');
  const start = chat.indexOf('export function answeredItems('), end = chat.indexOf('\n}', start) + 2;
  const items = stripTypeScriptTypes(chat.slice(start, end)).replace('export function', 'function');
  const cache = { snap: { interactions: [{ id: 'q1', kind: 'approval', state: 'pending', title: 'Run npm test', createdAt: '2026-12-10T10:00:00.000Z' }] } };
  const queryClient = { getQueryData: () => cache.snap, setQueryData: (_key, change) => { cache.snap = change(cache.snap); }, cancelQueries: async () => {} };
  const said = [];
  const run = new Function('queryClient', 'api', 'useUi', 't', `${now}\n${items}\nreturn { answerNow, answeredItems };`);
  return { ...run(queryClient, call, { getState: () => ({ say: (text, bad) => said.push([text, bad]) }) }, text => text), cache, said };
}

test('an approval answered in the chat reads Approved at once, never Declined while the server call runs', () => {
  const { answerNow, answeredItems, cache } = load(() => new Promise(() => {}));
  void answerNow({ id: 'q1' }, 'accept');
  const [, line] = answeredItems(cache.snap.interactions[0]);
  assert.equal(cache.snap.interactions[0].state, 'answered', 'the card leaves at once');
  assert.equal(line.action, 'accept', 'the answer line is the approval, not a decline');
});

test('a refused answer puts back only that card, as it was, with the reason', async () => {
  const { answerNow, cache, said } = load(() => Promise.reject(new Error('This question is no longer waiting for an answer.')));
  assert.equal(await answerNow({ id: 'q1' }, 'accept'), false);
  const card = cache.snap.interactions[0];
  assert.equal(card.state, 'pending');
  assert.equal(card.answer, undefined);
  assert.equal(card.answeredAt, undefined);
  assert.deepEqual(said.at(-1), ['This question is no longer waiting for an answer.', true]);
});
