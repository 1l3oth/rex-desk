import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fullHeight } from '../ui/src/lib/full-height.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const fake = ({ standalone = true, portrait = true, innerHeight = 812, agent = IPHONE } = {}) => {
  const classes = new Set(), props = new Map();
  const root = { classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); } }, style: { setProperty: (key, value) => props.set(key, value), removeProperty: key => props.delete(key) } };
  const queries = { '(display-mode: standalone)': standalone, '(orientation: portrait)': portrait };
  return { classes, props, win: { innerHeight, screen: { width: 402, height: 874 }, matchMedia: query => ({ matches: Boolean(queries[query]) }), navigator: { userAgent: agent }, document: { documentElement: root } } };
};

test('an installed iPhone app fills the whole screen height when its viewport misses the top inset', () => {
  const short = fake();
  assert.equal(fullHeight(short.win), 874);
  assert.equal(short.props.get('--app-h'), '874px'); assert.ok(short.classes.has('app-h'));
  for (const [why, setup] of [['Safari, not installed', { standalone: false }], ['already full', { innerHeight: 874 }], ['landscape has no top inset', { portrait: false, innerHeight: 402 }], ['Android', { agent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' }]]) {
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
