import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

// The left sidebar's small buttons: 32px targets on desktop (36px with compact text), 44px on phone. How big the buttons of the
// computer list really are, and how the tools fill their row, is measured in sidebar-desks.test.js.
test('the left sidebar buttons reach their touch size, the places have equal parts and the tools are as wide as their words', () => {
  const glass = read('public/glass.css'), chat = read('public/chat.css'), side = read('public/sidebar.css');
  assert.match(glass, /:root\{--hit:32px\}html\[data-size=compact\]\{--hit:36px\}/);
  assert.match(side, /\.rail \.places\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/); assert.match(side, /\.rail \.rail-tools\{[^}]*grid-template-columns:repeat\(6,minmax\(36px,auto\)\)/, 'equal parts cut "Playbook"');
  assert.match(side, /\.rail \.rail-round\{[^}]*width:36px;height:36px/, 'the filter and the + stay 32px on screen when the page is drawn smaller');
  assert.match(side, /\.rail \.rail-desk :is\(button,\[role=menuitem\]\):focus-visible\{outline:2px solid var\(--accent\)/, 'every button shows a focus ring');
  assert.match(chat, /\.m-round\{position:relative;width:44px;height:44px;/, 'phone list buttons are 44px');
});
