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

test('a press outside or Esc folds the island even while a change is typed, keeps the text, and only a click or a new ask opens it again', () => {
  const island = read('chat-island.js').replace(/\r\n/g, '\n');
  // The cause: with the Change box focused, the fold was noted as drawn before the box check returned, so it never drew.
  const draw = island.slice(island.indexOf('export function syncIsland'), island.indexOf('function setOpen'));
  assert.ok(draw.indexOf("document.activeElement.tagName === 'TEXTAREA') return;") < draw.indexOf('state.sig = sig;'), 'the box check comes before the drawing is noted');
  assert.match(island, /if \(!open && island\.contains\(document\.activeElement\)\) document\.activeElement\.blur\(\);/, 'focus leaves the island when it folds');
  assert.doesNotMatch(island.slice(island.indexOf('function setOpen'), island.indexOf('const fold')), /state\.change = ''/, 'folding keeps the Change box');
  assert.match(island, /state\.drafts\[state\.change\] = event\.target\.value/);
  assert.match(island, /\$\{esc\(state\.drafts\[item\.id\] \|\| ''\)\}<\/textarea>/, 'the typed text comes back');
  assert.match(island, /if \(state\.open && !island\.contains\(event\.target\)\) fold\(\);[\s\S]*?\}, true\);/, 'caught on the way down, so no panel can stop it');
  assert.match(island, /document\.activeElement\?\.tagName === 'IFRAME'\) fold\(\)/, 'a press in a frame folds it too');
  assert.match(island, /if \(state\.open\) fold\(\);/, 'Esc');
  assert.match(island, /mouseenter', \(\) => \{ if \(!state\.open && !state\.folded/, 'hover does not open it after a fold');
  assert.match(island, /state\.seen = new Set\(\[\.\.\.\(state\.seen \|\| \[\]\), \.\.\.ids\]\)/, 'a refresh of the same ask does not open it again');
  assert.match(island, /if \(fresh >= 0\) \{ state\.open = true; state\.folded = false;/, 'a new ask opens it');
});
