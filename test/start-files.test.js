import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ClaudeRunner } from '../src/runners.js';
import { onceEach } from '../src/start-files.js';
import { temporary } from './helpers.js';

const TALK = '38316d9a-c2af-43a8-8ed9-fdd689cdf271', LINE = `export SKILL_SESSION_ID='${TALK}'\n`;

test('500 turns with a start step that adds the same line: the start-up file stays short', async () => {
  const cwd = temporary('start-files'), config = path.join(cwd, 'account'), folder = path.join(config, 'session-env', TALK), file = path.join(folder, 'sessionstart-hook-0.sh');
  mkdirSync(folder, { recursive: true });
  const start = () => new ClaudeRunner({ sdk: {}, run: { id: 'r', provider: 'claude', sessionId: TALK }, cwd, agentEnv: { CLAUDE_CONFIG_DIR: config }, token: 't', mcpUrl: 'http://127.0.0.1:9/mcp' }).setup();
  writeFileSync(file, LINE.repeat(497));
  for (let turn = 0; turn < 3; turn++) { await start(); appendFileSync(file, LINE); assert.equal(readFileSync(file, 'utf8'), LINE.repeat(2)); }
  assert.deepEqual(readdirSync(folder), ['sessionstart-hook-0.sh'], 'nothing is left beside it');

  const other = `${LINE}${LINE}source ~/tools.sh\n`; writeFileSync(file, other); await start();
  assert.equal(readFileSync(file, 'utf8'), other, 'a file with anything else is not touched');
});

test('each repeated plain line stays once, the last one, and all else stays as it is', () => {
  assert.equal(onceEach("A=1\nexport B='x y'\nA=2\nA=1\n"), "export B='x y'\nA=2\nA=1\n", 'the last value still wins');
  assert.equal(onceEach('A=1\r\nA=1\r\n'), 'A=1\r\n');
  for (const text of ['', 'A=1\nB=2\n', 'export PATH="$PATH:/x"\nexport PATH="$PATH:/x"\n', 'A=$(date)\nA=$(date)\n', "A='one\ntwo'\nA='one\ntwo'\n", 'A=1; rm x\nA=1; rm x\n', 'if true; then\nA=1\nA=1\nfi\n']) assert.equal(onceEach(text), text);
});
