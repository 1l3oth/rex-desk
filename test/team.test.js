import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { TelegramBridge } from '../src/telegram.js';
import { temporary } from './helpers.js';

const waitFor = async (check, what = 'it') => { for (let attempt = 0; attempt < 400; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`timed out waiting for ${what}`); };
function setup(reply) {
  const store = new Store(temporary('team')), turns = [];
  const desk = new Desk(store, { root: temporary('team-root'), memoryDirectory: temporary('team-memory'), runnerFactory: options => ({ async start(prompt) {
    turns.push({ run: options.run, prompt });
    options.event('session', { sessionId: crypto.randomUUID() });
    await new Promise(resolve => setTimeout(resolve, 60));
    options.event('agent-text', { text: reply(prompt, options.run) });
  }, async interrupt() {} }) });
  return { store, desk, turns };
}
const idle = (store, desk) => store.list('run').every(run => !desk.live.has(run.id));

test('a manager gives a task to another agent, stays free, and is handed the result when it is done', async () => {
  const { store, desk, turns } = setup(prompt => /Task \w+ from Rex Agent/.test(prompt) ? 'Built the login page. Tests pass.' : /ended: done/.test(prompt) ? 'Dev finished the login page.' : 'Hello.');
  try {
    const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds features' });
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => store.get('run', rex.id).state === 'finished', 'the first turn');
    const given = await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Build the login page and run the tests.', title: 'Login page' });
    assert.equal(given.state, 'working'); assert.equal(given.agent, 'Dev');
    assert.deepEqual(desk.snapshot().teamTasks.map(task => [task.title, task.workerName, task.state]), [['Login page', 'Dev', 'working']], 'the Team tab sees it');
    assert.ok(!desk.live.has(rex.id), 'the manager is free at once');
    await waitFor(() => desk.team.tasks()[0].state === 'done', 'the task to finish');
    assert.match(turns.find(turn => turn.run.specialistId === dev.id).prompt, /Task \w+ from Rex Agent[\s\S]*Build the login page/);
    await waitFor(() => turns.some(turn => turn.run.id === rex.id && /that you gave Dev \(Login page\) ended: done[\s\S]*Tests pass[\s\S]*not a message from the person/.test(turn.prompt)), 'the result handed to the manager');
    await waitFor(() => store.events(rex.id, { visible: true }).some(event => event.kind === 'agent-text' && event.text === 'Dev finished the login page.'), 'the manager\'s reply in the person\'s chat');
    assert.equal(store.events(rex.id, { visible: true }).filter(event => event.kind === 'human-message').length, 1, 'the person wrote only their first message');
    assert.ok(!store.list('run').some(run => run.teamOf), 'no hidden team session');
    assert.equal(store.list('team-report').length, 0, 'the report was taken');
    assert.equal(desk.snapshot().teamTasks[0].answer, 'Built the login page. Tests pass.', 'the Team tab has the report');
    const seen = desk.team.overview(rex.id);
    assert.equal(seen.agents[0].name, 'Dev'); assert.equal(seen.tasks[0].state, 'done'); assert.match(seen.tasks[0].result, /Tests pass/);
    await assert.rejects(desk.team.delegate(rex.id, { agent: 'Nobody', task: 'x y z' }), /No agent "Nobody"/);
    await waitFor(() => idle(store, desk), 'everything to settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a worker that needs an answer asks its manager, carries on when answered, and a busy worker takes the next task when free', async () => {
  let asked = false;
  const { store, desk, turns } = setup(prompt => {
    if (/Task \w+ from Rex Agent[\s\S]*checkout/.test(prompt) && !asked) { asked = true; return 'I looked at the checkout.\nNEED: Should the coupon apply before or after tax?'; }
    if (/answers your question/.test(prompt)) return 'Coupon now applies before tax. Done.';
    if (/Task \w+ from Rex Agent[\s\S]*README/.test(prompt)) return 'README updated.';
    return 'Noted.';
  });
  try {
    desk.specialists.create({ name: 'Dev', purpose: 'Builds features' });
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => store.get('run', rex.id).state === 'finished', 'the first turn');
    const first = await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Fix the checkout coupon.', title: 'Coupon' });
    const second = await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Update the README.', title: 'README' });
    assert.equal(second.state, 'queued', 'one task at a time for each agent');
    await waitFor(() => desk.team.tasks()[0].state === 'needs-manager', 'the question');
    assert.match(desk.team.tasks()[0].question, /before or after tax/);
    await waitFor(() => turns.some(turn => turn.run.id === rex.id && /cannot go on with task[\s\S]*before or after tax/.test(turn.prompt)), 'the question handed to the manager');
    assert.equal(desk.team.tasks()[1].state, 'queued', 'the next task waits while the first is open');
    await waitFor(() => idle(store, desk), 'the manager turn');
    await desk.team.answer(rex.id, { id: first.id, text: 'Before tax.' });
    await waitFor(() => desk.team.tasks()[0].state === 'done', 'the first task');
    await waitFor(() => desk.team.tasks()[1].state === 'done', 'the queued task');
    assert.match(desk.team.tasks()[1].answer, /README updated/);
    await assert.rejects(desk.team.cancel(rex.id, { id: second.id }), /already ended/);
    await waitFor(() => idle(store, desk), 'everything to settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a task for an agent on the other computer travels there, runs, and its result comes back to the manager', async () => {
  const home = setup(prompt => /ended: done/.test(prompt) ? 'QA is finished.' : 'Hello.');
  const work = setup(prompt => /Task \w+ from Rex Agent/.test(prompt) ? 'Checked the login page on the work laptop: 3 tests pass.' : 'Hello.');
  const carry = async (from, to) => { for (const command of from.store.list('peercmd')) if (command.target === to.store.nodeId && !to.store.get('peercmd', command.id)) { to.store.put('peercmd', command.id, command); await to.desk.peers.runCommand(to.store.get('peercmd', command.id)); } };
  try {
    assert.notEqual(home.store.nodeId, work.store.nodeId);
    const qa = work.desk.specialists.create({ name: 'QA', purpose: 'Tests features' });
    work.store.put('specialist', qa.id, { ...work.store.get('specialist', qa.id), node: work.store.nodeId });
    home.store.put('specialist', qa.id, { ...work.store.get('specialist', qa.id) });
    assert.ok(home.desk.peers.isRemote(home.store.get('specialist', qa.id)), 'on the home computer QA lives elsewhere');
    const rex = await home.desk.startMain({ prompt: 'hi' });
    await waitFor(() => home.store.get('run', rex.id).state === 'finished', 'the first turn');
    const given = await home.desk.team.delegate(rex.id, { agent: 'QA', task: 'Check the login page.', title: 'Check login' });
    assert.equal(given.state, 'working'); assert.match(given.note, /works on/);
    assert.equal(home.turns.filter(turn => turn.run.specialistId === qa.id).length, 0, 'it does not run on the manager computer');
    await carry(home, work);
    await waitFor(() => work.desk.team.tasks()[0]?.state === 'done', 'the task on the work computer');
    assert.match(work.turns.find(turn => turn.run.specialistId === qa.id).prompt, /Task \w+ from Rex Agent[\s\S]*Check the login page/);
    assert.equal(work.desk.team.overview(work.store.get('specialist', qa.id).runId).tasks.length, 0, 'a task from the other computer is not shown as a task of an agent here');
    await carry(work, home);
    await waitFor(() => home.desk.team.tasks()[0].state === 'done', 'the result back home');
    assert.match(home.desk.team.tasks()[0].answer, /3 tests pass/);
    await waitFor(() => home.turns.some(turn => turn.run.main && /that you gave QA \(Check login\) ended: done[\s\S]*3 tests pass/.test(turn.prompt)), 'the result handed to the manager');
    await waitFor(() => idle(home.store, home.desk) && idle(work.store, work.desk), 'everything to settle');
  } finally { await home.desk.shutdown?.(); home.store.close(); await work.desk.shutdown?.(); work.store.close(); }
});

test('reports reach the manager\'s own chat with the person, one turn each, and an old team session\'s desk_message still goes there (L484)', async () => {
  const { store, desk, turns } = setup(prompt => /Task \w+ from Lead/.test(prompt) ? 'Done.' : 'Noted.');
  try {
    const lead = desk.specialists.create({ name: 'Lead', purpose: 'Manages the team' });
    desk.specialists.create({ name: 'Dev', purpose: 'Builds features' });
    const chat = await desk.specialistTurn(lead.id, { prompt: 'hi' });
    await waitFor(() => idle(store, desk), 'the first turn');
    await desk.team.delegate(chat.id, { agent: 'Dev', task: 'Build one thing.', title: 'One' });
    await waitFor(() => turns.some(turn => turn.run.id === chat.id && /One\) ended: done/.test(turn.prompt)), 'the first report');
    await waitFor(() => idle(store, desk), 'settle');
    await desk.team.delegate(chat.id, { agent: 'Dev', task: 'Build another thing.', title: 'Two' });
    await waitFor(() => turns.some(turn => turn.run.id === chat.id && /Two\) ended: done/.test(turn.prompt)), 'the second report');
    await waitFor(() => idle(store, desk), 'settle again');
    assert.ok(!store.list('run').some(run => run.teamOf === lead.id), 'no team session is made any more');
    assert.equal(turns.filter(turn => turn.run.id === chat.id && /ended: done/.test(turn.prompt)).length, 2, 'one turn for each report');
    const old = desk.teamSession(lead.id, 'an old report');
    await waitFor(() => idle(store, desk), 'the old session');
    desk.message(old.id, 'Rex, pick a colour for the button.');
    assert.ok(store.events(chat.id, { visible: true }).some(event => event.kind === 'message' && /pick a colour/.test(event.text)), 'it lands in the personal chat');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a team session takes its waiting reports after a failed turn too (L70)', async () => {
  const { store, desk, turns } = setup(prompt => { if (/first report/.test(prompt)) throw new Error('the AI broke'); return 'Noted.'; });
  try {
    const lead = desk.specialists.create({ name: 'Lead', purpose: 'Manages the team' });
    const session = desk.teamSession(lead.id, 'first report');
    const runId = session?.id || store.list('run').find(run => run.teamOf === lead.id).id;
    const run = store.get('run', runId);
    store.put('run', runId, { ...run, queued: [...(run.queued || []), 'second report'] });
    await waitFor(() => turns.some(turn => turn.run.teamOf === lead.id && /second report/.test(turn.prompt)), 'the waiting report after the failed turn');
    await waitFor(() => idle(store, desk), 'settle');
    assert.deepEqual(store.get('run', runId).queued || [], []);
  } finally { await desk.shutdown?.(); store.close(); }
});

test('waiting reports stay queued when the resume fails (L70 review)', async () => {
  const { store, desk } = setup(() => 'Noted.');
  try {
    store.put('run', 'team', { id: 'team', role: 'specialist', state: 'failed', createdAt: new Date().toISOString(), queued: ['first report'] });
    desk.resume = async () => { throw new Error('Stop the active run before resuming.'); };
    desk.resumeQueued('team', store.get('run', 'team'));
    store.put('run', 'team', { ...store.get('run', 'team'), queued: ['later report'] });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(store.get('run', 'team').queued, ['first report', 'later report']);
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a task one agent gives another with desk_assign_task reports back, and a real reply that does not move it on is done, with a note (L97, L484)', async () => {
  const { store, desk, turns } = setup(prompt => /You were given task #L\d+ Review the branch/.test(prompt) ? 'I will start the review now.' : /You were given task #L\d+ Write the notes/.test(prompt) ? 'Notes written and the task moved to review.' : 'Noted.');
  try {
    const manager = desk.specialists.create({ name: 'Manager', purpose: 'Routes work' }), reviewer = desk.specialists.create({ name: 'Reviewer', purpose: 'Reviews code' });
    const managerRun = await desk.specialistTurn(manager.id, { prompt: 'hi', quiet: true });
    await waitFor(() => idle(store, desk), 'the manager turn');
    const review = await desk.localTasks.create({ title: 'Review the branch', project: '' });
    const given = await desk.assignTask({ specialistId: reviewer.id, taskId: review.id, giverRunId: managerRun.id });
    assert.equal(given.state, 'working'); assert.match(given.note, /reaches you by itself/);
    await waitFor(() => desk.team.tasks().some(task => task.deskTaskId === review.id && task.state === 'done'), 'the result');
    const ended = desk.team.tasks().find(task => task.deskTaskId === review.id);
    assert.equal(ended.managerId, manager.id); assert.match(ended.answer, /I will start the review now[\s\S]*was not moved on/);
    await waitFor(() => turns.some(turn => turn.run.id === managerRun.id && /that you gave Reviewer \(#L\d+ Review the branch\) ended: done[\s\S]*was not moved on/.test(turn.prompt)), 'the result in the manager\'s chat');
    assert.equal(desk.snapshot().teamTasks.find(task => task.id === ended.id).state, 'done', 'the Team tab shows it as done');
    await waitFor(() => idle(store, desk), 'settle');
    const notes = await desk.localTasks.create({ title: 'Write the notes', project: '' });
    const before = turns.length;
    await desk.assignTask({ specialistId: reviewer.id, taskId: notes.id, giverRunId: managerRun.id });
    await waitFor(() => turns.length > before, 'the worker turn');
    desk.localTasks.update(notes.id, { status: 'in_review' });
    await waitFor(() => desk.team.tasks().some(task => task.deskTaskId === notes.id && task.state === 'done'), 'the moved task to be done');
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('the watch nudges a task with no live turn once, then flags it to its manager as stalled (L97)', async () => {
  const { store, desk, turns } = setup(() => 'Noted.');
  try {
    const manager = desk.specialists.create({ name: 'Manager', purpose: 'Routes work' }), qa = desk.specialists.create({ name: 'QA', purpose: 'Tests' });
    const managerRun = await desk.specialistTurn(manager.id, { prompt: 'hi', quiet: true });
    await waitFor(() => idle(store, desk), 'the manager turn');
    const old = new Date(Date.now() - 20 * 60000).toISOString();
    store.put('team-task', 'lost-task', { id: 'lost-task', managerId: manager.id, managerRunId: managerRun.id, workerId: qa.id, workerName: 'QA', title: 'Check the phone', text: 'Check the phone', prompt: 'Check the phone.\n\nOut of scope: the tablet.', state: 'working', runId: 'gone', createdAt: old, startedAt: old });
    await desk.team.check();
    await waitFor(() => turns.some(turn => turn.run.specialistId === qa.id && /You still have task lost-tas from Manager open: Check the phone/.test(turn.prompt)), 'the nudge');
    assert.ok(turns.some(turn => /You still have task lost-tas/.test(turn.prompt) && /Out of scope: the tablet\./.test(turn.prompt)), 'with the whole task, not only its title');
    assert.ok(store.get('team-task', 'lost-task').nudgedAt);
    await waitFor(() => idle(store, desk), 'settle');
    store.put('team-task', 'stuck-task', { id: 'stuck-task', managerId: manager.id, managerRunId: managerRun.id, workerId: qa.id, workerName: 'QA', title: 'Check the laptop', text: 'x', state: 'working', runId: 'gone', createdAt: old, startedAt: old, nudgedAt: old });
    await desk.team.check();
    assert.equal(store.get('team-task', 'stuck-task').state, 'stalled');
    await waitFor(() => turns.some(turn => turn.run.id === managerRun.id && /\(Check the laptop\) ended: stalled[\s\S]*even after a nudge/.test(turn.prompt)), 'the flag to the manager');
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a wait left open by earlier work in the same chat does not keep a finished task working (Orbit 05a27041)', async () => {
  const { store, desk } = setup(prompt => /Task \w+ from Rex Agent/.test(prompt) ? 'Polished the list. Done.' : 'Hello.');
  try {
    const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds features' });
    const rex = await desk.startMain({ prompt: 'hi' });
    const own = await desk.specialistTurn(dev.id, { prompt: 'Start a long job.' });
    await waitFor(() => idle(store, desk), 'the first turns');
    desk.waits.add(own.id, { kind: 'ci', id: '48520966407' });
    assert.equal(desk.team.overview(rex.id).agents[0].doing, 'Waiting on CI run 48520966407', 'desk_team says what an idle agent waits on');
    assert.equal(desk.specialists.status(store.get('specialist', dev.id)).now.wait, 'CI run 48520966407', 'the sidebar gets it too');
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Polish the list of screens.', title: 'List' });
    await waitFor(() => desk.team.tasks()[0].state === 'done', 'the task to finish although the older wait is still open');
    assert.equal(desk.waits.open(own.id).length, 1, 'the older wait is untouched');
    await waitFor(() => idle(store, desk), 'everything to settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('while an agent works, desk_team and its status say what it does now: thinking, or the step and tool', async () => {
  const store = new Store(temporary('team-live')); let release, toolSeen;
  const desk = new Desk(store, { root: temporary('team-live-root'), memoryDirectory: temporary('team-live-memory'), runnerFactory: options => ({ async start() {
    options.event('session', { sessionId: crypto.randomUUID() });
    if (options.run.specialistId !== dev.id) return options.event('agent-text', { text: 'Hello.' });
    await new Promise(resolve => { toolSeen = resolve; });
    options.event('agent-tool', { tool: 'mcp__rex_desk__desk_verify', input: {} });
    await new Promise(resolve => { release = resolve; });
    options.event('agent-text', { text: 'Done.' });
  }, async interrupt() {} }) });
  let dev;
  try {
    dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds features' });
    const lead = await desk.specialistTurn(desk.specialists.create({ name: 'Lead', purpose: 'Leads' }).id, { prompt: 'hi' });
    await waitFor(() => !desk.live.has(lead.id), 'the lead turn');
    const run = await desk.specialistTurn(dev.id, { prompt: 'Run the tests.' });
    await waitFor(() => desk.live.has(run.id) && toolSeen, 'the turn to start');
    const seen = () => desk.team.overview(lead.id).agents.find(agent => agent.name === 'Dev');
    assert.deepEqual([seen().busy, seen().doing], [true, 'Thinking'], 'busy before its first tool');
    toolSeen();
    await waitFor(() => release, 'the tool');
    assert.equal(seen().doing, 'Runs the tests');
    assert.deepEqual(desk.specialists.status(store.get('specialist', dev.id)).now, { verb: 'Testing', tool: 'desk_verify', says: { key: 'Runs the tests' } });
    release();
    await waitFor(() => !desk.live.has(run.id), 'the turn to end');
    assert.deepEqual([seen().busy, seen().doing], [false, undefined], 'free once the turn ends');
  } finally { release?.(); await desk.shutdown?.(); store.close(); }
});

test('a turn still running is never nudged or flagged stalled, even before its run id is saved; the team view shows each agent\'s true state, step and next step (L488)', async () => {
  const { store, desk } = setup(() => 'Noted.');
  try {
    const manager = desk.specialists.create({ name: 'Manager', purpose: 'Routes work' }), qa = desk.specialists.create({ name: 'QA', purpose: 'Tests' });
    const managerRun = await desk.specialistTurn(manager.id, { prompt: 'hi', quiet: true });
    await waitFor(() => idle(store, desk), 'the manager turn');
    const old = new Date(Date.now() - 40 * 60000).toISOString(), nudged = new Date(Date.now() - 20 * 60000).toISOString();
    // QA's turn on the task runs in a run the team task does not know yet (no runId saved), marked as that task's turn.
    store.put('run', 'qa-live', { id: 'qa-live', role: 'specialist', specialistId: qa.id, state: 'running', teamTurn: 'long-task', createdAt: old });
    store.put('team-task', 'long-task', { id: 'long-task', managerId: manager.id, managerRunId: managerRun.id, workerId: qa.id, workerName: 'QA', title: 'Run the phone tests', text: 'x', state: 'working', createdAt: old, startedAt: old, nudgedAt: nudged });
    await desk.team.check();
    assert.equal(store.get('team-task', 'long-task').state, 'working', 'a live turn is not stalled');

    const task = await desk.localTasks.create({ title: 'Phone tests', project: '' });
    const steps = desk.memory.playbook('', task.playbook).steps;
    desk.localTasks.moveStep(task.id, steps[1].id, { steps });
    store.put('team-task', 'long-task', { ...store.get('team-task', 'long-task'), deskTaskId: task.id, runId: 'qa-live' });
    store.put('specialist', qa.id, { ...store.get('specialist', qa.id), runId: 'qa-live' });
    desk.saveWorkNotes('qa-live', { goal: 'Phone tests', next: 'Run the iPhone shard', taskId: task.id });
    desk.beginAsk('qa-live', { kind: 'question', title: 'Which phone?', method: 'desk' }, { parked: true });
    const row = desk.team.overview(managerRun.id).agents.find(agent => agent.name === 'QA');
    assert.equal(row.state, 'Needs you', 'the true state, as the chat list shows it');
    assert.equal(row.step, `#${task.taskNumber} ${steps[1].name}`);
    assert.equal(row.next, 'Run the iPhone shard');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('desk_team stays short: no zero task counts, short purposes, and an ended task shows only the start of its report', async () => {
  const report = `Built it. ${'Long detail. '.repeat(200)}`;
  const { store, desk } = setup(prompt => /Task \w+ from Rex Agent/.test(prompt) ? report : 'Hello.');
  try {
    desk.specialists.create({ name: 'Dev', purpose: `Builds features ${'and more '.repeat(40)}` });
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => store.get('run', rex.id).state === 'finished', 'the first turn');
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Build the page.', title: 'Page' });
    await waitFor(() => desk.team.tasks()[0].state === 'done', 'the task to finish');
    const seen = desk.team.overview(rex.id);
    assert.equal('openTasks' in seen.agents[0], false);
    assert.ok(seen.agents[0].for.length <= 101);
    assert.match(seen.tasks[0].result, /^Built it\./);
    assert.ok(seen.tasks[0].result.length <= 601);
    await waitFor(() => idle(store, desk), 'everything to settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a task that came while the chat of an agent was tidied starts as soon as the tidying ends', async () => {
  const store = new Store(temporary('team-tidy')); let tidied;
  const desk = new Desk(store, { root: temporary('team-tidy-root'), memoryDirectory: temporary('team-tidy-memory'), runnerFactory: options => ({ async start(prompt) {
    options.event('session', { sessionId: options.run.sessionId || crypto.randomUUID() });
    if (prompt === '/compact') { await new Promise(resolve => { tidied = resolve; }); options.event('compacted', { before: 140000 }); return; }
    options.event('agent-text', { text: /README/.test(prompt) ? 'README updated.' : 'Hello.' });
  }, async interrupt() {} }) });
  try {
    const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds features' }), rex = await desk.startMain({ prompt: 'hi' });
    await desk.specialistTurn(dev.id, { prompt: 'hello', quiet: true });
    await waitFor(() => idle(store, desk) && store.list('run').every(run => run.state === 'finished'), 'both chats');
    const chat = store.get('specialist', dev.id).runId;
    store.put('run', chat, { ...store.get('run', chat), compactTurn: 'idle' });
    void desk.resume(chat, { prompt: '/compact', silent: true });
    await waitFor(() => tidied, 'the tidying');
    assert.equal((await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Update the README.', title: 'README' })).state, 'queued');
    // Handing it over looks at the line once more by itself: that look must be over, else it starts the task by luck.
    await waitFor(() => !desk.team.due, 'that look'); await new Promise(resolve => setTimeout(resolve, 100));
    tidied();
    await waitFor(() => desk.team.tasks()[0].state === 'done', 'the waiting task');
    assert.equal(desk.team.tasks()[0].answer, 'README updated.');
    await waitFor(() => idle(store, desk), 'everything to settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a message that cannot be saved in the chat starts no turn and waits in no line, so it is not worked on unseen', async () => {
  let free = () => {}; const gate = new Promise(resolve => { free = resolve; }), store = new Store(temporary('unsaved')), prompts = [];
  const desk = new Desk(store, { root: temporary('unsaved-root'), memoryDirectory: temporary('unsaved-memory'), runnerFactory: options => ({ async start(prompt) {
    prompts.push(prompt); options.event('session', { sessionId: crypto.randomUUID() }); if (prompts.length === 1) await gate; options.event('agent-text', { text: 'ok' });
  }, async interrupt() {} }) });
  const event = store.event, locked = on => { store.event = on ? function busy(runId, kind, ...rest) { if (kind === 'human-message') throw new Error('database is locked'); return event.call(this, runId, kind, ...rest); } : event; };
  try {
    const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds features' }), run = await desk.specialistTurn(dev.id, { prompt: 'hello', person: true });
    await waitFor(() => desk.live.has(run.id) && prompts.length === 1, 'the first turn');
    locked(true); await assert.rejects(desk.say(run.id, 'push to master', { person: true }), /locked/);
    assert.deepEqual(store.get('run', run.id).queued || [], [], 'words the chat does not have are not in the line');
    const other = desk.specialists.create({ name: 'Other', purpose: 'Tests features' });
    await assert.rejects(desk.specialistTurn(other.id, { prompt: 'first words', person: true }), /locked/);
    assert.equal(store.list('run').length, 1, 'no chat was started for them'); assert.ok(!store.get('specialist', other.id).runId);
    locked(false); assert.deepEqual(await desk.say(run.id, 'push to master', { person: true }), { queued: true });
    assert.equal(desk.publishAsk(store.get('run', run.id)), 'direct', 'the push guard finds them in the chat');
    free(); await waitFor(() => prompts.length === 2 && idle(store, desk), 'the second turn'); assert.match(prompts[1], /push to master/);
  } finally { free(); store.event = event; await desk.shutdown?.(); store.close(); }
});

test('a name means the agent itself, never one of its clones: for a task, a card and a review; a clone is reached by its id', async () => {
  const { store, desk } = setup(() => 'Done.');
  try {
    const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds features' });
    // Its id sorts first, so a plain search finds the clone before its agent.
    const clone = { ...store.get('specialist', dev.id), id: '00000000-clone', slug: 'dev-2', shadowOf: dev.id, shadowTask: 'none', runId: '' };
    store.put('specialist', clone.id, clone);
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => store.get('run', rex.id).state === 'finished', 'the first turn');
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Build the login page.', title: 'Login page' });
    assert.equal(desk.team.tasks()[0].workerId, dev.id, 'the task went to the agent');
    assert.equal(desk.team.find('@Dev').id, dev.id); assert.equal(desk.team.find(clone.id).id, clone.id); assert.equal(desk.team.find('dev-2'), null);
    assert.equal(desk.localTasks.agentId('dev'), dev.id); assert.equal(desk.localTasks.agentId(clone.id), clone.id);
    assert.deepEqual(desk.reviewersForStep({ owner: 'Dev' }, {}).map(agent => agent.id), [dev.id]);
    await waitFor(() => idle(store, desk), 'everything to settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a wake-up for an open task that comes while the chat is tidied is read as soon as the tidying ends', async () => {
  const store = new Store(temporary('team-wake')); let tidied;
  const desk = new Desk(store, { root: temporary('team-wake-root'), memoryDirectory: temporary('team-wake-memory'), runnerFactory: options => ({ async start(prompt) {
    options.event('session', { sessionId: options.run.sessionId || crypto.randomUUID() });
    if (prompt === '/compact') { await new Promise(resolve => { tidied = resolve; }); options.event('compacted', { before: 140000 }); return; }
    options.event('agent-text', { text: /The build ended/.test(prompt) ? 'The build is good.' : 'Hello.' });
  }, async interrupt() {} }) });
  try {
    const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds features' }), rex = await desk.startMain({ prompt: 'hi' });
    await desk.specialistTurn(dev.id, { prompt: 'hello', quiet: true });
    await waitFor(() => idle(store, desk) && store.list('run').every(run => run.state === 'finished'), 'both chats');
    const chat = store.get('specialist', dev.id).runId, at = new Date().toISOString();
    store.put('team-task', 'open', { id: 'open', managerId: 'main', managerRunId: rex.id, workerId: dev.id, workerName: 'Dev', title: 'Waits for a build', text: 'Build it', state: 'working', ownTurn: true, runId: chat, startedAt: at, createdAt: at });
    store.put('run', chat, { ...store.get('run', chat), compactTurn: 'idle' });
    void desk.resume(chat, { prompt: '/compact', silent: true });
    await waitFor(() => tidied, 'the tidying');
    assert.equal(desk.team.wakeTurn(chat, 'The build ended'), true); tidied();
    await waitFor(() => store.get('team-task', 'open').state === 'done', 'the task that waited for the build');
    assert.equal(store.get('team-task', 'open').answer, 'The build is good.'); assert.ok(!store.get('run', chat).teamWake?.length);
    await waitFor(() => idle(store, desk), 'everything to settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('what the person writes to Rex Agent from the welcome page or Telegram stands in its chat, once; a report of an agent does not', async () => {
  const { store, desk, turns } = setup(() => 'Hello.');
  try {
    const rex = await desk.startMain({ prompt: 'hi' }), free = () => waitFor(() => idle(store, desk) && store.get('run', rex.id).state === 'finished', 'a free chat');
    const lines = () => store.events(rex.id, { visible: true }).filter(event => event.kind === 'human-message').map(event => [event.text, Boolean(event.person), Boolean(event.greeting)]);
    await free();
    await desk.welcome.send('Make me a shopping list', {}); await free();
    await new TelegramBridge(desk, { fetcher: async () => { throw new Error('no network here'); } }).routeToAgent('main', 'And one for Sunday', null, '', { person: true }); await free();
    await desk.specialistTurn('main', { prompt: 'Say hello first', greeting: true }); await free();
    await desk.specialistTurn('main', { prompt: 'REPORT the page is built', quiet: true }); await free();
    const told = lines(); assert.equal(told.length, 4, JSON.stringify(told));
    assert.deepEqual(told[1], ['Make me a shopping list', true, false]);
    assert.match(told[2][0], /And one for Sunday$/); assert.equal(told[2][1], true);
    assert.deepEqual(told[3], ['Say hello first', false, true], 'a greeting of the app is not taken for words of the person');
    for (const words of ['shopping list', 'for Sunday', 'REPORT']) assert.equal(turns.filter(turn => turn.prompt.includes(words)).length, 1, `${words}: read once`);
  } finally { await desk.shutdown?.(); store.close(); }
});
