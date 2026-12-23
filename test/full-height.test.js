import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shortView, keyboardGap } from '../ui/src/lib/full-height.ts';
import { staleBuild } from '../ui/src/lib/stale-build.ts';
import { chromium } from 'playwright';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const fake = ({ standalone = true, portrait = true, innerHeight = 812, agent = IPHONE, top = 62 } = {}) => {
  const classes = new Set(), props = new Map();
  const root = { classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); } }, style: { setProperty: (key, value) => props.set(key, value), removeProperty: key => props.delete(key) } };
  const queries = { '(display-mode: standalone)': standalone, '(orientation: portrait)': portrait };
  return { classes, props, win: { getComputedStyle: () => ({ getPropertyValue: () => `${top}px` }), innerHeight, screen: { width: 402, height: 874 }, matchMedia: query => ({ matches: Boolean(queries[query]) }), navigator: { userAgent: agent }, document: { documentElement: root } } };
};

test('an installed iPhone app whose page stops above the home bar (iOS 26+) is marked, so no bottom inset is added under the message box', () => {
  const short = fake();
  assert.equal(shortView(short.win), 62, 'screen 874, page 812: iOS draws its own strip over the last 62 px');
  assert.ok(short.classes.has('ios-short'));
  assert.equal(short.props.has('--app-h'), false, 'the shell is never made taller than the page');
  for (const [why, setup] of [['the page reaches the screen bottom', { innerHeight: 874 }], ['landscape', { portrait: false, innerHeight: 402 }], ['Safari, not installed', { standalone: false }], ['Android', { agent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' }], ['keyboard up', { innerHeight: 520 }], ['re-added with the default status bar: the page sits under the bar and reaches the bottom', { top: 0 }]]) {
    const page = fake(setup);
    assert.equal(shortView(page.win), 0, why); assert.equal(page.classes.has('ios-short'), false, why);
  }
});

test('the phone shell follows the real viewport, the short iPhone app drops the bottom inset, and the chat head has a status bar background', () => {
  const glass = readFileSync(new URL('../public/glass.css', import.meta.url), 'utf8'), head = readFileSync(new URL('../ui/src/components/chat/head.css', import.meta.url), 'utf8');
  assert.equal(glass.includes('app-h'), false, 'no forced screen height: the page cannot draw below its viewport');
  assert.match(glass, /@media \(max-width:760px\)\{html\.ios-short \.composer\{padding-bottom:8px\}html\.ios-short \.m-tabs\{padding-bottom:4px\}\}/);
  assert.match(head, /@media \(max-width:760px\)\{[\s\S]*\.stage-main\.float::before\{[^}]*height:var\(--sat,0px\);[^}]*background:var\(--canvas,var\(--bg\)\)\}/);
  assert.match(readFileSync(new URL('../ui/src/main.tsx', import.meta.url), 'utf8'), /wireFullHeight\(\);/);
});

const typingWin = ({ focus = 'TEXTAREA', type = 'text', touch = true, view = 500, inner = 874, client = 874 } = {}) => {
  const classes = new Set();
  const root = { clientHeight: client, classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); } } };
  return { classes, win: { innerHeight: inner, visualViewport: view === null ? null : { height: view }, matchMedia: q => ({ matches: q === '(pointer: coarse)' && touch }), document: { documentElement: root, activeElement: focus ? { tagName: focus, type, isContentEditable: false } : null } } };
};

test('the message box keeps a small gap while the on-screen keyboard is up, the safe-area gap otherwise', () => {
  for (const [why, setup, open] of [
    ['iPhone keyboard up (innerHeight follows the keyboard, the page does not)', { inner: 500 }, true],
    ['Android keyboard up', {}, true],
    ['not focused', { focus: '' }, false],
    ['a button has focus', { focus: 'BUTTON' }, false],
    ['a checkbox has focus', { focus: 'INPUT', type: 'checkbox' }, false],
    ['hardware keyboard, nothing covers the screen', { view: 874 }, false],
    ['desktop mouse', { touch: false }, false],
  ]) {
    const page = typingWin(setup);
    assert.equal(keyboardGap(page.win), open, why); assert.equal(page.classes.has('kb-open'), open, why);
  }
  const glass = readFileSync(new URL('../public/glass.css', import.meta.url), 'utf8');
  assert.match(glass, /@media \(max-width:760px\)\{html\.kb-open \.composer\{padding-bottom:12px\}html\.kb-open \.m-tabs\{padding-bottom:4px\}\}/);
});

test('a phone page left open on an old build loads the new one once the desk has updated', () => {
  const doc = build => ({ documentElement: { dataset: build ? { rexBuild: build } : {} } });
  const store = () => { const map = new Map(); return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) }; };
  let reloads = 0; const reload = () => { reloads++; };
  const saved = store();
  assert.equal(staleBuild('0.0.199', doc('0.0.198'), saved, reload), true);
  assert.equal(staleBuild('0.0.199', doc('0.0.198'), saved, reload), false, 'only once per build, never a loop');
  assert.equal(staleBuild('0.0.199', doc('0.0.199'), store(), reload), false);
  assert.equal(staleBuild(undefined, doc('0.0.198'), store(), reload), false);
  assert.equal(staleBuild('0.0.199', doc(''), store(), reload), false);
  assert.equal(reloads, 1);
  const query = readFileSync(new URL('../ui/src/lib/query.ts', import.meta.url), 'utf8'), server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(query, /staleBuild\(snap\?\.build\)/);
  assert.match(server, /data-rex-build="\$\{encodeURIComponent\(buildToken\(\)\)\}"/);
  assert.match(server, /build: encodeURIComponent\(buildToken\(\)\)/);
});

test('on a computer the shell fills the real page root by percentage at every text size, in the main window and in a chat window of its own', async () => {
  const glass = readFileSync(new URL('../public/glass.css', import.meta.url), 'utf8');
  assert.match(readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8'), /<div id="root">/);
  assert.match(glass, /@media \(min-width:761px\)\{#root\{height:100%\}#root>\.chat-shell\{height:100%;max-height:100%\}\}/);
  for (const rule of glass.match(/html\.detached[^{}]*\.chat-shell\{[^}]*\}/g)) assert.doesNotMatch(rule, /dvh/, 'WebKit on Linux adds the zoom to screen-height units');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const [classes, width] of [['', 1440], ['detached embed', 1000], ['detached embed', 520]]) for (const size of ['compact', 'normal', 'large']) {
      await page.setViewportSize({ width, height: 881 });
      await page.setContent(`<!doctype html><html class="${classes}" data-size="${size}"><style>*{box-sizing:border-box}body{margin:0}${glass}</style><body><div id="root"><div class="chat-shell"></div></div></body></html>`);
      const height = await page.evaluate(() => document.querySelector('.chat-shell').getBoundingClientRect().height);
      assert.ok(Math.abs(height - 881) < 1.5, `${classes || 'main window'} ${width} ${size}: ${height}`);
    }
  } finally { await browser.close(); }
});
