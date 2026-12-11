import test from 'node:test';
import assert from 'node:assert/strict';
import { badgeOf, planOf, trailOf, taskOf } from '../ui/src/lib/chat-head.ts';

const book = { slug: 'shop', steps: ['plan', 'ok', 'build', 'review', 'report', 'pr', 'merge'].map(id => ({ id, name: id })) };

test('the head badge names what the agent does: edit, search, test or command', () => {
  assert.equal(badgeOf({ verb: 'Writing' }), 'edit');
  assert.equal(badgeOf({ verb: 'Reading' }), 'search');
  assert.equal(badgeOf({ verb: 'Testing' }), 'test');
  assert.equal(badgeOf({ verb: 'Running a command' }), 'command');
  assert.equal(badgeOf({ verb: 'Waiting for a command' }), 'command');
  assert.equal(badgeOf({ verb: 'Thinking' }), 'think');
  assert.equal(badgeOf(undefined), '');
});

test('the plan bar is the step of the task the agent is on, and is absent without one', () => {
  assert.deepEqual(planOf({ id: 't1', projectSlug: 'shop', status: 'in_progress', step: 'build' }, book)?.at, 3);
  assert.equal(planOf({ id: 't1', projectSlug: 'shop', status: 'in_progress', step: 'build' }, book)?.of, 7);
  assert.equal(planOf(null, book), null);
  assert.equal(planOf({ id: 't1', projectSlug: 'shop', status: 'in_progress', step: '' }, book), null);
  assert.equal(planOf({ id: 't1', projectSlug: 'shop', status: 'in_progress', step: 'build' }, null), null);
});

test('the agent\'s task is the newest open one it took in its chat, else the run\'s own task', () => {
  const tasks = [
    { id: 'a', status: 'done', chatWork: { agentId: 'x', at: '2026-12-11T10:00:00Z' } },
    { id: 'b', status: 'in_progress', chatWork: { agentId: 'x', at: '2026-12-11T09:00:00Z' } },
    { id: 'c', status: 'in_progress', chatWork: { agentId: 'x', at: '2026-12-11T11:00:00Z' } },
    { id: 'd', status: 'in_progress', chatWork: { agentId: 'y', at: '2026-12-11T12:00:00Z' } },
  ];
  assert.equal(taskOf(tasks, 'x', '')?.id, 'c');
  assert.equal(taskOf(tasks, 'z', 'b')?.id, 'b');
  assert.equal(taskOf(tasks, 'z', ''), null);
});

test('the trail holds the last five steps, oldest first, the newest current only while working', () => {
  const steps = Array.from({ length: 8 }, (_, i) => ({ role: 'tool', tool: i % 2 ? 'Edit' : 'Grep', input: { file_path: `src/f${i}.js`, pattern: `p${i}` }, at: String(i) }));
  const trail = trailOf(steps, true);
  assert.equal(trail.length, 5);
  assert.match(trail[0].text, /p3|f3/);
  assert.equal(trail[4].kind, 'edit');
  assert.equal(trail[3].kind, 'search');
  assert.equal(trail[4].current, true);
  assert.equal(trailOf(steps, false)[4].current, false);
  assert.equal(trailOf(steps.slice(0, 2), true).length, 2);
});
