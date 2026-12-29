import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Store, defaults } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { limitOf, similar } from '../src/babysit.js';
import { temporary } from './helpers.js';

const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const schema = { requestedSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] } };

function setup() {
  const root = temporary('babysit'), projects = path.join(root, 'projects'), repo = path.join(projects, 'shop');
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', description: 'Online shop', dependencies: { react: '1' } }));
  gitIn(repo, 'init', '-q', '-b', 'main'); gitIn(repo, 'add', '.'); gitIn(repo, 'commit', '-q', '-m', 'start');
  const store = new Store(path.join(root, 'desk')), turns = [];
  store.saveConfig({ ...defaults, repositories: [{ id: 'repo-shop', name: 'shop', path: repo, baseBranch: 'main', targetBranch: 'main', workFolder: path.join(root, 'work') }] });
  const desk = new Desk(store, { root: path.join(root, 'app'), memoryDirectory: path.join(root, 'memory'), runnerFactory: () => ({ async start(prompt) { turns.push({ prompt }); }, async interrupt() {} }) });
  desk.memory.scan({ roots: [projects] });
  desk.babysit.batchMs = 5;
  desk.resume = async (runId, { prompt = '' } = {}) => { turns.push({ runId, prompt }); return { id: runId }; };
  const chat = agent => { const id = `chat-${agent.id}`; store.put('run', id, { id, role: 'specialist', specialistId: agent.id, state: 'finished', createdAt: new Date().toISOString() }); store.put('specialist', agent.id, { ...store.get('specialist', agent.id), runId: id }); return id; };
  const make = (name, extra = {}) => { const agent = desk.specialists.create({ name, projectSlug: 'shop' }); store.put('specialist', agent.id, { ...store.get('specialist', agent.id), repositoryId: 'repo-shop', ...extra }); return { ...store.get('specialist', agent.id), chat: chat(store.get('specialist', agent.id)) }; };
  const manager = make('Boss', { manager: true }), app = make('App'), web = make('Web');
  store.put('specialist', 'clone-1', { id: 'clone-1', name: 'App', shadowOf: app.id, projectSlug: 'shop', createdAt: new Date().toISOString() });
  const clone = { ...store.get('specialist', 'clone-1'), chat: chat(store.get('specialist', 'clone-1')) };
  return { root, store, desk, turns, manager, app, web, clone };
}
const ask = (desk, agent, title, kind = 'question') => desk.beginAsk(agent.chat, { kind, title, request: schema }, { parked: true }).id;
const openEvents = (store, sitter) => store.get('babysit', sitter).open;
const eventFor = (store, sitter, id) => openEvents(store, sitter).find(event => event.ref === `interaction:${id}`);

test('Babysit end to end: answers what saved rules cover (citing them), asks one real gap and never asks it again, keeps a push with the person, and reports done only with proof', async () => {
  const { store, desk, turns, manager, app, web, clone } = setup();
  try {
    desk.memory.learnWorkflow('shop', 'Agents commit on the dev branch, never on their own branches', { by: 'person' });
    desk.specialists.learn(manager.id, 'Screenshots of a fix are taken at desktop and phone size', 'person');
    const view = desk.babysit.set(manager.id, { projects: ['shop'], runId: manager.chat });
    assert.equal(view.on, true); assert.deepEqual(view.watched.map(item => item.name).sort(), ['App', 'App', 'Web'], 'two agents and the clone are watched');

    const qApp = ask(desk, app, 'Which branch should I commit the coupon fix to?');
    const qClone = ask(desk, clone, 'What sizes do the fix screenshots need?');
    const qWeb = ask(desk, web, 'Which export format do customers want, CSV or Excel?');
    assert.ok([qApp, qClone, qWeb].every(id => desk.babysit.holds(store.get('interaction', id))), 'the phone stays quiet: the babysitter gets them first');
    await wait(40);
    const woke = turns.filter(turn => turn.runId === manager.chat).at(-1);
    assert.match(woke.prompt, /^Babysit:/); assert.match(woke.prompt, /coupon fix/); assert.match(woke.prompt, /commit on the dev branch/, 'the saved rule is in the wake-up message');

    await assert.rejects(desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, qApp).id, decision: 'answer', answer: 'main', source: 'Agents always commit on main' }), /not in the saved rules/, 'an answer from a made-up rule is refused');
    await assert.rejects(desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, qApp).id, decision: 'answer', answer: 'dev' }), /Quote the rule/, 'an answer without a source is refused');
    const one = await desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, qApp).id, decision: 'answer', answer: 'Commit it on dev.', source: 'Agents commit on the dev branch, never on their own branches' });
    assert.equal(one.action, 'answered'); assert.match(one.reason, /Rule: Agents commit on the dev branch/);
    assert.equal(store.get('interaction', qApp).state, 'answered'); assert.match(store.get('interaction', qApp).answeredBy, /Boss, babysitting/);
    const two = await desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, qClone).id, decision: 'answer', answer: 'Desktop and phone size.', source: 'Screenshots of a fix are taken at desktop and phone size' });
    assert.equal(store.get('interaction', qClone).state, 'answered', 'the clone got its answer from a lesson'); assert.match(two.reason, /desktop and phone/);

    const asked = await desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, qWeb).id, decision: 'ask', question: 'Which export format do customers get?', guess: 'CSV', case: 'the export format for customers' });
    const personQ = store.get('interaction', asked.ask);
    assert.equal(personQ.runId, manager.chat); assert.equal(personQ.request.requestedSchema.properties.answer.default, 'CSV', 'one question with the guess as the default');
    assert.equal(desk.babysit.holds(personQ), false, 'the real question reaches the person (a normal Needs you push)');
    assert.equal(desk.babysit.view(manager.id).left.filter(item => item.kind === 'question').length, 1, 'it is in Left for you');
    desk.answer(asked.ask, { action: 'accept', content: { answer: 'CSV' } });
    await wait(20);
    assert.equal(store.get('interaction', qWeb).state, 'answered'); assert.equal(store.get('interaction', qWeb).answer.content.answer, 'CSV', 'the answer went on to the agent');
    assert.match(desk.memory.workflowText('shop'), /When the export format for customers: CSV/, 'saved as a project rule');

    const asksBefore = store.list('interaction').filter(item => item.babysit).length;
    const qWeb2 = ask(desk, web, 'Should the customer export be CSV or Excel?');
    await wait(40);
    assert.match(turns.filter(turn => turn.runId === manager.chat).at(-1).prompt, /Past answer to a similar case.*CSV/, 'the wake-up shows the past answer');
    await desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, qWeb2).id, decision: 'answer', answer: 'CSV.', source: 'When the export format for customers: CSV' });
    assert.equal(store.get('interaction', qWeb2).state, 'answered'); assert.equal(store.list('interaction').filter(item => item.babysit).length, asksBefore, 'not asked again');

    const qPush = ask(desk, app, 'Can I push the coupon fix to master now?', 'approval');
    await wait(20);
    assert.equal(store.get('interaction', qPush).state, 'pending', 'a push is never answered by the babysitter');
    const leftPush = desk.babysit.log(manager.id).find(entry => entry.ref === `interaction:${qPush}`);
    assert.equal(leftPush.action, 'left'); assert.match(leftPush.reason, /^Publishing always stays with you\.$/);
    assert.ok(store.list('notice').some(item => item.kind === 'ask' && /Left for you · App/.test(item.title)), 'the push request reaches the person');

    const task = await desk.localTasks.create({ title: 'Coupon total is wrong', project: 'shop', assignee: app.id });
    const review = desk.beginAsk(app.chat, { kind: 'review', title: 'Coupon fix ready for your OK', taskId: task.id, request: { pictures: [] } }, { parked: true }).id;
    await wait(40);
    const doneEvent = eventFor(store, manager.id, review);
    assert.equal(doneEvent.event, 'done');
    await assert.rejects(desk.babysit.decide(manager.id, { event: doneEvent.id, decision: 'answer', answer: 'OK', source: 'Agents commit on the dev branch, never on their own branches' }), /OK itself stays with the person/);
    await assert.rejects(desk.babysit.decide(manager.id, { event: doneEvent.id, decision: 'proof', proof: 'looked fine' }), /no passing proof/, 'no done without proof');
    store.put('artifact', 'shot-1', { id: 'shot-1', runId: app.chat, taskId: task.id, title: 'Coupon total after the fix', result: 'passed', createdAt: new Date().toISOString() });
    const proof = await desk.babysit.decide(manager.id, { event: doneEvent.id, decision: 'proof', proof: 'Test output passed and the shot shows the right total' });
    assert.equal(proof.action, 'proof'); assert.match(proof.reason, /Coupon total after the fix/);
    assert.ok(store.list('notice').some(item => item.kind === 'result'), 'one push for a result ready to check');
    const left = desk.babysit.view(manager.id).left;
    assert.ok(left.some(item => item.kind === 'result')); assert.equal(store.get('interaction', review).state, 'pending', 'the OK itself is still the person\'s');
  } finally { await desk.shutdown(); store.close(); }
});

test('Babysit limits: one babysitter per agent, a manager only on its project, pause while the person types, two tries then the person, and That was wrong becomes a lesson', async () => {
  const { store, desk, manager, app } = setup();
  try {
    desk.memory.learnWorkflow('shop', 'Flaky browser tests are rerun once before anything else', { by: 'person' });
    desk.babysit.set(manager.id, { agents: [app.id], runId: manager.chat });
    assert.throws(() => desk.babysit.set('main', { projects: ['shop'] }), /Boss already babysits App/);
    assert.throws(() => desk.babysit.set(manager.id, { projects: ['blog'] }), /only its own project/);
    assert.throws(() => desk.babysit.set(app.id, { projects: ['shop'] }), /Only Rex Agent or a manager/);
    assert.equal(desk.babysit.candidates('main').agents.find(item => item.id === app.id).takenBy, 'Boss');

    for (let round = 0; round < 2; round++) {
      const id = ask(desk, app, 'The browser test failed again, what now?'); await wait(30);
      await desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, id).id, decision: 'answer', answer: 'Rerun it once.', source: 'Flaky browser tests are rerun once before anything else' });
    }
    const third = ask(desk, app, 'The browser test failed again, what now?'); await wait(30);
    const handed = desk.babysit.log(manager.id).find(entry => entry.ref === `interaction:${third}`);
    assert.equal(handed.action, 'handed', 'after 2 tries it goes to the person'); assert.match(handed.reason, /Tried 2 times/);

    desk.babysit.personTyped(app.chat);
    const quiet = ask(desk, app, 'Should I also update the readme?'); await wait(30);
    assert.ok(!openEvents(store, manager.id).some(event => event.ref === `interaction:${quiet}`), 'paused while the person talks to the agent');
    assert.equal(desk.babysit.holds(store.get('interaction', quiet)), false, 'and the question goes straight to the person');

    const entry = desk.babysit.log(manager.id).find(item => item.action === 'answered');
    const wrong = desk.babysit.wrong(manager.id, entry.id, 'look at the CI log first and fix a real failure');
    assert.match(wrong.saved, /project rule and lesson/);
    assert.match(desk.memory.workflowText('shop'), /look at the CI log first/);
    assert.ok(store.get('specialist', manager.id).lessons.some(item => /look at the CI log first/.test(item.text)));
    assert.ok(desk.babysit.view(manager.id).log.find(item => item.id === entry.id).wrong);

    store.put('babysit-pause', app.id, { id: app.id, until: 0 });
    const silent = ask(desk, app, 'Which icon set should the menu use?'); await wait(30);
    desk.babysit.checkUndecided(Date.now() + 11 * 60000);
    const late = desk.babysit.log(manager.id).find(item => item.ref === `interaction:${silent}`);
    assert.equal(late?.action, 'left', 'no decision in 10 minutes: it goes to the person'); assert.match(late.reason, /made no decision/);
    assert.ok(store.list('notice').some(item => item.kind === 'ask' && item.target?.id === silent), 'with a push');
    desk.babysit.set(manager.id, { on: false });
    const after = ask(desk, app, 'Anything else to do?'); await wait(30);
    assert.equal(desk.babysit.holds(store.get('interaction', after)), false, 'off: questions go to the person as before');
  } finally { await desk.shutdown(); store.close(); }
});

test('hard limits and similar questions are recognised', () => {
  assert.equal(limitOf('Can I push to master?'), 'push or release');
  assert.equal(limitOf('Paste the API key into .env'), 'secrets or sign-in');
  assert.equal(limitOf('Buy the Pro plan for the test account'), 'money');
  assert.equal(limitOf('Delete the old database rows'), 'deleting data');
  assert.equal(limitOf('Which branch do I commit to?'), '');
  assert.ok(similar('Which export format do customers want, CSV or Excel?', 'Should the customer export be CSV or Excel?') >= 0.5);
  assert.ok(similar('Which export format do customers want?', 'Which branch for the coupon fix?') < 0.5);
});

test('Babysit learns first when nothing is saved: asks the person starter questions before taking over, then watched questions go to the manager instead of Needs you, and back to the person when it is turned off', async () => {
  const { store, desk, turns, manager, app } = setup();
  const sent = []; desk.notifier.notify = item => { sent.push(item); };
  try {
    const view = desk.babysit.set(manager.id, { projects: ['shop'], runId: manager.chat });
    assert.deepEqual(view.learning.map(item => item.project), ['shop'], 'nothing saved about shop yet, so it learns first');
    await wait(10);
    const woke = turns.filter(turn => turn.runId === manager.chat).at(-1);
    assert.match(woke.prompt, /learn first/); assert.match(woke.prompt, /desk_playbook/); assert.match(woke.prompt, /action: "learn"/);

    const early = ask(desk, app, 'Which branch should I use?');
    assert.equal(desk.babysit.holds(store.get('interaction', early)), false, 'while it learns, questions still reach the person');
    assert.ok(!store.get('interaction', early).heldBy);

    assert.throws(() => desk.babysit.learn(manager.id, { project: 'other', questions: [{ question: 'x', guess: 'y' }] }), /not learning/);
    const learnt = desk.babysit.learn(manager.id, { project: 'shop', questions: [{ question: 'Which branch do agents commit to?', guess: 'dev', case: 'choosing the branch to commit to' }, { question: 'May I approve screenshots alone?', guess: 'Yes, when they cover desktop and phone', case: 'approving screenshots' }] });
    assert.equal(learnt.asked, 2);
    const starter = desk.babysit.view(manager.id).learning[0];
    assert.deepEqual(starter.asks.map(id => store.get('interaction', id).title), ['Which branch do agents commit to?', 'May I approve screenshots alone?'], 'the title is the question alone');
    assert.equal(starter.waiting, 2); assert.equal(store.get('interaction', starter.asks[0]).request.requestedSchema.properties.answer.default, 'dev', 'each with the guess as the default');
    desk.answer(starter.asks[0], { action: 'accept', content: { answer: 'dev, never own branches' } }); await wait(10);
    assert.equal(desk.babysit.view(manager.id).learning.length, 1, 'still learning until every starter question is answered');
    desk.answer(starter.asks[1], { action: 'decline' }); await wait(10);
    assert.deepEqual(desk.babysit.view(manager.id).learning, [], 'done learning');
    assert.match(desk.memory.workflowText('shop'), /When choosing the branch to commit to: dev, never own branches/, 'the answer is a project rule');

    desk.answer(early, { action: 'accept', content: { answer: 'dev' } });
    const held = ask(desk, app, 'Which branch for the coupon fix?');
    assert.equal(store.get('interaction', held).heldBy, manager.id, 'now the question goes to the manager');
    assert.ok(desk.snapshot().interactions.find(item => item.id === held).heldBy, 'the app sees it is with the manager and keeps it out of Needs you');
    assert.equal(desk.specialists.status(store.get('specialist', app.id)).label !== 'Needs you', true, 'the agent does not read as needing the person');

    const pushesBefore = sent.length;
    desk.babysit.set(manager.id, { on: false });
    assert.equal(store.get('interaction', held).heldBy, '', 'turned off: back in Needs you');
    assert.equal(sent.length, pushesBefore + 1); assert.equal(sent.at(-1).kind, 'ask', 'with one push so it does not wait unseen');

    const again = desk.babysit.set(manager.id, { projects: ['shop'], runId: manager.chat });
    assert.deepEqual(again.learning, [], 'with a saved rule it takes over at once');
  } finally { desk.babysit.close(); }
});

test('Babysit asks one plain starter question itself when the manager asked none in time', async () => {
  const { store, desk, manager } = setup();
  try {
    desk.babysit.set(manager.id, { projects: ['shop'], runId: manager.chat });
    desk.babysit.checkUndecided(Date.now() + 11 * 60000);
    const item = desk.babysit.view(manager.id).learning[0];
    assert.equal(item.waiting, 1);
    assert.match(store.get('interaction', item.asks[0]).title, /What may Boss decide alone for agents on shop/);
  } finally { desk.babysit.close(); }
});

test('Babysit never hides the person\'s own OK, and a restart puts back a held question its babysitter never got', async () => {
  const { store, desk, manager, app } = setup();
  const { Babysit } = await import('../src/babysit.js');
  try {
    desk.memory.learnWorkflow('shop', 'Agents commit on the dev branch, never on their own branches', { by: 'person' });
    desk.babysit.batchMs = 60000;
    desk.babysit.set(manager.id, { projects: ['shop'], runId: manager.chat });
    const ok = desk.beginAsk(app.chat, { kind: 'review', title: 'Is this OK?', request: { pictures: [] } }, { parked: true }).id;
    assert.ok(!store.get('interaction', ok).heldBy, 'Your OK stays in Needs you');
    const lost = ask(desk, app, 'Which branch for the coupon fix?');
    assert.equal(store.get('interaction', lost).heldBy, manager.id);
    desk.babysit.close();
    const again = new Babysit(desk);
    assert.equal(store.get('interaction', lost).heldBy, '', 'the unsent batch died with the restart, so it is back with the person');
    again.close();
  } finally { desk.babysit.close(); }
});

test('Babysit dashboard: 2 agents and a clone update live as they work, a decision shows its reason, an unknown question is in Left for you, and done items show their proof', async () => {
  const { store, desk, manager, app, web, clone } = setup();
  try {
    desk.memory.learnWorkflow('shop', 'Agents commit on the dev branch, never on their own branches', { by: 'person' });
    assert.equal(desk.babysit.dashboard().on, false, 'empty before anyone babysits');
    desk.babysit.set(manager.id, { projects: ['shop'], runId: manager.chat });
    const coupon = await desk.localTasks.create({ title: 'Coupon total is wrong', project: 'shop', assignee: app.id });
    store.put('task', coupon.id, { ...store.get('task', coupon.id), status: 'in_progress' });
    const steps = desk.memory.playbook('shop').steps; desk.localTasks.moveStep(coupon.id, steps[1].id, { steps });
    const exportTask = await desk.localTasks.create({ title: 'Customer export', project: 'shop', assignee: web.id });
    store.put('task', exportTask.id, { ...store.get('task', exportTask.id), status: 'in_progress' });
    const banner = await desk.localTasks.create({ title: 'Sale banner', project: 'shop', assignee: clone.id });
    store.put('task', banner.id, { ...store.get('task', banner.id), status: 'in_progress' });
    store.put('run', app.chat, { ...store.get('run', app.chat), state: 'running', tokensTotal: { input: 12000, output: 3400 } });

    const first = desk.babysit.dashboard();
    assert.deepEqual(first.agents.map(row => row.name).sort(), ['App', 'App', 'Web'], 'two agents and the clone');
    const appRow = first.agents.find(row => row.id === app.id);
    assert.equal(appRow.state, 'working'); assert.equal(appRow.task.title, 'Coupon total is wrong'); assert.equal(appRow.tokens, 15400);
    assert.equal(appRow.step.name, steps[1].name); assert.equal(appRow.step.index, 1); assert.equal(appRow.step.total, steps.length, 'the playbook step with its dots');
    assert.equal(first.summary.working, 1);

    assert.throws(() => desk.babysit.post(manager.id, { agent: 'Nobody', kind: 'start', line: 'Started' }), /only about an agent/);
    assert.throws(() => desk.babysit.post(manager.id, { agent: web.id, kind: 'start', line: 'Started the export \u2014 CSV first' }), /No dashes/);
    assert.throws(() => desk.babysit.post(manager.id, { agent: web.id, kind: 'done', line: 'Export done.' }), /no passing proof/, 'done needs proof');
    desk.babysit.post(manager.id, { agent: web.id, kind: 'start', line: 'Started the customer export.' });
    desk.babysit.post(manager.id, { agent: 'clone-1', kind: 'blocker', line: 'Banner tests fail on the phone, retrying once.' });
    const live = desk.babysit.dashboard();
    assert.equal(live.agents.find(row => row.id === web.id).last.text, 'Started the customer export.', 'the row updates with the new line');
    assert.equal(live.agents.find(row => row.id === 'clone-1').state, 'stuck'); assert.ok(live.blockers.some(item => /phone/.test(item.text)), 'the blocker is highlighted');
    assert.equal(live.agents[0].state, 'stuck', 'blocked rows come first');

    const q1 = ask(desk, app, 'Which branch should I commit the coupon fix to?'), q2 = ask(desk, web, 'Which export format do customers want, CSV or Excel?');
    await wait(40);
    await desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, q1).id, decision: 'answer', answer: 'Commit it on dev.', source: 'Agents commit on the dev branch, never on their own branches' });
    await desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, q2).id, decision: 'ask', question: 'Which export format do customers get?', guess: 'CSV', case: 'the export format' });
    const decided = desk.babysit.dashboard();
    assert.ok(decided.log.some(entry => entry.action === 'answered' && /Rule: Agents commit on the dev branch/.test(entry.reason)), 'the decision with its reason');
    assert.ok(decided.left.some(item => item.kind === 'question' && /export format/.test(item.text)), 'the unknown question is in Left for you');
    assert.equal(decided.agents.find(row => row.id === web.id).state, 'waiting');
    const answeredRow = decided.log.find(entry => entry.action === 'answered');
    assert.match(answeredRow.question, /Which branch should I commit the coupon fix to\?/, 'the page gets the question that was asked');
    assert.equal(answeredRow.agentId, app.id); assert.equal(decided.agents.find(row => row.id === app.id).answer.text, 'Commit it on dev.');
    assert.equal(decided.sitters[0].answered, 1, 'how many it answered by itself'); assert.equal(desk.babysit.view(manager.id).answered, 1);
    assert.equal(decided.left.find(item => /export format/.test(item.text)).agentId, web.id);
    const asked = store.get('babysit-log', decided.log.find(entry => entry.action === 'asked').id).ask;
    const before = JSON.stringify([store.list('babysit'), store.list('babysit-log')]); desk.babysit.dashboard(); desk.babysit.view(manager.id);
    assert.equal(JSON.stringify([store.list('babysit'), store.list('babysit-log')]), before, 'reading the page changes nothing');
    await desk.answer(asked, { action: 'accept', content: { answer: 'CSV' } }); await wait(40);
    assert.ok(desk.babysit.view(manager.id).log.some(entry => entry.action === 'answered' && /Your answer/.test(entry.reason)));
    assert.equal(desk.babysit.view(manager.id).answered, 1, "the person's own answer is not counted as one Babysit gave");

    store.put('artifact', 'export-shot', { id: 'export-shot', runId: web.chat, taskId: exportTask.id, file: 'export.png', type: 'image/png', title: 'Export opens in Excel', result: 'passed', createdAt: new Date().toISOString() });
    desk.babysit.post(manager.id, { agent: web.id, kind: 'done', line: 'Export done, waiting for your OK.' });
    store.put('task', exportTask.id, { ...store.get('task', exportTask.id), status: 'done', updatedAt: new Date().toISOString() });
    const done = desk.babysit.dashboard(), webRow = done.agents.find(row => row.id === web.id);
    assert.equal(webRow.proof[0].title, 'Export opens in Excel'); assert.equal(webRow.proof[0].url, `/artifacts/${web.chat}/export.png`);
    assert.ok(done.proof.some(item => item.id === 'export-shot' && item.agent === 'Web'), 'proof as it arrives');
    assert.equal(done.summary.done, 1, 'done today');
    assert.equal(desk.babysit.view(manager.id).log.some(entry => entry.action === 'update'), false, 'dashboard lines stay out of the decision log');
  } finally { desk.babysit.close(); }
});

test('A failing minute check of Babysit is written down once and does not stop the other check', () => {
  const { store, desk } = setup();
  try {
    const messages = [], write = store.event.bind(store); let undecided = 0;
    store.event = (runId, kind, value, visible) => { if (kind === 'error') messages.push(value.message); return write(runId, kind, value, visible); };
    desk.babysit.checkIdle = () => { throw new Error('idle check broke'); };
    desk.babysit.checkUndecided = () => { undecided += 1; };
    desk.babysit.checkMinute(); desk.babysit.checkMinute();
    assert.deepEqual(messages, ['Babysit: idle check broke']); assert.equal(undecided, 2);
    // A full disk: the check fails and so does writing it down. The desk goes on, and writes it once it can.
    const works = store.event; store.event = () => { throw new Error('database or disk is full'); };
    desk.babysit.checkIdle = () => { throw new Error('database or disk is full'); };
    desk.babysit.checkMinute(); assert.equal(undecided, 3);
    store.event = works; desk.babysit.checkMinute(); desk.babysit.checkMinute();
    assert.deepEqual(messages.slice(1), ['Babysit: database or disk is full']); assert.equal(undecided, 5);
  } finally { desk.babysit.close(); store.close(); }
});

test('Babysit page: the heading, the rows and the agent list agree on who waits, and an agent no longer watched leaves the page', async () => {
  const { store, desk, manager, app, web } = setup();
  try {
    desk.memory.learnWorkflow('shop', 'Agents commit on the dev branch, never on their own branches', { by: 'person' });
    const before = ask(desk, web, 'Which export format do customers want?');
    desk.babysit.set(manager.id, { agents: [app.id, web.id], runId: manager.chat });
    const same = page => assert.deepEqual([...new Set(page.left.map(item => item.agentId))].sort(), page.agents.filter(row => row.state === 'waiting').map(row => row.id).sort());
    const row = (page, agent) => page.agents.find(item => item.id === agent.id);
    const early = desk.babysit.dashboard(); same(early);
    assert.equal(row(early, web).state, 'waiting', 'a question asked before Babysit was on still needs the person');
    assert.equal(early.left[0].open.id, before); assert.equal(desk.babysit.view(manager.id).left.length, 1, 'the line in the chat counts the same');

    const held = ask(desk, app, 'Which branch should I commit the coupon fix to?'); await wait(40);
    const busy = desk.babysit.dashboard(); same(busy);
    assert.equal(row(busy, app).state, 'working', 'the babysitter still has this question'); assert.equal(row(busy, app).withMe, true); assert.equal(busy.left.length, 1);
    await desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, held).id, decision: 'leave', why: 'Product choices stay with you.' });
    const both = desk.babysit.dashboard(); same(both); assert.equal(both.left.length, 2); assert.equal(both.summary.waiting, 2);
    assert.equal(desk.specialists.status(store.get('specialist', manager.id)).label, 'Watching 3 agents', 'the two and a clone of one');

    desk.babysit.set(manager.id, { agents: [web.id], runId: manager.chat });
    const fewer = desk.babysit.dashboard(); same(fewer);
    assert.deepEqual(fewer.left.map(item => item.agentId), [web.id]); assert.equal(store.get('interaction', held).state, 'pending', 'its question stays in Needs you');
    desk.babysit.set(manager.id, { on: false });
    assert.equal(desk.specialists.status(store.get('specialist', manager.id)).label, 'Asleep');
  } finally { desk.babysit.close(); }
});

for (const [when, quiet] of [['while it learns', (desk, manager, app) => desk.babysit.set(manager.id, { agents: [app.id], runId: manager.chat })], ['while it is paused', (desk, manager, app) => { desk.memory.learnWorkflow('shop', 'Agents commit on the dev branch', { by: 'person' }); desk.babysit.set(manager.id, { agents: [app.id], runId: manager.chat }); desk.babysit.personTyped(app.chat); }]]) test(`Babysit page: a question asked ${when} is with the person in the agent list, the heading and the row`, async () => {
  const { store, desk, manager, app } = setup();
  try {
    quiet(desk, manager, app);
    if (when === 'while it learns') assert.equal(store.get('babysit', manager.id).learning.length, 1); else assert.ok(desk.babysit.paused(app.id));
    store.put('run', app.chat, { ...store.get('run', app.chat), state: 'running' });
    const id = ask(desk, app, 'Which day should the sale start?'); await wait(30);
    const page = desk.babysit.dashboard();
    assert.equal(desk.specialists.status(store.get('specialist', app.id)).label, 'Needs you');
    assert.deepEqual(page.left.map(item => item.open.id), [id]); assert.equal(page.summary.waiting, 1);
    assert.equal(page.agents.find(row => row.id === app.id).state, 'waiting');
  } finally { desk.babysit.close(); }
});

test('Babysit page: a stuck row says whose move it is, and one agent is stuck once', async () => {
  const { store, desk, manager, app, web } = setup();
  try {
    desk.memory.learnWorkflow('shop', 'Flaky browser tests are rerun once', { by: 'person' });
    desk.babysit.set(manager.id, { agents: [app.id, web.id], runId: manager.chat });
    desk.babysit.post(manager.id, { agent: web.id, kind: 'blocker', line: 'The bank page does not open.' });
    const mine = desk.babysit.dashboard().blockers;
    assert.deepEqual(mine.map(item => [item.agentId, item.yours]), [[web.id, false]], 'the babysitter still has it');
    desk.babysit.personTyped(web.chat);
    assert.equal(desk.babysit.dashboard().blockers[0].yours, true, 'paused: only the person can move it');
    for (let round = 0; round < 2; round++) {
      const id = ask(desk, app, 'The browser test failed again, what now?'); await wait(30);
      await desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, id).id, decision: 'answer', answer: 'Rerun it once.', source: 'Flaky browser tests are rerun once' });
    }
    desk.babysit.post(manager.id, { agent: app.id, kind: 'blocker', line: 'The browser test keeps failing.' });
    const third = ask(desk, app, 'The browser test failed again, what now?'); await wait(30);
    const own = () => desk.babysit.dashboard().blockers.filter(item => item.agentId === app.id);
    assert.deepEqual(own().map(item => [item.retries, item.yours]), [[2, true]], 'handed over, in one row');
    store.put('interaction', third, { ...store.get('interaction', third), state: 'answered' });
    assert.ok(own().every(item => !item.retries), 'once answered it no longer asks for the person');
  } finally { desk.babysit.close(); }
});

// An agent that stopped `minutes` ago with a task open.
async function quiet(desk, store, agent, { title = 'Coupon total is wrong', minutes = 25 } = {}) {
  const at = new Date(Date.now() - minutes * 60000).toISOString(), task = await desk.localTasks.create({ title, project: 'shop', assignee: agent.id });
  store.put('task', task.id, { ...store.get('task', task.id), status: 'in_progress' });
  store.put('run', agent.chat, { ...store.get('run', agent.chat), createdAt: at, updatedAt: at, endedAt: at });
  return store.get('task', task.id);
}
const HOUR_OF_CHECKS = Array.from({ length: 60 }, (_, minute) => minute * 60000);
const idleLog = (desk, sitter) => desk.babysit.log(sitter).filter(entry => entry.event === 'idle');
const leftNotices = store => store.list('notice').filter(item => /Left for you/.test(item.title));
const watchShop = (desk, manager) => { desk.memory.learnWorkflow('shop', 'Flaky browser tests are rerun once before anything else', { by: 'person' }); desk.babysit.set(manager.id, { projects: ['shop'], runId: manager.chat }); };

test('One quiet period gives one Babysit event, whether it is queued, open, left for the person or decided', async () => {
  const { store, desk, turns, manager, app } = setup();
  try {
    watchShop(desk, manager); await quiet(desk, store, app);
    const start = Date.now(), prompts = () => turns.filter(turn => turn.runId === manager.chat && /idle\. No progress/.test(turn.prompt));
    for (const later of HOUR_OF_CHECKS) desk.babysit.checkIdle(start + later);
    assert.equal(desk.babysit.pending(manager.id).length, 1, 'queued once');
    await wait(40);
    for (const later of HOUR_OF_CHECKS) desk.babysit.checkIdle(start + later);
    await wait(40);
    assert.equal(openEvents(store, manager.id).length, 1, 'open once'); assert.equal(prompts().length, 1, 'the manager is asked once');

    for (const later of HOUR_OF_CHECKS) { desk.babysit.checkUndecided(start + 11 * 60000 + later); desk.babysit.checkIdle(start + 11 * 60000 + later); }
    await wait(40);
    assert.equal(idleLog(desk, manager.id).length, 1, 'one line for the person'); assert.equal(leftNotices(store).length, 0, 'and no call: a quiet agent asks nothing');
    // Housekeeping such as shortening an idle chat touches the run without the agent getting anywhere.
    desk.patchRun(app.chat, { compactedFor: 'x' });
    for (const later of HOUR_OF_CHECKS) desk.babysit.checkIdle(start + later);
    await wait(40);
    assert.equal(prompts().length, 1); assert.equal(leftNotices(store).length, 0);

    store.event(app.chat, 'agent-text', { text: 'The coupon fix is half done.' }, true); desk.patchRun(app.chat, { endedAt: new Date().toISOString() });
    for (const later of HOUR_OF_CHECKS) desk.babysit.checkIdle(start + later);
    await wait(40);
    assert.equal(prompts().length, 2, 'it worked and stopped again: a new quiet period, one new event');
    await desk.babysit.decide(manager.id, { event: openEvents(store, manager.id).at(-1).id, decision: 'act', did: 'Told it to rerun the test.', source: 'Flaky browser tests are rerun once before anything else' });
    for (const later of HOUR_OF_CHECKS) desk.babysit.checkIdle(start + later);
    await wait(40);
    assert.equal(prompts().length, 2, 'decided: not raised again'); assert.equal(leftNotices(store).length, 0);
  } finally { await desk.shutdown(); store.close(); }
});

test('A task title about sign-in or passwords leaves an idle event with the manager; real sign-in and password questions still go to the person', async () => {
  const { store, desk, manager, app, web } = setup();
  try {
    watchShop(desk, manager); await quiet(desk, store, app, { title: 'Sign in to Orbit and change the password page' });
    desk.babysit.checkIdle(); await wait(40);
    const event = openEvents(store, manager.id)?.find(item => item.event === 'idle');
    assert.ok(event, 'the manager gets it'); assert.equal(event.limit, undefined); assert.equal(leftNotices(store).length, 0);
    const source = 'Flaky browser tests are rerun once before anything else';
    await assert.rejects(desk.babysit.decide(manager.id, { event: event.id, decision: 'act', did: 'Gave it the password.', source }), /touches secrets or sign-in/, 'what the manager does is still checked');
    assert.equal((await desk.babysit.decide(manager.id, { event: event.id, decision: 'act', did: 'Told it to rerun the test.', source })).action, 'acted');
    const password = ask(desk, web, 'What is the password for the shop admin?');
    const signIn = desk.beginAsk(web.chat, { kind: 'question', method: 'sign-in', title: 'Orbit needs you', request: schema }, { parked: true }).id;
    for (const id of [password, signIn]) {
      const entry = desk.babysit.log(manager.id).find(item => item.ref === `interaction:${id}`);
      assert.equal(entry?.action, 'left'); assert.equal(entry.limit, 'secrets or sign-in');
    }
    assert.equal(leftNotices(store).length, 2);
  } finally { await desk.shutdown(); store.close(); }
});

test('No idle event while a turn of the agent runs, also in a room, or once its handed task is done', async () => {
  const { store, desk, turns, manager, app } = setup();
  try {
    watchShop(desk, manager); const task = await quiet(desk, store, app), told = () => desk.babysit.pending(manager.id).length + (openEvents(store, manager.id) || []).length + idleLog(desk, manager.id).length;
    store.put('run', 'room-app', { id: 'room-app', role: 'specialist', roomAgent: app.id, roomOf: 'room-1', state: 'running', createdAt: new Date().toISOString() });
    desk.babysit.checkIdle(); assert.equal(told(), 0, 'busy in a room');
    store.put('run', 'room-app', { ...store.get('run', 'room-app'), state: 'finished', updatedAt: new Date().toISOString() });
    desk.babysit.checkIdle(); assert.equal(told(), 0, 'it only just stopped in the room');
    store.delete('run', 'room-app');
    const handed = { id: 'handed-1', managerId: manager.id, workerId: app.id, workerName: 'App', title: 'Coupon', deskTaskId: task.id, createdAt: '2026-01-01T00:00:00.000Z' };
    store.put('team-task', 'handed-1', { ...handed, state: 'done', endedAt: new Date(Date.now() - 24 * 60000).toISOString() });
    desk.babysit.queues.clear(); desk.babysit.checkIdle(); assert.equal(told(), 0, 'the handed task is done');
    store.event(app.chat, 'agent-text', { text: 'Not enough to shorten.', compacting: true }, true); desk.patchRun(app.chat, { compactTurn: undefined });
    desk.babysit.checkIdle(Date.now() + 25 * 60000); assert.equal(told(), 0, 'shortening the chat is not work on the task');
    store.put('team-task', 'handed-2', { ...handed, id: 'handed-2', state: 'working', createdAt: '2026-01-02T00:00:00.000Z' });
    desk.babysit.checkIdle(Date.now() + 25 * 60000); assert.equal(told(), 1, 'handed again and quiet');
    store.put('run', app.chat, { ...store.get('run', app.chat), state: 'running' });
    await wait(40);
    assert.equal(turns.filter(turn => /idle\. No progress/.test(turn.prompt)).length, 0, 'it works again before the event was sent');
  } finally { await desk.shutdown(); store.close(); }
});

test('A manager at its usage limit is not asked until it is back, then once; what waits too long goes to the person once', async () => {
  const { store, desk, turns, manager, app, web } = setup();
  try {
    watchShop(desk, manager); await quiet(desk, store, app);
    const sent = () => turns.filter(turn => turn.runId === manager.chat).length, limit = resumeAt => store.put('run', manager.chat, { ...store.get('run', manager.chat), resumeAt });
    limit(new Date(Date.now() + 3 * 3600000).toISOString());
    const question = ask(desk, web, 'Which icon set should the menu use?');
    for (let minute = 0; minute < 5; minute++) { desk.babysit.checkMinute(); await wait(15); }
    assert.equal(sent(), 0, 'nothing is sent while it cannot answer'); assert.ok(store.get('run', manager.chat).resumeAt, 'and its own wait stays');
    limit(new Date(Date.now() - 1000).toISOString()); desk.babysit.checkMinute(); await wait(15);
    assert.equal(sent(), 0, 'its own cut-off work goes first'); assert.ok(store.get('run', manager.chat).resumeAt);
    limit('');
    for (let minute = 0; minute < 3; minute++) { desk.babysit.checkMinute(); await wait(15); }
    assert.equal(sent(), 1, 'one message once it is back'); assert.match(turns.at(-1).prompt, /icon set/); assert.match(turns.at(-1).prompt, /No progress/);
    await desk.babysit.decide(manager.id, { event: eventFor(store, manager.id, question).id, decision: 'leave', why: 'A choice for the person.' });

    limit(new Date(Date.now() + 3 * 3600000).toISOString());
    const late = ask(desk, web, 'Which colour should the menu have?'); await wait(30);
    for (const later of HOUR_OF_CHECKS) desk.babysit.checkUndecided(Date.now() + 11 * 60000 + later);
    assert.equal(desk.babysit.log(manager.id).filter(entry => entry.ref === `interaction:${late}`).length, 1); assert.equal(desk.babysit.holds(store.get('interaction', late)) && store.get('interaction', late).heldBy, '', 'back in Needs you');
    limit(''); desk.babysit.checkMinute(); await wait(30);
    assert.equal(sent(), 1, 'the manager is not asked about what already went to the person');
  } finally { await desk.shutdown(); store.close(); }
});

test('An agent that picks its task up again after a handoff was done, and then gets stuck, is reported once', async () => {
  const { store, desk, manager, app } = setup();
  try {
    watchShop(desk, manager); const task = await quiet(desk, store, app);
    store.put('team-task', 'handed-1', { id: 'handed-1', managerId: manager.id, workerId: app.id, workerName: 'App', title: 'Coupon', deskTaskId: task.id, state: 'done', createdAt: '2026-01-01T00:00:00.000Z', endedAt: new Date(Date.now() - 500 * 60000).toISOString() });
    for (let minute = 0; minute < 5; minute++) desk.babysit.checkIdle();
    assert.equal(desk.babysit.pending(manager.id).filter(event => event.event === 'idle').length, 1);
  } finally { await desk.shutdown(); store.close(); }
});

test('Only the chats that can hold the last word are searched for it, and shortening an idle chat does not start a new quiet period', async () => {
  const { store, desk, app } = setup();
  try {
    const at = minutes => new Date(Date.now() - minutes * 60000).toISOString(), read = [], lastEvent = store.lastEvent.bind(store);
    store.lastEvent = (runId, ...rest) => { read.push(runId); return lastEvent(runId, ...rest); };
    store.event(app.chat, 'agent-text', { text: 'Half done.' }, true); desk.patchRun(app.chat, { endedAt: at(0) });
    for (let index = 0; index < 20; index++) store.put('run', `old-${index}`, { id: `old-${index}`, role: 'specialist', specialistId: app.id, state: 'finished', createdAt: at(9000 + index), updatedAt: at(8000 + index) });
    const agent = store.get('specialist', app.id), since = desk.babysit.quietSince(desk.babysit.runsOf(agent));
    assert.ok(since > Date.parse(at(1))); assert.deepEqual([...new Set(read)], [app.chat]);
    await wait(20); store.event(app.chat, 'agent-text', { text: 'Not enough messages to compact.', compacting: true }, true); desk.patchRun(app.chat, { compactTurn: undefined });
    assert.equal(desk.babysit.quietSince(desk.babysit.runsOf(agent)), since);
  } finally { await desk.shutdown(); store.close(); }
});

test('What the agent did on another computer counts, although those messages do not touch the chat itself', async () => {
  const { store, desk, manager, app } = setup();
  try {
    watchShop(desk, manager); const task = await quiet(desk, store, app, { minutes: 600 }), ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
    store.put('team-task', 'handed-1', { id: 'handed-1', managerId: manager.id, workerId: app.id, workerName: 'App', title: 'Coupon', deskTaskId: task.id, state: 'done', createdAt: ago(700), endedAt: ago(500) });
    const idle = () => desk.babysit.pending(manager.id).filter(event => event.event === 'idle'), before = store.get('run', app.chat).updatedAt;
    desk.babysit.checkIdle(); assert.equal(idle().length, 0, 'done, and nothing since');
    store.importEvents(app.chat, [{ kind: 'agent-text', visible: true, text: 'Back on the coupon.', createdAt: ago(5) }]); assert.equal(store.get('run', app.chat).updatedAt, before);
    desk.babysit.checkIdle(); assert.equal(idle().length, 0, 'at work over there five minutes ago');
    for (let minute = 0; minute < 5; minute++) desk.babysit.checkIdle(Date.now() + 35 * 60000);
    assert.equal(idle().length, 1, 'then quiet'); assert.match(idle()[0].text, /No progress for 40 minutes/);
  } finally { await desk.shutdown(); store.close(); }
});

test('An agent\'s report is no question, whatever words are in it; a real question about a push still calls the person, until it is answered', async () => {
  const { store, desk, manager, app, web } = setup();
  try {
    watchShop(desk, manager);
    const handed = (agent, id, state, more = {}) => store.put('team-task', id, { id, managerId: manager.id, workerId: agent.id, workerName: agent.name, title: 'Coupon fix', createdAt: new Date().toISOString(), ...more, state });
    const left = () => desk.babysit.view(manager.id).left.length, source = 'Flaky browser tests are rerun once before anything else';
    handed(app, 'h-done', 'done', { answer: 'Pushed to dev, deleted the old token and the sign-in page works.', endedAt: new Date().toISOString() }); handed(web, 'h-failed', 'failed', { answer: 'The release build broke.' });
    await wait(40); assert.equal(left(), 0); assert.equal(leftNotices(store).length, 0);
    const event = openEvents(store, manager.id).find(item => item.ref === 'team:h-failed'); assert.equal(event.limit, undefined, 'the manager gets it');
    assert.equal((await desk.babysit.decide(manager.id, { event: event.id, decision: 'act', did: 'Told it to rerun the test.', source })).action, 'acted');
    handed(app, 'h-asks', 'needs-manager', { question: 'May I push it to master?' });
    assert.equal(left(), 1); assert.equal(leftNotices(store).length, 1); assert.equal(leftNotices(store)[0].alone, true, 'a push always calls by itself');
    handed(app, 'h-asks', 'working'); assert.equal(left(), 0, 'answered: off the list'); desk.babysit.checkMinute(); assert.ok(leftNotices(store).every(item => item.read), 'and off the bell');
    const page = ask(desk, web, 'Is this sign-in page OK?', 'review'); assert.equal(leftNotices(store).find(item => item.target.id === page).alone, undefined, 'a picture to look at does not');
  } finally { await desk.shutdown(); store.close(); }
});

test('A quiet, stopped or finished agent leaves the list once its task is over or it works again; what the manager hands over itself still calls', async () => {
  const { store, desk, manager, app, web } = setup();
  try {
    watchShop(desk, manager); await quiet(desk, store, app); desk.babysit.checkIdle(); await wait(40);
    const left = () => desk.babysit.view(manager.id).left.length;
    desk.babysit.checkUndecided(Date.now() + 11 * 60000); desk.babysit.checkOver(); assert.equal(left(), 1, 'it still sits there'); assert.equal(leftNotices(store).length, 0);
    await wait(5); store.event(app.chat, 'agent-text', { text: 'Back on the coupon.' }, true); desk.babysit.checkOver(); assert.equal(left(), 0, 'it works again');

    const review = ask(desk, web, 'Is this page OK?', 'review'), task = await desk.localTasks.create({ title: 'Menu icons', project: 'shop', assignee: web.id });
    const line = (id, event, ref, more = {}) => store.put('babysit-log', id, { id, sitter: manager.id, agent: web.id, agentName: 'Web', project: 'shop', event, ref, action: 'left', left: true, text: id, at: new Date().toISOString(), ...more });
    line('report', 'done', 'team:gone'); line('checked', 'done', `interaction:${review}`, { action: 'proof' }); line('idle', 'idle', `idle:${web.id}:1`, { action: 'handed', reason: 'Tried 2 times on the same problem and it came back.' }); line('stopped', 'failed', 'run:x', { taskId: task.id });
    const lines = () => desk.babysit.view(manager.id).left.map(item => item.id).sort();
    assert.deepEqual(lines(), ['checked', 'idle', 'stopped'], 'a finished report waits for nothing');
    desk.babysit.checkMinute(); assert.deepEqual(lines(), ['checked', 'stopped'], 'no open task, so nothing is quiet');
    store.put('task', task.id, { ...store.get('task', task.id), status: 'done' }); desk.answer(review, { action: 'accept', content: { answer: 'Yes' } }); desk.babysit.checkMinute();
    assert.deepEqual(lines(), []); for (let index = 0; index < 35; index++) line(`more-${index}`, 'failed', `run:${index}`); assert.equal(left(), 35, 'the number is the real one');

    await quiet(desk, store, web); desk.babysit.checkIdle(); await wait(40);
    await desk.babysit.decide(manager.id, { event: openEvents(store, manager.id).at(-1).id, decision: 'leave', why: 'It waits for you without saying so.' }); assert.equal(leftNotices(store).length, 1);
  } finally { await desk.shutdown(); store.close(); }
});

test('A stopped or stuck agent that nobody got going again calls the person once; a new stop after it worked again calls anew', async () => {
  const { store, desk, manager, app, web } = setup();
  try {
    watchShop(desk, manager);
    const left = () => desk.babysit.view(manager.id).left.length, calls = () => leftNotices(store).length, late = () => desk.babysit.checkUndecided(Date.now() + 11 * 60000);
    // Every stop comes later than what was decided before it, also where the clock moves in steps of 16 ms.
    const stop = async () => { await wait(20); desk.patchRun(app.chat, { state: 'running' }); desk.patchRun(app.chat, { state: 'failed', error: 'Invalid API key. Please run /login.' }); await wait(2); desk.patchRun(app.chat, { host: undefined }); await wait(40); };
    const works = async () => { await wait(5); store.event(app.chat, 'agent-text', { text: 'Back on it.' }, true); await wait(5); };
    await stop(); assert.equal(openEvents(store, manager.id).length, 1, 'one stop, one event'); assert.equal(calls(), 0, 'the manager gets it first');
    late(); late(); assert.equal(left(), 1); assert.equal(calls(), 1);
    await stop(); late(); assert.equal(left(), 1, 'the same trouble, and it still stands in the list'); assert.equal(calls(), 1);
    await works(); desk.babysit.checkOver(); assert.equal(left(), 0); assert.ok(leftNotices(store).every(item => item.read), 'over, and so is its notice');
    await stop(); late(); assert.equal(calls(), 2, 'a new stop');
    await works(); await stop(); await works(); late(); desk.babysit.checkOver(); assert.equal(left(), 0, 'the manager got it going again'); assert.equal(calls(), 2);

    const act = () => desk.babysit.decide(manager.id, { event: openEvents(store, manager.id).at(-1).id, decision: 'act', did: 'Told it to go on.', source: 'Flaky browser tests are rerun once before anything else' });
    await stop(); await act(); await stop(); await act(); assert.equal(calls(), 2); await stop();
    assert.equal(desk.babysit.log(manager.id).at(-1).action, 'handed', 'told twice, and it stopped again'); assert.equal(calls(), 3);

    desk.resume = async () => { throw new Error('No room.'); };
    store.put('team-task', 'h-stuck', { id: 'h-stuck', managerId: manager.id, workerId: web.id, workerName: 'Web', title: 'Menu icons', state: 'stalled', answer: 'It ended without an answer.', createdAt: new Date().toISOString() }); await wait(40);
    assert.equal(left(), 2, 'the manager could not be asked'); assert.equal(calls(), 4);
    store.delete('team-task', 'h-stuck'); await quiet(desk, store, web); desk.babysit.checkIdle(); await wait(40); assert.equal(left(), 2); assert.equal(calls(), 4, 'a quiet agent calls nobody');
  } finally { await desk.shutdown(); store.close(); }
});

test('A checked result stays in the list until the person has seen or answered it, also when its agent works on', async () => {
  const { store, desk, manager, web } = setup();
  try {
    watchShop(desk, manager); desk.notifier.start();
    store.put('artifact', 'shot', { id: 'shot', runId: web.chat, title: 'The menu on a phone', result: 'passed', createdAt: new Date().toISOString() });
    const left = () => desk.babysit.view(manager.id).left.map(item => item.kind), works = async () => { await wait(5); store.event(web.chat, 'agent-text', { text: 'On to the next one.' }, true); desk.babysit.checkOver(); };
    const result = async ref => { desk.babysit.proof(manager.id, { agent: web.id, agentName: 'Web', project: 'shop', event: 'done', ref, text: 'The menu is ready.' }, 'Looked at the picture.'); await works(); };
    store.put('team-task', 'h-done', { id: 'h-done', managerId: manager.id, workerId: web.id, workerName: 'Web', title: 'Menu', state: 'done', createdAt: new Date().toISOString() });
    await result('team:h-done'); assert.deepEqual(left(), ['result']); desk.notifier.read({ key: `run:${manager.chat}` }); assert.deepEqual(left(), [], 'seen');
    const review = ask(desk, web, 'Is this menu OK?', 'review'); await wait(40); await result(`interaction:${review}`); assert.deepEqual(left(), ['result']);
    const notice = store.list('notice').find(item => item.kind === 'result' && !item.read); assert.deepEqual(notice.target, { type: 'inbox', id: review }, 'it opens the question');
    desk.answer(review, { action: 'accept', content: { answer: 'Yes' } }); assert.deepEqual(left(), []); assert.equal(store.get('notice', notice.id).read, true);
  } finally { await desk.shutdown(); store.close(); }
});

test('Babysit: only the same command counts as the same problem, and only for some hours', async () => {
  const { store, desk, manager, app } = setup();
  try {
    desk.memory.learnWorkflow('shop', 'Agents may run the tests of the shop', { by: 'person' });
    desk.babysit.set(manager.id, { agents: [app.id], runId: manager.chat });
    const approve = async (command, description = '') => { const id = desk.beginAsk(app.chat, { kind: 'approval', title: 'Approve Bash', request: { tool: 'Bash', input: { command, description } }, method: 'claude-permission' }, { parked: true }).id; await wait(30); return id; };
    const handed = id => desk.babysit.log(manager.id).some(entry => entry.ref === `interaction:${id}` && entry.action === 'handed');
    const answered = id => desk.babysit.write(manager.id, eventFor(store, manager.id, id), { action: 'answered', reason: 'test' });

    for (const command of ['npm run one', 'npm run two', 'npm run three', 'npm run four']) { const id = await approve(command); assert.equal(handed(id), false, `${command} is a step of its own`); answered(id); }
    const again = await approve('npm run one', 'said in other words'); assert.equal(handed(again), false); answered(again);
    assert.equal(handed(await approve('npm run one')), true, 'the same command a third time goes to the person');
    assert.ok(!JSON.stringify(desk.babysit.log(manager.id).map(entry => entry.problem)).includes('npm'), 'the command itself is not in the log');

    for (const entry of desk.babysit.log(manager.id)) store.put('babysit-log', entry.id, { ...entry, at: new Date(Date.now() - 5 * 60 * 60000).toISOString() });
    assert.equal(handed(await approve('npm run one')), false, 'hours later it is a new problem');
  } finally { await desk.shutdown?.(); store.close(); }
});
