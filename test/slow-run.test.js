import test from 'node:test';
import assert from 'node:assert/strict';
import { opensBrowser } from './slow-run.mjs';

test('a test counts as a browser test when it opens one itself or through a helper beside it', () => {
  const files = {
    'own.test.js': 'import { chromium } from \'playwright\';', 'helped.test.js': 'import { open } from \'./desk.js\';', 'desk.js': 'import { a } from \'./deep.js\';',
    'deep.js': 'import { b } from \'./desk.js\';\nconst { chromium } = await import(\'playwright\');', 'plain.test.js': 'import { temporary } from \'./helpers.js\';', 'helpers.js': '',
  };
  const read = name => files[name] || '';
  assert.deepEqual(['own.test.js', 'helped.test.js', 'plain.test.js'].map(name => opensBrowser(name, read)), [true, true, false]);
});
