import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

// The left sidebar's small buttons: 32px targets on desktop (36px with compact text), 44px on phone, and both icon rows
// spread evenly with the same space at each end as between the icons.
test('the left sidebar buttons reach their touch size and both icon rows are spread evenly', () => {
  const glass = read('public/glass.css'), chat = read('public/chat.css');
  assert.match(glass, /:root\{--hit:32px\}html\[data-size=compact\]\{--hit:36px\}/);
  assert.match(glass, /\.places \.place:not\(\.tile\),\.rail-tools \.tool,\.rail \.sec-tool,\.rail \.sec-add\{min-width:var\(--hit\);min-height:var\(--hit\)\}/);
  assert.match(glass, /\.rail \.places,\.rail-tools\{flex-wrap:nowrap;justify-content:space-evenly;gap:0;padding-left:0;padding-right:0\}/);
  assert.match(glass, /\.sec-add:focus-visible\{outline:2px solid var\(--accent\)/, 'the quiet + buttons show a focus ring');
  assert.match(chat, /\.m-round\{position:relative;width:44px;height:44px;/, 'phone list buttons are 44px');
});
