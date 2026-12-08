import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The Connectors tab of Settings (React): how a sign-in connector like Google Drive reads in each state, and what its buttons do.
const tab = readFileSync(new URL('../ui/src/features/settings/tab-connectors.tsx', import.meta.url), 'utf8').replace(/\r/g, '');
const parts = tab.slice(tab.indexOf('function signInParts('), tab.indexOf('\n}\n', tab.indexOf('function signInParts(')));
const km = JSON.parse(readFileSync(new URL('../public/i18n/km.json', import.meta.url), 'utf8'));

test('a sign-in connector shows Not signed in with Sign in, or Sign in again when it expired', () => {
  assert.match(parts, /<span>\{t\('Not signed in'\)\}<\/span>/);
  assert.match(parts, /data-mcp-start=\{item\.name\}>\{item\.state === 'expired' \? t\('Sign in again'\) : t\('Sign in'\)\}<\/button>/);
  assert.match(parts, /const expired = email \? t`Sign-in expired \(\$\{email\}\)` : t\('Sign-in expired'\);/, 'expired names the account when it is known');
  assert.match(parts, /<Bad title=\{email\}>\{expired\}<\/Bad>/);
  assert.doesNotMatch(parts, /dangerouslySetInnerHTML|style=\{/, 'React text only: an account email is never markup');
});

test('a connected one says who is signed in, with Switch account and Sign out; another device only signs out', () => {
  assert.match(parts, /email \? t`Signed in as \$\{email\}\. Rex Desk keeps the sign-in fresh\.` : t\('Signed in\. Rex Desk keeps the sign-in fresh\.'\)/);
  assert.match(parts, /\{item\.elsewhere \? null : <button type="button" className="btn small quiet" data-mcp-start=\{item\.name\}>\{t\('Switch account'\)\}<\/button>\}<button type="button" className="btn small quiet" data-mcp-sign-out=\{item\.name\}>\{t\('Sign out'\)\}<\/button>/);
  assert.match(parts, /item\.elsewhere && item\.state !== 'connected'\) return \{ sub: [^\n]*Finish sign-in on the computer running Rex Desk\.[^\n]*button: null \}/);
});

test('while it waits for the browser, the row links the sign-in page and offers Cancel', () => {
  assert.match(parts, /t\('Finish signing in in your browser\.'\)\} <Out href=\{item\.link\}>\{t\('Open the sign-in page'\)\}<\/Out>/);
  assert.match(parts, /data-mcp-cancel=\{item\.name\}>\{t\('Cancel'\)\}<\/button>/);
  assert.match(tab, /const Out = \(\{ href, children \}[^\n]*target="_blank" rel="noopener noreferrer"/);
});

test('adding Google Drive says to sign in next', () => {
  assert.match(tab, /t`\$\{item\.name\} answered\. Add it, then press Sign in\.`/);
  assert.match(tab, /data-cn-save disabled=\{busy\}>\{t\('Add'\)\}<\/button>/);
  assert.match(tab, /t`Agents can use \$\{item\.name\} after you sign in\.`/);
});

test('Switch account starts a sign-in; Sign out asks with the display name; a failed remote revoke says where to remove access', () => {
  assert.match(tab, /await api<any>\('\/mcp-sign-in\/start', \{ method: 'POST', data: \{ name: mcpStart \} \}\); window\.open\(url, '_blank', 'noopener'\);/);
  assert.match(tab, /entry\.server === mcpSignOut\)\?\.name \|\| \(data\.catalog\?\.items \|\| \[\]\)\.find\(\(entry: any\) => entry\.id === mcpSignOut\)\?\.name \|\| mcpSignOut/, 'the name people know, never the raw server id');
  assert.match(tab, /askConfirm\(t`Sign out of \$\{label\}\? Agents cannot use it until you sign in again\.`\)/);
  assert.match(tab, /api<any>\('\/mcp-sign-in\/sign-out', \{ method: 'POST', data: \{ name: mcpSignOut \} \}\)/);
  assert.match(tab, /outcome\?\.revocation === 'failed'\) \{ notes\[mcpSignOut!\] = \{ label, manageUrl: outcome\.manageUrl \|\| '' \};/);
  assert.match(tab, /Signed out here, but remote revoke failed\. Remove access at \$\{outcome\.manageUrl\}\./);
  assert.match(parts, /t`Signed out here, but \$\{note\.label\} could not revoke access remotely\.`/);
  assert.match(parts, /\/\^https:\\\/\\\/\/\.test\(note\.manageUrl \|\| ''\) \? <span>\{t\('Remove access in your account settings:'\)\} <Out href=\{note\.manageUrl\}>/, 'only a web address becomes a link');
  assert.match(tab, /else delete notes\[mcpSignOut!\];/, 'a clean sign-out leaves no warning');
});

test('every sign-in line has its Khmer words', () => {
  for (const key of ['Signed in as {0}. Rex Desk keeps the sign-in fresh.', 'Switch account', 'Sign out', 'Sign-in expired ({0})', 'Sign in again', 'Signed out here, but {0} could not revoke access remotely.', 'Remove access in your account settings:', 'Finish signing in in your browser.', 'Open the sign-in page'])
    assert.ok(km[key], key);
  assert.equal(km['Switch account'], 'ប្ដូរគណនី');
  assert.equal(km['Sign in again'], 'ចូលម្ដងទៀត');
});
