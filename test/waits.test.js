import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { waitFromReply } from '../src/waits.js';
import { temporary } from './helpers.js';

// L432: an agent that ends its turn on "CI is still running, I'll report back" is woken by Rex Desk when the run ends.
const waitFor = async (check, what = 'it') => { for (let attempt = 0; attempt < 400; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`timed out waiting for ${what}`); };
const RUN = '47505979805';

function setup(turn) {
  const store = new Store(temporary('waits')), prompts = [];
  // The fake GitHub: the run stays in progress until the test finishes it.
  const ci = { status: 'in_progress', conclusion: '' };
  let desk = null;
  desk = new Desk(store, { root: temporary('waits-root'), memoryDirectory: temporary('waits-memory'), waitCheck: async ({ id }) => ({ ...ci, workflowName: 'CI', displayTitle: `run ${id}`, url: `https://github.com/octo/app/actions/runs/${id}` }),
    runnerFactory: options => ({ async start(prompt) {
      prompts.push(prompt);
      options.event('session', { sessionId: crypto.randomUUID() });
      const tools = createMcp(desk, { role: 'coordinator', runId: options.run.id })._registeredTools;
      const text = await turn(prompts.length, prompt, (name, input) => tools[name].handler(input, {}), options.run.id);
      options.event('agent-text', { text });
      options.event('agent-result', { result: text });
    }, async interrupt() {}, close() {} }) });
  desk.agents.alternative = async () => null;
  return { store, desk, ci, prompts };
}
const idle = (made, runId) => !made.desk.live.has(runId) && made.store.get('run', runId)?.state === 'finished';
const close = async ({ desk, store }) => { await new Promise(resolve => setTimeout(resolve, 50)); await desk.shutdown(); store.close(); };

test('an agent pushes, names the CI run with desk_wait, ends its turn, and is woken with the result when the fake run completes', async () => {
  const made = setup(async (count, prompt, call) => {
    if (count === 1) { await call('desk_wait', { kind: 'ci', id: RUN, note: 'report the CI result', minutes: 60 }); return 'Pushed to dev. CI is still running, I will report back.'; }
    return /finished: success/.test(prompt) ? 'CI passed on dev.' : 'Not sure.';
  });
  try {
    const run = await made.desk.startMain({ prompt: 'Push and tell me when CI passes.' });
    await waitFor(() => idle(made, run.id), 'the first turn');
    assert.equal(made.desk.waits.open(run.id).length, 1, 'the run is watched');
    await made.desk.waits.check();
    assert.equal(made.prompts.length, 1, 'no turn while CI still runs');
    Object.assign(made.ci, { status: 'completed', conclusion: 'success' });
    await made.desk.waits.check();
    await waitFor(() => made.prompts.length === 2 && idle(made, run.id), 'the agent to wake by itself');
    assert.match(made.prompts[1], new RegExp(`GitHub run ${RUN} \\(CI: run ${RUN}\\) finished: success`));
    assert.ok(made.store.events(run.id, { visible: true }).some(event => event.kind === 'agent-text' && event.text === 'CI passed on dev.'), 'its next reply has the result');
    assert.equal(made.desk.waits.open(run.id).length, 0, 'the wait is over');
  } finally { await close(made); }
});

test('a reply that only says the run is still going gets a wait too, and the time limit wakes the agent', async () => {
  const made = setup(async count => (count === 1 ? `Pushed. CI run ${RUN} is still running, I'll report back once it finishes.` : 'Checked it myself.'));
  try {
    const run = await made.desk.startMain({ prompt: 'Push it.' });
    await waitFor(() => idle(made, run.id) && made.desk.waits.open(run.id).length === 1, 'the wait read from the reply');
    assert.equal(made.desk.waits.open(run.id)[0].by, 'reply');
    await made.desk.waits.check(Date.now() + 61 * 60000);
    await waitFor(() => made.prompts.length === 2, 'the time limit to wake it');
    assert.match(made.prompts[1], /60-minute wait on CI run 47505979805 .* ran out/);
    assert.equal(made.store.list('wait')[0].state, 'timeout');
  } finally { await close(made); }
});

test('the report written after the wake-up links the finished run and says it will report back, and is not read as a new wait', async () => {
  const link = `https://github.com/octo/app/actions/runs/${RUN}`;
  const made = setup(async count => (count === 1 ? `Pushed. CI run ${RUN} is still running, I'll report back once it finishes.` : `Run ${link} finished: success. I will report back once it is live.`));
  try {
    const run = await made.desk.startMain({ prompt: 'Push it.' });
    await waitFor(() => idle(made, run.id) && made.desk.waits.open(run.id).length === 1, 'the wait read from the reply');
    Object.assign(made.ci, { status: 'completed', conclusion: 'success' });
    await made.desk.waits.check();
    await waitFor(() => made.prompts.length === 2 && idle(made, run.id), 'the wake-up');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(made.desk.waits.open(run.id).length, 0, 'no new wait on the finished run');
    await made.desk.waits.check();
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(made.prompts.length, 2, 'not woken again');
  } finally { await close(made); }
});

test('Stop cancels the wait, so a stopped chat is not woken later', async () => {
  const made = setup(async () => `CI run ${RUN} is still running, I'll report back.`);
  try {
    const run = await made.desk.startMain({ prompt: 'Push it.' });
    await waitFor(() => idle(made, run.id) && made.desk.waits.open(run.id).length === 1, 'the wait');
    await made.desk.stop(run.id);
    Object.assign(made.ci, { status: 'completed', conclusion: 'success' });
    await made.desk.waits.check();
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(made.prompts.length, 1, 'no new turn');
    assert.equal(made.store.list('wait')[0].state, 'canceled');
  } finally { await close(made); }
});

test('the task card says what the agent waits on, and loses it when the wait ends', async () => {
  const made = setup(async () => 'ok');
  try {
    const run = await made.desk.startMain({ prompt: 'hi' });
    await waitFor(() => idle(made, run.id), 'the first turn');
    const task = await made.desk.localTasks.create({ title: 'Ship it', status: 'in_progress' });
    made.desk.stepTask = () => task.id;
    made.desk.waits.add(run.id, { kind: 'ci', id: RUN });
    assert.deepEqual({ ...made.store.get('task', task.id).waitingOn, until: 'x' }, { label: `CI run ${RUN}`, until: 'x', kind: 'ci' });
    Object.assign(made.ci, { status: 'completed', conclusion: 'failure' });
    await made.desk.waits.check();
    assert.equal(made.store.get('task', task.id).waitingOn, undefined);
  } finally { await close(made); }
});

test('only a reply that says it is still going and names a run is read as a wait', () => {
  assert.deepEqual(waitFromReply('CI is still running: https://github.com/octo/app/actions/runs/47505979805'), { kind: 'ci', id: '47505979805', repo: 'octo/app' });
  assert.equal(waitFromReply('CI run 47505979805 passed.'), null);
  assert.equal(waitFromReply('Still running the tests, will report back.'), null);
});
