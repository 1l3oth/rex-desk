import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { BOARD, boardForAll, boardOf, cleanBoard, mergeBoard, setBoardForAll } from '../src/side-board.js';
import { temporary } from './helpers.js';

const block = (type, more = {}) => ({ id: type, type, size: 'm', view: 'line', look: 'glass', colour: 'grey', ...more });

function desk() {
  const projects = temporary('board-projects'), folder = path.join(projects, 'notes');
  mkdirSync(path.join(folder, '.git'), { recursive: true });
  writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: 'notes' }));
  const store = new Store(temporary('board')), made = new Desk(store, { root: temporary('board-root'), memoryDirectory: temporary('board-memory') });
  made.memory.scan({ roots: [projects] });
  const agent = name => made.specialists.create({ name, projectSlug: 'notes' });
  return { desk: made, store, agent };
}

test('a board keeps what it knows, puts wrong words right and holds on to blocks of a newer Rex Desk', () => {
  const [first, newer, twin] = cleanBoard([
    block('now', { size: 'huge', look: 'neon', colour: 'pink', onclick: 'x' }),
    block('weather', { view: 'next-week', data: { place: 'Phnom Penh', days: 7, deep: { list: [1, true, null] } } }),
    block('now', { data: 'words' }),
  ]);
  assert.deepEqual(first, { id: 'now', type: 'now', size: 'm', view: 'line', look: 'glass', colour: 'grey' });
  assert.deepEqual(newer, block('weather', { view: 'next-week', data: { place: 'Phnom Penh', days: 7, deep: { list: [1, true, null] } } }));
  assert.notEqual(twin.id, 'now', 'two blocks never share an id');
  assert.equal(twin.data, undefined);
  assert.deepEqual(cleanBoard(cleanBoard([first, newer, twin])), [first, newer, twin], 'saving twice changes nothing');
  assert.deepEqual(cleanBoard([]), [], 'an empty board is a board');
  assert.equal(cleanBoard(null), null);
});

test('a board has limits', () => {
  const many = Array.from({ length: BOARD.blocks + 1 }, (_, at) => block('notes', { id: `n${at}` }));
  assert.throws(() => cleanBoard(many), /at most 20 blocks/);
  assert.equal(cleanBoard(many.slice(1)).length, BOARD.blocks);
  assert.throws(() => cleanBoard('now'), /list of blocks/);
  assert.throws(() => cleanBoard([null]), /needs a type/);
  assert.throws(() => cleanBoard([block('<b>')]), /needs a type/);
  const long = 'ខ្មែរ'.repeat(3000);
  assert.equal(cleanBoard([block('notes', { data: { text: long.slice(0, 100) } })])[0].data.text, long.slice(0, 100));
  assert.equal(cleanBoard([block('notes', { data: { text: 'x'.repeat(9000) } })])[0].data.text.length, BOARD.text);
  assert.throws(() => cleanBoard([block('notes', { data: { text: long } }), block('notes', { id: 'b', data: { text: long } })]), /too much text/);
  const odd = JSON.parse('{"__proto__":{"admin":true},"constructor":"x","fine":1}');
  assert.deepEqual(Object.keys(cleanBoard([block('notes', { data: odd })])[0].data), ['fine']);
});

test('every agent has its own board, and an update of anything else leaves it alone', () => {
  const { desk: made, agent } = desk(), one = agent('Writer'), two = agent('Editor'), board = [block('files', { size: 's' }), block('now')];
  made.specialists.update(one.id, { board });
  made.specialists.update(one.id, { rules: 'Write short.' });
  made.specialists.rename(one.id, 'Author');
  const shown = made.snapshot();
  assert.deepEqual(shown.specialists.find(item => item.id === one.id).board, board);
  assert.equal(shown.specialists.find(item => item.id === two.id).board, undefined);
  assert.equal(shown.sideBoard, null, 'nobody made a default yet');
  made.specialists.update(one.id, { board: null });
  assert.equal('board' in made.specialists.get(one.id), false, 'back to the default');
});

test('one board for all agents takes the own boards away, and Undo gives them back', () => {
  const { desk: made, store, agent } = desk(), one = agent('Writer'), two = agent('Editor'), three = agent('Artist');
  const own = [block('now')], other = [block('about')], all = [block('messages'), block('now')];
  made.specialists.update(one.id, { board: own }); made.specialists.update(two.id, { board: other });
  const before = setBoardForAll(store, { board: all });
  assert.deepEqual(before, { board: null, own: { [one.id]: own, [two.id]: other } });
  assert.deepEqual(made.snapshot().sideBoard, all);
  for (const item of [one, two, three]) assert.equal(made.specialists.get(item.id).board, undefined);
  assert.throws(() => setBoardForAll(store, { board: 'x' }), /list of blocks/);
  assert.deepEqual(boardForAll(store), all, 'a wrong board changes nothing');
  assert.deepEqual(setBoardForAll(store, before), { board: all, own: {} });
  assert.equal(boardForAll(store), null);
  assert.deepEqual([one, two, three].map(item => made.specialists.get(item.id).board), [own, other, undefined]);
});

test('a board for all agents that stops in the middle changes nothing', () => {
  const { desk: made, store, agent } = desk(), one = agent('Writer'), two = agent('Editor'), own = [block('now')], put = store.put;
  for (const item of [one, two]) made.specialists.update(item.id, { board: own });
  let saved = 0;
  store.put = function stops(...given) { if (++saved === 3) throw new Error('The disk is full.'); return put.apply(this, given); };
  assert.throws(() => setBoardForAll(store, { board: [block('files')] }), /disk is full/);
  store.put = put;
  assert.equal(boardForAll(store), null);
  assert.deepEqual([one, two].map(item => made.specialists.get(item.id).board), [own, own]);
});

test('a board from before the Gallery gets it once, after Messages; taken off, it stays off', () => {
  const { desk: made, store, agent } = desk(), one = agent('Writer'), types = board => board.map(item => item.type).join(' ');
  const old = [block('terminal', { size: 's' }), block('messages', { size: 'l', colour: 'blue' }), block('made', { id: 'w-1', data: { widget: 'w-1' } }), block('now')];
  const shown = (from = made) => from.snapshot().specialists.find(item => item.id === one.id).board;
  store.put('specialist', 'main', { id: 'main', kind: 'main', name: 'Rex Agent' });
  const was = (id, board) => store.put('specialist', id, { ...store.get('specialist', id), boardVersion: undefined, board });
  was(one.id, old); was('main', old); store.put('sideboard', 'all', { id: 'all', board: [block('now'), block('about')] });
  assert.equal(types(shown()), 'terminal messages gallery made now'); assert.equal(types(made.snapshot().mainAgent.board), 'terminal messages gallery made now');
  assert.deepEqual(shown().filter(item => item.type !== 'gallery'), old, 'nothing else moved or changed');
  assert.equal(shown().find(item => item.type === 'gallery').size, 'm');
  assert.equal(types(made.snapshot().sideBoard), 'now gallery about', 'without Messages it stands after Now');

  made.specialists.update(one.id, { board: old }); assert.deepEqual(shown(), old, 'the person took it off');
  made.specialists.update(one.id, { rules: 'Write short.' });
  const again = new Desk(store, { root: temporary('board-again'), memoryDirectory: temporary('board-memory') }); assert.deepEqual(shown(again), old, 'also after a new start');
  const there = new Store(temporary('board-there')); there.nodeId = 'other-computer'; there.applyRemote('specialist', one.id, store.get('specialist', one.id));
  assert.deepEqual(boardOf(there.get('specialist', one.id)), old, 'and on the other computer');

  was('main', old); const undo = setBoardForAll(store, { board: [block('now')] }); assert.equal(types(made.snapshot().sideBoard), 'now');
  assert.equal(types(undo.own.main), 'terminal messages gallery made now', 'Undo gives back what was on screen');
  const full = Array.from({ length: BOARD.blocks }, (_, at) => block('notes', { id: `n${at}` }));
  was(one.id, full); assert.deepEqual(shown(), full, 'a full board stays as it is');
});

test('the board goes to the other computer, and an older Rex Desk there that saves the agent keeps it', () => {
  const here = desk(), there = new Store(temporary('board-there')), one = here.agent('Writer'), board = [block('weather', { view: 'rain' })], all = [block('now')];
  there.nodeId = 'other-computer';
  here.desk.specialists.update(one.id, { board }); here.store.put('sideboard', 'all', { id: 'all', board: all, boardVersion: 2 });
  for (const [kind, id] of [['specialist', one.id], ['sideboard', 'all']]) there.applyRemote(kind, id, here.store.get(kind, id));
  assert.deepEqual(boardForAll(there), all);
  const old = there.get('specialist', one.id); there.put('specialist', one.id, { ...old, rules: 'From an older version.' });
  here.store.applyRemote('specialist', one.id, there.get('specialist', one.id));
  assert.equal(here.desk.specialists.get(one.id).rules, 'From an older version.');
  assert.deepEqual(here.desk.specialists.get(one.id).board, board);
});

test('what one window changed is put onto what the other one changed meanwhile', () => {
  const base = ['now', 'messages', 'files', 'terminal', 'about'].map(type => block(type)), ids = list => list.map(one => one.id).join(' ');
  const pick = (...names) => names.map(name => base.find(one => one.id === name)), without = name => base.filter(one => one.id !== name);
  assert.equal(ids(mergeBoard(base, without('files'), without('about'))), 'now messages terminal', 'both removals');
  const other = pick('about', 'now', 'messages', 'files', 'terminal');
  assert.equal(ids(mergeBoard(base, pick('now', 'files', 'terminal', 'messages', 'about'), other)), 'about now files terminal messages', 'both moves');
  assert.equal(ids(mergeBoard(base, without('files'), other)), 'about now messages terminal', 'a move and a removal');
  const blue = base.map(one => one.id === 'now' ? { ...one, colour: 'blue' } : one), large = base.map(one => one.id === 'now' ? { ...one, size: 'l' } : one);
  assert.deepEqual(mergeBoard(base, blue, large)[0], block('now', { size: 'l', colour: 'blue' }), 'two things of one block');
  assert.equal(ids(mergeBoard(base, blue, without('now'))), 'messages files terminal about', 'one that was taken away stays away');
  assert.equal(ids(mergeBoard(without('files'), base, pick('now', 'messages', 'terminal'))), 'now messages files terminal', 'Undo of a removal gives only that back');
  assert.equal(ids(mergeBoard(base, [block('page'), ...base], without('now'))), 'page messages files terminal about', 'a new one in front');
  assert.equal(ids(mergeBoard(base, [], [...base, block('page')])), 'page', 'an emptied board keeps what came meanwhile');
});

test('a late window changes only what it changed, for one agent, a clone and for all; pinned blocks stand first', () => {
  const { desk: made, store, agent } = desk(), one = agent('Writer'), base = ['now', 'messages', 'about'].map(type => block(type)), ids = list => list.map(item => item.id).join(' ');
  made.specialists.update(one.id, { board: base });
  made.specialists.update(one.id, { board: base.slice(1), base }); made.specialists.update(one.id, { board: base.slice(0, 2), base });
  assert.equal(ids(made.specialists.get(one.id).board), 'messages');
  assert.equal('base' in made.specialists.get(one.id), false);
  const pinned = [block('now'), block('messages', { pinned: true }), block('about', { pinned: 'yes' })];
  made.specialists.update(one.id, { board: pinned });
  assert.deepEqual(made.specialists.get(one.id).board, [block('messages', { pinned: true }), block('now'), block('about')]);
  setBoardForAll(store, { board: base });
  setBoardForAll(store, { board: base.slice(1), base, of: one.id }); setBoardForAll(store, { board: base.slice(0, 2), base, of: one.id });
  assert.equal(ids(boardForAll(store)), 'messages');
  made.specialists.update(one.id, { board: null, base: boardForAll(store) });
  assert.equal('board' in made.specialists.get(one.id), false, 'the way back to no own board');
});

test('the Gallery that arrives leaves pinned and moved blocks as they are, and taken off in one window it stays off in the other', () => {
  const { desk: made, store, agent } = desk(), one = agent('Writer'), ids = list => list.map(item => `${item.id}${item.pinned ? '*' : ''}`).join(' ');
  const old = [block('messages', { pinned: true }), block('files', { pinned: true, size: 's' }), block('about'), block('now')];
  const before = () => store.put('specialist', one.id, { ...store.get('specialist', one.id), boardVersion: undefined, board: old });
  const shown = (id = one.id) => made.snapshot().specialists.find(item => item.id === id).board, save = (board, base) => made.specialists.update(one.id, { board, base });
  before(); const base = shown(); assert.equal(ids(base), 'messages* files* gallery about now');
  assert.deepEqual(base.filter(item => item.type !== 'gallery'), old, 'nothing else moved or changed');

  save(base.filter(item => item.type !== 'gallery'), base); assert.deepEqual(shown(), old, 'one window takes it off');
  save([...base.filter(item => item.id !== 'now').slice(0, 2), base.at(-1), ...base.slice(2, 4)], base);
  assert.equal(ids(shown()), 'messages* files* now about', 'the other one still shows it and moves a block');
  save(base.map(item => item.id === 'about' ? { ...item, pinned: true } : item), base);
  assert.equal(ids(shown()), 'messages* files* about* now', 'and pins one');

  before(); save([old[0], old[1], old[3], old[2]], old);
  assert.equal(ids(shown()), 'messages* files* gallery now about', 'a window from before it came moves a block, and the Gallery is still there');
  before(); setBoardForAll(store, { board: base.filter(item => item.type !== 'gallery'), base, of: one.id });
  assert.deepEqual(boardForAll(store), old, 'the same for all agents');
});
