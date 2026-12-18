import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { createMcp } from '../src/mcp.js';
import { AGENT_TIMERS_MAX } from '../src/schedules.js';
import { temporary } from './helpers.js';

const waitFor = async (check, what = 'it') => { for (let attempt = 0; attempt < 400; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`timed out waiting for ${what}`); };

function setup(turn, name = 'always-on') {
  const store = new Store(temporary(name)), prompts = [];
  const ci = { status: 'in_progress', conclusion: '' };
  let desk = null;
  desk = new Desk(store, { root: temporary(`${name}-root`), memoryDirectory: temporary(`${name}-memory`), waitCheck: async ({ id }) => ({ ...ci, workflowName: 'CI', displayTitle: `run ${id}`, url: `https://github.com/octo/app/actions/runs/${id}` }),
    runnerFactory: options => ({ async start(prompt) {
      prompts.push(prompt);
      options.event('session', { sessionId: crypto.randomUUID() });
      const tools = createMcp(desk, { role: 'coordinator', runId: options.run.id })._registeredTools;
      const text = await turn(prompts.length, prompt, (tool, input) => tools[tool].handler(input, {}), options.run.id);
      options.event('agent-text', { text });
      options.event('agent-result', { result: text });
    }, async interrupt() {}, close() {} }) });
  desk.agents.alternative = async () => null;
  return { store, desk, ci, prompts };
}
const idle = (made, runId) => !made.desk.live.has(runId) && ['finished', 'failed'].includes(made.store.get('run', runId)?.state);
const close = async ({ desk, store }) => { await new Promise(resolve => setTimeout(resolve, 50)); await desk.shutdown(); store.close(); };
const said = result => JSON.stringify(result);
const settle = () => new Promise(resolve => setTimeout(resolve, 150));

test('events that arrive while the agent is mid-turn all reach it in one next turn, a repeat of the same event is dropped, and nothing is lost', async () => {
  let release = null;
  const made = setup(async count => { if (count === 1) await new Promise(resolve => { release = resolve; }); return `turn ${count}`; });
  try {
    const run = await made.desk.startMain({ prompt: 'Work on the shop.' });
    await waitFor(() => release, 'the first turn to start');
    assert.equal(made.desk.wake(run.id, 'CI run 1 finished: success', { source: 'wait', id: 'w1' }), 'queued');
    assert.equal(made.desk.wake(run.id, 'The person answered: yes', { source: 'answer', id: 'a1' }), 'queued');
    assert.equal(made.desk.wake(run.id, 'CI run 1 finished: success', { source: 'wait', id: 'w1' }), 'duplicate');
    release();
    await waitFor(() => made.prompts.length === 2 && idle(made, run.id), 'the next turn');
    assert.match(made.prompts[1], /CI run 1 finished: success\nThe person answered: yes/, 'both events, in order, in one turn');
    assert.equal(made.prompts[1].match(/CI run 1/g).length, 1, 'the repeat was not delivered');
    assert.deepEqual(made.store.get('run', run.id).queued || [], []);
  } finally { await close(made); }
});

test('a wake whose start fails stays queued, and one that comes while Rex Desk is closed is handed over on the next start', async () => {
  const made = setup(async count => `turn ${count}`, 'always-on-off');
  try {
    const run = await made.desk.startMain({ prompt: 'Hello.' });
    await waitFor(() => idle(made, run.id), 'the first turn');
    made.desk.closed = true;
    assert.equal(made.desk.wake(run.id, 'Follow-up: check the deploy', { source: 'timer', id: 't1' }), 'queued');
    await settle();
    assert.equal(made.prompts.length, 1, 'nothing runs while closed');
    made.desk.closed = false;
    await made.desk.resumeInterrupted();
    await waitFor(() => made.prompts.length === 2 && idle(made, run.id), 'the wake after the restart');
    assert.match(made.prompts[1], /Follow-up: check the deploy/);

    const resume = made.desk.resume.bind(made.desk);
    made.desk.resume = async () => { throw new Error('Stop the active run before resuming.'); };
    made.desk.wake(run.id, 'Team result: tests pass', { source: 'team', id: 'r1' });
    await settle();
    assert.deepEqual(made.store.get('run', run.id).queued, ['Team result: tests pass'], 'a refused start puts the event back');
    made.desk.resume = resume;
    made.desk.resumeQueued(run.id, made.store.get('run', run.id));
    await waitFor(() => made.prompts.length === 3 && idle(made, run.id), 'the retry');
    assert.match(made.prompts[2], /Team result: tests pass/);
  } finally { await close(made); }
});

test('a turn that dies while handling a wake is tried once more with the same event, and not again after a second failure', async () => {
  const made = setup(async (count, prompt) => { if (/Check the build/.test(prompt) && count < 4) throw new Error('the AI process crashed'); return `turn ${count}`; }, 'always-on-crash');
  try {
    const run = await made.desk.startMain({ prompt: 'Hello.' });
    await waitFor(() => idle(made, run.id), 'the first turn');
    made.desk.wake(run.id, 'Check the build', { source: 'timer', id: 'b1' });
    await waitFor(() => made.prompts.length === 3 && idle(made, run.id), 'one retry');
    await settle();
    assert.equal(made.prompts.length, 3, 'no endless retries');
    assert.match(made.prompts[2], /Check the build/, 'the retry carries the same event');
    assert.equal(made.store.get('run', run.id).state, 'failed');
  } finally { await close(made); }
});

test('an agent sets a follow-up in minutes, it fires as a turn when due, and the loop guard caps how many and how soon', async () => {
  const made = setup(async (count, prompt, call) => {
    if (count === 1) {
      await call('desk_run', { use: 'desk_schedule', input: { action: 'create', text: 'Check whether the deploy finished', inMinutes: 30 } });
      assert.match(said(await call('desk_run', { use: 'desk_schedule', input: { action: 'create', text: 'too soon', time: new Date(Date.now() + 60000).toTimeString().slice(0, 5) } })), /at least 5 minutes/);
      for (let index = 1; index < AGENT_TIMERS_MAX; index++) await call('desk_run', { use: 'desk_schedule', input: { action: 'create', text: `follow-up ${index}`, inMinutes: 60 + index } });
      assert.match(said(await call('desk_run', { use: 'desk_schedule', input: { action: 'create', text: 'one too many', inMinutes: 90 } })), /already have 10 scheduled messages/);
    }
    return `turn ${count}`;
  }, 'always-on-timer');
  try {
    const run = await made.desk.startMain({ prompt: 'Deploy and check back.' });
    await waitFor(() => idle(made, run.id), 'the first turn');
    const mine = made.desk.schedules.list('main');
    assert.equal(mine.length, AGENT_TIMERS_MAX);
    assert.ok(mine.every(item => item.by === 'agent'));
    await made.desk.schedules.tick(new Date(Date.now() + 10 * 60000));
    assert.equal(made.prompts.length, 1, 'not due yet');
    await made.desk.schedules.tick(new Date(Date.now() + 31 * 60000));
    await waitFor(() => made.prompts.length === 2, 'the follow-up turn');
    assert.match(made.prompts[1], /Scheduled message you set for yourself[\s\S]*Check whether the deploy finished/);
  } finally { await close(made); }
});

test('a question nobody answers pauses only that step: other events still run turns, and the answer later resumes the agent with it', async () => {
  let asked = null;
  const made = setup(async (count, prompt, call) => {
    if (count === 1) { asked = await call('desk_ask', { message: 'Deploy to production?', kind: 'approval' }); return 'Asked about the deploy; doing other work meanwhile.'; }
    return `turn ${count}`;
  }, 'always-on-ask');
  try {
    const run = await made.desk.startMain({ prompt: 'Get the release out.' });
    await waitFor(() => idle(made, run.id), 'the first turn to end without waiting');
    const pending = made.store.list('interaction').find(item => item.state === 'pending');
    assert.ok(pending && asked, 'the approval waits in Needs you');
    const view = made.desk.alwaysOn('main');
    assert.equal(view.approvals.length, 1, 'the view lists the waiting approval');
    made.desk.wake(run.id, 'CI run 9 finished: success', { source: 'wait', id: 'w9' });
    await waitFor(() => made.prompts.length === 2 && idle(made, run.id), 'another event runs while the approval waits');
    assert.equal(made.store.get('interaction', pending.id).state, 'pending');
    made.desk.answer(pending.id, { action: 'accept', content: {} });
    await waitFor(() => made.prompts.length === 3 && idle(made, run.id), 'the answer resumes the agent');
    assert.match(made.prompts[2], /Deploy to production\?[\s\S]*Carry on with the step that was waiting/);
    assert.equal(made.desk.alwaysOn('main').approvals.length, 0);
  } finally { await close(made); }
});
