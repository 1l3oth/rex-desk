import test from 'node:test';
import assert from 'node:assert/strict';
import { around, countsOf, desksOf, halves, linesOf, pairUp, perLine, sameDesk, shortName, sizesFor } from '../ui/src/lib/desks.ts';

const agent = (id, more = {}) => ({ id, name: `${id} Agent`, projectSlug: 'notes-app', status: { state: 'idle' }, ...more });
const team = (key, count) => ({ key, list: Array.from({ length: count }, (_, at) => at) });
const seat = (id, more = {}) => ({ id, name: id, agent: {}, mood: 'asleep', text: '', dot: '', unread: 0, active: false, apart: '', hidden: false, warm: '', ttl: 0, clones: [], ...more });

test('every agent has one seat: pinned first, then groups, teams by name, agents of no project, other computers', () => {
  const agents = [agent('a'), agent('b'), agent('c', { projectSlug: '' }), agent('d', { projectSlug: 'app' }), agent('e'), agent('f', { remote: true, device: 'Work PC' }), agent('g', { status: { state: 'offline' }, device: 'Old PC' }), agent('h')];
  const desks = desksOf(agents, { agents: { pins: ['e', 'gone'], order: ['b'] }, groups: [{ id: 'g1', name: 'Design', agents: ['h', 'e', 'h'] }, { id: 'g2', name: 'Later', agents: [] }, { id: '', name: 'No id' }] });
  assert.deepEqual(desks.map(desk => [desk.kind, desk.name, desk.list.map(one => one.id).join()]), [
    ['pinned', '', 'e'], ['group', 'Design', 'h'], ['group', 'Later', ''], ['team', 'App', 'd'], ['team', 'Notes App', 'b,a'], ['other', '', 'c'], ['away', 'Old PC', 'g'], ['away', 'Work PC', 'f'],
  ]);
  assert.equal(new Set(desks.map(desk => desk.key)).size, desks.length, 'each desk has a key of its own');
  assert.deepEqual(desksOf([]), []);
});

test('the short name under a face is its last word without Agent or Bot', () => {
  for (const [name, short] of [['App Agent', 'App'], ['Code Reviewer', 'Reviewer'], ['TemplateTiktok_ReelHome', 'ReelHome'], ['Release_Agent', 'Release'], ['Agent', 'Agent'], ['Agent 2', 'Agent 2'], ['App Agent 2', 'App 2'], ['កម្មវិធី Agent', 'កម្មវិធី'], ['', '']]) assert.equal(shortName(name), short, name);
});

test('small desks stand two and two, and an open one takes the whole width', () => {
  const desks = pairUp([team('a', 2), team('b', 5), team('c', 3), team('d', 0), team('e', 8), team('f', 1), team('g', 1)]);
  assert.equal(desks.map(desk => desk.key).join(''), 'acbdfeg');
  assert.equal([...halves(desks, () => false)].join(''), 'acdf', 'one without a neighbour is wide');
  assert.equal([...halves(desks, key => key === 'c')].join(''), 'df');
});

test('a big team stands in lines', () => {
  assert.deepEqual([0, 1, 7, 8, 12, 20].map(count => [linesOf(count), perLine(count)]), [[1, 1], [1, 1], [1, 7], [2, 4], [2, 6], [3, 7]]);
});

test('few desks get big faces with names, many get small ones, and never smaller than 34 px', () => {
  const few = sizesFor(560, [team('a', 5), team('b', 4)]), some = sizesFor(560, [1, 2, 3, 4, 5, 6, 7].map(key => team(`${key}`, 5))), many = sizesFor(400, [...Array(12).keys()].map(key => team(`${key}`, 5)));
  assert.deepEqual([few.face, few.named], [48, true]); assert.ok(few.gap > 13);
  assert.ok(some.face >= 34 && some.face < 48); assert.deepEqual([many.face, many.named, many.gap], [34, false, 13]);
  assert.deepEqual([sizesFor(560, [team('a', 20)]).named, sizesFor(190, [team('a', 20)]).named], [true, false], 'lines of faces need room for their names too'); assert.equal(sizesFor(0, []).face, 34);
});

test('the front of a desk counts clones as work and says the most urgent things', () => {
  const clone = mood => ({ id: 'x', agent: {}, mood, task: null, active: false });
  assert.deepEqual(countsOf([seat('a', { mood: 'working', clones: [clone('working'), clone('asleep')] }), seat('b', { mood: 'waiting' }), seat('c', { mood: 'here', dot: 'good' })]), { waiting: 1, working: 2, stopped: 0, online: true, away: false });
  assert.equal(countsOf([seat('a', { mood: 'away' })]).away, true); assert.equal(countsOf([]).away, false);
});

test('faces sit around a round table, the nearer the bigger, and one of them at the back', () => {
  for (const count of [1, 2, 3, 5, 8]) {
    const seats = around(count, 70, 27);
    assert.equal(seats.length, count); assert.equal(seats.some(one => !one.front), count !== 2, `${count}: somebody sits behind the table, and two face each other`);
    assert.ok(seats.every(one => Math.abs(one.x) <= 70 && Math.abs(one.y) <= 27 && one.scale >= 0.88 && one.scale <= 1));
    assert.equal(new Set(seats.map(one => `${one.x} ${one.y}`)).size, count, 'nobody on the same chair');
  }
});

test('a desk is drawn again only when somebody at it changed', () => {
  const face = {}, clone = { id: 'x', agent: {}, mood: 'working', task: null, active: false }, desk = (...list) => ({ key: 'a', kind: 'team', id: 'a', name: 'A', list });
  assert.ok(sameDesk(desk(seat('a', { agent: face, clones: [clone] })), desk(seat('a', { agent: face, clones: [{ ...clone }] }))));
  for (const more of [{ mood: 'working' }, { agent: {} }, { unread: 1 }, { active: true }, { clones: [] }, { clones: [{ ...clone, mood: 'waiting' }] }]) assert.ok(!sameDesk(desk(seat('a', { agent: face, clones: [clone] })), desk(seat('a', { agent: face, clones: [clone], ...more }))), JSON.stringify(Object.keys(more)));
});
