import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Reads the real Settings map from the React Settings (ui/src/features/settings) and fails if the guide misses a page id.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const settings = ['ctx.ts', 'dialog.tsx'].map(name => readFileSync(path.join(root, 'ui', 'src', 'features', 'settings', name), 'utf8')).join('\n');
const guide = readFileSync(path.join(root, 'skills', 'rex-desk-guide', 'SKILL.md'), 'utf8');

function settingsPageIds() {
  const ids = new Set();
  const parts = /const PARTS: [^=]*= \{([^}]*)\};/.exec(settings);
  assert.ok(parts, 'PARTS not found in ui/src/features/settings; update this test if the Settings map moved.');
  for (const match of parts[1].matchAll(/'([a-z]+)'/g)) ids.add(match[1]);
  const sections = /const SECTIONS[^\n]*= \[([\s\S]*?)\n\];/.exec(settings);
  assert.ok(sections, 'SECTIONS not found in ui/src/features/settings.');
  for (const match of sections[1].matchAll(/\[\s*'([a-z]+)'/g)) ids.add(match[1]);
  return [...ids].sort();
}

test('the rex-desk-guide skill names every Settings page and tab', () => {
  const ids = settingsPageIds();
  assert.ok(ids.length >= 10, `expected the Settings map to have many pages, found ${ids.length}`);
  // Each id must appear as a backticked token, so the match is exact and not a chance substring.
  const missing = ids.filter(id => !guide.includes('`' + id + '`'));
  assert.deepEqual(missing, [], `the rex-desk-guide skill is missing these Settings pages: ${missing.join(', ')}. Add each (as \`id\`) to skills/rex-desk-guide/SKILL.md.`);
});
