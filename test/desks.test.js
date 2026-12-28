import test from 'node:test';
import assert from 'node:assert/strict';
import { around, countsOf, desksOf, reach, sameDesk, seating, shortName } from '../ui/src/lib/desks.ts';

const agent = (id, more = {}) => ({ id, name: `${id} Agent`, projectSlug: 'notes-app', status: { state: 'idle' }, ...more });
const team = (key, count, name = 'Tester') => ({ key, list: Array.from({ length: count }, () => ({ name })) });
// A list as wide as the real one, with letters of 6 px.
const sit = (desks, more = {}) => seating(desks, { wide: 274, height: 560, word: text => text.length * 6, open: () => false, ...more });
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
  const desks = [team('a', 2), team('b', 5), team('c', 2), team('d', 0), team('e', 8), team('f', 1), team('g', 1)], { shown, half } = sit(desks);
  assert.equal(shown.map(desk => desk.key).join(''), 'acbdfeg');
  assert.equal([...half].join(''), 'acdf', 'one without a neighbour is wide');
  assert.equal([...sit(desks, { open: key => key === 'c' }).half].join(''), 'df');
  assert.equal(sit([team('a', 2, 'Coordinator'), team('b', 2)]).half.size, 0, 'a name that would be cut on half a desk gets a whole one');
});

test('every name is whole: a team stands in as many lines as its names need, five in a line at most', () => {
  const per = (count, name) => sit([team('a', count, name)]).line.get('a');
  assert.deepEqual([0, 1, 5, 6, 8, 12, 20].map(count => per(count)), [1, 1, 5, 3, 4, 4, 5]);
  assert.deepEqual(['Coordinator', 'TemplateDesigner'].map(name => per(5, name)), [3, 2]);
  assert.equal(per(5, 'x'.repeat(80)), 2, 'one endless name does not put everybody in a line of their own');
  for (const name of ['Tester', 'Reviewer', 'Coordinator']) for (const count of [1, 2, 3, 5, 9]) { const seats = sit([team('a', count, name), team('b', 1)]); assert.ok(seats.cell('a') >= name.length * 6, `${count} x ${name}`); }
});

test('few desks get big faces, many get small ones and the list scrolls, but never smaller than 34 px', () => {
  const few = sit([team('a', 5), team('b', 4)]), some = sit([1, 2, 3, 4, 5, 6].map(key => team(`${key}`, 5))), many = sit([...Array(12).keys()].map(key => team(`${key}`, 5)), { height: 400 });
  assert.equal(few.face, 48); assert.ok(few.gap > 13); assert.ok(some.face >= 34 && some.face < 48); assert.deepEqual([many.face, many.gap], [34, 13]);
  assert.equal(sit([], { height: 0, wide: 0 }).face, 34); assert.equal(sit([team('a', 3)], { wide: 0 }).half.size, 0, 'before anything is measured');
});

test('the small copies around a head never stand over the face beside it', () => {
  for (const [cell, big] of [[52.4, 48], [59.6, 48], [59.6, 34], [87, 48], [131, 48], [262, 40]]) {
    const side = reach(cell, big), face = Math.min(big, cell - 14); assert.ok(side >= 20 && side <= 90, `${cell}: ${side}`);
    if (side < 90) assert.ok(Math.sin(side * Math.PI / 180) * (face / 2 + 7) + 11.5 <= cell / 2, `${cell} ${big}`);
  }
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
