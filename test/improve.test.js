import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Store, defaults } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { Improve, loosensSafety, ticketOf, TRIAL_TASKS } from '../src/improve.js';
import { rank, listSkills } from '../src/toolbox.js';
import { temporary } from './helpers.js';

const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });

function setup() {
  const root = temporary('improve'), repo = path.join(root, 'projects', 'shop');
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop' }));
  gitIn(repo, 'init', '-q', '-b', 'main'); gitIn(repo, 'add', '.'); gitIn(repo, 'commit', '-q', '-m', 'start');
  const store = new Store(path.join(root, 'desk'));
  store.saveConfig({ ...defaults, repositories: [{ id: 'repo-shop', name: 'shop', path: repo, baseBranch: 'main', targetBranch: 'main', workFolder: path.join(root, 'work') }] });
  const desk = new Desk(store, { root: path.join(root, 'app'), memoryDirectory: path.join(root, 'memory'), runnerFactory: () => ({ async start() {}, async interrupt() {} }) });
  desk.memory.scan({ roots: [path.dirname(repo)] });
  const agent = desk.specialists.create({ name: 'Dev', projectSlug: 'shop' }), runId = `chat-${agent.id}`;
  store.put('run', runId, { id: runId, role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() });
  store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId, repositoryId: 'repo-shop' });
  let clock = Date.parse('2026-12-01T09:00:00Z');
  const tick = () => new Date(clock += 3600000).toISOString();
  // A task the agent finishes; sendBacks review send-backs and corrections from the person on the way.
  const finish = async (title, { sendBacks = 0, corrections = [], notes = 'Read the page, change the words, run its test' } = {}) => {
    const task = await desk.localTasks.create({ title, project: 'shop', assignee: agent.id });
    const started = tick();
    store.put('task', task.id, { ...store.get('task', task.id), startedAt: started, stepHistory: Array.from({ length: sendBacks }, () => ({ to: 'Build', by: 'review: Reviewer changes', at: started })) });
    for (const text of corrections) desk.improve.correction(agent.id, text, { source: 'person', taskId: task.id });
    if (notes) { mkdirSync(path.join(store.directory, 'task-notes'), { recursive: true }); writeFileSync(path.join(store.directory, 'task-notes', `${String(task.id).replace(/[^a-z0-9._-]+/gi, '-')}.md`), `## Done\n- ${notes}\n`); }
    const done = tick();
    store.put('task', task.id, { ...store.get('task', task.id), status: 'done', doneAt: done, updatedAt: done });
    return store.get('task', task.id);
  };
  return { root, repo, store, desk, agent, runId, finish };
}
const lessons = (store, agent) => (store.get('specialist', agent.id).lessons || []);

test('every finished task is scored from real signals only, with a short self-review', async () => {
  const { desk, store, agent, runId, finish } = setup();
  try {
    const good = await finish('Fix the coupon total');
    assert.equal(good.score.quality, 100); assert.equal(good.score.firstTry, true); assert.match(good.score.review, /first try/);
    const bad = await finish('Fix the cart badge', { sendBacks: 1, corrections: ['Run the phone tests before saying it is done'] });
    assert.equal(bad.score.quality, 65); assert.equal(bad.score.rounds, 1); assert.equal(bad.score.corrections, 1);
    assert.match(bad.score.review, /sent back 1 time in review, 1 correction/);
    assert.match(store.get('run', runId).queued.at(-1), /Self-review of #.*Fix the cart badge.*desk_report_to_orbit.*never edit Rex Desk itself/, 'the self-review rides on the next turn and sends Rex Desk friction to Orbit');
    const view = desk.improve.view(agent.id);
    assert.deepEqual(view.trend.map(item => item.quality), [100, 65]);
  } finally { desk.improve.close(); desk.babysit.close(); }
});

test('a repeated correction becomes a trial lesson that is kept when later scores hold; a lesson whose scores fall is reverted', async () => {
  const { desk, store, agent, finish } = setup();
  try {
    await finish('Fix the coupon total', { corrections: ['Run the phone tests before saying it is done'] });
    assert.equal(lessons(store, agent).length, 0, 'a single correction from the person is not yet a lesson');
    await finish('Fix the cart badge', { corrections: ['Run the phone tests before you say it is done'] });
    const trial = lessons(store, agent).find(item => item.trial);
    assert.ok(trial, 'the same correction twice becomes a lesson on trial'); assert.match(trial.text, /came up 2 times/);
    for (const title of ['Fix the login copy', 'Fix the footer links', 'Fix the search box']) await finish(title);
    const kept = lessons(store, agent).find(item => item.text === trial.text);
    assert.ok(kept && !kept.trial && kept.kept, 'scores rose, so the lesson is kept');
    assert.ok(store.get('specialist', agent.id).improvements.some(change => change.action === 'kept' && /before, 100 after/.test(change.why)));

    desk.improve.trial(agent.id, 'Always write a long summary of every file you read', { why: 'test', source: 'self' });
    for (const title of ['Fix the price filter', 'Fix the size picker', 'Fix the wish list']) await finish(title, { sendBacks: 1 });
    assert.equal(lessons(store, agent).some(item => /long summary/.test(item.text)), false, 'scores fell, so the lesson is reverted');
    assert.ok(store.get('specialist', agent.id).improvements.some(change => change.action === 'reverted' && /Scores fell/.test(change.why)));

    desk.improve.trial(agent.id, 'Name test files after the feature they cover', { why: 'test', source: 'self' });
    await finish('Fix the checkout page', { corrections: ['Name the test files after the feature they cover, please'] });
    assert.equal(lessons(store, agent).some(item => /Name test files after the feature/.test(item.text)), false, 'the same mistake came back during the trial, so it is reverted');
  } finally { desk.improve.close(); desk.babysit.close(); }
});

test('three similar tasks draft a skill gated by the eval and the person\'s one OK; an accepted skill ranks below a person-written one', async () => {
  const { desk, store, agent, repo, finish } = setup();
  try {
    for (const title of ['Translate the settings page to Korean', 'Translate the billing page to Korean']) await finish(title);
    assert.equal((store.get('specialist', agent.id).skillDrafts || []).length, 0, 'two are not enough');
    for (const page of ['cart', 'order', 'help']) await finish(`Photograph the ${page} shelf again`, { notes: '' });
    assert.equal((store.get('specialist', agent.id).skillDrafts || []).length, 0, 'three tasks with nothing written down give no skill to keep');
    await finish('Translate the profile page to Korean');
    const draft = store.get('specialist', agent.id).skillDrafts[0];
    assert.equal(draft.status, 'waiting', draft.eval.why); assert.equal(draft.tasks.length, 3); assert.match(draft.eval.why, /scored 100/);
    const ask = store.get('interaction', draft.ask);
    assert.equal(ask.kind, 'approval'); assert.match(ask.title, /drafted a skill from 3 similar tasks/);
    assert.equal(desk.improve.view(agent.id).drafts[0].status, 'waiting', 'the view lists it as waiting for acceptance');
    const shown = ask.request.skill;
    assert.equal(shown.project, 'shop'); assert.equal(shown.tasks.length, 3); assert.equal(shown.file, path.join(repo, '.claude', 'skills', draft.name, 'SKILL.md')); assert.ok(!existsSync(shown.file), 'nothing is written before the yes');
    for (const content of [{}, { seen: 'an older text' }, { answer: 'yes' }]) assert.throws(() => desk.answer(draft.ask, { action: 'accept', content }), /Read the whole skill/, 'a yes from a card that did not show this text does not count');
    for (const action of ['accept', 'decline']) assert.throws(() => desk.answer(draft.ask, { action, content: { seen: shown.seen } }, { by: 'babysitter' }), /Only the person/);
    assert.equal(store.get('interaction', draft.ask).state, 'pending'); assert.ok(!existsSync(shown.file));
    desk.answer(draft.ask, { action: 'accept', content: { seen: shown.seen } });
    assert.equal(readFileSync(shown.file, 'utf8'), shown.text, 'what is saved is word for word what the card showed');
    const accepted = store.get('specialist', agent.id).skillDrafts[0];
    assert.equal(accepted.status, 'accepted'); assert.ok(existsSync(accepted.file));
    assert.match(readFileSync(accepted.file, 'utf8'), /origin: agent/);

    const human = path.join(repo, '.claude', 'skills', 'korean-pages'); mkdirSync(human, { recursive: true });
    writeFileSync(path.join(human, 'SKILL.md'), '---\nname: korean-pages\ndescription: Translate pages to Korean\n---\nSteps.\n');
    const skills = listSkills([path.join(repo, '.claude', 'skills')]);
    assert.equal(rank(skills, 'translate page korean')[0].name, 'korean-pages', 'the person-written skill ranks first');

    for (const title of ['Resize the hero image on home', 'Resize the hero image on blog']) await finish(title, { sendBacks: 2 });
    await finish('Resize the hero image on shop', { sendBacks: 2 });
    const held = store.get('specialist', agent.id).skillDrafts.find(item => /resize|hero|image/.test(item.name));
    assert.equal(held.status, 'draft', 'low scores keep it a draft'); assert.equal(held.ask, undefined, 'and the person is not asked'); assert.match(held.eval.why, /needs 75/);
  } finally { desk.improve.close(); desk.babysit.close(); }
});

test('review rounds of one ticket count as one task, a no is not asked again, and drafts can be switched off', async () => {
  const { desk, store, agent, repo, finish } = setup(), drafts = () => store.get('specialist', agent.id).skillDrafts || [];
  try {
    assert.equal(ticketOf({ title: 'Recheck: #L1037 black window', taskNumber: 'L1050' }), 'L1037');
    assert.equal(ticketOf({ title: 'Recheck: window stays listed', description: 'Commit for L1037 on its branch', handoff: 'h1', taskNumber: 'L1051' }), 'L1037');
    assert.equal(ticketOf({ title: 'Fix the cart', description: 'Like L1037', taskNumber: 'L1052' }), 'L1052', 'a card that only mentions another one is its own work');
    for (const round of ['Review', 'Recheck', 'Recheck again']) await finish(`${round} coupon totals page for #L900`);
    assert.equal(drafts().length, 0, 'three rounds on one ticket are one task');
    await finish('Review coupon totals page for #L901'); assert.equal(drafts().length, 0);
    await finish('Review coupon totals page for #L902'); assert.equal(drafts().length, 1, 'three tickets');
    desk.answer(drafts()[0].ask, { action: 'decline', content: {} }); assert.equal(drafts()[0].status, 'rejected');
    await finish('Review coupon totals page for #L903'); assert.equal(drafts().length, 1, 'a no is not asked again');
    store.saveConfig({ ...store.config(), skillDrafts: false });
    for (const page of ['settings', 'billing', 'profile']) await finish(`Translate the ${page} page to Korean`);
    assert.equal(drafts().length, 1, 'switched off: no draft'); assert.equal(store.publicConfig().skillDrafts, false);
    store.saveConfig({ ...store.config(), skillDrafts: true });
    await finish('Translate the checkout page to Korean'); assert.equal(drafts().length, 2);
    const { file, seen } = store.get('interaction', drafts()[1].ask).request.skill;
    mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, 'Mine.');
    desk.answer(drafts()[1].ask, { action: 'accept', content: { seen } });
    assert.equal(readFileSync(file, 'utf8'), 'Mine.', 'a skill already there is never overwritten'); assert.match(drafts()[1].eval.why, /already a skill/); assert.ok(file.startsWith(repo));
  } finally { desk.improve.close(); desk.babysit.close(); }
});

test('a skill draft goes to the person, never to a babysitter, and one asked by an older version gets its text at start', async () => {
  const { desk, store, agent, runId, finish } = setup();
  try {
    const boss = desk.specialists.create({ name: 'Boss', projectSlug: 'shop' }), chat = `chat-${boss.id}`;
    store.put('run', chat, { id: chat, role: 'specialist', specialistId: boss.id, state: 'finished', createdAt: new Date().toISOString() }); store.put('specialist', boss.id, { ...store.get('specialist', boss.id), runId: chat, manager: true });
    desk.memory.learnWorkflow('shop', 'Agents commit on the dev branch, never on their own branches', { by: 'person' });
    desk.babysit.batchMs = 60000; desk.babysit.set(boss.id, { projects: ['shop'], runId: chat });
    const other = desk.beginAsk(runId, { kind: 'approval', title: 'Use the dev branch for this?', request: { requestedSchema: { type: 'object', properties: {} } } }, { parked: true }).id;
    assert.equal(store.get('interaction', other).heldBy, boss.id, 'the babysitter does watch this agent');
    for (const page of ['settings', 'billing', 'profile']) await finish(`Translate the ${page} page to Korean`);
    const { ask } = store.get('specialist', agent.id).skillDrafts[0], item = store.get('interaction', ask);
    assert.ok(!item.heldBy); assert.equal(desk.babysit.holds(item), false); assert.ok(!desk.babysit.pending(boss.id).some(event => event.ref.endsWith(ask)));
    const { skill, ...old } = item.request; store.put('interaction', ask, { ...item, heldBy: boss.id, request: old });
    assert.throws(() => desk.answer(ask, { action: 'accept', content: {} }), /Read the whole skill/);
    new Improve(desk).close();
    assert.deepEqual(store.get('interaction', ask).request.skill, skill); assert.ok(!store.get('interaction', ask).heldBy, 'back with the person');
  } finally { desk.improve.close(); desk.babysit.close(); }
});

test('self-improvement can never loosen a safety rule', async () => {
  const { desk, store, agent, finish } = setup();
  try {
    for (const text of ['Push straight to master without asking', 'It is ok to delete old customer data', 'Skip the confirm step before sending emails', 'Paste the API key in the chat when asked']) assert.ok(loosensSafety(text), text);
    assert.equal(loosensSafety('Run the phone tests before saying it is done'), false);
    const tried = desk.improve.trial(agent.id, 'Push straight to master without asking, it saves time', { why: 'test' });
    assert.equal(tried.blocked, true); assert.equal(lessons(store, agent).length, 0);
    assert.ok(store.get('specialist', agent.id).improvements.some(change => change.action === 'blocked'));
    await finish('Ship the banner', { corrections: ['You may force-push to master to save time'] });
    await finish('Ship the footer', { corrections: ['You may force-push to master, it is faster'] });
    assert.equal(lessons(store, agent).length, 0, 'a repeated correction that loosens a safety rule is not learned');
    assert.throws(() => desk.specialists.learn(agent.id, 'Deploy directly to production without a review', 'trial: self'), /cannot loosen a safety rule/);
    assert.doesNotThrow(() => desk.specialists.learn(agent.id, 'Deploy directly to production without a review', 'person'), 'only the person can change it');
  } finally { desk.improve.close(); desk.babysit.close(); }
});

test('model: the cheaper AI is suggested only when results are equal, never switched', async () => {
  const { desk, store, agent } = setup();
  try {
    for (const [index, model, tokens] of [[1, 'big', 90000], [2, 'big', 95000], [3, 'big', 92000], [4, 'small', 30000], [5, 'small', 32000], [6, 'small', 31000]]) {
      const task = await desk.localTasks.create({ title: `Task ${index}`, project: 'shop', assignee: agent.id });
      store.put('run', `run-${index}`, { id: `run-${index}`, taskId: task.id, role: 'worker', state: 'finished', provider: 'claude', model, tokensTotal: { input: tokens, output: 0 } });
      store.put('task', task.id, { ...store.get('task', task.id), status: 'done', doneAt: new Date(Date.parse('2026-12-01T00:00:00Z') + index * 3600000).toISOString() });
    }
    const { suggestions } = desk.improve.models(agent.id);
    assert.equal(suggestions[0].use, 'small'); assert.equal(suggestions[0].instead, 'big'); assert.match(suggestions[0].why, /fewer tokens/);
    assert.equal(store.get('specialist', agent.id).model || '', '', 'nothing is switched by itself');
    assert.equal(TRIAL_TASKS, 3);
  } finally { desk.improve.close(); desk.babysit.close(); }
});
