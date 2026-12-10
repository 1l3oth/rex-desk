import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

// The chat's own reading of a run (ui/src/lib/chat.ts transcript), loaded without the app around it.
function loadTranscript() {
  const source = readFileSync(new URL('../ui/src/lib/chat.ts', import.meta.url), 'utf8').replace(/\r/g, '');
  const start = source.indexOf('const at = (event'), end = source.indexOf('\n}', source.indexOf('export function transcript(')) + 2;
  const body = stripTypeScriptTypes(source.slice(start, end)).replace('export function', 'function');
  const stubs = "const t = (text, ...rest) => Array.isArray(text) ? String.raw(text, ...rest) : text, provider = () => 'Agent', tokenText = usage => usage ? 'tokens' : '', limitWaitText = () => '';"
    + " const spokenText = text => ({ text: String(text || ''), voice: false });";
  return new Function(`${stubs}\n${body}\nreturn transcript;`)();
}
const at = minute => `2026-12-10T10:${String(minute).padStart(2, '0')}:00.000Z`;

test('a reply that lands again after a step in the same turn shows once, below the step, with the token line', () => {
  const transcript = loadTranscript();
  const { items } = transcript([
    { kind: 'human-message', text: 'What is on today?', createdAt: at(0) },
    { kind: 'agent-text', text: 'Two meetings and one review.', uid: 'a', createdAt: at(1) },
    { kind: 'agent-tool', id: 't1', tool: 'desk_soul_memory', input: {}, createdAt: at(2) },
    { kind: 'agent-text', text: 'Two meetings and one review.', uid: 'b', createdAt: at(3) },
    { kind: 'agent-result', usage: { input: 10, output: 5 }, createdAt: at(4) },
  ]);
  const replies = items.filter(item => item.role === 'agent');
  assert.equal(replies.length, 1, 'the reply shows once');
  assert.ok(items.indexOf(replies[0]) > items.findIndex(item => item.role === 'tool'), 'the step stays folded above the reply');
  assert.ok(replies[0].tokens, 'the token line sits under the one reply');
});

test('the same words in a later turn, or two different replies in one turn, all still show', () => {
  const transcript = loadTranscript();
  const { items } = transcript([
    { kind: 'human-message', text: 'Ping', createdAt: at(0) },
    { kind: 'agent-text', text: 'Done.', createdAt: at(1) },
    { kind: 'agent-text', text: 'Also checked the tests.', createdAt: at(2) },
    { kind: 'human-message', text: 'Again', createdAt: at(3) },
    { kind: 'agent-text', text: 'Done.', createdAt: at(4) },
  ]);
  assert.deepEqual(items.filter(item => item.role === 'agent').map(item => item.text), ['Done.', 'Also checked the tests.', 'Done.']);
});
