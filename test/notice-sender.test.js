// A notice says which agent it is from, so the list draws that agent's own picture and project, even when agents share a name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, now } from '../src/store.js';
import { Notifier } from '../src/notify.js';
import { Reports } from '../src/reports.js';
import { noticeAgent } from '../ui/src/lib/notices.ts';
import { temporary } from './helpers.js';

const BOTS = [
  { id: 'mm-a', name: 'Morningmate_bot', projectSlug: 'morningmate-web', avatar: 'a:3' },
  { id: 'mm-b', name: 'Morningmate_bot', projectSlug: 'morningmate-app', avatar: 'a:7' },
  { id: 'flow', name: 'FlowWas_Manager', projectSlug: 'flow' },
  { id: 'main', name: 'Rex Agent', kind: 'main' },
];

test('a reply and a group chat line each carry the agent id and its project', () => {
  const store = new Store(temporary('notice-sender'));
  const notifier = new Notifier(store, { show: () => {}, minGapMs: 0 }).start();
  for (const agent of BOTS.slice(0, 2)) store.put('specialist', agent.id, { ...agent, createdAt: now() });
  store.put('run', 'r-b', { id: 'r-b', title: 'Morningmate_bot', specialistId: 'mm-b', state: 'running', createdAt: now() });
  store.event('r-b', 'agent-text', { text: 'Fixed the watermark.' }, true);
  store.put('run', 'r-b', { ...store.get('run', 'r-b'), state: 'finished' });
  const reply = store.list('notice').find(item => item.kind === 'reply');
  assert.equal(reply.agentId, 'mm-b'); assert.equal(reply.project, 'morningmate-app');
  store.put('roommsg', 'm1', { id: 'm1', roomId: 'room1', from: { type: 'agent', id: 'mm-a', label: 'Morningmate_bot' }, text: 'Done here', to: [] });
  const room = store.list('notice').find(item => item.kind === 'room');
  assert.equal(room.agentId, 'mm-a'); assert.equal(room.project, 'morningmate-web');
  notifier.stop?.();
});

test('a report from an agent this desk cannot find keeps the agent name it was made with, not "an agent"', () => {
  const store = new Store(temporary('notice-sender-report'));
  const notifier = new Notifier(store, { show: () => {}, minGapMs: 0 });
  const reports = Object.create(Reports.prototype);
  reports.desk = { store, notifier, team: { nameOf: id => store.get('specialist', id)?.name || 'an agent' } };
  reports.send({ kind: 'failed', title: 'Failed · Morningmate_bot', body: 'Specialist not found.', target: { type: 'tasks', id: '' }, agentId: 'gone-agent', agent: 'Morningmate_bot', source: 'report:x:failed' });
  const notice = store.list('notice')[0];
  assert.equal(notice.from, 'Morningmate_bot');
  assert.equal(noticeAgent(notice, BOTS).name, 'Morningmate_bot');
});

test('the list finds the agent by id, never swaps two agents of one name, and falls back to the right initials', () => {
  const base = { id: 'n', key: 'k', kind: 'reply', body: '', at: now(), target: { type: 'run', id: 'r' } };
  const b = noticeAgent({ ...base, title: 'Morningmate_bot replied', agentId: 'mm-b' }, BOTS);
  assert.equal(b.agent?.id, 'mm-b'); assert.equal(b.project, 'morningmate-app');
  const unknown = noticeAgent({ ...base, title: 'Morningmate_bot replied' }, BOTS);
  assert.equal(unknown.agent, undefined, 'two agents share the name: no guessing');
  assert.equal(unknown.name, 'Morningmate_bot');
  assert.equal(noticeAgent({ ...base, title: 'FlowWas_Manager replied' }, BOTS).agent?.id, 'flow', 'an older notice with a name only one agent has');
  assert.equal(noticeAgent({ ...base, kind: 'failed', title: 'Failed · Morningmate_bot' }, BOTS).name, 'Morningmate_bot', 'the kind word is not part of the name');
  assert.equal(noticeAgent({ ...base, title: 'Rex Agent replied', agentId: 'main' }, BOTS).agent?.kind, 'main');
  assert.equal(noticeAgent({ ...base, title: 'x', agentId: 'other-pc', project: 'shop' }, BOTS).project, 'shop', 'an agent not here keeps the project the notice was made with');
});
