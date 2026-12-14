import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { temporary } from './helpers.js';

// L745: an agent that shares several pieces for the person's OK gets one question per piece, each answered on its own.
async function setup() {
  const store = new Store(temporary('review-pieces')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  const task = await desk.localTasks.create({ title: 'Four fixes' }, { by: 'you' });
  const steps = desk.memory.playbook(task.projectSlug || '', task.playbook).steps, ok = steps.find(step => step.signal === 'answered');
  desk.localTasks.moveStep(task.id, ok.id, { by: 'test', steps });
  store.put('run', 'chat', { id: 'chat', role: 'specialist', state: 'finished', execution: 'headless', taskId: task.id, createdAt: new Date().toISOString() });
  const folder = temporary('review-files'), file = name => { const full = path.join(folder, `${name}.png`); writeFileSync(full, 'png'); return full; };
  const share = (title, more = {}) => desk.shareEvidence('chat', { file: file(title.replace(/\W+/g, '-')), title, needsOk: true, ...more });
  const waiting = () => store.list('interaction').filter(item => item.kind === 'review' && item.state === 'pending');
  const stepName = () => desk.localTasks.taskStep(store.get('task', task.id), steps).step?.name || steps[desk.localTasks.taskStep(store.get('task', task.id), steps).index]?.name;
  desk.resume = async (runId, { prompt }) => { (desk.told ||= []).push(prompt); };
  return { store, desk, task, share, waiting, stepName, okName: ok.name };
}

test('four shared pieces wait as four questions; OK one and change one, the other two still wait and the task does not move on', async () => {
  const { desk, share, waiting, stepName, okName } = await setup();
  for (const title of ['Cart total', 'Login button', 'Menu order', 'Dark header']) share(title);
  const four = waiting();
  assert.equal(four.length, 4, 'one question per piece, so the count is the real number waiting');
  assert.deepEqual(four.map(item => item.request.pictures.length), [1, 1, 1, 1]);
  assert.ok(four.every(item => /Is this OK\? #L\d+ (Cart total|Login button|Menu order|Dark header)$/.test(item.title)), 'each title names its own piece');
  const byTitle = title => four.find(item => item.title.endsWith(title));
  desk.answer(byTitle('Cart total').id, { action: 'accept', content: {} });
  assert.equal(stepName(), okName, 'an OK on one piece never moves the task on while others wait');
  desk.answer(byTitle('Login button').id, { action: 'accept', content: { change: 'Make it bigger' } });
  assert.equal(waiting().length, 2);
  assert.match(desk.told[0], /"Is this OK\? #L\d+ Cart total" \(\/artifacts\/chat\/[^)]+Cart-total\.png\) and said OK to that one/);
  assert.match(desk.told[1], /Login button.*wants changes to that one: Make it bigger/);
});

test('OK all answers every waiting piece, tells the agent once with each named, and moves the task on only when nothing waits on a change', async () => {
  const { desk, share, waiting, stepName, okName } = await setup();
  for (const title of ['One', 'Two', 'Three']) share(title);
  const first = waiting().find(item => item.title.endsWith('One')), rest = waiting().filter(item => item !== first);
  desk.answer(first.id, { action: 'accept', content: { change: 'Fix the gap' } });
  desk.okAll(rest.map(item => item.id));
  assert.equal(waiting().length, 0);
  assert.equal(desk.told.length, 2, 'the change, then one message for OK all');
  assert.match(desk.told[1], /said OK to each:\n- "Is this OK\? #L\d+ (Two|Three)".*\n- "Is this OK\? #L\d+ (Two|Three)"/);
  assert.equal(stepName(), okName, 'a piece that still needs changes keeps the task on Your OK');
  share('One');
  desk.answer(waiting()[0].id, { action: 'accept', content: {} });
  assert.notEqual(stepName(), okName, 'the corrected piece got its OK, so every piece is OK and the task moves on');
  assert.throws(() => desk.okAll(rest.map(item => item.id)), /Nothing is waiting/);
});

test('before and after of one change stay one question only when the agent names the group; a corrected share replaces the waiting one', async () => {
  const { share, waiting } = await setup();
  share('Header before', { group: 'Header fix' }); share('Header after', { group: 'Header fix' });
  share('Footer');
  assert.equal(waiting().length, 2);
  const grouped = waiting().find(item => item.request.group === 'Header fix');
  assert.deepEqual(grouped.request.pictures.map(picture => picture.title), ['Header before', 'Header after']);
  assert.match(grouped.title, /Is this OK\? #L\d+ Header fix$/);
  const footer = waiting().find(item => !item.request.group), oldUrl = footer.request.pictures[0].url;
  share('Footer', { note: 'second try' });
  assert.equal(waiting().length, 2, 'the corrected piece replaces the one still waiting, never adds another');
  const again = waiting().find(item => item.id === footer.id);
  assert.equal(again.request.pictures.length, 1); assert.notEqual(again.request.pictures[0].url, oldUrl); assert.equal(again.request.pictures[0].note, 'second try');
  share('Header after', { group: 'Header fix' });
  assert.equal(waiting().find(item => item.id === grouped.id).request.pictures.length, 2, 'a corrected picture in a group replaces its own place');
});

test('questions joined before the update are split into one per piece at start, each answerable on its own', async () => {
  const { store, desk, task, waiting } = await setup();
  const picture = title => ({ url: `/artifacts/chat/${title}.png`, title, type: 'image/png' });
  store.put('interaction', 'old', { id: 'old', runId: 'chat', kind: 'review', taskId: task.id, title: 'Is this OK? #L1 A', parked: true, state: 'pending', createdAt: new Date().toISOString(), request: { pictures: ['A', 'B', 'C', 'D'].map(picture), requestedSchema: { type: 'object', properties: { change: { type: 'string' } } } } });
  desk.splitJoinedReviews();
  const split = waiting();
  assert.equal(split.length, 4);
  assert.deepEqual(split.map(item => item.request.pictures[0].title).sort(), ['A', 'B', 'C', 'D']);
  assert.ok(split.some(item => item.id === 'old') && split.filter(item => item.splitFrom === 'old').length === 3);
  desk.answer(split.find(item => item.request.pictures[0].title === 'C').id, { action: 'accept', content: {} });
  assert.equal(waiting().length, 3);
  desk.splitJoinedReviews(); assert.equal(waiting().length, 3, 'splitting twice changes nothing');
});
