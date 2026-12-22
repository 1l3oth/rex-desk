import test from 'node:test';
import assert from 'node:assert/strict';
import { now } from '../src/store.js';
import { createApp } from '../src/server.js';
import { noteId } from '../src/linked-memory.js';
import { knowledgeGraph, memoryGraph } from '../src/knowledge.js';
import { rewriteStart } from '../ui/src/lib/memory-check.ts';
import { temporary } from './helpers.js';

async function desk() {
  const memoryDir = temporary('checkin-memory'), before = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = memoryDir;
  const app = await createApp({ dataDirectory: temporary('checkin'), port: 0, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) });
  const close = async () => { await app.close(); if (before === undefined) delete process.env.REX_DESK_MEMORY; else process.env.REX_DESK_MEMORY = before; };
  app.store.put('specialist', 'a-shop', { id: 'a-shop', name: 'Shop agent', projectSlug: 'shop', createdAt: now() });
  app.store.put('run', 'main-run', { id: 'main-run', role: 'coordinator', main: true, state: 'finished', createdAt: now() });
  return { app, close };
}

test('one "is this right?" card a day for all agents: at most 5 questions, the clash first, none on a day with nothing to ask', async () => {
  const { app, close } = await desk();
  try {
    const { desk: d, store } = app, linked = d.linked;
    assert.equal(d.checkIn.daily(), '', 'nothing to ask, no card');
    const clash = linked.save({ layer: 'user', name: 'Plans', body: 'Ship Monday.\nShip Friday.' });
    store.put('memcheck', 'merge|x', { id: 'merge|x', noteId: clash.id, kind: 'merge', question: 'Two computers changed "Plans" at the same time. Which one is right?', choices: ['Ship Monday.', 'Ship Friday.'], state: 'open', at: now() });
    const suggestion = linked.write({ agent: 'a-shop', project: 'shop', manager: false }, { layer: 'user', name: 'Likes short replies', body: 'Rex likes short replies.' }, { by: 'Shop agent' });
    const trials = [1, 2, 3, 4, 5].map(n => linked.save({ layer: 'agent', scope: 'a-shop', name: `Lesson ${n}`, body: `Try thing ${n}.`, kind: 'lesson', source: n === 1 ? 'teammate' : 'eval', status: 'trial' }));
    linked.save({ layer: 'agent', scope: 'a-shop', name: 'Old rule', body: 'Rarely used but sure.', kind: 'rule', source: 'person' });
    const id = d.checkIn.daily({ at: new Date('2026-12-19T10:00:00') });
    const card = store.get('interaction', id);
    assert.equal(card.parked, true); assert.equal(card.runId, 'main-run');
    assert.match(card.title, /^Is this right\? 5 things your agents are unsure about/);
    assert.deepEqual(card.memoryCheck.items.map(item => item.kind), ['merge', 'suggestion', 'teammate', 'trial', 'trial']);
    assert.deepEqual(card.memoryCheck.items[0].choices, ['Ship Monday.', 'Ship Friday.'], 'a clash card offers both versions to pick from');
    assert.deepEqual([card.memoryCheck.items[1].name, card.memoryCheck.items[1].who, card.memoryCheck.items[1].text], ['Likes short replies', 'Shop agent', 'Rex likes short replies.'], 'the card shows each note by itself, no lookup');
    assert.ok(!card.memoryCheck.items.some(item => item.noteId === noteId('agent', 'a-shop', 'Old rule')), 'a sure rule is never asked about');
    assert.deepEqual(card.request.requestedSchema.properties.q1.options.map(option => option.label), ['Yes', 'No']);
    assert.deepEqual(Object.keys(card.request.requestedSchema.properties), ['q1', 'q2', 'q3', 'q4', 'q5'], 'one question per item, no hidden extra boxes');
    assert.equal(d.checkIn.daily({ at: new Date('2026-12-19T15:00:00') }), '', 'one card a day');

    d.answer(id, { action: 'accept', content: { q1: 'Ship Friday.', q2: 'Rex likes short replies with the answer first.', q3: 'No' } });
    assert.equal(linked.get(clash.id).body, 'Ship Friday.', 'picking a version keeps that one'); assert.equal(linked.get(clash.id).status, 'confirmed'); assert.equal(store.get('memcheck', 'merge|x').state, 'answered');
    assert.equal(linked.get(suggestion.id).body, 'Rex likes short replies with the answer first.'); assert.equal(linked.get(suggestion.id).status, 'confirmed');
    assert.equal(linked.get(trials[0].id).status, 'archived');
    assert.match(linked.get(noteId('agent', 'a-shop', 'Not so: Lesson 1')).body, /^The person said this is wrong, so do not follow it: Try thing 1\./);
    assert.equal(linked.get(trials[1].id).status, 'trial', 'unanswered ones wait for another day');
    assert.ok(!linked.index({ agent: 'a-shop', project: 'shop' }).text.includes('Lesson 1'), 'an archived note leaves the index');

    const next = d.checkIn.daily({ at: new Date('2026-12-20T10:00:00') });
    assert.deepEqual(store.get('interaction', next).memoryCheck.items.map(item => item.noteId).sort(), trials.slice(1).map(note => note.id).sort());
  } finally { await close(); }
});

const check = (store, id, noteId, choices) => store.put('memcheck', id, { id, noteId, kind: 'merge', question: 'Which one is right?', choices, state: 'open', at: now() });
const TEN = new Date('2026-12-22T10:00:00');

test('each side of a clash says which computer it was saved on, and nothing when that is not known', async () => {
  for (const [nodes, want] of [[self => [self, 'n-home'], ['Work PC', 'Home PC']], [self => ['n-gone', self], ['', 'Work PC']], [() => undefined, undefined], [self => [self, self], undefined]]) {
    const { app, close } = await desk();
    try {
      const { desk: d, store } = app; d.peers.save({ name: 'Work PC', peers: [{ id: 'n-home', name: 'Home PC', url: '' }] });
      const note = d.linked.save({ layer: 'user', name: 'Plans', body: 'Ship on Monday.\nShip on Friday.' });
      store.put('memcheck', 'merge|x', { id: 'merge|x', noteId: note.id, kind: 'merge', question: 'Which one is right?', choices: ['Ship on Monday.', 'Ship on Friday.'], nodes: nodes(store.nodeId), state: 'open', at: now() });
      assert.deepEqual(store.get('interaction', d.checkIn.daily({ at: TEN })).memoryCheck.items[0].from, want);
    } finally { await close(); }
  }
});

test('questions of an earlier version: only a real disagreement about the person is asked, once for its note', async () => {
  const { app, close } = await desk();
  try {
    const { desk: d, store } = app, linked = d.linked, both = 'Ship on Monday.\nShip on Friday.', sides = ['Ship on Monday.', 'Ship on Friday.'];
    const real = linked.save({ layer: 'user', name: 'Plans', body: both });
    check(store, 'merge|1', real.id, sides); check(store, 'merge|2', real.id, [...sides].reverse());
    check(store, 'merge|3', linked.save({ layer: 'user', name: 'License', body: 'Free to use.' }).id, ['Free to use.', 'Free  to use. ']);
    check(store, 'merge|4', linked.save({ layer: 'agent', scope: 'a-shop', name: 'Now', body: both }).id, sides);
    check(store, 'merge|5', linked.save({ layer: 'user', name: 'Copy', body: both, source: 'vault' }).id, sides);
    check(store, 'merge|6', linked.save({ layer: 'user', name: 'Settled', body: 'Ship on Friday.' }).id, sides);
    store.put('memnote', real.id.replace('plans', 'joined'), { ...real, id: real.id.replace('plans', 'joined'), name: 'Joined', status: 'asked', source: 'person', by: 'merge' });
    const card = store.get('interaction', d.checkIn.daily({ at: TEN }));
    assert.deepEqual(card.memoryCheck.items.map(item => [item.kind, item.name]), [['merge', 'Plans']]);
    d.answer(card.id, { action: 'accept', content: { q1: card.memoryCheck.items[0].choices[0] } });
    assert.equal(d.checkIn.daily({ at: new Date('2026-12-23T10:00:00') }), '', 'its twin does not come back the next day');
  } finally { await close(); }
});

test('picking a side of a note over 4,000 characters saves all of it, also from a card an earlier version put up', async () => {
  const { app, close } = await desk();
  try {
    const { desk: d, store } = app, linked = d.linked, long = Array.from({ length: 130 }, (_, n) => `Fact ${n} about Rex, number ${n}, as written down.`).join('\n');
    const one = `${long}\nShip on Monday.`, two = `${long}\nShip on Friday.\nAsk Dara about prices.`, joined = `${long}\nShip on Monday.\nShip on Friday.\nAsk Dara about prices.`;
    assert.ok(long.length > 4096);
    const put = name => { const note = linked.save({ layer: 'user', name, body: 'Start.' }); store.put('memnote', note.id, { ...note, body: joined }); check(store, `merge|${name}`, note.id, [one, two]); return note; };
    const first = put('Plans'), card = store.get('interaction', d.checkIn.daily({ at: TEN }));
    assert.deepEqual(card.memoryCheck.items[0].choices, [one, two], 'the card holds both sides whole');
    d.answer(card.id, { action: 'accept', content: { q1: one } });
    assert.equal(linked.get(first.id).body, `${long}\nShip on Monday.\nAsk Dara about prices.`, 'only the other side of the disagreement goes'); assert.equal(linked.get(first.id).status, 'confirmed');
    const twin = put('Food'), start = one.slice(0, 4000), old = { ...card.memoryCheck.items[0], noteId: twin.id, check: 'merge|Food', choices: [start, start] };
    assert.equal(two.slice(0, 4000), start); d.checkIn.answered({ memoryCheck: { items: [old] } }, { action: 'accept', content: { q1: start } });
    assert.equal(linked.get(twin.id).body, joined, 'cut to the same text on an old card: nobody can tell which, so nothing is saved'); assert.equal(store.get('memcheck', 'merge|Food').state, 'open');
    const second = put('Trips'), cut = [one, `${two.replace(long, `Start.\n${long}`)}`].map(text => text.slice(0, 4000));
    const item = { ...card.memoryCheck.items[0], noteId: second.id, check: 'merge|Trips', choices: cut };
    d.checkIn.answered({ memoryCheck: { items: [item] } }, { action: 'accept', content: { q1: cut[1] } });
    assert.equal(linked.get(second.id).body, `${long}\nShip on Friday.\nAsk Dara about prices.`);
  } finally { await close(); }
});

test('Rewrite starts from the whole note: the joined one, and also on a suggestion card an earlier version put up', async () => {
  const { app, close } = await desk();
  try {
    const { desk: d, store } = app, linked = d.linked, long = Array.from({ length: 30 }, (_, n) => `Fact ${n} about how Rex likes to work, line ${n}.`).join('\n');
    const joined = linked.save({ layer: 'user', name: 'Plans', body: 'Ship on Monday.\nShip on Friday.\nAllergic to peanuts.' });
    check(store, 'merge|1', joined.id, ['Ship on Monday.', 'Ship on Friday.\nAllergic to peanuts.']);
    const idea = linked.write({ agent: 'a-shop', project: 'shop', manager: false }, { layer: 'user', name: 'How Rex works', body: long }, { by: 'Shop agent' });
    const id = d.checkIn.daily({ at: TEN }), fresh = store.get('interaction', id); assert.ok(long.length > 1000);
    assert.deepEqual(fresh.memoryCheck.items.map(rewriteStart), [joined.body, long]);
    const old = fresh.memoryCheck.items.map(({ full, ...item }) => { void full; return item; }); // As an earlier version made it.
    store.put('interaction', id, { ...fresh, memoryCheck: { items: old } }); await d.checkIn.tidy();
    const start = store.get('interaction', id).memoryCheck.items.map(rewriteStart); assert.deepEqual(start, [joined.body, long]);
    d.answer(id, { action: 'accept', content: { q1: start[0].replace('Ship on Monday.\nShip on Friday.', 'Ship on Tuesday.'), q2: `${start[1]}\nOne more.` } });
    assert.equal(linked.get(joined.id).body, 'Ship on Tuesday.\nAllergic to peanuts.'); assert.equal(linked.get(idea.id).body, `${long}\nOne more.`);
  } finally { await close(); }
});

test('two disagreements on one note are asked one after the other; "Yes" closes only the one that was asked, and its twin', async () => {
  const { app, close } = await desk();
  try {
    const { desk: d, store } = app, note = d.linked.save({ layer: 'user', name: 'Plans', body: 'Ship on Monday.\nShip on Friday.\nWants dark mode.\nWants light mode.' });
    const days = ['Ship on Monday.', 'Ship on Friday.'], looks = ['Wants dark mode.', 'Wants light mode.'];
    check(store, 'merge|1', note.id, days); check(store, 'merge|2', note.id, [...days].reverse()); check(store, 'merge|3', note.id, looks);
    const first = store.get('interaction', d.checkIn.daily({ at: TEN })); assert.equal(first.memoryCheck.items.length, 1);
    d.answer(first.id, { action: 'accept', content: { q1: 'Yes' } });
    const open = store.list('memcheck').filter(entry => entry.state === 'open').map(entry => entry.id), askedLooks = first.memoryCheck.items[0].check === 'merge|3';
    assert.deepEqual(open, askedLooks ? ['merge|1', 'merge|2'] : ['merge|3']);
    const second = store.get('interaction', d.checkIn.daily({ at: new Date('2026-12-23T10:00:00') })); assert.equal(second.memoryCheck.items.length, 1);
  } finally { await close(); }
});

test('2,000 needless open questions are closed once, in small steps, with no note changed; a waiting card loses them', async () => {
  const { app, close } = await desk();
  try {
    const { desk: d, store } = app, linked = d.linked, notes = [], text = 'A line of the notes vault. '.repeat(40);
    const real = linked.save({ layer: 'user', name: 'Plans', body: 'Ship on Monday.\nShip on Friday.' });
    const page = linked.save({ layer: 'user', name: 'Page', body: text, source: 'vault' }), many = [];
    for (let n = 0; n < 2000; n++) {
      const note = { ...page, id: `user::page-${n}`, name: `Page ${n}`, body: `${text}\n${n}` }, id = `merge|${n}`; notes.push(note.id);
      many.push({ kind: 'memnote', id: note.id, value: note }, { kind: 'memcheck', id, value: { id, noteId: note.id, kind: 'merge', question: 'Which one is right?', choices: [text, note.body], state: 'open', at: now() } });
    }
    store.putMany(many);
    check(store, 'merge|real', real.id, ['Ship on Monday.', 'Ship on Friday.']);
    store.put('memcheck', 'merge|early', { ...store.get('memcheck', 'merge|0'), id: 'merge|early', sure: true });
    const item = (field, noteId, id) => ({ field, key: `check:${id}`, noteId, kind: 'merge', check: id, choices: ['cut', 'short'] }), ask = fields => ({ kind: 'question', title: 'Is this right?', request: { requestedSchema: { type: 'object', properties: Object.fromEntries(fields.map(field => [field, { type: 'string', maxLength: 4000 }])), required: [] } } });
    const some = d.beginAsk('main-run', { ...ask(['q1', 'q2']), memoryCheck: { items: [item('q1', notes[0], 'merge|0'), item('q2', real.id, 'merge|real')] } }, { parked: true }).id;
    const none = d.beginAsk('main-run', { ...ask(['q1']), memoryCheck: { items: [item('q1', notes[1], 'merge|1')] } }, { parked: true }).id;
    const before = JSON.stringify([store.list('memnote'), store.list('memversion')]);

    const closed = await d.checkIn.tidy();
    assert.equal(closed, 2000); assert.deepEqual(store.list('memcheck').filter(entry => entry.state === 'open').map(entry => entry.id).sort(), ['merge|early', 'merge|real'], 'one made by this version waits for its joined note');
    assert.equal(JSON.stringify([store.list('memnote'), store.list('memversion')]), before, 'no note and no version changed');
    const card = store.get('interaction', some);
    assert.deepEqual(card.memoryCheck.items.map(entry => [entry.field, entry.choices]), [['q2', ['Ship on Monday.', 'Ship on Friday.']]], 'what stays is shown whole');
    assert.deepEqual(Object.keys(card.request.requestedSchema.properties), ['q2']); assert.match(card.title, /1 thing /);
    assert.equal(store.get('interaction', none).state, 'expired', 'nothing left, no card');
    assert.equal(d.checkIn.tidy(), null, 'once');
  } finally { await close(); }
});

test('the graph comes from the database: every note and link with the time it appeared, wanted notes faint, no vault cap', async () => {
  const { app, close } = await desk();
  try {
    const linked = app.desk.linked;
    linked.save({ layer: 'user', name: 'Plans', body: 'See [[Ideas]] and [[Someday]].' });
    linked.save({ layer: 'user', name: 'Ideas', body: 'Plain.' });
    linked.save({ layer: 'agent', scope: 'a-shop', name: 'Cart', body: 'Alone.' });
    linked.save({ layer: 'agent', scope: 'a-shop', name: 'Gone', body: 'x', kind: 'lesson' }); linked.setStatus(noteId('agent', 'a-shop', 'Gone'), 'archived');
    const memory = memoryGraph(linked);
    assert.deepEqual(memory.nodes.map(node => node.kind).sort(), ['note', 'note', 'note', 'wanted']);
    assert.ok(memory.nodes.every(node => node.at), 'every light has a time');
    assert.equal(memory.links.length, 2);
    const graph = await knowledgeGraph({ name: 'Rex', agents: [{ id: 'a-shop', name: 'Shop agent', project: 'shop', lessons: ['An old card lesson'] }], profile: { sections: [{ title: 'Likes', items: ['Tea'] }] }, memory });
    assert.equal(graph.memory, true);
    assert.ok(!graph.nodes.some(node => node.kind === 'fact' || node.label === 'An old card lesson'), 'facts and lessons come from the notes now, not twice');
    assert.ok(graph.links.some(([from, to]) => from === 'agent:a-shop' && to === `mem:${noteId('agent', 'a-shop', 'Cart')}`), 'an unlinked note hangs on its agent');
    assert.ok(graph.links.some(([from, to]) => from === 'brain' && to === `mem:${noteId('user', '', 'Plans')}`) === false, 'a linked note needs no hub line');
  } finally { await close(); }
});
