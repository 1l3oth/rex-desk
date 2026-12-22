import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRepo, fixedModels } from '../scripts/model-ids-check.mjs';

test('no fixed model name is written anywhere in the app', () => assert.deepEqual(checkRepo(), []));

test('a new fixed model name is caught, and names that follow the newest one are not', () => {
  for (const line of ["{ id: 'claude-opus-5-5' }", "label: 'Sonnet 5.6'", "model = 'gpt-6-luna'", "'google/gemini-2.5-flash'", "['qwen3:8b', 5e9]", "'anthropic/claude-haiku-4.5'"]) assert.ok(fixedModels(line).length, line);
  for (const line of ["model: 'sonnet'", "'~google/gemini-flash-latest'", "'~anthropic/claude-sonnet-latest'", 'Claude Code 2.1.330', "provider === 'codex'"]) assert.deepEqual(fixedModels(line), [], line);
});
