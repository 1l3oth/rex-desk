import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { temporary } from './helpers.js';

const waitFor = async (check, what = 'it') => { for (let attempt = 0; attempt < 400; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`timed out waiting for ${what}`); };
const gate = () => { let open; const shut = new Promise(resolve => { open = resolve; }); return { shut, open }; };

function setup(reply) {
  const store = new Store(temporary('team-reports')), turns = [];
  const runnerFactory = options => ({ async start(prompt) {
    const turn = { run: options.run, prompt, taken: '' }; turns.push(turn);
    options.event('session', { sessionId: crypto.randomUUID() });
    await new Promise(resolve => setTimeout(resolve, 40));
    const first = await reply(prompt, options.run, '');
    turn.taken = typeof options.inbox === 'function' ? options.inbox() : '';
    options.event('agent-text', { text: turn.taken ? await reply(turn.taken, options.run, turn.taken) : first });
  }, async interrupt() {} });
  const make = () => new Desk(store, { root: temporary('team-reports-root'), memoryDirectory: temporary('team-reports-memory'), runnerFactory });
  return { store, desk: make(), turns, make };
}
const idle = (store, desk) => store.list('run').every(run => !desk.live.has(run.id) && !['queued', 'starting', 'running'].includes(run.state));
const refused = (out, why) => { assert.ok(out.isError, 'refused'); assert.match(JSON.stringify(out), why); };
const said = (store, runId) => store.events(runId, { visible: true }).filter(event => event.kind === 'agent-text').map(event => event.text);

test('a finished handoff wakes the manager in the person\'s chat, and its reply lands there with no message from the person', async () => {
  const { store, desk, turns } = setup(prompt => /Task \w+ from Rex Agent/.test(prompt) ? 'Audit done: 3 weak spots.' : /ended: done/.test(prompt) ? 'The audit is back: 3 weak spots, the worst is the stalled rule.' : 'On it, I asked the reviewer.');
  try {
    desk.specialists.create({ name: 'Reviewer', purpose: 'Reviews code' });
    const rex = await desk.startMain({ prompt: 'Have the reviewer audit the harness.' });
    await waitFor(() => idle(store, desk), 'the first reply');
    await desk.team.delegate(rex.id, { agent: 'Reviewer', task: 'Audit the harness.', title: 'Audit' });
    await waitFor(() => said(store, rex.id).includes('The audit is back: 3 weak spots, the worst is the stalled rule.'), 'the manager to report by itself');
    assert.equal(store.events(rex.id, { visible: true }).filter(event => event.kind === 'human-message').length, 1, 'the person wrote nothing more');
    assert.match(turns.at(-1).prompt, /Audit\) ended: done[\s\S]*3 weak spots[\s\S]*should not have to ask "result\?"/);
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a manager busy with the person gets the report as its next turn of its own, not slipped into the reply in progress', async () => {
  const talk = gate();
  const { store, desk, turns } = setup(async (prompt, run, taken) => {
    if (/Task \w+ from Rex Agent/.test(prompt)) return 'Fixed the button.';
    if (/ended: done/.test(prompt)) return taken ? 'Mixed: answer plus report.' : 'Dev fixed the button.';
    if (/tell me about colours/.test(prompt)) { await talk.shut; return 'Blue and green.'; }
    return 'Asked Dev.';
  });
  try {
    desk.specialists.create({ name: 'Dev', purpose: 'Builds' });
    const rex = await desk.startMain({ prompt: 'Have Dev fix the button.' });
    await waitFor(() => idle(store, desk), 'the first reply');
    const given = await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Fix the button.', title: 'Button' });
    await desk.specialistTurn('main', { prompt: 'Meanwhile, tell me about colours.' });
    await waitFor(() => desk.team.tasks().find(task => task.id.startsWith(given.id))?.state === 'done', 'Dev to finish while the manager talks');
    assert.equal(store.list('team-report').length, 1, 'the report waits for the chat to be free');
    assert.ok(!(store.get('run', rex.id).queued || []).some(entry => /ended: done/.test(entry)), 'it is not in the queue a turn takes in');
    talk.open();
    await waitFor(() => said(store, rex.id).includes('Dev fixed the button.'), 'the report turn');
    const colours = turns.find(turn => /about colours/.test(turn.prompt));
    assert.ok(!/ended: done/.test(colours.prompt + colours.taken), 'the colours reply never saw the report');
    assert.ok(said(store, rex.id).includes('Blue and green.'));
    assert.equal(store.list('team-report').length, 0);
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a report that could not start before Rex Desk closed is given after the restart, to the manager\'s chat of now', async () => {
  const { store, desk, turns, make } = setup(prompt => /ended: done/.test(prompt) ? 'QA is done: all green.' : 'Hello.');
  let again = null;
  try {
    const qa = desk.specialists.create({ name: 'QA', purpose: 'Tests' });
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => idle(store, desk), 'the first reply');
    const at = new Date().toISOString();
    store.put('team-task', 'closed-task', { id: 'closed-task', managerId: 'main', managerRunId: rex.id, workerId: qa.id, workerName: 'QA', title: 'Run the checks', text: 'x', state: 'working', ownTurn: true, createdAt: at, startedAt: at });
    desk.closed = true;
    desk.team.finish('closed-task', 'done', 'All checks pass.');
    assert.equal(store.list('team-report').length, 1, 'kept while Rex Desk closes');
    desk.closed = false; await desk.shutdown?.();
    again = make();
    await again.team.check();
    await waitFor(() => said(store, rex.id).includes('QA is done: all green.'), 'the report after the restart');
    assert.ok(turns.some(turn => turn.run.id === rex.id && /Run the checks\) ended: done[\s\S]*All checks pass/.test(turn.prompt)));
    await waitFor(() => idle(store, again), 'settle');
  } finally { await (again || desk).shutdown?.(); store.close(); }
});

test('a handoff is a turn of its own: a message to the worker during it waits, and the result is the handoff\'s reply (L484 fix 2)', async () => {
  const work = gate();
  const { store, desk, turns } = setup(async (prompt, run, taken) => {
    if (taken) return `About your message: ${taken.slice(0, 40)}`;
    if (/Task \w+ from Rex Agent/.test(prompt)) { await work.shut; return 'Report written.'; }
    return 'Noted.';
  });
  try {
    const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds' });
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => idle(store, desk), 'the first reply');
    const given = await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Write the report.', title: 'Report' });
    await waitFor(() => turns.some(turn => turn.run.specialistId === dev.id), 'the handoff turn');
    await desk.specialistTurn(dev.id, { prompt: 'What colour is the sky?' });
    work.open();
    await waitFor(() => desk.team.tasks().find(task => task.id.startsWith(given.id))?.state === 'done', 'the handoff to end');
    assert.equal(desk.team.tasks().find(task => task.id.startsWith(given.id)).answer, 'Report written.', 'the result is the handoff\'s own reply');
    await waitFor(() => turns.some(turn => turn.run.specialistId === dev.id && /colour is the sky/.test(turn.prompt)), 'the message in a turn of its own after it');
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('an answer to a worker that is busy with the person waits for its own turn, and only that turn gives the result (L484 fix 2)', async () => {
  const talk = gate();
  let asked = false;
  const { store, desk, turns } = setup(async (prompt, run, taken) => {
    if (taken) return 'Mixed reply.';
    if (/Task \w+ from Rex Agent/.test(prompt) && !asked) { asked = true; return 'NEED: Before or after tax?'; }
    if (/answers your question/.test(prompt)) return 'Coupon applies before tax. Done.';
    if (/quick chat/.test(prompt)) { await talk.shut; return 'Sure, happy to chat.'; }
    return 'Noted.';
  });
  try {
    const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds' });
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => idle(store, desk), 'the first reply');
    const given = await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Fix the coupon.', title: 'Coupon' });
    await waitFor(() => desk.team.tasks().find(task => task.id.startsWith(given.id))?.state === 'needs-manager', 'the question');
    await waitFor(() => idle(store, desk), 'settle after the question');
    await desk.specialistTurn(dev.id, { prompt: 'A quick chat, Dev.' });
    const answered = await desk.team.answer(rex.id, { id: given.id, text: 'Before tax.' });
    assert.equal(answered.state, 'queued', 'it waits while Dev talks with the person');
    talk.open();
    await waitFor(() => desk.team.tasks().find(task => task.id.startsWith(given.id))?.state === 'done', 'the task');
    assert.equal(desk.team.tasks().find(task => task.id.startsWith(given.id)).answer, 'Coupon applies before tax. Done.');
    const chat = turns.find(turn => /quick chat/.test(turn.prompt));
    assert.ok(!/answers your question/.test(chat.taken), 'the answer never joined the chat with the person');
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('the same work given twice to the same agent is one handoff (L484 fix 5)', async () => {
  const work = gate();
  const { store, desk } = setup(async prompt => { if (/Review the branch|Task \w+ from/.test(prompt)) await work.shut; return 'Done.'; });
  try {
    const manager = desk.specialists.create({ name: 'Manager', purpose: 'Routes' }), reviewer = desk.specialists.create({ name: 'Reviewer', purpose: 'Reviews' });
    const managerRun = await desk.specialistTurn(manager.id, { prompt: 'hi', quiet: true });
    await waitFor(() => idle(store, desk), 'the manager turn');
    const first = await desk.team.delegate(managerRun.id, { agent: 'Reviewer', task: 'Review L475.', title: 'L475 review' });
    const second = await desk.team.delegate(managerRun.id, { agent: 'Reviewer', task: 'Review  L475.', title: 'L475 review' });
    assert.equal(second.id, first.id); assert.ok(second.duplicate); assert.match(second.note, /already has this task open/);
    const card = await desk.localTasks.create({ title: 'Audit the harness', project: '' });
    await desk.assignTask({ specialistId: reviewer.id, taskId: card.id, giverRunId: managerRun.id });
    const again = await desk.assignTask({ specialistId: reviewer.id, taskId: card.id, giverRunId: managerRun.id });
    assert.ok(again.duplicate);
    assert.equal(desk.team.tasks().length, 2, 'two handoffs, not four');
    assert.equal(desk.team.tasks().filter(task => task.deskTaskId === card.id).length, 1);
    work.open();
    await waitFor(() => desk.team.tasks().every(task => task.state === 'done'), 'both to end');
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('desk_job runs a long command apart from the turn, keeps its output and exit code, and wakes the chat when it ends (L484 fix 4)', async () => {
  const { store, desk, turns } = setup(prompt => /has ended/.test(prompt) ? 'Tests finished with exit code 3.' : 'Started.');
  try {
    const rex = await desk.startMain({ prompt: 'Run the long tests.' });
    await waitFor(() => idle(store, desk), 'the first reply');
    const folder = temporary('team-reports-job');
    store.put('run', rex.id, { ...store.get('run', rex.id), permissionMode: 'manual' });
    assert.throws(() => desk.waits.job(rex.id, { command: 'node -e "1"', cwd: folder }), /only for a chat in Full access/);
    store.put('run', rex.id, { ...store.get('run', rex.id), permissionMode: 'bypassPermissions' });
    assert.throws(() => desk.waits.job(rex.id, { command: 'taskkill /F /IM node.exe', cwd: folder }), /blocked/);
    const job = desk.waits.job(rex.id, { command: 'node -e "console.log(\'job says hi\'); process.exit(3)"', cwd: folder, minutes: 5 });
    assert.equal(desk.waits.open(rex.id).length, 1, 'the wait is set by itself');
    await waitFor(() => existsSync(job.exitCode), 'the job to end');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(readFileSync(job.exitCode, 'utf8').trim(), '3');
    assert.match(readFileSync(job.output, 'utf8'), /job says hi/);
    await desk.waits.check();
    await waitFor(() => said(store, rex.id).includes('Tests finished with exit code 3.'), 'the wake-up');
    assert.ok(turns.some(turn => turn.prompt.includes(job.exitCode)));
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('desk_job runs only in the caller\'s own chat, never on another chat\'s Full access (L484 review 1)', async () => {
  const { store, desk } = setup(() => 'Ok.');
  try {
    const full = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => idle(store, desk), 'the first reply');
    const asking = { id: 'ask-chat' };
    store.put('run', asking.id, { ...store.get('run', full.id), id: asking.id, permissionMode: 'manual', main: false });
    const job = createMcp(desk, { role: 'coordinator', runId: asking.id })._registeredTools.desk_job.handler;
    const folder = temporary('team-reports-own');
    refused(await job({ command: 'node -e "1"', cwd: folder, runId: full.id }, {}), /only in your own chat/);
    refused(await job({ command: 'node -e "1"', cwd: folder }, {}), /only for a chat in Full access/);
    const outside = createMcp(desk, { role: 'external' })._registeredTools.desk_job.handler;
    refused(await outside({ command: 'node -e "1"', cwd: folder, runId: full.id }, {}), /only for an agent chat/);
    assert.equal(desk.waits.open(full.id).length, 0, 'nothing ran');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('a job gets the chat\'s own environment, without the API keys (L484 review 2)', async () => {
  const { store, desk } = setup(() => 'Ok.');
  const before = process.env.ANTHROPIC_API_KEY; process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  try {
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => idle(store, desk), 'the first reply');
    store.put('run', rex.id, { ...store.get('run', rex.id), permissionMode: 'bypassPermissions' });
    const folder = temporary('team-reports-env'); writeFileSync(path.join(folder, 'key.js'), "console.log('key=' + (process.env.ANTHROPIC_API_KEY || 'none'))");
    const job = desk.waits.job(rex.id, { command: 'node key.js', cwd: folder, minutes: 5 });
    await waitFor(() => existsSync(job.exitCode), 'the job to end');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.match(readFileSync(job.output, 'utf8'), /key=none/);
  } finally { if (before === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = before; await desk.shutdown?.(); store.close(); }
});

test('a job that runs past its limit is stopped, and the chat is told (L484 review 5)', async () => {
  const { store, desk, turns } = setup(prompt => /Rex Desk stopped it/.test(prompt) ? 'The job hung, stopped.' : 'Started.');
  try {
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => idle(store, desk), 'the first reply');
    store.put('run', rex.id, { ...store.get('run', rex.id), permissionMode: 'bypassPermissions' });
    const folder = temporary('team-reports-hang'); writeFileSync(path.join(folder, 'hang.js'), 'setTimeout(() => {}, 120000)');
    const job = desk.waits.job(rex.id, { command: 'node hang.js', cwd: folder, minutes: 1 });
    const pid = store.list('wait').find(item => item.id === job.exitCode)?.jobPid;
    assert.ok(pid, 'the wait knows the job');
    await new Promise(resolve => setTimeout(resolve, 300));
    await desk.waits.check(Date.now() + 2 * 60000);

    await waitFor(() => turns.some(turn => /Rex Desk stopped it/.test(turn.prompt)), 'the stop note');
    await waitFor(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 'the job to be gone');
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('the same card given by two managers is one handoff, and both get the result (L484 review 3)', async () => {
  const work = gate();
  const { store, desk, turns } = setup(async prompt => { if (/Audit the harness/.test(prompt) && !/ended/.test(prompt)) await work.shut; return 'Done.'; });
  try {
    const app = desk.specialists.create({ name: 'App', purpose: 'Builds' }), boss = desk.specialists.create({ name: 'Boss', purpose: 'Routes' });
    const reviewer = desk.specialists.create({ name: 'Reviewer', purpose: 'Reviews' });
    const appRun = await desk.specialistTurn(app.id, { prompt: 'hi', quiet: true });
    const bossRun = await desk.specialistTurn(boss.id, { prompt: 'hi', quiet: true });
    await waitFor(() => idle(store, desk), 'the first turns');
    const card = await desk.localTasks.create({ title: 'Audit the harness', project: '' });
    await desk.assignTask({ specialistId: reviewer.id, taskId: card.id, giverRunId: appRun.id });
    await desk.assignTask({ specialistId: reviewer.id, taskId: card.id, giverRunId: bossRun.id });
    assert.equal(desk.team.tasks().length, 1, 'one handoff');
    work.open();
    await waitFor(() => turns.some(turn => turn.run.specialistId === app.id && /that you gave Reviewer/.test(turn.prompt)), 'the first giver\'s report');
    await waitFor(() => turns.some(turn => turn.run.specialistId === boss.id && /that you gave Reviewer/.test(turn.prompt)), 'the second giver\'s report');
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('the person\'s waiting message goes in before the next queued handoff (L484 review 4)', async () => {
  const work = gate();
  const { store, desk, turns } = setup(async (prompt, run, taken) => {
    if (taken) return 'Answered.';
    if (/First job/.test(prompt)) { await work.shut; return 'First done.'; }
    return 'Ok.';
  });
  try {
    const dev = desk.specialists.create({ name: 'Dev', purpose: 'Builds' });
    const rex = await desk.startMain({ prompt: 'hi' });
    await waitFor(() => idle(store, desk), 'the first reply');
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'First job, please.', title: 'First' });
    await waitFor(() => turns.some(turn => turn.run.specialistId === dev.id && /First job/.test(turn.prompt)), 'the first handoff turn');
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Second job, please.', title: 'Second' });
    await desk.specialistTurn(dev.id, { prompt: 'What colour is the sky?' });
    work.open();
    await waitFor(() => turns.some(turn => turn.run.specialistId === dev.id && /Second job/.test(turn.prompt)), 'the second handoff');
    const order = turns.filter(turn => turn.run.specialistId === dev.id).map(turn => /colour is the sky/.test(turn.prompt) ? 'person' : /Second job/.test(turn.prompt) ? 'second' : 'other');
    assert.ok(order.indexOf('person') >= 0 && order.indexOf('person') < order.indexOf('second'), `order was ${order.join(', ')}`);
    await waitFor(() => idle(store, desk), 'settle');
  } finally { await desk.shutdown?.(); store.close(); }
});

test('heavy jobs take turns on this computer: past the limit a job waits, starts by itself when one ends, and its time limit counts from then (L488)', async () => {
  const { store, desk, turns } = setup(prompt => /has ended/.test(prompt) ? 'Done.' : 'Started.');
  const before = process.env.REXDESK_JOB_SLOTS; process.env.REXDESK_JOB_SLOTS = '1';
  try {
    const rex = await desk.startMain({ prompt: 'Run two builds.' });
    await waitFor(() => idle(store, desk), 'the first reply');
    store.put('run', rex.id, { ...store.get('run', rex.id), permissionMode: 'bypassPermissions' });
    const folder = temporary('team-reports-slots'); writeFileSync(path.join(folder, 'slow.js'), "setTimeout(() => console.log('slow done'), 1500)");
    const broken = desk.waits.job(rex.id, { command: 'node slow.js', cwd: folder, minutes: 5 }, { launch: () => { throw new Error('no shell'); } });
    assert.match(readFileSync(broken.exitCode, 'utf8'), /could not start: no shell/, 'a job that cannot start says so and gives its turn back');
    const first = desk.waits.job(rex.id, { command: 'node slow.js', cwd: folder, minutes: 5 });
    const second = desk.waits.job(rex.id, { command: 'node -e "console.log(\'second ran\')"', cwd: folder, minutes: 1 });
    assert.ok(first.pid, 'the first job starts at once');
    assert.equal(second.queued, true, 'the second waits for a free turn');
    assert.equal(second.pid, null);
    assert.match(second.note, /waits its turn and starts by itself/);
    const waiting = () => store.list('wait').find(item => item.id === second.exitCode);
    await desk.waits.check(Date.now() + 2 * 60000); // past the second's 1 minute, not the first's 5
    assert.equal(waiting().state, 'open', 'a job still waiting for its turn does not time out');
    assert.ok(!existsSync(second.output), 'nor does it run while the first holds the turn');
    await waitFor(() => existsSync(first.exitCode), 'the first job to end');
    await new Promise(resolve => setTimeout(resolve, 300));
    await desk.waits.check();
    assert.ok(waiting().jobPid, 'the second job started once the turn came free');
    assert.ok(Date.parse(waiting().until) > Date.now() + 50000, 'its time limit counts from its start');
    await waitFor(() => existsSync(second.exitCode), 'the second job to end');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.match(readFileSync(second.output, 'utf8'), /second ran/);
    await desk.waits.check();
    await waitFor(() => turns.filter(turn => /has ended/.test(turn.prompt)).length >= 2, 'both wake-ups');
    await waitFor(() => idle(store, desk), 'settle');
  } finally { if (before === undefined) delete process.env.REXDESK_JOB_SLOTS; else process.env.REXDESK_JOB_SLOTS = before; await desk.shutdown?.(); store.close(); }
});
