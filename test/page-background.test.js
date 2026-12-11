import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('a page opened in its own window shows on white, as in a normal browser, never on the app dark color', () => {
  const main = read('desktop/src-tauri/src/main.rs');
  const opener = main.slice(main.indexOf('fn open_link('), main.indexOf('fn server_running('));
  assert.match(opener, /\.background_color\(page_background\(&url\)\)/, 'the page window takes its color from page_background');
  const pick = main.match(/fn page_background\([\s\S]*?\n\}/)[0];
  assert.match(pick, /url\.path\(\) == "\/files"/, 'only Rex Desk\'s own file window keeps the dark color');
  assert.match(pick, /else \{ tauri::window::Color\(255, 255, 255, 255\) \}/, 'any other page (an agent report, an HTML file) gets white behind it');
});

test('the file window preview frame is light, so a dark page with no background paints its own dark backdrop in the dark theme', () => {
  const rule = read('public/chat.css').match(/\.fw-frame\{[^}]*\}/)[0];
  assert.match(rule, /color-scheme:light/, rule);
  assert.match(read('public/chat.css').match(/\.pv-frame\{[^}]*\}/)[0], /color-scheme:light/);
});
