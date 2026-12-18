import test from 'node:test';
import assert from 'node:assert/strict';
import { now } from '../src/store.js';
import { createApp } from '../src/server.js';
import { noteId } from '../src/linked-memory.js';
import { knowledgeGraph, memoryGraph } from '../src/knowledge.js';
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
