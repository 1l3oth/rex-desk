import test from 'node:test';
import assert from 'node:assert/strict';
import { canShow, forYou, joinDoings, stepNow, wayOf } from '../ui/src/lib/way.ts';

const at = minute => `2026-12-29T10:${String(minute).padStart(2, '0')}:00.000Z`;
const you = (minute, text = 'Do it') => ({ id: `y${minute}`, rev: minute, kind: 'you', at: at(minute), text });
const did = (minute, state = 'done', more = {}) => ({ id: `d${minute}`, rev: minute, kind: 'did', at: at(minute), end: at(minute + 1), state, title: { text: `Did ${minute}` }, steps: [{ id: `${minute}`, at: at(minute), verb: 'Writing', line: { text: 'x' }, file: 'a.ts' }], ...more });
const answer = minute => ({ id: `a${minute}`, rev: minute, kind: 'answer', at: at(minute), text: 'Done' });
const got = minute => ({ id: `g${minute}`, rev: minute, kind: 'got', at: at(minute), title: { text: 'Read it' }, who: { id: 'bob', name: 'Reviewer' } });
const shape = way => way.stops.map(stop => `${stop.kind}:${stop.name || stop.lead?.id || (stop.answer ? 'answer' : 'card')}:${stop.rows.map(row => row.id).join(',')}`);

test('what was done stands at the step it was done for, the rest comes below', () => {
  const plan = { from: 'notes', at: 2, changedAt: at(10), steps: [{ text: 'Find it', from: at(1), seconds: 540 }, { text: 'Fix it', from: at(10) }, { text: 'Show it to you' }] };
  const way = wayOf({ rows: [you(0), did(2), did(5), did(11), did(12, 'now')], plan, busy: true });
  assert.deepEqual(shape(way), ['done:Find it:y0,d2,d5', 'now:Fix it:d11,d12', 'next:Show it to you:']);
  assert.equal(way.began, at(0)); assert.equal(way.stops[0].seconds, 540);
});

test('steps nobody noted in time: the work before them stands at the step before', () => {
  const plan = { from: 'ai', at: 3, steps: [{ text: 'A' }, { text: 'B' }, { text: 'C', from: at(6) }, { text: 'D' }] };
  assert.deepEqual(shape(wayOf({ rows: [you(0), did(1), did(7)], plan, busy: true })), ['done:A:', 'done:B:y0,d1', 'now:C:d7', 'next:D:']);
  assert.deepEqual(shape(wayOf({ rows: [you(0), did(1)], plan: { from: 'card', at: 2, steps: [{ text: 'A' }, { text: 'B' }] }, busy: true })), ['done:A:', 'now:B:y0,d1']);
});

test('a plan that goes over several answers keeps its whole line; one that is done gives way to a newer task', () => {
  const plan = { from: 'notes', at: 2, changedAt: at(8), steps: [{ text: 'A', from: at(1) }, { text: 'B', from: at(8) }] };
  assert.deepEqual(shape(wayOf({ rows: [you(0), did(2), answer(4), you(6), did(9)], plan, busy: true })), ['done:A:y0,d2,a4,y6', 'now:B:d9']);
  const over = { ...plan, at: 3, changedAt: at(10) };
  assert.deepEqual(shape(wayOf({ rows: [you(0), did(2), did(9), answer(10)], plan: over, busy: false })), ['done:A:y0,d2', 'done:B:d9,a10']);
  assert.deepEqual(shape(wayOf({ rows: [you(0), did(2), answer(10), got(12), did(13)], plan: over, busy: true })), ['done:g12:', 'done:d13:', 'now:card:', 'next:answer:']);
});

test('without steps the line goes from the message to the answer, and starts anew after each answer', () => {
  const rows = [you(0), did(1), answer(3), you(5), did(6), did(8, 'now')];
  assert.deepEqual(shape(wayOf({ rows, busy: true })), ['done:y5:', 'done:d6:', 'now:card:d8', 'next:answer:']);
  assert.equal(wayOf({ rows, busy: true }).stops.at(-1).answer, true);
  assert.equal(wayOf({ rows: [got(1), did(2)], busy: true }).stops.at(-1).answer.name, 'Reviewer');
  const done = [...rows.slice(0, 5), answer(9)];
  assert.deepEqual(shape(wayOf({ rows: done, busy: false })), ['done:y5:', 'done:d6:', 'done:a9:']); assert.equal(wayOf({ rows: done, busy: false }).ended, at(9));
  assert.deepEqual(shape(wayOf({ rows: rows.slice(0, 5), busy: false })), ['done:y5:', 'done:d6:'], 'a turn that broke off shows only itself');
  assert.deepEqual(shape(wayOf({ rows: [], busy: true })), ['now:card:', 'next:answer:']); assert.deepEqual(wayOf({ rows: [], busy: false }).stops, []);
});

test('new rows take the place of the old ones; a list made anew replaces everything', () => {
  const had = { list: 'a', rev: 3, rows: [you(0), did(1, 'now')], plan: null };
  const next = joinDoings(had, { list: 'a', rev: 5, rows: [answer(4), did(1)], plan: null });
  assert.deepEqual(next.rows.map(row => `${row.id}${row.state || ''}`), ['y0', 'd1done', 'a4']); assert.equal(next.rev, 5);
  assert.equal(joinDoings(had, { list: 'a', rev: 3, rows: [], plan: null }).rows, had.rows);
  assert.deepEqual(joinDoings(had, { list: 'b', rev: 1, whole: true, rows: [you(9)], plan: null }).rows.map(row => row.id), ['y9']);
});

test('the step in work, what can be shown of it, and the step that carries the letter of the person', () => {
  assert.equal(stepNow([did(1), did(2, 'now')]).id, '2'); assert.equal(stepNow([did(1)]), null);
  assert.equal(canShow({ file: 'a.ts' }), true); assert.equal(canShow({ shell: true }), true); assert.equal(canShow({ verb: 'Reading' }), false); assert.equal(canShow(null), false);
  assert.equal(forYou('Show it to you'), true); assert.equal(forYou('Try it on a phone'), false); assert.equal(forYou('Read about young trees'), false);
});
