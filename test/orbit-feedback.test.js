import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FeedbackSender, feedbackSender } from '../src/orbit-feedback.js';
import { OrbitReporter, FEEDBACK_GOAL } from '../src/orbit-report.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'orbit-feedback-'));
const shot = path.join(dir, 'send-button.png'); writeFileSync(shot, 'png');
const bug = { kind: 'bug', title: 'Send button does nothing in group chat on phone', summary: 'Send does nothing.', steps: ['Open a group chat', 'Press Send'],
  expected: 'Sent.', actual: 'Nothing.', tags: ['chat'], attachments: [shot] };
const json = (status, data) => ({ ok: status < 400, status, json: async () => data });

// A pretend account server and Orbit. Each report token is new; Orbit answers only a token the account server gave out.
function fakeWorld({ account = 200, orbit = 200, mine = [] } = {}) {
  const calls = [], given = new Set(); let count = 0;
  const fetcher = async (url, init) => {
    const where = new URL(url), auth = init.headers.authorization || '';
    calls.push({ host: where.host, path: where.pathname, method: init.method, auth, body: init.body ? JSON.parse(init.body) : null });
    if (where.host === 'account.test') {
      if (account !== 200) return json(account, { error: { code: account === 403 ? 'off' : 'x', message: 'no' } });
      const token = `eyJhbGciOiJFZERTQSJ9.report-${++count}.sig`; given.add(token);
      return json(200, { token, expiresAt: new Date(Date.now() + 300000).toISOString() });
    }
    if (!given.has(auth.replace('Bearer ', ''))) return json(401, { error: 'bad token' });
    if (orbit !== 200) return json(orbit, { error: 'no' });
    if (where.pathname === '/api/feedback/mine') return json(200, { tasks: mine });
    if (where.pathname === '/api/feedback/upload') return json(200, { markdown: '![send-button.png](https://orbit.test/f/1)' });
    if (where.pathname === '/api/feedback/report') return json(200, { id: 'task-1' });
    return json(404, {});
  };
  const sender = new FeedbackSender({ accountToken: () => 'desk-session', base: 'https://orbit.test', accountBase: 'https://account.test', fetcher });
  return { calls, sender, reporter: new OrbitReporter({ account: () => null, feedback: () => sender }) };
}

test('with no Orbit sign-in, the report goes out as the Rex Desk account, each call with its own fresh token', async () => {
  const { reporter, calls } = fakeWorld();
  const result = await reporter.report(bug);
  assert.equal(result.filed, true);
  assert.equal(result.taskId, 'task-1');
  assert.equal(result.screenshots, undefined, 'the screenshot was uploaded');
  const orbit = calls.filter(call => call.host === 'orbit.test');
  assert.deepEqual(orbit.map(call => call.path), ['/api/feedback/mine', '/api/feedback/upload', '/api/feedback/report']);
  assert.equal(new Set(orbit.map(call => call.auth)).size, 3, 'a fresh token for every call');
  assert.ok(calls.filter(call => call.host === 'account.test').every(call => call.auth === 'Bearer desk-session' && call.path === '/v1/orbit/assertion'));
  const made = orbit.at(-1).body;
  assert.equal(made.title, 'Bug: Send button does nothing in group chat on phone');
  assert.deepEqual(made.tags, ['bug', 'chat']);
  assert.match(made.description, /orbit\.test\/f\/1/);
  assert.ok(!JSON.stringify(result).includes('eyJ'), 'no token in what the agent sees');
});

test('the "same problem?" check looks only at the person\'s own reports', async () => {
  const { reporter, calls } = fakeWorld({ mine: [{ id: 'old-1', title: 'Bug: Send button does nothing in group chat' }] });
  const result = await reporter.report(bug);
  assert.equal(result.filed, false);
  assert.deepEqual(result.similar, [{ id: 'old-1', title: 'Bug: Send button does nothing in group chat' }]);
  assert.ok(!calls.some(call => call.path === '/api/feedback/report'));
  const again = await reporter.report({ ...bug, commentOn: 'old-1' });
  assert.equal(again.commented, true);
  assert.equal(calls.at(-1).body.commentOn, 'old-1');
});

test('a person\'s own Orbit connection wins over the account path', async () => {
  const { sender } = fakeWorld();
  let used = false;
  const reporter = new OrbitReporter({ account: () => ({ token: 'dgm_pat_x', base: 'https://orbit.test' }), feedback: () => { used = true; return sender; },
    connect: async () => ({ listTools: async () => ({ tools: [] }), callTool: async () => ({ content: [{ type: 'text', text: `id: ${FEEDBACK_GOAL}` }] }), close: async () => {} }) });
  await reporter.report({ ...bug, attachments: [], confirmedNew: true });
  assert.equal(used, false);
});

test('signed out of Rex Desk, the flag off, Orbit refusing or its intake not open yet: the agent gets the guide steps, nothing is filed', async () => {
  for (const world of [{ account: 401 }, { account: 403 }, { orbit: 401 }, { orbit: 403 }, { orbit: 404 }]) {
    const { reporter, calls } = fakeWorld(world);
    const result = await reporter.report(bug);
    assert.equal(result.filed, false, JSON.stringify(world));
    assert.equal(result.needsOrbit, true);
    assert.ok(!calls.some(call => call.path === '/api/feedback/report'));
  }
});

test('over the daily limit, the agent is told to send it tomorrow', async () => {
  const { reporter } = fakeWorld({ account: 429 });
  await assert.rejects(reporter.report(bug), /tomorrow/);
});

test('no sender (self-built copy, flag missing, signed out): the old guide, untouched', async () => {
  const result = await new OrbitReporter({ account: () => null, feedback: () => null }).report(bug);
  assert.equal(result.needsOrbit, true);
  assert.equal(result.steps.length, 3);
});

test('only an official build with the flag exactly on and a Rex Desk sign-in gets a sender', () => {
  const on = { official: true, flags: { orbit_feedback: true }, accountToken: () => 'desk-session' };
  assert.ok(feedbackSender(on) instanceof FeedbackSender);
  assert.equal(feedbackSender({ ...on, official: false }), null, 'self-built copy');
  assert.equal(feedbackSender({ ...on, flags: {} }), null, 'flag missing counts as off');
  assert.equal(feedbackSender({ ...on, flags: { orbit_feedback: false } }), null, 'flag off');
  assert.equal(feedbackSender({ ...on, accountToken: () => '' }), null, 'signed out');
});
