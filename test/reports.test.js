import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { resultLine } from '../src/reports.js';
import { temporary } from './helpers.js';

const waitFor = async (check, what = 'it') => { for (let attempt = 0; attempt < 400; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`timed out waiting for ${what}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const idle = (store, desk) => store.list('run').every(run => !desk.live.has(run.id));

async function setup({ quietMs = 120 } = {}) {
  const store = new Store(temporary('reports')), gates = {};
  const desk = new Desk(store, { root: temporary('reports-root'), memoryDirectory: temporary('reports-memory'), runnerFactory: options => ({ async start(prompt) {
    options.event('session', { sessionId: crypto.randomUUID() });
    const gate = /Task \w+ from/.test(prompt) && Object.entries(gates).find(([word]) => prompt.includes(word))?.[1];
    if (!gate) { options.event('agent-text', { text: 'Noted.' }); return; }
    const said = await gate.promise;
    if (said instanceof Error) throw said;
    options.event('agent-text', { text: said });
  }, async interrupt() {} }) });
  const gate = word => { let open; const promise = new Promise(resolve => { open = resolve; }); gates[word] = { promise, open }; return open; };
  const shown = [], pushed = [], told = [];
  Object.assign(desk.notifier, { show: (title, body) => shown.push({ title, body }), enabled: () => true, focused: () => false, minGapMs: 0 });
  desk.notifier.webPush = { send: async input => { pushed.push(input); return { sent: 1 }; } };
  desk.notifier.telegram = async (agentId, name, text) => { told.push({ agentId, name, text }); };
  desk.reports.quietMs = quietMs; desk.reports.maxMs = quietMs * 10;
  desk.reports.start(); desk.notifier.start();
  const agents = Object.fromEntries(['Dev', 'QA'].map(name => [name, desk.specialists.create({ name, purpose: `${name} work` })]));
  const rex = await desk.startMain({ prompt: 'hi' });
  await waitFor(() => store.get('run', rex.id).state === 'finished', 'the first turn');
  shown.length = 0; pushed.length = 0;
  const lines = () => store.events(rex.id, { visible: true, limit: 200 }).filter(event => event.kind === 'task-report').map(event => event.text);
  const work = () => desk.snapshot().work;
  const close = async () => { for (const entry of Object.values(gates)) entry.open('Stopped.'); await waitFor(() => idle(store, desk), 'idle').catch(() => {}); await desk.shutdown?.(); store.close(); };
  return { store, desk, gate, shown, pushed, told, lines, work, rex, agents, close };
}

test('a result line is the first line that says something, without markdown', () => {
  assert.equal(resultLine('\n## **Built** the [login page](http://x)\nmore'), 'Built the login page');
  assert.equal(resultLine(''), '');
});

test('two handoffs show in Work as queued, working and done, each on the board, with one note per task and one All done', async () => {
  const { store, desk, gate, shown, lines, work, rex, close } = await setup();
  try {
    const first = gate('coupon'), second = gate('readme'), third = gate('footer');
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Fix the coupon.', title: 'Coupon' });
    await desk.team.delegate(rex.id, { agent: 'QA', task: 'Check the readme.', title: 'Readme' });
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Fix the footer.', title: 'Footer' });
    await waitFor(() => work().filter(item => item.state === 'working').length === 2, 'both agents working');
    assert.deepEqual(work().map(item => [item.title, item.agentName, item.state, item.position]), [['Coupon', 'Dev', 'working', 0], ['Readme', 'QA', 'working', 0], ['Footer', 'Dev', 'queued', 1]]);
    const board = () => store.list('task').filter(task => task.handoff).sort((a, b) => a.title.localeCompare(b.title)).map(task => [task.title, task.status]);
    assert.deepEqual(board(), [['Coupon', 'in_progress'], ['Footer', 'todo'], ['Readme', 'in_progress']], 'each handoff has a light board task');
    const coupon = work()[0];
    assert.ok(coupon.since && coupon.taskId && coupon.step?.total > 0, 'it stands on the timeline');
    assert.ok(desk.progress().some(entry => entry.taskId === coupon.taskId && entry.playbook.steps.length), 'the island draws its track');
    const queued = store.get('task', work()[2].taskId);
    assert.ok(!desk.localTasks.takeable(queued), 'no agent picks a handoff entry out of its line by itself');
    await waitFor(() => lines().length === 0, 'no note while work goes on');
    assert.equal(shown.length, 0, 'nothing is told per step');

    first('Coupon applies before tax now.\nTests: 4 passed.');
    await waitFor(() => shown.length === 1, 'the first note');
    assert.equal(shown[0].title, 'Done · Dev'); assert.match(shown[0].body, /^Coupon: Coupon applies before tax now\. \(2 still running\)$/);
    assert.match(lines()[0], /^Done: Coupon \(Dev\)\. Coupon applies before tax now\. 2 still running\.$/);
    assert.equal(work().find(item => item.title === 'Coupon').state, 'done');
    await waitFor(() => work().find(item => item.title === 'Footer').state === 'working', 'the queued one starts');
    second('The readme is right.');
    await waitFor(() => shown.length === 2, 'the second note');
    await sleep(400);
    third('The footer fits.');
    await waitFor(() => shown.length === 4, 'the last note and All done');
    await sleep(500);
    assert.deepEqual(shown.map(item => item.title), ['Done · Dev', 'Done · QA', 'Done · Dev', "All done · Rex Agent's team"], 'one each, then All done, and no "replied" notices on top');
    assert.equal(shown[3].body, 'Coupon, Readme, Footer');
    assert.equal(lines().at(-1), 'All done: Coupon, Readme, Footer');
    assert.deepEqual(board().map(([, status]) => status), ['done', 'done', 'done']);
    assert.ok(store.list('task').filter(task => task.handoff).every(task => task.statusName === 'Done'), 'the lane cards say so too');
    const notices = store.list('notice').filter(item => item.kind === 'work');
    assert.ok(notices.some(item => item.target.type === 'task' && item.target.id === coupon.taskId), 'a note opens its task');
    desk.reports.stop(); desk.reports.started = false; desk.reports.start();
    store.put('team-task', desk.team.tasks()[0].id, desk.team.tasks()[0]);
    await sleep(400);
    assert.equal(shown.length, 4);
  } finally { await close(); }
});

test('a burst becomes one note, and a failure shows as failed with its reason', async () => {
  const { desk, gate, shown, lines, work, rex, close } = await setup({ quietMs: 1500 });
  try {
    const first = gate('coupon'), second = gate('readme');
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Fix the coupon.', title: 'Coupon' });
    await desk.team.delegate(rex.id, { agent: 'QA', task: 'Check the readme.', title: 'Readme' });
    await waitFor(() => work().filter(item => item.state === 'working').length === 2, 'both working');
    first('Fixed.'); second(new Error('the test server is down'));
    await waitFor(() => shown.length === 2, 'the grouped note and the end of the batch');
    assert.equal(shown[0].title, '2 updates from your agents');
    assert.match(shown[0].body, /Done: Coupon \(Dev\)/); assert.match(shown[0].body, /Failed: Readme \(QA\)/);
    assert.equal(shown[1].title, "All finished: 1 done, 1 failed · Rex Agent's team");
    const failed = work().find(item => item.title === 'Readme');
    assert.equal(failed.state, 'failed'); assert.match(failed.line, /the test server is down/);
    assert.deepEqual(lines(), ['All finished: 1 done, 1 failed: Coupon, Readme'], 'the manager chat has one line for the burst');
    assert.equal(desk.localTasks.get(failed.taskId).status, 'blocked');
  } finally { await close(); }
});

test('each channel has its own switch, desktop on by default; quiet hours keep every channel silent', async () => {
  const { desk, shown, pushed, told, close } = await setup();
  try {
    const send = () => desk.notifier.report({ title: 'Done · Dev', body: 'Coupon: fixed', agentId: 'main', agentName: 'Rex Agent', target: { type: 'tasks', id: '' }, source: 'x' });
    assert.deepEqual(desk.notifier.prefs().report, { desktop: true, phone: false, telegram: false });
    send(); await sleep(20);
    assert.deepEqual([shown.length, pushed.length, told.length], [1, 0, 0]);
    desk.notifier.setPrefs({ report: { phone: true, telegram: true } });
    desk.notifier.setPrefs({ report: { desktop: false } });
    assert.deepEqual(desk.notifier.prefs().report, { desktop: false, phone: true, telegram: true }, 'changing one keeps the others');
    send(); await sleep(20);
    assert.deepEqual([shown.length, pushed.length, told.length], [1, 1, 1]);
    assert.match(told[0].text, /^Done · Dev\nCoupon: fixed$/);
    desk.notifier.setPrefs({ report: { desktop: true }, dndMinutes: 30 });
    send(); await sleep(20);
    assert.deepEqual([shown.length, pushed.length, told.length], [1, 1, 1], 'Do not disturb');
    desk.notifier.setPrefs({ dndMinutes: 0 });
    desk.notifier.focused = () => true; desk.notifier.viewing = () => 'main:';
    send(); await sleep(20);
    assert.equal(shown.length, 1, 'no desktop pop-up while Rex Desk is in front');
  } finally { await close(); }
});

test('a usage-limit stop shows its reset time and is told once, and a question to the person is waiting, not done', async () => {
  const { store, desk, gate, shown, work, rex, close } = await setup();
  try {
    const first = gate('coupon');
    await desk.team.delegate(rex.id, { agent: 'Dev', task: 'Fix the coupon.', title: 'Coupon' });
    await waitFor(() => work()[0]?.state === 'working' && work()[0].runId, 'working');
    const runId = work()[0].runId, until = new Date(Date.now() + 3600000).toISOString();
    desk.patchRun(runId, { resumeAt: until, limitTries: 1 });
    assert.equal(work()[0].state, 'limit'); assert.equal(work()[0].until, until);
    await waitFor(() => shown.length === 1, 'the limit note');
    assert.equal(shown[0].title, 'Stopped on a usage limit · Dev'); assert.match(shown[0].body, /Coupon: It carries on by itself at \d{1,2}:\d\d\s[AP]M\./);
    desk.patchRun(runId, { resumeAt: '' }); desk.patchRun(runId, { resumeAt: until, limitTries: 2 });
    await sleep(350);
    assert.equal(shown.length, 1, 'a retry that hits the limit again is not told again');
    desk.patchRun(runId, { resumeAt: '', limitTries: undefined });

    store.put('interaction', 'ask-1', { id: 'ask-1', runId, kind: 'question', parked: true, state: 'pending', title: 'Before or after tax?', createdAt: new Date().toISOString(), request: {} });
    await waitFor(() => shown.length === 2, 'the question note');
    assert.equal(shown[1].title, 'Needs your answer · Dev'); assert.equal(shown[1].body, 'Coupon: Before or after tax?', 'it names the task');
    assert.equal(work()[0].state, 'waiting');
    first('I asked you which one.');
    await waitFor(() => desk.team.tasks()[0].state === 'done', 'the turn to end');
    await sleep(400);
    assert.equal(work()[0].state, 'waiting'); assert.equal(shown.length, 2, 'no Done while it waits on the person');
    store.put('interaction', 'ask-1', { ...store.get('interaction', 'ask-1'), state: 'answered' });
    assert.equal(work()[0].state, 'done');
  } finally { await close(); }
});

test('a board task an agent finishes is kept as a read notice with no pop-up or push; one the person closes is not kept', async () => {
  const { store, desk, shown, work, agents, close } = await setup();
  try {
    const mine = await desk.localTasks.create({ title: 'Ship the page', assignee: agents.Dev.id, status: 'in_progress' });
    const other = await desk.localTasks.create({ title: 'My own errand', assignee: agents.Dev.id, status: 'in_progress' });
    desk.localTasks.update(other.id, { status: 'done' });
    await sleep(350);
    assert.equal(shown.length, 0, 'the person did it');
    const run = { id: 'run-dev', specialistId: agents.Dev.id, role: 'specialist', state: 'running', title: 'Dev', createdAt: new Date().toISOString() };
    store.put('run', run.id, run); desk.live.set(run.id, {});
    desk.localTasks.update(mine.id, { status: 'done', comment: 'Shipped to the preview.' }, { by: 'Dev' });
    const kept = () => store.list('notice').filter(notice => notice.kind === 'work');
    await waitFor(() => kept().length === 1, 'the note');
    assert.deepEqual(kept().map(notice => [notice.title, notice.body, notice.read]), [['Done · Dev', 'Ship the page: Shipped to the preview.', true]]);
    desk.live.delete(run.id); store.put('run', run.id, { ...run, state: 'finished' });
    await sleep(100);
    assert.equal(shown.length, 0, 'no pop-up, and no "replied" notice for the same finish');
    assert.deepEqual(work().filter(item => item.taskId === mine.id).map(item => [item.state, item.line]), [['done', 'Shipped to the preview.']]);
  } finally { await close(); }
});

test('a manager closing many tasks of a busy agent gets no card, push or unread notice back', async () => {
  const { store, desk, shown, pushed, lines, agents, close } = await setup();
  try {
    const run = { id: 'run-dev', specialistId: agents.Dev.id, role: 'specialist', state: 'running', title: 'Dev', createdAt: new Date().toISOString() };
    store.put('run', run.id, run); desk.live.set(run.id, {});
    for (const title of ['One', 'Two', 'Three']) {
      const task = await desk.localTasks.create({ title, assignee: agents.Dev.id, status: 'in_review' });
      store.put('task', task.id, { ...store.get('task', task.id), giver: 'main' });
      desk.localTasks.update(task.id, { status: 'done', comment: `Shipped ${title}.` }, { by: 'Rex Agent' });
    }
    await sleep(500);
    assert.deepEqual(lines(), []);
    assert.deepEqual(shown, []); assert.equal(pushed.length, 0);
    assert.deepEqual(store.list('notice').filter(notice => notice.kind !== 'reply' && !notice.read), []);
    desk.live.delete(run.id);
  } finally { await close(); }
});

test('an agent closing many tasks its manager gave posts one summary line, no push and no badge', async () => {
  const { store, desk, shown, pushed, lines, agents, close } = await setup({ quietMs: 400 });
  try {
    const run = { id: 'run-dev', specialistId: agents.Dev.id, role: 'specialist', state: 'running', title: 'Dev', createdAt: new Date().toISOString() };
    store.put('run', run.id, run); desk.live.set(run.id, {});
    for (const title of ['One', 'Two', 'Three']) {
      const task = await desk.localTasks.create({ title, assignee: agents.Dev.id, status: 'in_review' });
      store.put('task', task.id, { ...store.get('task', task.id), giver: 'main' });
      desk.localTasks.update(task.id, { status: 'done', comment: `Shipped ${title}.` }, { by: 'Dev' });
    }
    await waitFor(() => lines().length, 'the summary');
    await sleep(300);
    assert.deepEqual(lines(), ['3 done: One (Dev), Two (Dev), Three (Dev)']);
    assert.deepEqual(shown, []); assert.equal(pushed.length, 0);
    assert.deepEqual(store.list('notice').filter(notice => notice.kind !== 'reply' && !notice.read), []);
    desk.live.delete(run.id);
  } finally { await close(); }
});
