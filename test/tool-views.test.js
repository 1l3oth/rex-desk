import test from 'node:test';
import assert from 'node:assert/strict';
import { findView, runsView } from '../src/tool-views.js';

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

test('desk_find shows the input of the top 3 matches only, without schema noise', () => {
  const schema = { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', additionalProperties: false, properties: { to: { type: 'string', additionalProperties: true } } };
  const found = [{ use: 'skill:pdf', kind: 'skill', description: 'Read a pdf' },
    ...Array.from({ length: 6 }, (_, index) => ({ use: `slack/t${index}`, kind: 'tool', description: 'd'.repeat(400), input: schema, readOnly: true }))];
  const view = findView({ found, searched: '6 tools' });
  assert.equal(view.searched, '6 tools');
  assert.equal(view.found.length, 7, 'nothing dropped');
  assert.deepEqual(view.found[1].input, { type: 'object', properties: { to: { type: 'string', additionalProperties: true } } });
  assert.equal(view.found[2].description.length, 400, 'top matches keep their whole description');
  assert.equal('input' in view.found[3], false);
  assert.ok(view.found[3].description.length <= 200);
  assert.equal(view.found[3].readOnly, true);
  assert.match(view.inputs, /search again with a tool's name/);
  assert.equal(findView({ found: found.slice(0, 2) }).inputs, undefined, 'no note when every match shows its input');
});

test('desk_runs lists every run still going, however old, before the newest ended ones', () => {
  const runs = Array.from({ length: 50 }, (_, index) => ({ id: `r${index}`, state: 'finished', updatedAt: `2026-12-15T00:00:${String(index).padStart(2, '0')}Z` }));
  runs[0] = { ...runs[0], state: 'running' };
  const view = runsView(store({}), runs);
  assert.equal(view.runs[0].id, 'r0');
  assert.equal(view.runs.length, 40);
  assert.equal(view.runs[1].id, 'r49');
});
