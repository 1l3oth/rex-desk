import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { LinkedMemory, noteId, splitSections, linkNames, BODY_CAP } from '../src/linked-memory.js';
import { temporary } from './helpers.js';

const setup = () => new LinkedMemory(new Store(temporary('linked-memory')));

test('links resolve from the agent layer up to its project and the person, and backlinks come back', () => {
  const memory = setup();
  memory.save({ layer: 'user', name: 'How to explain', body: 'Plain words, key points on top.', kind: 'rule' });
  memory.save({ layer: 'project', scope: 'shop', name: 'How to run', body: 'npm test, then npm start. See [[How to explain]].', kind: 'howto' });
  const own = memory.save({ layer: 'agent', scope: 'a1', name: 'Release notes', body: 'Follow [[How to run]] and [[Missing page]]. Talk per [[how to explain|style]].' });
  const opened = memory.open(own.id);
  assert.deepEqual(opened.links.map(item => item.id), [noteId('project', 'shop', 'How to run'), noteId('user', '', 'How to explain')]);
  assert.deepEqual(memory.open(noteId('user', '', 'How to explain')).backlinks.map(item => item.id).sort(), [own.id, noteId('project', 'shop', 'How to run')].sort());
  assert.deepEqual(memory.links().wanted.get('missing-page').from, [own.id]);
  assert.equal(opened.summary, 'Follow [[How to run]] and [[Missing page]]. Talk per [[how to explain|style]].');
});

test('an agent note links to its own note before a project note of the same name', () => {
  const memory = setup();
  memory.save({ layer: 'project', scope: 'shop', name: 'Deploy', body: 'Project deploy.' });
  memory.save({ layer: 'agent', scope: 'a1', name: 'Deploy', body: 'My deploy.' });
  const from = memory.save({ layer: 'agent', scope: 'a1', name: 'Start', body: 'Read [[Deploy]].' });
  assert.deepEqual(memory.open(from.id).links.map(item => item.id), [noteId('agent', 'a1', 'Deploy')]);
});

test('a save refuses secrets, oversize notes and missing scopes, and keeps earlier versions', () => {
  const memory = setup();
  assert.throws(() => memory.save({ layer: 'agent', scope: 'a1', name: 'Keys', body: 'api_key = abcdef123456' }), /key, token or password/);
  assert.throws(() => memory.save({ layer: 'agent', scope: 'a1', name: 'Big', body: 'x'.repeat(BODY_CAP + 1) }), /Split it/);
  assert.throws(() => memory.save({ layer: 'project', name: 'No project', body: 'text' }), /needs its project/);
  assert.throws(() => memory.save({ layer: 'agent', scope: 'a1', name: 'Tagged', body: 'text', actions: ['deploy'] }), /Unknown action/);
  memory.save({ layer: 'agent', scope: 'a1', name: 'Plan', body: 'one' }, { by: 'A' });
  memory.save({ layer: 'agent', scope: 'a1', name: 'Plan', body: 'two' }, { by: 'B' });
  memory.save({ layer: 'agent', scope: 'a1', name: 'Plan', body: 'two' }, { by: 'C' });
  const id = noteId('agent', 'a1', 'Plan');
  assert.equal(memory.get(id).body, 'two');
  assert.deepEqual(memory.versions(id).map(item => item.body), ['one']);
});

test('rules, lessons and safety notes are retired only by the person', () => {
  const memory = setup();
  const rule = memory.save({ layer: 'project', scope: 'shop', name: 'No co-author lines', body: 'Never add AI co-author lines to commits.', kind: 'rule', actions: ['commit'] });
  assert.throws(() => memory.remove(rule.id, { by: 'agent' }), /only by the person/);
  assert.equal(memory.remove(rule.id, { by: 'person' }), true);
  assert.equal(memory.get(rule.id), null);
  assert.equal(memory.versions(rule.id)[0].body, 'Never add AI co-author lines to commits.');
});

test('a long note splits by its sections into linked notes under a hub', () => {
  const { hub, children } = splitSections('Memory', 'Intro line.\n\n## Deploys\n- use the workflow\n\n## CI\n- 8 shards');
  assert.deepEqual(children.map(child => child.name), ['Memory - Deploys', 'Memory - CI']);
  assert.deepEqual(linkNames(hub), ['Memory - Deploys', 'Memory - CI']);
  assert.match(hub, /^Intro line\./);
});
