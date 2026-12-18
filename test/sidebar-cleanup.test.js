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
  assert.match(rail, /Boolean\(states\.on && !state\.includes\(states\.on\)\)/);
  assert.match(rail, /if \(filtering && !members\.some\(shows\)\) return null;/, 'a team with no agent left hides its heading');
  assert.match(rail, /filtering && !group\.list\.some\(shows\) \? null : block\(/, 'a group too');
  assert.match(rail, /const stateOf = \(agent: any\) => agentStates\(snap, agent\);/, 'one source for the states (lib/live.ts)');
  assert.match(rail, /\(!states\.on \|\| state\.includes\(states\.on\)\)/, 'the phone list filters the same way');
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
  assert.match(rail, /\{search\.open \|\| search\.text \|\| states\.open \|\| states\.on \? <div className="rail-find">/, 'the filter row stays while a filter is on, whatever the list size');
  assert.match(rail, /className="sec-tool rail-find-x" onClick=\{closeFind\}/, 'and it has its own close button');
  assert.match(rail, /\{states\.open \|\| states\.on \? <div className="rail-states"/, 'the chips still show while a state is on');
  assert.match(rail, /\{filtering && !anyShown \? <p className="rail-empty rail-none">\{t\('No agents match\.'\)\} <button type="button" className="rail-clear" onClick=\{closeFind\}>/, 'an empty result offers Clear');
  assert.match(rail, /const closeFind = \(\) => \{ setSearch\(\{ open: false, text: '' \}\); setStates\(\{ open: false, on: '' \}\); \};/);
  assert.match(rail, /if \(hideEmpty && !count && states\.on !== state\) return null;/, 'on the phone a chip with nothing in it hides, and the chip that is on stays to turn off');
  assert.match(rail, /disabled=\{!count && states\.on !== state\}/, 'on the desktop an empty chip stays, disabled');
  assert.match(rail, /\|\| states\.on \? <div className="rail-states"/, 'the phone keeps its chips while a state is on');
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

test('each team or group header holds its own New agent, New group, filters and Stop clones, shown on hover (sidebar round 2)', () => {
  const rail = read('chat-sidebar.js'), css = read('glass.css');
  assert.match(rail, /useState<\{ open: boolean; text: string \}>\(\{ open: false, text: '' \}\)/, 'search is closed by default, even with many agents');
  assert.match(rail, /useState<\{ open: boolean; on: string \}>\(\{ open: false, on: '' \}\)/, 'and the state row too');
  assert.match(rail, /\{search\.open \|\| search\.text \? <label className="rail-filter">/);
  assert.doesNotMatch(rail, /section\('agents'|className="cl-stopall"><span>\{clonesCount === 1[^]*section\(/, 'no global Agents row of buttons above the list');
  assert.match(rail, /label: slug \? t`New agent in \$\{name\}` : t\('New agent'\)[^\n]*?run: \(\) => classicOpen\('agent-new', slug \|\| ''\)/, 'a team menu makes an agent in that project');
  assert.match(rail, /label: t\('New group'\)[^\n]*?run: \(\) => groupDialog\(\)/);
  assert.match(rail, /label: t\('Filter agents or projects'\)[^\n]*?run: \(\) => setSearch\(\{ open: true, text: search\.text \}\)/);
  assert.match(rail, /label: t\('Show agents'\)[^\n]*?run: \(\) => setStates\(\{ \.\.\.states, open: true \}\)/);
  assert.match(rail, /own === 1 \? t\('Stop 1 clone'\) : t`Stop \$\{own\} clones`, danger: true, run: \(\) => stopClones\(members\)/, 'Stop clones only for that team, and only when it has some');
  assert.match(rail, /clonesCount > own \?/, 'Stop all clones stays one click away from any team');
  assert.match(rail, /acts: <>\{newAgentBtn\(slug, name\)\}\{moreBtn\(name, \(\) => listItems\(members, slug, name\)\)\}<\/>/);
  assert.match(rail, /groupMenu\(group\.id, at\(event\), listItems\(group\.list, null, group\.name\)\)/, 'a group menu has the same actions under its own');
  assert.match(rail, /block\('rooms', t\('Meeting rooms'\), rooms\.length, \{ acts: plus\('rooms', t\('New meeting room'\)\) \}/, 'meeting rooms use the same header');
  assert.match(css, /\.rail \.sec\.quiet \.sec-head:hover \.sec-acts,\.rail \.sec\.quiet \.sec-head:focus-within \.sec-acts\{opacity:1\}/, 'actions show on hover and on keyboard focus');
  assert.match(css, /\.rail \.rail-scroll\{padding:0 0 8px\}/, 'rows run edge to edge, their space inside');
  assert.match(rail, /data-tip=\{count \? `\$\{name\} · \$\{count > 99 \? '99\+' : count\}` : name\} aria-label=/, 'places are icons with their name (and count) in the tooltip');
  assert.match(css, /\.sec-add\{[^}]*background:var\(--accent\)/, 'the add button is the primary colour');
});

test('a search or state filter shows matching agents inside folded teams, and clearing it folds them back unchanged (0.0.135 review)', () => {
  const rail = read('chat-sidebar.js');
  assert.match(rail, /const folded = \(key: string\) => !\(key\.startsWith\('team-'\) \|\| key\.startsWith\('group-'\) \|\| key === 'agents-away'\) \|\| !filtering \? collapsed\.has\(key\) : false;/, 'a filter opens folded teams without changing the saved folds');
  assert.match(rail, /const block = [^\n]*\n {4}const shut = folded\(key\);/);
});

test('a page opened from Settings, like Devices, stays open: closing Settings does not go back over it', () => {
  const settings = readFileSync(new URL('../ui/src/classic/settings.tsx', import.meta.url), 'utf8');
  assert.match(settings, /const close = \(\) => \{\s+if \(leaving\.current \|\| !location\.hash\.startsWith\('#\/settings'\)\) return;/, 'a close already on its way is not sent again');
  assert.match(settings, /leaving\.current = window\.setTimeout\(\(\) => \{ if \(history\.length > 1\) history\.back\(\);/, 'closing waits a moment before going back');
  assert.match(settings, /const open = \(type: string, id\?: string\) => \{ clearTimeout\(leaving\.current\);/, 'opening a page cancels that step back');
});
