import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { refusal } from '../scripts/agent-guard.mjs';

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

// [refused, let through], each as this computer would hear it.
// The folder by its long name: GitHub's temporary folder is given as RUNNER~1.
const checkout = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'guard-')));
mkdirSync(path.join(checkout, 'test')); writeFileSync(path.join(checkout, 'test/setup-tmp.js'), '');
const SETUP = '--import ./test/setup-tmp.js', WORK = 'D:/dev/products/rex-desk-work', TMP = `${WORK}/tmp`;
const CASES = {
  'The whole test set': [
    ['npm test', 'npm run test 2>&1 | tail -5', 'npm test -- search', `node ${SETUP} --test`, `node ${SETUP} --test test/*.test.js`,
      'npm run test:one -- "test/*.test.js"', `N=/c/nvm/node.exe; timeout 90 $N ${SETUP} --test > out.txt`],
    ['npm run test:one -- test/a.test.js', `node ${SETUP} --test test/a.test.js`, `for t in a b; do node ${SETUP} --test test/$t.test.js; done`,
      'npm run test:one -- $(grep -l wake test/*.test.js)', 'echo "npm test"', 'grep -l x test/*.test.js'],
  ],
  'A test without': [
    ['node --test test/a.test.js', 'env -u X TMP=y node.exe --test test/a.test.js 2>&1', 'node test/a.test.js', '& "C:/nvm/node.exe" --test test/a.test.js'],
    ['node --check test/a.test.js', 'node lint/check.mjs test/a.test.js', 'node --test D:/other/clock.test.mjs', 'cd D:/other && node --test test/a.test.js'],
  ],
  'This folder holds': [
    [`ls ${TMP}`, `ls -t "${TMP}/" | head -4`, 'ls /d/dev/products/rex-desk-work/tmp | tail', `cd ${TMP}; find . -name a.md`, `grep -rl word ${WORK}`,
      'Get-ChildItem D:\\dev\\products\\rex-desk-work\\tmp -Directory', `ls -d ${TMP}/*/a`, `x=$(ls ${TMP}); echo $x`, 'find D:/dev -name a'],
    [`ls ${TMP}/l1981`, `find ${TMP}/l1981 -name a.md`, `ls ${TMP}/l1981*`, `cd ${TMP} && ls l1981 && cat l1981/a.md`, `cd ${TMP}; grep -n a l1981/a.md`,
      `echo ${TMP}`, `Get-ChildItem ${WORK} -Directory`, `mkdir -p ${TMP}/one`, `cd D:/dev/products; grep -rl a --include=*.{md,js} rex-desk-site`],
  ],
  'The desktop app': [
    ['npx tauri build', 'npm run tauri -- build', 'cd desktop/src-tauri && cargo build',
      'cargo check --manifest-path desktop/src-tauri/Cargo.toml', 'cargo tauri build --manifest-path x/src-tauri/Cargo.toml'],
    ['cargo test --manifest-path D:/small/Cargo.toml', 'cat desktop/src-tauri/src/main.rs', 'gh workflow run desktop.yml', 'grep -n "tauri build" package.json'],
  ],
  'This also takes': [
    ['git add -A', 'git add .', 'git -C x add --all && git commit -m a', 'git -c a.b=c add -A .', 'cd x; git add -A; git status'],
    ['git add src/a.js', 'git add -A src test', 'git add -u', 'git add ./a.js', 'git commit -m "git add -A"', 'git --work-tree=x add -A .', 'export GIT_INDEX_FILE=i; git add -A'],
  ],
  'This ends every': [
    ['taskkill /F /IM node.exe', 'taskkill //im node.exe //f', 'Stop-Process -Name node -Force', 'Get-Process node | Stop-Process',
      'powershell -NoProfile -Command "Get-Process node | Stop-Process"', 'pkill node', 'killall node'],
    ['taskkill /PID 12 /F', 'Stop-Process -Id 12', 'Get-Process node | Select-Object Id', 'pkill -f my-run.mjs',
      'Get-Process node | Where-Object Id -eq 12 | Stop-Process', 'grep -rn "killall node" src'],
  ],
};
for (const [says, [refused, fine]] of Object.entries(CASES)) test(`refused with a sentence that says what to do: ${says}`, () => {
  for (const command of refused) assert.ok(refusal(command, checkout, true).startsWith(says), `${command} => ${refusal(command, checkout, true) || 'let through'}`);
  for (const command of fine) assert.equal(refusal(command, checkout, true), '', command);
  const texts = refused.map(command => `cat > a.md <<'EOF'\n${command}\nEOF`);
  for (const text of texts) assert.equal(refusal(text, checkout, true), '', 'only written down');
});

test('on any other computer the whole test set and a build are fine', () => {
  for (const command of ['npm test', 'npx tauri build']) assert.equal(refusal(command, checkout, false), '');
});
