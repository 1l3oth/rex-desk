import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const file = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const bare = name => stripTypeScriptTypes(file(name)).replace(/^import .*$/gm, '');

// Opens a window of the app on this computer's storage: the real detach.ts and keep-on-top.ts, with React and the shell swapped for stand-ins.
let loads = 0;
async function open(store, { shell = 'windows', chat = '', path = '/' } = {}) {
  const asked = [];
  globalThis.location = { pathname: path, search: chat ? '?embed=1&detached=1' : '', hash: chat ? `#${chat}` : '#/tasks' };
  globalThis.window = { __REX_SHELL: shell, open: url => { asked.push(url.replace('https://rexdesk.window/', '')); return null; } };
  globalThis.localStorage = { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; } };
  const marks = new Set();
  globalThis.document = { documentElement: { classList: { toggle: (name, on) => { if (on) marks.add(name); else marks.delete(name); } } } };
  const run = (name, start = '') => import(`data:text/javascript,${encodeURIComponent(`${start}\n${bare(name)}\n// ${++loads}`)}`);
  globalThis.detachLib = await run('ui/src/lib/detach.ts', 'const useSyncExternalStore = () => {}; const t = text => text;');
  const module = await run('ui/src/lib/keep-on-top.ts', 'const useSyncExternalStore = () => {}; const { askWindow, chatKey, detachedHere } = globalThis.detachLib;');
  return { ...module, pins: () => asked.filter(url => url.startsWith('ontop')), marked: () => marks.has('kept-on-top') };
}

test('off by default: nothing is pinned and the shell is asked nothing', async () => {
  const main = await open({});
  assert.equal(main.keptOnTop(), false);
  assert.deepEqual(main.pins(), []);
});

test('a pin is saved for its own window only, and comes back when that window opens again', async () => {
  const store = {};
  const chat = await open(store, { chat: '/chat/run-1' });
  chat.setKeepOnTop(true);
  assert.equal(chat.keptOnTop(), true);
  assert.deepEqual(chat.pins(), ['ontop?v=1']);

  assert.deepEqual((await open(store)).pins(), [], 'the main window is not pinned');
  assert.deepEqual((await open(store, { chat: '/room/run-1' })).pins(), [], 'another chat is not pinned');
  const again = await open(store, { chat: '/chat/run-1' });
  assert.equal(again.keptOnTop(), true);
  assert.deepEqual(again.pins(), ['ontop?v=1'], 'the pin is put back as the window loads');
});

test('the main window and a chat are pinned and unpinned without touching each other', async () => {
  const store = {};
  (await open(store)).setKeepOnTop(true);
  const agent = await open(store, { chat: '/chat' });
  assert.equal(agent.keptOnTop(), false, "Rex Agent's own window is not the main window");
  agent.setKeepOnTop(true);
  const main = await open(store);
  main.setKeepOnTop(false);
  assert.deepEqual(main.pins(), ['ontop?v=1', 'ontop?v=0']);
  assert.equal((await open(store)).keptOnTop(), false);
  assert.equal((await open(store, { chat: '/chat' })).keptOnTop(), true);
});

test('a saved value that cannot be read counts as off, and a new pin repairs it', async () => {
  for (const bad of ['{oops', '"window"', '{"window":true}', 'null', '[1,null]']) {
    const store = { 'rex-keep-on-top': bad }, main = await open(store);
    assert.equal(main.keptOnTop(), false, bad);
    main.setKeepOnTop(true);
    assert.deepEqual(JSON.parse(store['rex-keep-on-top']), ['window'], bad);
  }
});

test('with storage blocked the pin still holds until the window closes', async () => {
  const main = await open({});
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  main.setKeepOnTop(true);
  assert.equal(main.keptOnTop(), true);
  assert.deepEqual(main.pins(), ['ontop?v=1']);
});

test('a plain browser cannot pin, and the file window never takes the main window\'s pin', async () => {
  const store = { 'rex-keep-on-top': '["window"]' };
  const web = await open(store, { shell: '' });
  assert.equal(web.keepOnTopWorks(), false);
  assert.equal(web.keptOnTop(), false);
  web.setKeepOnTop(true);
  assert.deepEqual(web.pins(), []);
  assert.deepEqual((await open(store, { path: '/files' })).pins(), []);
});

test('a pinned window is marked, so its chat window shows Needs you over other apps, and unmarked when let go', async () => {
  const store = {};
  const chat = await open(store, { chat: '/room/r1' });
  assert.equal(chat.marked(), false);
  chat.setKeepOnTop(true);
  assert.equal(chat.marked(), true);
  const again = await open(store, { chat: '/room/r1' });
  assert.equal(again.marked(), true, 'marked again as the window loads');
  again.setKeepOnTop(false);
  assert.equal(again.marked(), false);
  const css = readFileSync(new URL('../public/glass.css', import.meta.url), 'utf8');
  assert.match(css, /html\.detached:not\(\.kept-on-top\) \.island-dock/, 'an unpinned chat window still hides Needs you');
  assert.match(css, /html\.detached\.kept-on-top \.island-dock:not\(:has\(> \.island\.asking\.open\)\)/, 'a pinned one shows only the open card a new question pops up');
});

test('the pin in a chat head is a button that never starts a window move', () => {
  const head = file('ui/src/components/chat/head.tsx');
  const skip = head.match(/export function dragFromHead[\s\S]*?closest\('([^']+)'\)/);
  assert.ok(skip && skip[1].split(', ').includes('.top-pin'), 'dragFromHead skips the pin');
  assert.match(head, /<button type="button" className=\{`\$\{className\} top-pin`\}/);
});
