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
  assert.match(island, /if \(state\.open && !island\.contains\(event\.target\)[^\n]*\) fold\(\);[\s\S]*?\}, true\);/, 'caught on the way down, so no panel can stop it');
  assert.match(island, /document\.activeElement\?\.tagName === 'IFRAME'\) fold\(\)/, 'a press in a frame folds it too');
  assert.match(island, /if \(state\.open\) fold\(\);/, 'Esc');
  assert.match(island, /mouseenter', \(\) => \{ if \(!state\.open && !state\.folded/, 'hover does not open it after a fold');
  assert.match(island, /state\.seen = new Set\(\[\.\.\.\(state\.seen \|\| \[\]\), \.\.\.ids\]\)/, 'a refresh of the same ask does not open it again');
  assert.match(island, /if \(fresh >= 0\) \{ state\.open = true; state\.folded = false;/, 'a new ask opens it');
});

test('a review ask shows its pictures as thumbnails from the same files Needs you shows, opens them large, and Esc closes the picture before it folds', () => {
  const island = read('chat-island.js').replace(/\r\n/g, '\n'), viewer = read('chat-viewer.js'), css = read('chat.css'), km = JSON.parse(read('i18n/km.json'));
  // The cause: the island drew only the question for a review ask and never its request.pictures.
  assert.match(island, /<p class="isl-q">\$\{esc\(plain\(item\.title\)\)\}<\/p>\$\{shots\(ctx, item\)\}\$\{actions\(/);
  assert.match(island, /pictures = \(item\.request\?\.pictures \|\| \[\]\)\.filter\(picture => picture\?\.url\)/, 'the same list and links Needs you uses');
  assert.doesNotMatch(island, /fetch\(|\/api\//, 'no new route: the pictures load from the same /artifacts links');
  assert.ok(island.includes(String.raw`const sideOf = title => /\bbefore\b/i.test(title) ? t('Before') : /\bafter\b/i.test(title) ? t('After') : '';`), 'labels only when the picture says');
  assert.match(island, /const room = images\.length > SHOWN \? SHOWN - 1 : SHOWN;/, 'one row at most');
  assert.match(island, /picture\.page \? `data-page-open=/, 'a page keeps its Open');
  assert.match(island, /gone\.textContent = t\('Not on this computer yet'\)/, 'a picture that does not load says so');
  assert.match(island, /openImage\(pic\.dataset\.islandPic, askPictures\(ctx\)\)/);
  assert.match(viewer, /const all = Array\.isArray\(scope\) \? scope :/);
  assert.match(island, /if \(document\.getElementById\('img-viewer'\)\?\.open\) return;/, 'Esc closes the big picture first');
  assert.match(island, /!event\.target\.closest\?\.\('#img-viewer'\)\) fold\(\);/, 'a press in the big picture does not fold the island');
  assert.match(css, /\.isl-shots\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  for (const text of ['Before', 'After', 'Picture', 'Open picture', '{0} more pictures', 'Not on this computer yet']) assert.ok(km[text], text);
});
