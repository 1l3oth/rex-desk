// A style like ".field:has(> input) > :not(small)" lets the browser work out the style of the whole page again at each change of the page:
// a chat at work then kept one processor core busy all day (12-30). What comes after a :has() must be found by its own class.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.join(import.meta.dirname, '..'), FOLDERS = ['public', 'ui/src/styles'];
// There are hundreds of these on a page. A rare one (small, time, svg) costs little.
const COMMON = /^(\*|div|span|p|a|i|b|li|button|img)?(::?[\w-]+)*$/;
// Without what stands in brackets a space or a comma always parts two pieces.
const BRACKETS = /:(?:not|is|where|has|nth-[\w-]+)\([^()]*\)|\[[^\]]*\]/g;
function markOf(piece) {
  if (piece.startsWith(':has')) return '§';
  return piece.startsWith('[') ? '¤' : '';
}
function withoutBrackets(text) {
  const next = text.replace(BRACKETS, markOf);
  return next === text ? text : withoutBrackets(next);
}
export function slowOnes(css) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, ''), found = [];
  for (const [, heads] of plain.matchAll(/([^{};]+)\{/g)) {
    if (!heads.includes(':has(')) continue;
    for (const head of withoutBrackets(heads).split(',')) {
      const parts = head.trim().split(/[\s>+~]+/), last = parts.pop();
      if (parts.some(part => part.includes('§')) && COMMON.test(last.replace('§', ''))) found.push(heads.trim());
    }
  }
  return found;
}

test('the check sees a slow style and leaves the others alone', () => {
  const slow = ['.a:has(> input:not([type=checkbox]), > .b) > :not(span:not(.c)):not(small)', '.a:has(.b) *', '.a:has(.b) > span', '.x, .a:has(.b) div::before'];
  for (const head of slow) assert.equal(slowOnes(`${head}{color:red}`).length, 1, head);
  const fine = ['.a:has(> .b)', '.a:has(.b) .c', '.a:has(.b) > span.c', '.a:has(.b) small', '.a > :not(small)', 'html:has(.b)', '.a:has(> .b, > i), .c > span', '.a:has(.b) [data-c]'];
  for (const head of fine) assert.deepEqual(slowOnes(`${head}{color:red}`), [], head);
});

test('no style makes the browser work out the whole page at every change', () => {
  const found = FOLDERS.flatMap(folder => readdirSync(path.join(ROOT, folder)).filter(name => name.endsWith('.css'))
    .flatMap(name => slowOnes(readFileSync(path.join(ROOT, folder, name), 'utf8')).map(head => `${folder}/${name}: ${head}`)));
  assert.deepEqual(found, [], 'give the last part of these a class of its own');
});

// Small and seldom drawn: icons, and the frames of one look.
const KNOWN = new Set(['--ic', '--frame', '--frame-mine', '--leaf']);
/** Pictures kept in a variable: at each small change the browser takes such a picture for a new one and draws all that wears it again. */
export function picturesInVariables(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*[^;{}"']*url\(/g)].map(([, name]) => name).filter(name => !KNOWN.has(name));
}

test('no style keeps a picture in a variable', () => {
  assert.deepEqual(picturesInVariables('.a{--stone:url("data:x;y");color:red}.b{--two:red url(a.svg)}'), ['--stone', '--two']);
  assert.deepEqual(picturesInVariables('.a{--c:red;background:url(a.svg)}.b{--ic:url(b.svg)}/* --x:url(c) */'), []);
  const found = FOLDERS.flatMap(folder => readdirSync(path.join(ROOT, folder)).filter(name => name.endsWith('.css'))
    .flatMap(name => picturesInVariables(readFileSync(path.join(ROOT, folder, name), 'utf8')).map(head => `${folder}/${name}: ${head}`)));
  assert.deepEqual(found, [], 'write the picture out in background-image');
});
