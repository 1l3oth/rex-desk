import test from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map();
globalThis.localStorage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
const load = () => import(`../ui/src/lib/waits-there.ts?again=${Math.random()}`);
const told = (ids, more = {}) => ({ locked: true, mayAsk: 'ref-1', home: { id: 'n1', name: 'Home PC', here: true }, waiting: ids.map(id => ({ id, action: 'task.start', home: 'n1', until: '' })), ...more });

test('on a phone without a yes, what waits is one line with a number; "Later" puts it away until something new waits, also after a reload', async () => {
  let page = await load();
  assert.deepEqual(page.besideTheDesk(told(['a', 'b', 'c'])), { outside: [], waitsThere: { name: 'Home PC', ids: ['a', 'b', 'c'], mayAsk: true } });
  page.putAway(['a', 'b', 'c']);
  for (const now of [page, page = await load()]) {
    assert.equal(now.besideTheDesk(told(['a', 'b', 'c'])).waitsThere, null); assert.equal(now.besideTheDesk(told(['b'])).waitsThere, null, 'one was answered on the computer: nothing new');
    assert.deepEqual(now.waitsThere(told(['a', 'b', 'c'])).ids, ['a', 'b', 'c'], 'the page "Who can reach your desk" still says it');
    assert.deepEqual(now.besideTheDesk(told(['a', 'b', 'c', 'd'])).waitsThere.ids, ['a', 'b', 'c', 'd'], 'something new: the whole number again');
  }
  page.putAway(['a', 'b', 'c', 'd']); assert.equal(page.besideTheDesk(told(['d'])).waitsThere, null);
});

test('with its yes the phone has every question again, also those it put away', async () => {
  const page = await load(), waiting = [{ id: 'a', action: 'task.start', once: 'x', facts: ['Words'] }]; page.putAway(['a']);
  assert.deepEqual(page.besideTheDesk(told([], { locked: undefined, waiting })), { outside: waiting, waitsThere: null });
  assert.deepEqual(page.besideTheDesk(undefined), { outside: undefined, waitsThere: null });
});

test('what the person pressed in the window itself does not join the line, and blocked or broken storage loses nothing but the memory of it', async () => {
  let page = await load(); assert.equal(page.waitsThere(told(['x'], { waiting: [{ id: 'x', action: 'connection.more' }] })), null);
  kept.set('rex-put-away', '{broken'); page = await load(); assert.equal(page.isNew(page.waitsThere(told(['a']))), true);
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  page = await load(); page.putAway(['a']); assert.equal(page.isNew(page.waitsThere(told(['a']))), false, 'until the page closes');
});
