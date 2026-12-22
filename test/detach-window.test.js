import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const file = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

// ui/src/lib/detach.ts runs here as it is, with React and t() swapped for stand-ins and a fake desktop shell.
let loads = 0;
async function load({ shell = 'windows', search = '' } = {}) {
  const opened = [], frames = [];
  globalThis.location = { search };
  globalThis.window = { __REX_SHELL: shell, open: url => { opened.push(url); return null; }, setInterval, clearInterval };
  globalThis.requestAnimationFrame = fn => { frames.push(fn); return frames.length; };
  const code = stripTypeScriptTypes(file('ui/src/lib/detach.ts')).replace(/^import .*$/gm, '');
  const module = await import(`data:text/javascript,${encodeURIComponent(`const useSyncExternalStore = () => {}; const t = text => text;\n${code}\n// ${++loads}`)}`);
  return { module, opened, flush: () => frames.splice(0).forEach(fn => fn()) };
}
const key = (code, extra = {}) => ({ code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...extra });

test('a chat opens in its own window, and the main window learns which chats are out', async () => {
  const { module, opened } = await load();
  assert.equal(opened[0], 'https://rexdesk.window/detached', 'the main window asks for the list when it loads');
  assert.equal(module.chatKey('/chat'), 'main:');
  assert.equal(module.chatKey('/chat/run-1'), 'run:run-1');
  assert.equal(module.chatKey('/chat/main-run', 'main-run'), 'main:', "Rex Agent's own run is the main chat");
  assert.equal(module.chatKey('/room/r1'), 'room:r1');
  assert.equal(module.chatKey('/tasks'), '');
  assert.equal(module.detach('room:r1'), true);
  assert.equal(opened.at(-1), 'https://rexdesk.window/detach?key=room%3Ar1');
  assert.ok(module.isDetached('room:r1'));
  window.__rexDetached(['run:a']);
  assert.ok(module.isDetached('run:a') && !module.isDetached('room:r1'), 'a closed window gives its chat back');
  module.bringBack('run:a');
  assert.equal(opened.at(-1), 'https://rexdesk.window/undetach?key=run%3Aa');
});

test('a detached window never opens another, and Alt+1 to Alt+5 and Alt+` set only its own see-through level', async () => {
  const { module, opened, flush } = await load({ search: '?embed=1&detached=1' });
  assert.equal(module.detach('run:x'), false);
  assert.deepEqual(opened, [], 'a detached window does not ask for the list either');
  for (const [digit, level] of [[1, 100], [2, 80], [3, 60], [4, 40], [5, 20]]) {
    assert.ok(module.solidKey(key(`Digit${digit}`, { altKey: true }), false)); flush();
    assert.equal(opened.at(-1), `https://rexdesk.window/solid?v=${level}`);
  }
  module.solidKey(key('Backquote', { altKey: true }), false); flush();
  assert.equal(opened.at(-1), 'https://rexdesk.window/solid?v=100', 'Alt+` from see-through goes solid');
  module.solidKey(key('Backquote', { altKey: true }), false); flush();
  assert.equal(opened.at(-1), 'https://rexdesk.window/solid?v=20', 'and back to the last see-through level');
  assert.equal(module.solidKey(key('Digit3', { ctrlKey: true }), false), false, 'Ctrl+3 is not ours on Windows');
  assert.equal(module.solidKey(key('Digit3', { ctrlKey: true }), true), true, 'Control+3 on a Mac');
  assert.equal(module.solidKey(key('Digit3', { metaKey: true }), true), false, 'Command+3 stays the Mac shortcut it was');
  assert.equal(module.solidKey(key('Digit6', { altKey: true }), false), false);
});

test('the desktop window: phone to tablet size, built only from the chat key, own buttons and see-through', () => {
  const rust = file('desktop/src-tauri/src/main.rs');
  assert.match(rust, /const CHAT_MIN: \(f64, f64\) = \(375\.0, 667\.0\);/);
  assert.match(rust, /const CHAT_MAX: \(f64, f64\) = \(1024\.0, 1366\.0\);/);
  assert.match(rust, /let \(least, most\) = if study \{ \(STUDY_MIN, \(4096\.0, 4096\.0\)\) \} else \{ \(CHAT_MIN, CHAT_MAX\) \};/);
  assert.match(rust, /\.min_inner_size\(least\.0\.min\(size\.0\), least\.1\.min\(size\.1\)\)\s*\.max_inner_size\(most\.0, most\.1\)/);
  // A new chat window opens whole inside the screen's work area (never under the taskbar), at the right, clear of the main list.
  assert.match(rust, /monitor\.work_area\(\)/);
  assert.match(rust, /CHAT_SIZE\.1\.min\(tall - bar - gap\)/);
  assert.match(rust, /let x = \(left \+ wide - size\.0 - gap - open \* 32\.0\)\.max\(left\);/);
  assert.match(rust, /Some\(\(x, y\)\) => builder\.position\(x, y\)/);
  assert.doesNotMatch(rust, /\.inner_size\(430\.0, 780\.0\)/, 'no fixed size that ignores the screen');
  assert.match(rust, /c\.is_ascii_alphanumeric\(\) \|\| c == '-' \|\| c == '_'/, 'only a plain id becomes a window address');
  assert.match(rust, /"\/close" => \{ if from == "main" \{ let _ = window\.hide\(\); tell_sight\(&window, false\); \} else \{ let _ = window\.close\(\); \} \}/, 'closing a chat window gives the chat back; the main window still hides to the tray');
  assert.match(rust, /if let WindowEvent::Destroyed = event \{\s*tell_detached\(&handle, Some\(&own\)\);/);
  assert.match(rust, /open_link\(&handle, &own, url, features\)/, 'each chat window\'s buttons act on that window only');
  assert.match(rust, /if url\.path\(\) == "\/files" \{ \*FILES_WINDOW/, 'the files\' own window is remembered, and a file clicked in any chat brings it to the front');
  assert.match(rust, /"\/main" => show_window\(app\),/, 'a chat window can bring the main window forward when it sends Needs you or a page there');
});

// L819: Learn in a window of its own, beside the main one, with its last size and place when they are still on a screen.
test('the Learn window: only its own key, guide-sized beside the main window, a saved place only when it is on a screen', () => {
  const rust = file('desktop/src-tauri/src/main.rs');
  assert.match(rust, /"study" if id\.is_empty\(\) => "\/study"\.to_string\(\)/, 'study takes no id, so a page cannot name another address');
  assert.match(rust, /const STUDY_SIZE: \(f64, f64\) = \(440\.0, 760\.0\);/);
  assert.match(rust, /if mx \+ mw \+ gap \+ STUDY_SIZE\.0 <= left \+ wide \{ mx \+ mw \+ gap \}/, 'right of the main window when it fits');
  assert.match(rust, /available_monitors\(\)/, 'a saved place counts only on a screen that is there now');
  assert.match(rust, /inner\.x - outer\.x/, 'placed by its own corner, so it never creeps');
  assert.match(file('ui/src/lib/detach.ts'), /if \(path === '\/study'\) return 'study:';/);
  const study = file('ui/src/components/study.tsx');
  assert.match(study, /event\.origin !== from \|\| data\?\.type !== 'rex-study'/, 'only the Study page this desk opened is heard');
  assert.match(study, /\/\^#\[\\w-\]\{1,80\}\$\/\.test\(data\.at\)/, 'the lesson it reports is a plain name, never an address');
  assert.match(study, /if \(canPopOut\(\) && isDetached\(KEY\)\) \{ popOut\(\); return; \}/, 'opening Learn again brings its window forward, never a second copy');
});

test('Split view is gone', () => {
  assert.equal(existsSync(new URL('../ui/src/features/pages/split.tsx', import.meta.url)), false);
  assert.doesNotMatch(file('ui/src/classic/rail.tsx'), /Split view/);
  assert.doesNotMatch(file('ui/src/routes/$section.tsx'), /split/i);
  assert.doesNotMatch(file('public/glass.css'), /\.sp-(grid|pane|frame)/);
});
