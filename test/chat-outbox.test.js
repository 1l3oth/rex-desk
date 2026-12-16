import test from 'node:test';
import assert from 'node:assert/strict';
import { stillSending } from '../ui/src/lib/outbox.ts';

const at = '2026-12-11T10:00:00.000Z', later = '2026-12-11T10:00:01.000Z';

test('a sent message leaves "Not picked up yet" the moment its saved copy is in the chat, even when the server changed its words (L661)', () => {
  const outbox = [{ text: 'Please check the save button', at, sent: true }, { text: 'x'.repeat(300), at, sent: true }, { text: 'Also the phone size', at, sent: true }];
  assert.equal(stillSending(outbox, []).length, 3, 'nothing saved yet: all three wait');
  const saved = [
    { kind: 'human-message', text: 'please   check the save button', createdAt: later },
    { kind: 'human-message', text: `> quoted reply\n${'x'.repeat(300)}`, createdAt: later },
    { kind: 'agent-text', text: 'On it.', createdAt: later },
    { kind: 'human-message', text: 'Also the phone size (Sent by voice: ko)', createdAt: later },
  ];
  assert.deepEqual(stillSending(outbox, saved), [], 'every one is taken: by its words, or as the next saved message after it was sent');
});

test('a saved time without a zone is read as UTC, so a computer east of UTC still matches it (L661)', () => {
  const outbox = [{ text: 'hello there', at: '2026-12-11T10:00:00.000Z', sent: true }];
  assert.deepEqual(stillSending(outbox, [{ kind: 'human-message', text: 'something else entirely', createdAt: '2026-12-11 10:00:02' }]), []);
});

test('one for one: "ok" sent twice waits for two saved copies, and a message the server has not taken yet keeps waiting (L661)', () => {
  const outbox = [{ text: 'ok', at, sent: true }, { text: 'ok', at, sent: true }];
  assert.equal(stillSending(outbox, [{ kind: 'human-message', text: 'ok', createdAt: later }]).length, 1);
  assert.equal(stillSending([{ text: 'new', at, sent: false }], [{ kind: 'human-message', text: 'older words', createdAt: later }]).length, 1, 'not sent yet: never matched by order');
  assert.equal(stillSending([{ text: 'new', at, sent: true }], [{ kind: 'human-message', text: 'older words', createdAt: '2026-12-11T09:50:00.000Z' }]).length, 1, 'a message saved before this one was sent is not its copy');
});

test('a sent message whose saved copy is above the first page is picked up, not "Not picked up yet" at the end of the chat (63c2c26b)', () => {
  const sentAt = i => `2026-12-15T16:${19 + i}:05.000Z`;
  const outbox = ['book me ticket at cgv', 'yes when is good for me? weekend?', 'in orbit', '19 is good tho', 'find the showtime first'].map((text, i) => ({ text, at: sentAt(i), sent: true }));
  // A long answer: 60 newest entries, all steps and replies after the last message, none of the person's messages on the page.
  const page = Array.from({ length: 60 }, (_, i) => ({ kind: i % 5 ? 'agent-tool' : 'agent-text', text: `step ${i}`, createdAt: `2026-12-15T16:25:${String(i % 60).padStart(2, '0')}.000Z` }));
  assert.deepEqual(stillSending(outbox, page, true), [], 'the page starts after every one of them: all were saved above it');
  assert.equal(stillSending(outbox, page).length, 5, 'without knowing the page is cut, nothing tells');
  const fresh = { text: 'one more', at: '2026-12-15T16:30:00.000Z', sent: true };
  assert.deepEqual(stillSending([...outbox, fresh], page, true), [fresh], 'a message sent after the page starts and not saved still waits');
  assert.equal(stillSending([{ text: 'x', at: sentAt(0), sent: false }], page, true).length, 1, 'a message still on its way is never taken');
});
