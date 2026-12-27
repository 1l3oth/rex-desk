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
  store.put('interaction', 'q1', { ...ask, state: 'answered' }); store.put('interaction', 'q2', { ...ask, id: 'q2', kind: 'approval', title: 'Approve Bash' });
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

test('toasts closer together than the gap are dropped, but never the one that calls for a question', () => {
  const { store, shown, notifier } = setup({ minGapMs: 60000 });
  for (const title of ['one', 'two']) notifier.notify({ kind: 'failed', title, body: 'It stopped.', target: { type: 'run', id: title } });
  assert.equal(shown.length, 1);
  store.put('interaction', 'a', { id: 'a', runId: 'r1', kind: 'question', title: 'three', state: 'pending', createdAt: now() });
  assert.equal(shown.length, 2);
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
  notifier.read({ key: 'inbox:q9' }); notifier.setPrefs({ push: { on: true } });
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

test('the bell counts what waits for the person: a question is read once it is answered or over, also one of another computer or from before a restart', () => {
  const { store, notifier } = setup(), ask = (id, state = 'pending') => ({ id, runId: 'r1', kind: 'question', title: `Question ${id}`, state, createdAt: now() });
  const copy = (...asks) => store.put('chatcopy', 'far', { id: 'far', node: 'there', run: { id: 'far', title: 'Sokha' }, events: [], asks, at: now() }), keys = () => Object.keys(notifier.summary().byKey).sort();
  for (const id of ['q1', 'q2', 'q3']) store.put('interaction', id, ask(id));
  copy(ask('f1'), ask('f2')); assert.equal(notifier.summary().unread, 5);
  store.put('interaction', 'q1', ask('q1', 'answered')); store.put('interaction', 'q2', ask('q2', 'expired')); copy(ask('f2'));
  assert.deepEqual(keys(), ['inbox:f2', 'inbox:q3']); assert.equal(notifier.summary().unread, 2);
  // "Sokha is waiting on you" is over once one of its questions is answered, wherever that was.
  store.put('run', 'r2', { id: 'r2', specialistId: 'sp1', state: 'finished', createdAt: now() }); notifier.notify({ kind: 'ask', title: 'Sokha is waiting on you', body: 'Which branch?', target: { type: 'inbox', id: '' }, agentId: 'sp1' });
  store.put('interaction', 'q4', { ...ask('q4', 'answered') }); assert.equal(notifier.summary().unread, 3, 'an answer to another agent'); store.put('interaction', 'q5', { ...ask('q5', 'answered'), runId: 'r2' }); assert.equal(notifier.summary().unread, 2);
  store.put('roommsg', 'm1', { id: 'm1', roomId: 'room1', text: 'Working on it.', from: { type: 'agent', label: 'Builder' } });
  assert.ok(keys().includes('room:room1')); assert.equal(notifier.summary().unread, 2, 'news has its number on its own chat, not on the bell');
  // An earlier version left the notices of ended questions unread.
  for (const item of store.list('notice').filter(each => each.read)) store.put('notice', item.id, { ...item, read: false });
  assert.equal(notifier.summary().unread, 6); store.delete('notice', store.list('notice').find(item => item.key === 'inbox:').id); const next = new Notifier(store, { show: () => {} }).start();
  assert.deepEqual(keys(), ['inbox:f2', 'inbox:q3', 'room:room1']); copy();
  assert.equal(next.summary().unread, 1, 'a question it knew at start is over too once it leaves the copy');
});

test('several things that wait are one call: the next ones only join the list, until the first is seen or an hour has gone by', () => {
  let focused = false; const pushed = [], { store, shown, notifier } = setup({ focused: () => focused });
  notifier.webPush = { send: notice => { pushed.push(notice.target.id || notice.kind); return Promise.resolve(); } };
  const safety = (id, hours = 24) => store.put('interaction', id, { id, runId: '', kind: 'outside', title: 'An agent needs your OK', state: 'pending', until: new Date(Date.now() + hours * 3600000).toISOString(), createdAt: now() });
  const answer = id => store.put('interaction', id, { ...store.get('interaction', id), state: 'answered' }), noticeOf = id => store.list('notice').find(item => item.target.id === id);
  const result = () => notifier.notify({ kind: 'result', title: 'Result ready to check · App', body: 'The tests pass.', target: { type: 'main', id: '' } });
  safety('s1'); safety('s2'); store.put('interaction', 'q1', { id: 'q1', runId: 'r1', kind: 'question', title: 'Which branch?', state: 'pending', createdAt: now() }); result();
  assert.deepEqual(pushed, ['s1']); assert.equal(shown.length, 1); assert.equal(notifier.summary().unread, 4, 'all four are in the list');
  store.put('interaction', 'push', { id: 'push', runId: 'r1', kind: 'approval', title: 'Push it to master?', state: 'pending', createdAt: now() }); assert.equal(pushed.at(-1), 'push', 'what needs an OK is never kept quiet');
  safety('phone', 1 / 6); assert.equal(pushed.at(-1), 'phone', 'one that runs out in minutes calls by itself');
  answer('s1'); safety('s3'); assert.equal(pushed.at(-1), 's3', 'the first was answered, and the short one stands for no other');
  store.put('notice', noticeOf('s3').id, { ...noticeOf('s3'), at: new Date(Date.now() - 61 * 60000).toISOString() });
  safety('s4'); assert.equal(pushed.at(-1), 's4', 'an hour later a new one calls again');
  notifier.read({ all: true }); result(); result(); safety('s5'); assert.deepEqual(pushed.slice(-3), ['s4', 'result', 's5'], 'a result keeps the next result quiet, never a question');
  notifier.read({ all: true }); store.put('interaction', 'q2', { id: 'q2', runId: 'r1', kind: 'question', title: 'Which colour?', state: 'pending', createdAt: now() }); safety('s6'); safety('s7');
  assert.deepEqual(pushed.slice(-3), ['s5', 'q2', 's6'], 'an ordinary question keeps none about safety quiet');
  notifier.read({ all: true }); focused = true; safety('w1'); safety('w2');
  assert.deepEqual([noticeOf('w1').alert, noticeOf('w2').alert, pushed.at(-1)], [true, false, 's6'], 'one pop-up in the window');
  focused = false; safety('w3'); safety('w4'); assert.deepEqual(pushed.slice(-2), ['s6', 'w3'], 'away from the window that pop-up was no call');
});
