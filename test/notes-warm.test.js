import test from 'node:test';
import assert from 'node:assert/strict';
import { Desk } from '../src/coordinator.js';

// A chat start or a memory tool in the first minute waits for the background read to have the notes warm, instead of reading
// every note cold on the thread that answers the page; it asks for that read if the window has not, and never waits forever.
test('a chat start waits for warm notes, starts their read if needed, and gives up after the cap', async () => {
  let asked = 0, warm;
  const desk = { notesPending: true, chatsShown: () => { asked++; }, notesHot: new Promise(resolve => { warm = resolve; }) };
  let done = false; const waiting = Desk.prototype.notesWarm.call(desk, 5000).then(() => { done = true; });
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(asked, 1, 'the read is asked for'); assert.equal(done, false, 'still waiting for the notes');
  warm(); await waiting; assert.equal(done, true);
  const stuck = { notesPending: true, chatsShown() {}, notesHot: new Promise(() => {}) }, at = Date.now();
  await Desk.prototype.notesWarm.call(stuck, 100); assert.ok(Date.now() - at < 2000, 'capped');
  let touched = false; await Desk.prototype.notesWarm.call({ notesPending: false, chatsShown: () => { touched = true; } });
  assert.equal(touched, false, 'nothing to wait for on a small desk');
});
