import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OrbitReporter, FEEDBACK_GOAL, CONNECT_STEPS, reportBody, holdsSecret } from '../src/orbit-report.js';
import { REPORT_RULE } from '../src/specialists.js';
import { LIGHT_TOOLS, lightSystem } from '../src/local-runner.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'orbit-report-'));
const shot = path.join(dir, 'send-button-phone.png'); writeFileSync(shot, 'png');
const text = value => ({ content: [{ type: 'text', text: value }] });

// A fake Orbit MCP server that answers the way the live one does (text replies) and records every call.
function fakeOrbit({ joined = true, found = '', tools = [] } = {}) {
  const calls = [];
  const client = {
    async listTools() { return { tools: ['orbit_whoami', 'search_knowledge', 'create_task', 'create_comment', 'update_task', ...tools].map(name => ({ name })) }; },
    async callTool({ name, arguments: args }) {
      calls.push({ name, args });
      if (name === 'orbit_whoami') return text(`writable goals:\n- QA-MM  id: 8910972a-f293-4168-93ea-861042e485e2${joined ? `\n- RexDesk QA/VOC  id: ${FEEDBACK_GOAL}` : ''}`);
      if (name === 'search_knowledge') return text(found ? `1 result(s)\n\n1. [task] ${found}  (seed, score 0.02)\n   id: 11111111-2222-3333-4444-555555555555\n   path: x` : '0 result(s)');
      if (name === 'create_task') return text('Created task 9f0e1d2c-aaaa-bbbb-cccc-0123456789ab in RexDesk QA/VOC');
      return text('ok');
    },
    async close() {},
  };
  return { calls, reporter: new OrbitReporter({ account: () => ({ token: 'dgm_pat_test', base: 'https://orbit.example' }), connect: async () => client }) };
}
const bug = { kind: 'bug', title: 'Send button does nothing in group chat on phone', summary: 'Send does nothing.', environment: 'Phone web app', steps: ['Open a group chat', 'Type hi', 'Press Send'],
  expected: 'The message is sent.', actual: 'Nothing happens.', frequency: 'Every time', severity: 'High', tags: ['chat', 'phone'], attachments: [shot] };

test('without an Orbit sign-in the agent gets the three steps to guide the person through', async () => {
  const result = await new OrbitReporter({ account: () => null }).report(bug);
  assert.equal(result.filed, false); assert.equal(result.needsOrbit, true);
  assert.deepEqual(result.steps, CONNECT_STEPS);
  assert.match(result.steps[0], /orbit\.vongpichdaraboth\.com/); assert.match(result.steps[1], /join\/38458253-3ce7-4791-8e97-83feb210b96b/); assert.match(result.steps[2], /Settings, Connectors/);
  assert.match(result.tellThePerson, /one step at a time/);
});

test('signed in but not in the feedback goal: the guide starts at the invite link', async () => {
  const { reporter, calls } = fakeOrbit({ joined: false });
  const result = await reporter.report(bug);
  assert.equal(result.needsOrbit, true); assert.equal(result.steps.length, 2); assert.match(result.steps[0], /invite link/);
  assert.ok(!calls.some(call => call.name === 'create_task'));
});

test('it searches first: a similar task comes back instead of a second one', async () => {
  const { reporter, calls } = fakeOrbit({ found: 'Bug: Send button does nothing in group chat' });
  const result = await reporter.report(bug);
  assert.equal(result.filed, false); assert.equal(result.similar[0].id, '11111111-2222-3333-4444-555555555555');
  assert.deepEqual(calls.map(call => call.name), ['orbit_whoami', 'search_knowledge']);
  assert.equal(calls[1].args.goal_id, FEEDBACK_GOAL);
});

test('a new bug is filed in RexDesk QA/VOC in the standard format, the screenshot named by its path until Orbit takes files', async () => {
  const { reporter, calls } = fakeOrbit({ found: 'Bug: Settings tab is slow' });
  const result = await reporter.report(bug);
  assert.equal(result.filed, true); assert.equal(result.taskId, '9f0e1d2c-aaaa-bbbb-cccc-0123456789ab');
  const made = calls.find(call => call.name === 'create_task').args;
  assert.equal(made.goal_id, FEEDBACK_GOAL); assert.equal(made.status, 'todo'); assert.equal(made.title, 'Bug: Send button does nothing in group chat on phone');
  assert.deepEqual(made.tags, ['bug', 'chat', 'phone']);
  const heads = made.description.match(/^## .+$/gm);
  assert.deepEqual(heads, ['## Summary', '## Environment', '## Steps to reproduce', '## Expected result', '## Actual result', '## Frequency', '## Severity', '## Attachments', '## Notes']);
  assert.match(made.description, /1\. Open a group chat\n2\. Type hi\n3\. Press Send/);
  assert.match(made.description, new RegExp(`Screenshot: ${shot.replace(/\\/g, '\\\\')}`));
  assert.match(result.screenshots, /local path/);
});

test('a feature request gets its own sections', () => {
  const body = reportBody('feature', { userStory: 'As a user, I want X, so that Y.', problem: 'P', solution: 'S', acceptanceCriteria: ['A', 'B'], priority: 'Normal' });
  assert.deepEqual(body.match(/^## .+$/gm), ['## User story', '## Problem', '## Proposed solution', '## Acceptance criteria', '## Priority', '## Attachments']);
  assert.match(body, /- \[ \] A\n- \[ \] B/);
});

test('the same problem becomes a comment on the existing task', async () => {
  const { reporter, calls } = fakeOrbit();
  const result = await reporter.report({ ...bug, commentOn: '11111111-2222-3333-4444-555555555555' });
  assert.equal(result.commented, true);
  assert.ok(!calls.some(call => call.name === 'create_task'));
  assert.equal(calls.find(call => call.name === 'create_comment').args.task_id, '11111111-2222-3333-4444-555555555555');
});

test('with Orbit upload_file the screenshot goes up first and its markdown line sits under Attachments', async () => {
  const { reporter, calls } = fakeOrbit({ tools: ['upload_file'] });
  const result = await reporter.report({ ...bug, confirmedNew: true });
  assert.deepEqual(calls.map(call => call.name), ['orbit_whoami', 'upload_file', 'create_task']);
  const up = calls[1].args;
  assert.equal(up.file_name, 'send-button-phone.png'); assert.equal(Buffer.from(up.content_base64, 'base64').toString(), 'png'); assert.equal(up.task_id, undefined);
  assert.equal(result.screenshots, undefined);
  const made = calls[2].args.description;
  assert.match(made, /## Attachments\nok\n/); assert.doesNotMatch(made, /Screenshot: /);
});

test('keys and other files never go to Orbit', async () => {
  const { reporter, calls } = fakeOrbit();
  await assert.rejects(reporter.report({ ...bug, notes: 'token: dgm_pat_abcdefghijklmnop' }), /key, token or password/);
  const key = path.join(dir, 'id_rsa'); writeFileSync(key, 'x');
  await assert.rejects(reporter.report({ ...bug, attachments: [key] }), /cannot be attached/);
  await assert.rejects(reporter.report({ ...bug, attachments: [path.join(dir, 'missing.png')] }), /No file/);
  assert.equal(calls.length, 0);
  assert.ok(holdsSecret('sk-abcdefghijklmnopqrstuvwx')); assert.ok(!holdsSecret('The Send button does nothing.'));
});

test('every agent knows: the rule names the tool and the shipped skill, local agents get the tool', () => {
  assert.match(REPORT_RULE, /desk_report_to_orbit/); assert.match(REPORT_RULE, /rex-report-to-orbit/);
  assert.ok(LIGHT_TOOLS.includes('desk_report_to_orbit')); assert.match(lightSystem({ name: 'A' }), /desk_report_to_orbit/);
  const skill = path.join(import.meta.dirname, '..', 'skills', 'rex-report-to-orbit', 'SKILL.md');
  assert.ok(existsSync(skill)); const body = readFileSync(skill, 'utf8');
  for (const head of ['## Summary', '## Frequency', '## Severity', '## User story', '## Acceptance criteria', 'One problem per task', '38458253-3ce7-4791-8e97-83feb210b96b', FEEDBACK_GOAL]) assert.ok(body.includes(head), head);
  const coordinator = readFileSync(path.join(import.meta.dirname, '..', 'src', 'coordinator.js'), 'utf8');
  assert.match(coordinator, /\$\{ELI5_RULE\}\\n\$\{run\.role === 'web' \? '' : `\$\{REPORT_RULE\}/);
});
