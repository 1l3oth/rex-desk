import test from 'node:test';
import assert from 'node:assert/strict';
import { cloneSlash } from '../ui/src/parts/shadow.ts';

const snap = { runs: [{ id: 'r1', specialistId: 'a1' }, { id: 'm', main: true }, { id: 'r2' }] };

test('/clone shows in the slash menu of an agent\'s own chat, with a plain hint, and only puts the command in the box', () => {
  let put = 0;
  const item = cloneSlash(snap, { type: 'run', id: 'r1' }, () => { put++; });
  assert.equal(item.name, 'clone');
  assert.match(item.hint, /one per task: \/clone L12 L13, list, stop, kill L12/);
  item.run(); assert.equal(put, 1);
});

test('/clone is not offered in Rex Agent\'s chat, a room, or a run with no agent', () => {
  assert.equal(cloneSlash(snap, { type: 'main' }, () => {}), null);
  assert.equal(cloneSlash(snap, { type: 'run', id: 'm' }, () => {}), null);
  assert.equal(cloneSlash(snap, { type: 'room', id: 'x' }, () => {}), null);
  assert.equal(cloneSlash(snap, { type: 'run', id: 'r2' }, () => {}), null);
  assert.equal(cloneSlash({ ...snap, config: { shadowClone: false } }, { type: 'run', id: 'r1' }, () => {}), null);
});
