import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, now } from '../src/store.js';
import { Notifier } from '../src/notify.js';
import { Peers } from '../src/peers.js';
import { temporary } from './helpers.js';

function setup(options = {}) {
  const store = new Store(temporary('notify')), shown = [];
  const notifier = new Notifier(store, { show: (title, body) => shown.push([title, body]), minGapMs: 0, ...options }).start();
  store.put('run', 'r1', { id: 'r1', title: 'Main agent', main: true, state: 'running', createdAt: now() });
  return { store, shown, notifier };
}

test('a new question tells the person when the window is not in front, and only once', () => {
  const { store, shown } = setup();
  const ask = { id: 'q1', runId: 'r1', kind: 'question', title: 'Which clone should the agent use?', state: 'pending', createdAt: now() };
  store.put('interaction', 'q1', ask); store.put('interaction', 'q1', ask);
  assert.equal(shown.length, 1);
  assert.match(shown[0][0], /Needs your answer · Rex Agent/); assert.match(shown[0][1], /Which clone/);
  store.put('interaction', 'q2', { ...ask, id: 'q2', kind: 'approval', title: 'Approve Bash' });
  assert.match(shown[1][0], /Needs your OK/);
});

test('nothing is shown while Rex Desk is the focused window, or when notifications are off', () => {
  const focused = setup({ focused: () => true });
  focused.store.put('interaction', 'q1', { id: 'q1', runId: 'r1', kind: 'question', title: 'x', state: 'pending', createdAt: now() });
  assert.equal(focused.shown.length, 0);
  const off = setup({ enabled: () => false });
  off.store.put('interaction', 'q1', { id: 'q1', runId: 'r1', kind: 'question', title: 'x', state: 'pending', createdAt: now() });
  assert.equal(off.shown.length, 0);
});

test('an agent that finishes its turn shows its last words; a failure shows the error', () => {
  const { store, shown } = setup();
  store.event('r1', 'agent-text', { text: 'Created Dara for authentication.' }, true);
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'finished' });
  assert.deepEqual(shown.at(-1), ['Rex Agent replied', 'Created Dara for authentication.']);
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'running' });
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'failed', error: 'Not signed in' });
  assert.deepEqual(shown.at(-1), ['Rex Agent stopped', 'Not signed in']);
});

test('a turn an agent runs for its manager (a team task) sends no notice and no phone push; the manager reports to the person', () => {
  const pushed = [];
  const { store, shown, notifier } = setup();
  notifier.webPush = { send: notice => { pushed.push(notice); return Promise.resolve(); } };
  store.put('run', 'r1', { ...store.get('run', 'r1'), teamTurn: 'team-1' });
  store.event('r1', 'agent-text', { text: 'Done with the task the manager gave.' }, true);
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'finished' });
  assert.equal(shown.length, 0, 'no toast for a team turn');
  assert.equal(pushed.length, 0, 'no phone push for a team turn');
  store.put('run', 'r1', { ...store.get('run', 'r1'), teamTurn: undefined, state: 'running' });
  store.event('r1', 'agent-text', { text: 'A reply to the person.' }, true);
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'finished' });
  assert.deepEqual(shown.at(-1), ['Rex Agent replied', 'A reply to the person.']);
  assert.equal(pushed.length, 0, 'a routine reply stays in the app: only important things reach the phone');
});

test('toasts closer together than the gap are dropped', () => {
  const { store, shown } = setup({ minGapMs: 60000 });
  store.put('interaction', 'a', { id: 'a', runId: 'r1', kind: 'question', title: 'one', state: 'pending', createdAt: now() });
  store.put('interaction', 'b', { id: 'b', runId: 'r1', kind: 'question', title: 'two', state: 'pending', createdAt: now() });
  assert.equal(shown.length, 1);
});

test('every notification is kept with an unread count per chat; a chat on screen is read at once, and a muted one stays quiet', () => {
  let view = '', focused = false;
  const { store, shown, notifier } = setup({ focused: () => focused, viewing: () => view });
  store.put('room', 'room1', { id: 'room1', name: 'QA-Morningmate', members: [] });
  store.put('roommsg', 'm1', { id: 'm1', roomId: 'room1', from: { type: 'agent', id: 'a1', label: 'Sokha' }, text: 'The build passed.', at: now() });
  store.put('roommsg', 'm2', { id: 'm2', roomId: 'room1', from: { type: 'agent', id: 'a1', label: 'Sokha' }, text: 'Opening the preview.', at: now() });
  store.put('roommsg', 'm3', { id: 'm3', roomId: 'room1', from: { type: 'human', id: 'you', label: 'You' }, text: 'ok', at: now() });
  assert.equal(notifier.summary().byKey['room:room1'], 2, 'two agent messages unread, yours do not count');
  assert.equal(shown.filter(([title]) => /Sokha in QA-Morningmate/.test(title)).length, 1, 'a busy room toasts once a minute');
  notifier.read({ key: 'room:room1' }); assert.equal(notifier.summary().unread, 0);
  focused = true; view = 'room:room1';
  store.put('roommsg', 'm4', { id: 'm4', roomId: 'room1', from: { type: 'agent', id: 'a1', label: 'Sokha' }, text: 'Done.', at: now() });
  assert.equal(notifier.summary().unread, 0, 'you are looking at it');
  focused = false; view = ''; notifier.mute('room:room1', true); notifier.roomToast.clear(); const before = shown.length;
  store.put('roommsg', 'm5', { id: 'm5', roomId: 'room1', from: { type: 'agent', id: 'a1', label: 'Sokha' }, text: 'Again.', at: now() });
  assert.equal(shown.length, before, 'muted: no toast'); assert.equal(notifier.summary().unread, 0, 'muted: kept as read');
  assert.ok(notifier.summary().recent.some(item => item.body === 'Again.'), 'still in the list');
});

test('a phone push goes to the private ntfy topic with the title and priority, only when it is on', async () => {
  const { store, notifier } = setup(); const sent = [];
  notifier.fetch = async (url, options) => { sent.push({ url, options }); return { ok: true, status: 200 }; };
  const topic = notifier.prefs().push.topic;
  assert.match(topic, /^rexdesk-[0-9a-f]{24}$/);
  store.put('interaction', 'q9', { id: 'q9', runId: 'r1', kind: 'question', title: 'Which branch?', state: 'pending', createdAt: now() });
  assert.equal(sent.length, 0, 'off by default');
  notifier.setPrefs({ push: { on: true } });
  store.put('interaction', 'q10', { id: 'q10', runId: 'r1', kind: 'question', title: '어느 브랜치?', state: 'pending', createdAt: now() });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(sent.length, 1); assert.equal(sent[0].url, `https://ntfy.sh/${topic}`);
  assert.equal(sent[0].options.headers.Priority, '4'); const title = sent[0].options.headers.Title.replace(/^=\?UTF-8\?B\?(.*)\?=$/, (_, b64) => Buffer.from(b64, 'base64').toString('utf8')); assert.match(title, /^Needs your answer · Rex Agent/);
  assert.equal(sent[0].options.body, '어느 브랜치?');
  notifier.setPrefs({ push: { newTopic: true } }); assert.notEqual(notifier.prefs().push.topic, topic);
});

test('a question from an agent on another computer, synced in its chat copy, tells the person once; copies of local chats stay quiet', () => {
  const { store, shown } = setup();
  store.put('specialist', 'sp1', { id: 'sp1', name: 'Sokha' });
  const ask = { id: 'rq1', runId: 'remote1', kind: 'review', title: 'Check the new pop-up', state: 'pending', createdAt: now() };
  store.put('chatcopy', 'remote1', { id: 'remote1', agentId: 'sp1', run: { id: 'remote1', title: 'Sokha chat' }, events: [], asks: [ask], at: now() });
  store.put('chatcopy', 'remote1', { id: 'remote1', agentId: 'sp1', run: { id: 'remote1', title: 'Sokha chat' }, events: [], asks: [ask], at: now() });
  assert.equal(shown.length, 1);
  assert.match(shown[0][0], /Needs your OK · Sokha/); assert.match(shown[0][1], /Check the new pop-up/);
  store.put('chatcopy', 'r1', { id: 'r1', run: { id: 'r1' }, events: [], asks: [{ ...ask, id: 'lq1', runId: 'r1' }], at: now() });
  store.put('chatcopy', 'remote1', { id: 'remote1', agentId: 'sp1', run: { id: 'remote1' }, events: [], asks: [{ ...ask, id: 'rq2', state: 'answered' }], at: now() });
  assert.equal(shown.length, 1, 'the copy of a local chat and an answered ask make no pop-up');
});

test('an agent that moved to another computer still alerts, though its old chat stays here; the inbox rule decides', () => {
  let store = null;
  const peers = Object.create(Peers.prototype, { store: { get: () => store }, settings: { value: () => ({}) } });
  const setupDone = setup({ copyWins: copy => peers.copyWins(copy) }), shown = setupDone.shown;
  store = setupDone.store;
  store.put('specialist', 'sp1', { id: 'sp1', name: 'Sokha', kind: 'specialist', node: 'there' });
  store.put('run', 'old1', { id: 'old1', title: 'Sokha chat', specialistId: 'sp1', state: 'finished', createdAt: now() });
  const ask = { id: 'mq1', runId: 'old1', kind: 'question', title: 'Which branch?', state: 'pending', createdAt: now() };
  store.put('chatcopy', 'old1', { id: 'old1', node: 'there', agentId: 'sp1', run: { id: 'old1' }, events: [], asks: [ask], at: now() });
  assert.equal(shown.length, 1); assert.match(shown[0][0], /Needs your answer · Sokha/);
  store.put('chatcopy', 'r1', { id: 'r1', node: store.nodeId, run: { id: 'r1' }, events: [], asks: [{ ...ask, id: 'own1', runId: 'r1' }], at: now() });
  assert.equal(shown.length, 1, 'the copy this computer wrote of its own chat stays quiet');
});

test('questions already in a chat copy when the desk starts are not told again, and the copies themselves are not read whole', () => {
  const store = new Store(temporary('notify-start')), shown = [];
  store.put('specialist', 'sp1', { id: 'sp1', name: 'Sokha', kind: 'specialist', node: 'there' });
  store.put('run', 'old1', { id: 'old1', title: 'Sokha chat', specialistId: 'sp1', state: 'finished', createdAt: now() });
  const ask = { id: 'mq1', runId: 'old1', kind: 'question', title: 'Which branch?', state: 'pending', createdAt: now() };
  store.put('chatcopy', 'old1', { id: 'old1', node: 'there', agentId: 'sp1', run: { id: 'old1' }, events: [], asks: [ask, { title: 'no id' }], at: now() });
  store.put('chatcopy', 'none', { id: 'none', node: 'there', run: { id: 'none' }, events: [] });
  store.clearListCache(); const list = store.list.bind(store), read = []; store.list = kind => { read.push(kind); return list(kind); };
  const notifier = new Notifier(store, { show: (title, body) => shown.push([title, body]), minGapMs: 0 }).start();
  assert.ok(!read.includes('chatcopy')); assert.ok(notifier.seen.has('mq1'));
  store.put('chatcopy', 'old1', { ...store.get('chatcopy', 'old1'), at: now() });
  assert.equal(shown.length, 0, 'a question it knew at start does not pop up'); assert.equal(notifier.seen.size, 1, 'nothing else was taken as seen');
});

test('only important things reach the phone: replies and room messages stay in the app, questions and failures push, and an agent can push one message it marks important (Orbit 9f24b921)', () => {
  const pushed = [];
  const { store, shown, notifier } = setup();
  notifier.webPush = { send: notice => { pushed.push(notice.kind); return Promise.resolve(); } };
  store.event('r1', 'agent-text', { text: 'Routine update.' }, true);
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'finished' });
  store.put('room', 'room1', { id: 'room1', name: 'Team' });
  store.put('roommsg', 'm1', { id: 'm1', roomId: 'room1', text: 'Working on it.', from: { type: 'agent', label: 'Builder' } });
  assert.equal(shown.length, 2, 'the person still sees every update in the app');
  assert.equal(store.list('notice').length, 2);
  assert.deepEqual(pushed, [], 'no phone push for a reply or a room message');
  store.put('interaction', 'q1', { id: 'q1', runId: 'r1', kind: 'question', title: 'Which branch?', state: 'pending', createdAt: now() });
  store.put('roommsg', 'm2', { id: 'm2', roomId: 'room1', text: '@you please approve the plan', from: { type: 'agent', label: 'Builder' } });
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'running' });
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'failed', error: 'Not signed in' });
  assert.deepEqual(pushed, ['ask', 'mention', 'failed']);
  const first = notifier.important(store.get('run', 'r1'), 'The release build is broken; only you can renew the signing key.');
  assert.equal(first.pushed, true); assert.equal(pushed.at(-1), 'important');
  const second = notifier.important(store.get('run', 'r1'), 'Another one.');
  assert.equal(second.pushed, false); assert.match(second.why, /5 minutes/); assert.equal(pushed.length, 4, 'one agent push per chat every 5 minutes');
});

test('a person who wants every reply on the phone turns it on, and replies and room messages push again (Orbit 9f24b921)', () => {
  const pushed = [];
  const { store, notifier } = setup();
  notifier.webPush = { send: notice => { pushed.push(notice.kind); return Promise.resolve(); } };
  notifier.setPrefs({ push: { replies: true } });
  assert.equal(notifier.prefs().push.replies, true);
  store.event('r1', 'agent-text', { text: 'Done.' }, true);
  store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'finished' });
  assert.deepEqual(pushed, ['reply']);
});
