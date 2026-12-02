import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/i18n.js'; // loaded before the stand-in page, so it keeps English and asks for nothing

// A small stand-in for the chat page: the feed's replies, each with its play button, and the hash change that opens a chat.
function page() {
  const listeners = {}, feed = { replies: [] };
  const reply = (id, text) => {
    const md = { textContent: text, cloneNode: () => ({ textContent: text, querySelectorAll: () => [] }) };
    const bubble = { querySelector: selector => (selector === '.md' ? md : null) }, message = { dataset: { msg: id } };
    return { innerHTML: '', title: '', classList: { add() {}, remove() {} }, closest: selector => (selector === '.msg' ? message : selector === '.bubble' ? bubble : null) };
  };
  globalThis.document = {
    querySelectorAll: () => feed.replies, querySelector: () => null, body: { contains: button => feed.replies.includes(button) },
    addEventListener() {}
  };
  globalThis.window = { addEventListener: (name, listener) => { (listeners[name] ||= []).push(listener); } };
  return { show: (...items) => { feed.replies = items.map(([id, text]) => reply(id, text)); }, open: () => (listeners.hashchange || []).forEach(listener => listener()) };
}
const storage = store => ({ store, getItem(key) { return this.store[key] ?? null; }, setItem(key, value) { this.store[key] = String(value); }, removeItem(key) { delete this.store[key]; } });
const settle = () => new Promise(resolve => setTimeout(resolve, 40));

test('Reply out loud is one switch for the whole app: on in one chat reads new replies in the next, never old ones, and stays after a reload', async () => {
  const spoken = [];
  let hang = false;
  globalThis.localStorage = storage({ 'rex-read-aloud': JSON.stringify(['run:a']) });
  globalThis.fetch = async (url, options = {}) => {
    if (url === '/api/speak/engine') return { ok: true, json: async () => ({ engine: 'standard' }) };
    spoken.push(JSON.parse(options.body).text.trim()); return { ok: true, blob: async () => new Blob(['x']) };
  };
  globalThis.Audio = class { play() { if (!hang) setTimeout(() => this.onended?.(), 2); return Promise.resolve(); } pause() {} };
  const view = page();
  const { readAloudOn, toggleReadAloud, readNewReplies, stopSpeaking, wireSpeak } = await import('../public/chat-speak.js?switch');
  wireSpeak(() => {});

  assert.equal(readAloudOn('run:b'), true, 'someone who had it on in one chat has it on everywhere');
  assert.equal(localStorage.getItem('rex-read-aloud-on'), '1');
  assert.equal(localStorage.getItem('rex-read-aloud'), null, 'the old per-chat list is gone');
  assert.equal(toggleReadAloud('run:b'), false, 'turning it off in another chat turns the one switch off');
  assert.equal(readAloudOn('run:a'), false);
  const reloaded = await import('../public/chat-speak.js?switch-reload');
  assert.equal(reloaded.readAloudOn('run:a'), false, 'off stays off after a reload');

  // On in chat A, with one reply there.
  view.show(['a1', 'Old reply in A.']);
  assert.equal(toggleReadAloud('run:a'), true);
  readNewReplies('run:a', true); await settle();
  assert.deepEqual(spoken, [], 'what was there when it was turned on is not read');

  // Chat B opens: first what the page kept from the last visit, then its messages from the server, then a new reply.
  view.open(); view.show(['b1', 'Kept from the last visit.']);
  readNewReplies('run:b', false); await settle();
  view.show(['b1', 'Kept from the last visit.'], ['b2', 'Came while B was closed.']);
  readNewReplies('run:b', true); await settle();
  assert.deepEqual(spoken, [], 'opening a chat reads nothing old, also not what came while it was closed');
  view.show(['b1', 'Kept from the last visit.'], ['b2', 'Came while B was closed.'], ['b3', 'A new reply in B.']);
  readNewReplies('run:b', true); await settle();
  assert.deepEqual(spoken, ['A new reply in B.'], 'a new reply in the chat that is open is read');

  // Back to A: the reply that came while away is not read.
  view.open(); view.show(['a1', 'Old reply in A.'], ['a2', 'Came while A was closed.']);
  readNewReplies('run:a', false); readNewReplies('run:a', true); await settle();
  assert.deepEqual(spoken, ['A new reply in B.']);

  // Stop in mid-sentence: the next reply is still read without opening another chat.
  hang = true;
  view.show(['a1', 'Old reply in A.'], ['a2', 'Came while A was closed.'], ['a3', 'A long reply stopped part way.']);
  readNewReplies('run:a', true); await settle();
  assert.deepEqual(spoken.slice(1), ['A long reply stopped part way.']);
  stopSpeaking(); hang = false;
  view.show(['a1', 'Old reply in A.'], ['a2', 'Came while A was closed.'], ['a3', 'A long reply stopped part way.'], ['a4', 'The next reply.']);
  readNewReplies('run:a', true); await settle();
  assert.deepEqual(spoken.slice(1), ['A long reply stopped part way.', 'The next reply.'], 'Stop ends the wait, so later replies are read');
  assert.equal(readAloudOn('run:z'), true, 'Stop does not turn reading aloud off');
});

test('the read-aloud switch, its message and the island all use the one app-wide value', async () => {
  const { readFileSync } = await import('node:fs');
  const read = file => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
  const chat = read('chat.js'), km = JSON.parse(read('i18n/km.json'));
  assert.match(chat, /readNewReplies\(draftKey\(\), ui\.loadedKey === draftKey\(\)\)/, 'reading starts after the open chat\'s messages are in');
  assert.match(chat, /Replies from all your agents are read aloud, with the name for chats you are not looking at./);
  assert.ok(km['Replies from all your agents are read aloud, with the name for chats you are not looking at.']);
  assert.match(read('chat-island.js'), /readAloudOn\(ctx\.draftKey\(\)\)/);
});

test('a new reply from another agent\'s chat is read with its name, one at a time and in order; Stop empties the queue; off is silent', async () => {
  const spoken = [];
  let hang = false;
  globalThis.localStorage = storage({ 'rex-read-aloud-on': '1' });
  globalThis.fetch = async (url, options = {}) => {
    if (url === '/api/speak/engine') return { ok: true, json: async () => ({ engine: 'standard' }) };
    const { text, lang } = JSON.parse(options.body); spoken.push([text.trim(), lang]); return { ok: true, blob: async () => new Blob(['x']) };
  };
  globalThis.Audio = class { play() { if (!hang) setTimeout(() => this.onended?.(), 5); return Promise.resolve(); } pause() {} };
  page();
  const { readOtherReply, stopSpeaking, toggleReadAloud, wireSpeak } = await import('../public/chat-speak.js?others');
  wireSpeak(() => {});
  const words = () => spoken.map(([text]) => text);

  // The first reply's text comes last (it is fetched): the queue still keeps the order they came in.
  readOtherReply({ name: 'Maya', text: new Promise(resolve => setTimeout(() => resolve('**Done.** See [the page](https://x.dev) and `npm test`.'), 30)) });
  readOtherReply({ name: 'Sora', text: 'Second reply.' });
  readOtherReply({ name: 'Maya', text: 'សួស្តី ខ្ញុំបានធ្វើរួចហើយ។' });
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.deepEqual(words(), ['Maya says: Done. See the page and npm test.', 'Sora says: Second reply.', 'Maya និយាយថា៖ សួស្តី ខ្ញុំបានធ្វើរួចហើយ។'], 'the name first, markdown and links cleaned like the open chat, in order');
  assert.deepEqual(spoken.map(([, lang]) => lang), ['en', 'en', 'km'], 'the name is said in the reply\'s own language');

  // Stop in the middle: what waits is dropped, and a later reply is still read.
  spoken.length = 0; hang = true;
  readOtherReply({ name: 'Maya', text: 'A long reply.' }); readOtherReply({ name: 'Sora', text: 'Waiting behind it.' });
  await settle(); assert.deepEqual(words(), ['Maya says: A long reply.'], 'one voice at a time: the next waits, it never cuts in');
  stopSpeaking(); hang = false; await settle();
  assert.deepEqual(words(), ['Maya says: A long reply.'], 'Stop empties the queue');
  readOtherReply({ name: 'Sora', text: 'After the stop.' }); await settle();
  assert.deepEqual(words(), ['Maya says: A long reply.', 'Sora says: After the stop.'], 'later replies are still read');

  // Microphone in use, then the switch off: nothing is said.
  spoken.length = 0;
  readOtherReply({ name: 'Maya', text: 'Not over the mic.', quiet: () => true }); await settle();
  const late = new Promise(resolve => setTimeout(() => resolve('Came after it was turned off.'), 20));
  readOtherReply({ name: 'Maya', text: late }); toggleReadAloud('run:x');
  readOtherReply({ name: 'Sora', text: 'Off.' }); await new Promise(resolve => setTimeout(resolve, 60));
  assert.deepEqual(words(), [], 'quiet while the mic is in use; off is silent, also for a reply waiting in the queue');
});

test('the notices watcher hands each new reply from another personal chat over once, never old ones, the open chat, group chats or muted chats', async () => {
  // chat-notices.js imports page modules by their web path, so it is checked by reading it.
  const { readFileSync } = await import('node:fs');
  const notices = readFileSync(new URL('../public/chat-notices.js', import.meta.url), 'utf8');
  const has = (text, why) => assert.ok(notices.includes(text), why);
  has('if (!seen) { seen = new Set(recent.map(item => item.id)); return; }', 'what was there when the app loaded is never read');
  has('const unseen = recent.filter(item => !seen.has(item.id));', 'each notice once');
  has("item.kind === 'reply' && ['run', 'main'].includes(item.target?.type) && item.key !== key && !looking.has(item.key) && !mutes.includes(item.key)", 'personal chats only, not the open one, not muted');
  has('[...unseen].reverse()', 'oldest first');
  has('readOtherReply({ name: who(item), text, quiet: () => voiceOnScreen() || Boolean(ctx.micBusy?.()) })', 'with its name, quiet over the mic and Voice mode');
  assert.ok(readFileSync(new URL('../public/chat.js', import.meta.url), 'utf8').includes('micBusy: () => voiceBusy()'));
});
