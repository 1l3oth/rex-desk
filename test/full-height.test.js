import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fullHeight, keyboardGap } from '../ui/src/lib/full-height.ts';
import { staleBuild } from '../ui/src/lib/stale-build.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const fake = ({ standalone = true, portrait = true, innerHeight = 812, agent = IPHONE } = {}) => {
  const classes = new Set(), props = new Map();
  const root = { classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); } }, style: { setProperty: (key, value) => props.set(key, value), removeProperty: key => props.delete(key) } };
  const queries = { '(display-mode: standalone)': standalone, '(orientation: portrait)': portrait };
  return { classes, props, win: { innerHeight, screen: { width: 402, height: 874 }, matchMedia: query => ({ matches: Boolean(queries[query]) }), navigator: { userAgent: agent }, document: { documentElement: root } } };
};

test('an installed iPhone app fills the whole screen height when its viewport misses the top inset', () => {
  const short = fake();
  const full = fake({ innerHeight: 874 });
  assert.equal(fullHeight(full.win), 874, 'iOS can report the full innerHeight while 100dvh still misses the top inset');
  assert.ok(full.classes.has('app-h'));
  assert.equal(fullHeight(fake({ portrait: false, innerHeight: 402 }).win), 402, 'landscape takes the short side');
  assert.equal(fullHeight(short.win), 874);
  assert.equal(short.props.get('--app-h'), '874px'); assert.ok(short.classes.has('app-h'));
  for (const [why, setup] of [['Safari, not installed', { standalone: false }], ['Android', { agent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' }]]) {
    const page = fake(setup);
    assert.equal(fullHeight(page.win), 0, why); assert.equal(page.classes.has('app-h'), false, why); assert.equal(page.props.has('--app-h'), false, why);
  }
});

test('the phone shell, Settings and the image viewer use that height, and the chat head has a status bar background', () => {
  const glass = readFileSync(new URL('../public/glass.css', import.meta.url), 'utf8'), head = readFileSync(new URL('../ui/src/components/chat/head.css', import.meta.url), 'utf8');
  for (const part of ['html.app-h .chat-shell', 'html.app-h[data-size] .chat-shell', 'html.app-h .settings-pop', 'html.app-h .iv']) assert.ok(glass.includes(part), part);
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
  assert.match(glass, /@media \(max-width:760px\)\{html\.kb-open \.composer\{padding-bottom:6px\}html\.kb-open \.m-tabs\{padding-bottom:4px\}\}/);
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
