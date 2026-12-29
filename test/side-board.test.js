import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { BOARD, boardForAll, cleanBoard, setBoardForAll } from '../src/side-board.js';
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

test('the board goes to the other computer, and an older Rex Desk there that saves the agent keeps it', () => {
  const here = desk(), there = new Store(temporary('board-there')), one = here.agent('Writer'), board = [block('weather', { view: 'rain' })], all = [block('now')];
  there.nodeId = 'other-computer';
  here.desk.specialists.update(one.id, { board }); here.store.put('sideboard', 'all', { id: 'all', board: all });
  for (const [kind, id] of [['specialist', one.id], ['sideboard', 'all']]) there.applyRemote(kind, id, here.store.get(kind, id));
  assert.deepEqual(boardForAll(there), all);
  const old = there.get('specialist', one.id); there.put('specialist', one.id, { ...old, rules: 'From an older version.' });
  here.store.applyRemote('specialist', one.id, there.get('specialist', one.id));
  assert.equal(here.desk.specialists.get(one.id).rules, 'From an older version.');
  assert.deepEqual(here.desk.specialists.get(one.id).board, board);
});
