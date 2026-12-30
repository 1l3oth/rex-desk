import test from 'node:test';
import assert from 'node:assert/strict';
import { KEEP, TICK, between, didSomething, finished, goOn, heightAt, newFlow } from '../ui/src/side/flow.ts';

// The flowing line of the desk (ui/src/side/flow.ts): what is drawn stays, only the new end is added.
const START = 1000 * TICK;

test('the line goes up when the agent does something, and comes down again', () => {
  const quiet = heightAt([], START), busy = heightAt([START - 800], START), late = heightAt([START - 19000], START);
  assert.ok(busy > quiet + 0.3, `${quiet} to ${busy}`); assert.ok(Math.abs(late - quiet) < 0.05, `${late}`);
});

test('the line goes on without changing what was drawn', () => {
  const flow = newFlow(START, [{ id: 'a', at: START - 3000 }]), before = [...flow.points];
  assert.equal(before.length, KEEP);
  didSomething(flow, START + 10); goOn(flow, START + 3 * TICK);
  assert.deepEqual(flow.points.slice(0, KEEP - 3), before.slice(3)); assert.ok(flow.points.at(-1) > before.at(-1));
  goOn(flow, START + 3 * TICK + 100); assert.equal(flow.points.length, KEEP);
});

test('a long pause is caught up in one go, and old beads leave', () => {
  const flow = newFlow(START, [{ id: 'a', at: START - 3000 }]);
  goOn(flow, START + 100_000 * TICK);
  assert.equal(flow.points.length, KEEP); assert.equal(flow.tick, 101_000); assert.deepEqual([flow.beads, flow.hits], [[], []]);
});

test('every finished step is one bead', () => {
  const flow = newFlow(START, [{ id: 'a', at: START - 3000 }]);
  assert.equal(finished(flow, ['a'], START), false); assert.equal(finished(flow, ['a', 'b'], START), true); assert.equal(finished(flow, ['a', 'b'], START + 9), false);
  assert.deepEqual(flow.beads.map(bead => bead.id), ['a', 'b']);
});

test('between two points the line is a soft step', () => {
  assert.equal(between([0, 1], 0.5), 0.5); assert.ok(between([0, 1], 0.1) < 0.05); assert.equal(between([0, 1], 1), 1);
});
