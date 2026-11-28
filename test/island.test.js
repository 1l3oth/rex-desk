import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');

test('the island answers through the same Needs you form and API, and stays hidden with nothing waiting', () => {
  const island = read('chat-island.js'), chat = read('chat.js');
  assert.match(island, /data-interaction="\$\{esc\(item\.id\)\}" data-island-form/);
  assert.match(island, /name="decision" value="accept">\$\{t`Approve`\}/);
  assert.match(island, /name="decision" value="decline"/);
  assert.match(island, /textarea class="isl-text" name="change" data-type="string"/);
  assert.match(island, /const show = Boolean\(state\.done \|\| list\.length \|\| aloudHere\(ctx\)\)/);
  assert.match(chat, /api\(`\/interactions\/\$\{form\.dataset\.interaction\}\/answer`/);
  assert.match(chat, /syncIsland\(ctx\)/);
});

test('the working count opens a list instead of jumping to Rex Agent, and motion follows reduced motion', () => {
  assert.doesNotMatch(read('chat-glass.js'), /class="win-working" data-open/);
  const css = read('chat.css');
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.island\{transition:none\}/);
  assert.match(css, /\.island\{position:fixed;top:8px;left:50%/);
});
