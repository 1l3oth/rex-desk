import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { allBoards, setBoardForAll, shownOn } from '../src/side-board.js';
import { desksChanged, give, takeBack, takeFromRoom } from '../src/side-gifts.js';
import { temporary } from './helpers.js';

// "Who has it": one widget for an agent, a desk of the left side, a group chat or everyone.
const PAGE = '<p id="n"></p><script>rex.on(() => {})</script>';
function desk() {
  const projects = temporary('gift-projects');
  for (const name of ['notes', 'maps']) { mkdirSync(path.join(projects, name, '.git'), { recursive: true }); writeFileSync(path.join(projects, name, 'package.json'), JSON.stringify({ name })); }
  const store = new Store(temporary('gifts')), made = new Desk(store, { root: temporary('gifts-root'), memoryDirectory: temporary('gifts-memory') });
  made.memory.scan({ roots: [projects] });
  store.put('specialist', 'main', { id: 'main', kind: 'main', name: 'Rex Agent' });
  const agent = (name, projectSlug = 'notes') => made.specialists.create({ name, projectSlug }).id;
  const board = id => shownOn(store, store.get('specialist', id)), things = id => board(id).map(block => block.data?.widget || block.type).join(' ');
  const widget = id => made.widgets.make(id, { title: 'Hours', page: PAGE }).id, blockOf = (id, thing) => board(id).filter(block => (block.data?.widget || block.type) === thing);
  const has = (thing, ...ids) => ids.map(id => blockOf(id, thing).length ? 'yes' : 'no').join(' ');
  return { desk: made, store, agent, board, things, widget, blockOf, has };
}
const change = (made, id, base, board) => made.specialists.update(id, { board, base });

test('a team has a widget, also who joins later; who leaves has it no longer', () => {
  const { desk: made, store, agent, widget, blockOf, has, things } = desk(), [one, two, far] = [agent('Writer'), agent('Editor'), agent('Mapper', 'maps')], id = widget(one);
  const before = give(store, { from: one, who: { kind: 'team', id: 'notes' }, blocks: blockOf(one, id) });
  assert.equal(has(id, one, two, far, 'main'), 'yes yes no no'); assert.equal(things(two).split(' ')[1], id, 'after Now');
  const late = agent('Reader'); assert.equal(has(id, late), 'yes');
  store.put('sidebar', 'main', { groups: [{ id: 'g1', name: 'Night', agents: [two] }] }); desksChanged(store);
  assert.equal(has(id, two, late), 'no yes', 'it sits at another desk now');
  give(store, { from: one, who: { kind: 'group', id: 'g1' }, blocks: blockOf(one, id) }); assert.equal(has(id, one, two, late), 'yes yes no');
  store.put('sidebar', 'main', { groups: [{ id: 'g1', name: 'Night', agents: [two, far] }] }); desksChanged(store); assert.equal(has(id, two, far), 'yes yes');
  store.put('sidebar', 'main', { groups: [] }); desksChanged(store); assert.equal(has(id, two, far), 'no no', 'the desk is gone');
  assert.equal(before.gifts[0].gift, null); assert.equal(made.snapshot().sideGifts.length, 0);
});

test('the minus takes it off one board only, and Undo of giving puts everything back', () => {
  const { desk: made, store, agent, board, widget, blockOf, has } = desk(), [one, two, three] = [agent('Writer'), agent('Editor'), agent('Reader')], id = widget(one);
  const undo = give(store, { from: one, who: { kind: 'all' }, blocks: blockOf(one, id) }); assert.equal(has(id, two, three, 'main'), 'yes yes yes');
  const full = board(two); change(made, two, full, full.filter(block => block.data?.widget !== id));
  assert.equal(has(id, one, two, three), 'yes no yes'); assert.equal(store.get('specialist', two).boardOff.length, 1);
  change(made, two, board(two), full); assert.equal(has(id, two), 'yes', 'Undo of the minus'); assert.equal(store.get('specialist', two).boardOff, undefined);
  change(made, two, board(two), board(two).filter(block => block.data?.widget !== id));
  give(store, { from: one, who: { kind: 'agent', id: two }, blocks: blockOf(one, id) }); assert.equal(has(id, one, two, three), 'yes yes no', 'given once more it comes back');
  change(made, one, board(one), board(one).filter(block => block.data?.widget !== id)); assert.equal(has(id, one, two), 'no yes', 'who made it may take it off too');
  assert.ok(allBoards(store).some(list => list.some(block => block.data?.widget === id)), 'so it is not tidied away');
  takeBack(store, undo); assert.equal(has(id, two, three), 'no no');
});

test('somebody who was given it can give it on, and giving it to its first agent takes it back', () => {
  const { store, agent, widget, blockOf, has } = desk(), [one, two, three] = [agent('Writer'), agent('Editor'), agent('Reader')], id = widget(one);
  give(store, { from: one, who: { kind: 'agent', id: two }, blocks: blockOf(one, id) });
  give(store, { from: two, who: { kind: 'agent', id: three }, blocks: blockOf(two, id) }); assert.equal(has(id, one, two, three), 'yes no yes'); assert.equal(store.list('sidegift').length, 1);
  give(store, { from: three, who: { kind: 'agent', id: one }, blocks: blockOf(three, id) }); assert.equal(has(id, one, two, three), 'yes no no'); assert.equal(store.list('sidegift').length, 0);
});

test('a whole board: the desk gets it with its widgets, and Undo gives everybody their own back', () => {
  const { desk: made, store, agent, board, things, widget } = desk(), [one, two, three] = [agent('Writer'), agent('Editor'), agent('Mapper', 'maps')], id = widget(one);
  const own = made.specialists.update(two, { board: [{ id: 'x', type: 'about', size: 'l', view: 'more', look: 'solid', colour: 'blue' }] }).board;
  change(made, one, board(one), board(one).filter(block => ['now', 'made'].includes(block.type)).map(block => ({ ...block, colour: 'green' })));
  const undo = give(store, { from: one, who: { kind: 'team', id: 'notes' }, blocks: board(one), whole: true });
  assert.equal(things(two), `now ${id}`); assert.equal(board(two)[0].colour, 'green'); assert.notEqual(things(three), things(two));
  takeBack(store, undo); assert.deepEqual(store.get('specialist', two).board, own); assert.deepEqual(board(two), own);
  give(store, { from: one, who: { kind: 'agent', id: two }, blocks: board(one), whole: true }); setBoardForAll(store, { board: board(two) });
  assert.ok(store.get('sideboard', 'all').board.every(block => !block.data?.given), 'for everybody it is nobody’s gift');
});

test('a group chat has its own, a clone has what its agent has, and Rex Agent’s stay on this computer', () => {
  const { desk: made, store, agent, widget, blockOf, has } = desk(), [one, two] = [agent('Writer'), agent('Editor')], id = widget(one);
  store.put('room', 'r1', { id: 'r1', name: 'Plans', members: [two] });
  give(store, { from: one, who: { kind: 'room', id: 'r1' }, blocks: blockOf(one, id) }); const [gift] = made.snapshot().sideGifts;
  assert.equal(gift.who.id, 'r1'); assert.equal(has(id, two), 'no'); assert.throws(() => takeFromRoom(store, 'g-none'), /gone/);
  const undo = takeFromRoom(store, gift.id); assert.equal(store.list('sidegift').length, 0); takeBack(store, undo); assert.equal(store.list('sidegift').length, 1);
  give(store, { from: one, who: { kind: 'agent', id: two }, blocks: blockOf(one, id) });
  store.put('specialist', 'copy', { ...store.get('specialist', two), id: 'copy', shadowOf: two }); assert.equal(has(id, 'copy'), 'yes');
  assert.equal(store.isPrivate('sidegift', { agentId: 'main', block: { type: 'now' } }), true); assert.equal(store.isPrivate('sidegift', store.list('sidegift')[0]), false);
  assert.equal(store.isPrivate('sidegift', { agentId: one, block: { type: 'page', data: { page: 'p-1' } } }), true);
  assert.throws(() => give(store, { from: one, who: { kind: 'agent', id: 'nobody' }, blocks: [] }), /gone/);
  assert.throws(() => give(store, { from: one, who: { kind: 'planet' }, blocks: [] }), /Say who/);
});

test('it goes to the other computer; one with an older Rex Desk keeps the boards it has', () => {
  const { desk: made, store, agent, board, widget, blockOf } = desk(), there = new Store(temporary('gifts-there'));
  const [one, two] = [agent('Writer'), agent('Editor')], id = widget(one); there.nodeId = 'other-computer';
  give(store, { from: one, who: { kind: 'team', id: 'notes' }, blocks: blockOf(one, id) }); change(made, two, board(two), [...board(two)].reverse());
  for (const [kind, key] of [['specialist', one], ['specialist', two], ['widget', id], ['sidegift', store.list('sidegift')[0].id]]) there.applyRemote(kind, key, store.get(kind, key));
  assert.deepEqual(shownOn(there, there.get('specialist', two)), board(two)); assert.equal(there.get('specialist', two).board.length, 7, 'whole for a version that does not know who has it');
});

test('what the person took off stays off after a change on a computer that does not have that widget', () => {
  const { desk: made, store, agent, board, widget, blockOf, has } = desk(), [one, two] = [agent('Writer'), agent('Editor')], id = widget(one);
  give(store, { from: one, who: { kind: 'agent', id: two }, blocks: blockOf(one, id) }); const [gift] = store.list('sidegift');
  change(made, two, board(two), board(two).filter(block => block.data?.widget !== id)); assert.equal(has(id, two), 'no');
  // The other computer has no word of the gift: a running page is never sent there, and a new gift can come later than the board.
  store.delete('sidegift', gift.id); change(made, two, board(two), [...board(two)].reverse());
  store.put('sidegift', gift.id, gift); assert.equal(has(id, two), 'no');
});

test('a gift that found no room on a full board comes when there is room, it was never taken off', () => {
  const { desk: made, store, agent, board, widget, blockOf, has } = desk(), [one, two] = [agent('Writer'), agent('Editor')], id = widget(one);
  const full = Array.from({ length: 20 }, (_, at) => ({ id: `n${at}`, type: `kind-${at}`, size: 's' }));
  made.specialists.update(two, { board: full }); give(store, { from: one, who: { kind: 'all' }, blocks: blockOf(one, id) }); assert.equal(has(id, two), 'no');
  change(made, two, board(two), board(two).slice(1)); assert.equal(has(id, two), 'yes');
});
