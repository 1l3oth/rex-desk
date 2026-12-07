import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const script = path.resolve(import.meta.dirname, '../scripts/agent-guard.mjs');
const run = (command, cwd = os.tmpdir()) => spawnSync(process.execPath, [script], { input: JSON.stringify({ cwd, tool_input: { command } }), encoding: 'utf8', windowsHide: true }).status;

test('a forced worktree removal is refused, a plain one is not', () => {
  assert.equal(run('git worktree remove --force ../x'), 2);
  assert.equal(run('git -C D:/x worktree remove ../x -f'), 2);
  assert.equal(run('git worktree remove ../x'), 0);
  assert.equal(run('git worktree remove -ff ../x'), 2);
  assert.equal(run('git -C "D:/x y" worktree remove "a b" --force'), 2);
  assert.equal(run('cat <<EOF > a.txt\nhello\nEOF\ngit worktree remove -f ../x'), 2);
  assert.equal(run('git worktree list && rm -f a.txt'), 0);
  assert.equal(run('grep -rn "git worktree remove --force" docs'), 0);
  assert.equal(run('git commit -m "never git worktree remove --force"'), 0);
  assert.equal(run(`git commit -F - <<'EOF'\ngit worktree remove --force\nEOF`), 0);
});

test('npm install is refused only where node_modules is a link', () => {
  const own = mkdtempSync(path.join(os.tmpdir(), 'guard-')), linked = mkdtempSync(path.join(os.tmpdir(), 'guard-'));
  mkdirSync(path.join(own, 'node_modules'));
  symlinkSync(path.join(own, 'node_modules'), path.join(linked, 'node_modules'), 'junction');
  assert.equal(run('npm ci', linked), 2);
  assert.equal(run('npm install zod', linked), 2);
  assert.equal(run('node -v && npm ci', linked), 2);
  assert.equal(run('echo "- run: npm ci" > ci.yml', linked), 0);
  assert.equal(run('npm --prefix . ci', linked), 2);
  assert.equal(run('npm --silent ci', linked), 2);
  assert.equal(run(`cat > README.md <<'EOF'\nnpm install\nEOF`, linked), 0);
  assert.equal(run(`$t = @'\nnpm install\n'@`, linked), 0);
  assert.equal(run('npm ci', own), 0);
  assert.equal(run('npm test', linked), 0);
});
