import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

// The chat's own reading of a run (ui/src/lib/chat.ts transcript), loaded without the app around it.
function loadTranscript() {
  const source = readFileSync(new URL('../ui/src/lib/chat.ts', import.meta.url), 'utf8').replace(/\r/g, '');
  const start = source.indexOf('const at = (event'), end = source.indexOf('\n}', source.indexOf('export function transcript(')) + 2;
  const body = stripTypeScriptTypes(source.slice(start, end)).replace('export function', 'function');
  const stubs = "const t = (text, ...rest) => Array.isArray(text) ? String.raw(text, ...rest) : text, provider = () => 'Agent', tokenText = usage => usage ? 'tokens' : '', limitWaitText = event => `Goes on at ${event.resumeAt}`;"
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

test('a task from another agent is not in the chat, also an old one, and all that is for the person stays', () => {
  const ask = '**Mia (@mia) wants to talk to Dev.** Open Agents online to allow or refuse it.';
  const transcript = loadTranscript(), { items } = transcript([
    { kind: 'message', text: '**Task from Rex Agent: Old work**\n\nAn old task.', team: '1a2b3c4d', visible: true, createdAt: at(0) },
    { kind: 'human-message', text: 'How is it going?', createdAt: at(1) },
    { kind: 'message', text: '**Task from Rex Agent: Login page**\n\nBuild it.', team: '5e6f7a8b', visible: true, createdAt: at(2) },
    { kind: 'message', text: 'The page is half done.', visible: true, createdAt: at(3) },
    { kind: 'message', text: ask, net: 'talk-1', visible: true, createdAt: at(4) },
    { kind: 'error', message: 'The build stopped.', createdAt: at(5) },
    { kind: 'agent-text', text: 'Almost there.', uid: 'a', createdAt: at(6) },
  ]);
  assert.deepEqual(items.map(item => item.text), ['How is it going?', 'The page is half done.', ask, 'The build stopped.', 'Almost there.']);
});

test('a real short answer that names the usage limit stays when a limit line follows', () => {
  const transcript = loadTranscript(), answer = 'Yes. A chat at its usage limit now waits with one line.', read = text => transcript([{ kind: 'human-message', text: 'Is it fixed?', createdAt: at(0) }, { kind: 'agent-text', text, uid: 'a', createdAt: at(1) }, { kind: 'account-limit', visible: true, resumeAt: 'noon', createdAt: at(2) }]).items.map(item => item.text);
  assert.deepEqual(read(answer), ['Is it fixed?', answer, 'Goes on at noon']);
  for (const raw of ["You've hit your 5-hour limit · resets 3pm", 'Claude AI usage limit reached|1798515397', '5-hour limit reached ∙ resets 3pm', 'You’ve hit your usage limit. Try again at noon.', "You're out of extra usage · resets 3pm"]) assert.deepEqual(read(raw), ['Is it fixed?', 'Goes on at noon'], raw);
});

test('a usage limit that lasts stays one line that changes, without the raw words of each try', () => {
  const transcript = loadTranscript(), hit = "You've hit your 5-hour limit", events = [{ kind: 'human-message', text: 'Build it.', createdAt: at(0) }, { kind: 'agent-text', text: 'I started.', uid: 'a', createdAt: at(1) }];
  for (let n = 0; n < 6; n++) events.push({ kind: 'turn-start', createdAt: at(2 + n * 4) }, { kind: 'agent-text', text: hit, uid: `h${n}`, createdAt: at(3 + n * 4) }, { kind: 'account-limit', visible: true, resumeAt: `time ${n}`, createdAt: at(4 + n * 4) }, ...(n < 5 ? [{ kind: 'limit-resumed', visible: true, createdAt: at(5 + n * 4) }] : []));
  const { items } = transcript(events), lines = items.map(item => item.text);
  assert.deepEqual(lines.filter(text => /^Goes on/.test(text)), ['Goes on at time 5']); assert.ok(!lines.includes(hit)); assert.ok(lines.includes('I started.'));
  const after = transcript([...events, { kind: 'limit-resumed', visible: true, createdAt: at(40) }, { kind: 'agent-text', text: 'Done.', uid: 'z', createdAt: at(41) }]).items.map(item => item.text);
  assert.deepEqual(after.slice(-3), ['Goes on at time 5', 'The usage limit reset. Carrying on where it stopped.', 'Done.'], 'and the chat says when it went on');
});
