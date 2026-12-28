import { source } from './ui-source.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => source(name);

test('a sidebar redraw keeps an open profile menu, its focus, and draws what changed once it closes (L122)', () => {
  // React redraws only what changed, so an open profile menu and the focused button stay as they are while the list updates.
  const rail = read('chat-sidebar.js'), profile = readFileSync(new URL('../ui/src/classic/profile.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(rail, /\.innerHTML = /, 'the sidebar is never redrawn as one block of HTML');
  assert.match(profile, /<div className="pf-menu" id="pf-menu" role="menu" aria-label=\{t\('Account and settings'\)\} hidden=\{!open\}>/, 'the menu stays open across updates');
});

// The filter of the computer list is pressed in sidebar-desks.test.js.
test('the filter of the phone list has Working, Needs you and Stopped, one at a time (L122)', () => {
  const rail = read('chat-sidebar.js');
  for (const [state, label] of [['working', 'Working'], ['waiting', 'Needs you'], ['stopped', 'Stopped']]) assert.ok(rail.includes(`chip('${state}', t('${label}'))`), label);
  assert.match(rail, /setStates\(\{ \.\.\.states, on: states\.on === state \? '' : state \}\)/, 'pressing the chip that is on shows everyone again');
  assert.match(rail, /const stateOf = \(agent: any\) => stopped\(agent\) \? 'stopped' : \['busy', 'replying'\]\.includes\(agent\?\.status\?\.state\) \? 'working' : agent\?\.status\?\.state === 'waiting' \? 'waiting' : '';/);
  assert.match(rail, /\(!states\.on \|\| state === states\.on\)/);
});

test('one add for the list, Notifications apart from Needs you, and the computer is named in a dialog (L122)', () => {
  const rail = read('chat-sidebar.js'), naming = readFileSync(new URL('../ui/src/features/pages/name-computer.ts', import.meta.url), 'utf8');
  assert.equal(rail.match(/data-spot="add"/g)?.length, 1, 'one + for the whole list');
  assert.doesNotMatch(rail, /place\('notices'/, 'Notifications is no longer a row beside Needs you');
  assert.match(rail, /className="rail-bell tile" data-action="nt-panel"[^>]*>.*snap\.notices\?\.unread/);
  assert.match(rail, /type: 'inbox', icon: RAIL\.needs, name: t\('Needs you'\), count: inLine, warn: true, hint: t\('Replies and approvals'\)/);
  assert.doesNotMatch(rail, /newComputerCard|data-newpc/, 'no inline New computer card');
  assert.match(naming, /export function nameComputer\(\)/);
  assert.match(naming, /devices\?\.self\?\.named !== false/);
});

test('an active filter of the phone list shows and can be cleared at every list size (L122)', () => {
  const rail = read('chat-sidebar.js');
  assert.match(rail, /disabled=\{!count && states\.on !== state\}/, 'the chip that is on stays enabled to turn off');
  assert.match(rail, /agents\.length > 3 \|\| states\.on \? <div className="rail-states"/, 'the phone keeps its chips while a state is on');
  assert.match(rail, /<p className="m-none">\{t\('No chat matches\.'\)\} <button type="button" className="rail-clear" onClick=\{\(\) => \{ setPhoneFind\(''\); setStates\(\{ open: false, on: '' \}\); \}\}>/);
});

test('a sidebar redraw keeps focus on the button that had it, like the profile button after Escape (L122)', () => {
  const profile = readFileSync(new URL('../ui/src/classic/profile.tsx', import.meta.url), 'utf8');
  assert.match(profile, /if \(event\.key === 'Escape'\) \{ event\.preventDefault\(\); setOpen\(false\); foot\.current\?\.querySelector<HTMLElement>\('\.pf-trigger'\)\?\.focus\(\); \}/, 'Escape puts focus on the profile button');
});

test('the desktop app shows one Notifications bell (L122)', () => {
  assert.match(read('glass.css'), /html\.has-win-bar \.rail-bell\{display:none\}/);
  assert.match(read('chat-notices.js'), /\.find\(item => item\.getClientRects\(\)\.length\)/, 'the pane opens under the bell that shows');
});

test('a state filter shows matching agents inside folded groups on the phone, and clearing it folds them back unchanged (0.0.135 review)', () => {
  const rail = read('chat-sidebar.js');
  assert.match(rail, /const folded = \(key: string\) => collapsed\.has\(key\) && !states\.on;/, 'a filter opens folded groups without changing the saved folds');
});

test('a page opened from Settings, like Devices, stays open: closing Settings does not go back over it', () => {
  const settings = readFileSync(new URL('../ui/src/classic/settings.tsx', import.meta.url), 'utf8');
  assert.match(settings, /const close = \(\) => \{\s+if \(leaving\.current \|\| !location\.hash\.startsWith\('#\/settings'\)\) return;/, 'a close already on its way is not sent again');
  assert.match(settings, /leaving\.current = window\.setTimeout\(\(\) => \{ if \(history\.length > 1\) history\.back\(\);/, 'closing waits a moment before going back');
  assert.match(settings, /const open = \(type: string, id\?: string\) => \{ clearTimeout\(leaving\.current\);/, 'opening a page cancels that step back');
});
