import test from 'node:test';
import assert from 'node:assert/strict';
import { runsView } from '../src/tool-views.js';

const store = records => ({ get: (kind, id) => records[`${kind}:${id}`] || null });

test('desk_runs gives a short line per run, newest first, without prompts or keys', () => {
  const runs = Array.from({ length: 45 }, (_, index) => ({ id: `r${index}`, title: `Run ${index}`, role: 'specialist', state: 'finished', specialistId: 'a1',
    updatedAt: `2026-12-${String(index % 28 + 1).padStart(2, '0')}T00:00:${String(index).padStart(2, '0')}Z`,
    instructions: 'x'.repeat(20000), host: { key: 'secret-key' }, tokensTotal: { input: 5 } }));
  runs[44] = { ...runs[44], taskId: 't1', error: 'boom '.repeat(100), verification: { passed: true } };
  const view = runsView(store({ 'specialist:a1': { name: 'Shopkeeper' }, 'task:t1': { taskNumber: 'L9' } }), runs);
  assert.equal(view.runs.length, 40);
  assert.equal(view.more, '5 older runs not shown');
  assert.equal(view.runs[0].id, 'r27', 'newest first');
  const text = JSON.stringify(view);
  assert.ok(!text.includes('secret-key') && !text.includes('xxxx') && !text.includes('tokensTotal'));
  const full = view.runs.find(run => run.id === 'r44');
  assert.deepEqual(Object.keys(full).sort(), ['agent', 'error', 'id', 'role', 'state', 'task', 'tests', 'title']);
  assert.equal(full.agent, 'Shopkeeper');
  assert.equal(full.task, '#L9');
  assert.equal(full.tests, 'passed');
  assert.ok(full.error.length <= 200);
  assert.ok(text.length < 8000, `short: ${text.length}`);
});
