import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const map = readFileSync(path.join(root, 'docs/MAP.md'), 'utf8');
const named = new Set([...map.matchAll(/`([\w./-]+\.[a-z][a-z0-9]{1,4})`/g)].map(m => m[1]));
const code = /\.(js|mjs|cjs|ps1|sh)$/;

function filesIn(folder) {
  return readdirSync(path.join(root, folder)).filter(name => code.test(name)).map(name => `${folder}/${name}`);
}

test('docs/MAP.md names every code file in src, public, scripts and desktop', () => {
  const files = ['src', 'public', 'public/guides', 'scripts', 'desktop'].flatMap(filesIn);
  const missing = files.filter(file => !named.has(file));
  assert.deepEqual(missing, [], `add one line for each of these to docs/MAP.md: ${missing.join(', ')}`);
});

test('every file docs/MAP.md names still exists', () => {
  const gone = [...named].filter(file => file.includes('/') && !file.startsWith('rex-desk-api/') && !existsSync(path.join(root, file)));
  assert.deepEqual(gone, [], `docs/MAP.md names files that are gone: ${gone.join(', ')}`);
});
