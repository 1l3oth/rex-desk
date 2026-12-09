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

test('the agent filter has Working, Needs you and Stopped, one at a time, and hides empty teams (L122)', () => {
  const rail = read('chat-sidebar.js');
  for (const [state, label] of [['working', 'Working'], ['waiting', 'Needs you'], ['stopped', 'Stopped']]) assert.ok(rail.includes(`chip('${state}', t('${label}'))`), label);
  assert.match(rail, /setStates\(\{ \.\.\.states, on: states\.on === state \? '' : state \}\)/, 'pressing the chip that is on shows everyone again');
  assert.match(rail, /Boolean\(states\.on && state !== states\.on\)/);
  assert.match(rail, /if \(filtering && !members\.some\(shows\)\) return null;/, 'a team with no agent left hides its heading');
  assert.match(rail, /if \(filtering && !group\.list\.some\(shows\)\) return null;/, 'a group too');
  assert.match(rail, /const stateOf = \(agent: any\) => stopped\(agent\) \? 'stopped' : \['busy', 'replying'\]\.includes\(agent\?\.status\?\.state\) \? 'working' : agent\?\.status\?\.state === 'waiting' \? 'waiting' : '';/);
  assert.match(rail, /\(!states\.on \|\| state === states\.on\)/, 'the phone list filters the same way');
});

test('one add per section, Notifications apart from Needs you, and the computer is named in a dialog (L122)', () => {
  const rail = read('chat-sidebar.js'), naming = readFileSync(new URL('../ui/src/features/pages/name-computer.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(rail, /rail-cta/, 'no second add button under a section');
  assert.doesNotMatch(rail, /place\('notices'/, 'Notifications is no longer a row beside Needs you');
  assert.match(rail, /className="rail-bell tile" data-action="nt-panel"[^>]*>.*snap\.notices\?\.unread/);
  assert.match(rail, /place\('inbox', 'inbox', t\('Needs you'\), asks \+ tgUnread, true, t\('Replies and approvals waiting for you'\), t\('Replies and approvals'\)\)/);
  assert.doesNotMatch(rail, /newComputerCard|data-newpc/, 'no inline New computer card');
  assert.match(naming, /export function nameComputer\(\)/);
  assert.match(naming, /devices\?\.self\?\.named !== false/);
});

test('an active agent filter shows and can be cleared at every list size, desktop and phone (L122)', () => {
  const rail = read('chat-sidebar.js');
  assert.match(rail, /\{agents\.length >= 2 \|\| filtering \? <>\{tool\('search'/, 'the filter tools stay while a filter is on, whatever the list size');
  assert.match(rail, /\{states\.open \|\| states\.on \? <div className="rail-states"/, 'the chips still show while a state is on');
  assert.match(rail, /\{filtering && !anyShown \? <p className="rail-empty rail-none">\{t\('No agents match\.'\)\} <button type="button" className="rail-clear" onClick=\{\(\) => \{ setSearch\(\{ open: false, text: '' \}\); setStates\(\{ open: false, on: '' \}\); \}\}>/, 'an empty result offers Clear');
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

test('a hidden team heading really hides under the filter (L122)', () => {
  assert.match(read('glass.css'), /\.sub-sec\[hidden\]\{display:none\}/);
});

test('search and the state filter sit as two small icons in the Agents header and open on a click (L122 feedback)', () => {
  const rail = read('chat-sidebar.js');
  assert.match(rail, /useState<\{ open: boolean; text: string \}>\(\{ open: false, text: '' \}\)/, 'search is closed by default, even with many agents');
  assert.match(rail, /useState<\{ open: boolean; on: string \}>\(\{ open: false, on: '' \}\)/, 'and the state row too');
  assert.match(rail, /\{search\.open \|\| search\.text \? <label className="rail-filter">/);
  assert.match(rail, /tool\('search', SEARCH_ICON, t\('Filter agents or projects'\), search\.open \|\| Boolean\(search\.text\), Boolean\(search\.text\)\)/);
  assert.match(rail, /tool\('states', FILTER_ICON, t\('Show agents'\), states\.open \|\| Boolean\(states\.on\), Boolean\(states\.on\)\)/, 'a state in use keeps its row open and marks the icon');
  assert.match(rail, /className=\{`sec-tool\$\{isOpen \? ' open' : ''\}\$\{on \? ' on' : ''\}`\}/);
  assert.match(rail, /title=\{label\} aria-label=\{label\} aria-expanded=\{isOpen\}/);
  assert.match(rail, /agents\.length >= 2 \|\| filtering/, 'one agent needs no search');
  assert.match(rail, /\{plus\('agents', t\('New agent'\)\)\}/);
  assert.match(rail, /title=\{tip\(type, label\)\} aria-label=/, 'places are icons with their name in the tooltip');
  assert.match(read('glass.css'), /\.sec-add\{[^}]*background:var\(--accent\)/, 'the add button is the primary colour');
});

test('a search or state filter shows matching agents inside folded teams, and clearing it folds them back unchanged (0.0.135 review)', () => {
  const rail = read('chat-sidebar.js');
  assert.match(rail, /const folded = \(key: string\) => !\(key\.startsWith\('team-'\) \|\| key\.startsWith\('group-'\) \|\| key === 'agents-away'\) \|\| !filtering \? collapsed\.has\(key\) : false;/, 'a filter opens folded teams without changing the saved folds');
  assert.match(rail, /const shut = collapsed\.has\(key\) && !\(key === 'agents' && filtering\);/);
});

test('a page opened from Settings, like Devices, stays open: closing Settings does not go back over it', () => {
  const settings = readFileSync(new URL('../ui/src/classic/settings.tsx', import.meta.url), 'utf8');
  assert.match(settings, /const close = \(\) => \{ leaving\.current = window\.setTimeout\(/, 'closing waits a moment before going back');
  assert.match(settings, /const open = \(type: string, id\?: string\) => \{ clearTimeout\(leaving\.current\);/, 'opening a page cancels that step back');
});

test('a page opened from Settings, like Devices, stays open: closing Settings does not go back over it', () => {
  const settings = readFileSync(new URL('../ui/src/classic/settings.tsx', import.meta.url), 'utf8');
  assert.match(settings, /const close = \(\) => \{ leaving\.current = window\.setTimeout\(/, 'closing waits a moment before going back');
  assert.match(settings, /const open = \(type: string, id\?: string\) => \{ clearTimeout\(leaving\.current\);/, 'opening a page cancels that step back');
});
