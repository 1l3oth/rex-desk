import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient, QueryObserver } from '@tanstack/query-core';
import { freshen } from '../ui/src/lib/freshen.ts';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('a change while a slow fetch runs keeps that answer and fetches once more, so a sent message shows', async () => {
  // The desk's chat through the relay: every answer takes 300 ms, and the list grows while the agent works.
  let saved = ['start'], calls = 0;
  const client = new QueryClient();
  const observer = new QueryObserver(client, { queryKey: ['messages', 'r1'], queryFn: async () => { calls++; const now = [...saved]; await sleep(300); return now; }, staleTime: 0 });
  const seen = []; const stop = observer.subscribe(result => { if (result.data) seen.push(result.data.length); });
  await sleep(350);
  // Changes every 100 ms for a second (a working agent); the sent message is saved halfway.
  for (let i = 0; i < 10; i++) { if (i === 5) saved = [...saved, 'SENT']; void freshen(client, ['messages', 'r1']); await sleep(100); }
  await sleep(900);
  const data = client.getQueryData(['messages', 'r1']);
  assert.ok(data.includes('SENT'), 'the sent message is in the chat after the changes stop');
  assert.ok(calls <= 6, `fetches are not restarted on every change (${calls} fetches)`);
  assert.ok(seen.length >= 3, 'answers kept landing while changes came in');
  stop(); client.clear();
});

test('the fix is needed: cancelling on every change throws every answer away while changes keep coming', async () => {
  let saved = ['start'];
  const client = new QueryClient();
  const observer = new QueryObserver(client, { queryKey: ['m'], queryFn: async () => { const now = [...saved]; await sleep(300); return now; }, staleTime: 0 });
  const stop = observer.subscribe(() => {});
  await sleep(350);
  for (let i = 0; i < 10; i++) { if (i === 1) saved = [...saved, 'SENT']; void client.invalidateQueries({ queryKey: ['m'] }); await sleep(100); }
  assert.ok(!client.getQueryData(['m']).includes('SENT'), 'with cancelling, the sent message has not landed after a second of changes');
  stop(); client.clear();
});

test('a query fetching with nothing on screen does not make freshen loop (it froze the page before)', async () => {
  const client = new QueryClient();
  let done;
  void client.prefetchQuery({ queryKey: ['state'], queryFn: () => new Promise(resolve => { done = resolve; }) });
  let ended = false;
  void freshen(client, ['state']).then(() => { ended = true; });
  // A loop runs on promise callbacks only, so it would hold this test here; a timer firing proves it ended.
  await sleep(50);
  assert.ok(ended, 'freshen ended while the unwatched fetch still runs');
  done({}); await sleep(10); client.clear();
});
