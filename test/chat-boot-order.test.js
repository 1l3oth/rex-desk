import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// A top-level const/let/class below the top-level await is still uninitialised while openApp() runs.
test('chat.js opens the app only after every top-level value is declared', () => {
  const lines = readFileSync(new URL('../public/chat.js', import.meta.url), 'utf8').split(/\r?\n/);
  const open = lines.findIndex(line => /^try \{ await openApp\(\); \}/.test(line));
  assert.ok(open >= 0, 'the top-level openApp() call is found');
  const later = lines.slice(open + 1).map((line, index) => ({ line: open + 2 + index, text: line }))
    .filter(({ text }) => /^(const|let|class)\s/.test(text));
  assert.deepEqual(later.map(({ line, text }) => `${line}: ${text.slice(0, 40)}`), []);
});
