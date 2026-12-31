import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lastDoings } from '../src/before-stop.js';
import { becomes } from './becomes.js';

const from = name => JSON.stringify(new URL(name, import.meta.url).href), SECRET = 'my-secret-words';
/** An engine with the same start and end as src/server.js, a program it starts and a copy that is still going on. */
function engine(dir, { busy = true } = {}) {
  const code = path.join(dir, 'engine.mjs');
  writeFileSync(code, `import { exitLog } from ${from('../src/exit-log.js')}; import { fileJob } from ${from('../src/before-stop.js')}; import { git } from ${from('../src/processes.js')};
    import { execFileSync } from 'node:child_process';
    const [dir, busy] = process.argv.slice(2);
    exitLog({ file: dir + '/server-alive.json', doings: dir + '/server-doings.log', version: '9.9.9' });
    process.on('message', () => process.exit(0));
    if (busy) {
      void fileJob('cloud copy of files', () => new Promise(() => {})); await fileJob('update check', async () => {});
      await git(dir, ['--version', '${SECRET}']).catch(() => {}); try { execFileSync(process.execPath, ['-e', '0', '${SECRET}']); } catch { /* only its start counts */ }
    }
    setInterval(() => {}, 1000); process.send('ready');`);
  const child = spawn(process.execPath, [code, dir, busy ? 'busy' : ''], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
  let said = ''; child.stderr.on('data', text => { said += text; });
  return { child, ready: once(child, 'message'), log: () => said };
}
const quits = async one => { const gone = once(one.child, 'exit'); one.child.send('quit'); await gone; };

test('after a hard stop the next start tells what the engine did just before, and after a normal quit nothing', { timeout: 60_000 }, async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-before-stop-')), notes = path.join(dir, 'server-doings.log'), engines = [];
  const start = more => { const one = engine(dir, more); engines.push(one); return one; }; t.after(() => { for (const one of engines) one.child.kill('SIGKILL'); });
  const first = start(); await first.ready; await becomes(() => readFileSync(notes, 'utf8'), /program: node/);
  const gone = once(first.child, 'exit'); first.child.kill('SIGKILL'); await gone;
  const second = start({ busy: false }); await second.ready;
  await becomes(() => second.log(), /Before that stop: \S+ program: node/);
  const log = second.log(); assert.match(log, /it was stopped from outside/); assert.match(log, /job: cloud copy of files started/); assert.match(log, /job: update check ended/);
  assert.match(log, /program: git(\.exe)?, asked by processes\.js/); assert.ok(!log.includes(SECRET) && !log.includes(path.basename(dir)), log);
  assert.equal(readFileSync(notes, 'utf8'), '', 'the file starts anew');
  await quits(second); assert.equal(existsSync(notes), false);
  const third = start(); await third.ready; assert.doesNotMatch(third.log(), /Before that stop|stopped from outside/);
  // The menu of the desktop app quits and restarts the engine hard, and takes this file away first (stop_server in main.rs).
  const name = 'server-alive.json', ended = once(third.child, 'exit');
  assert.ok(readFileSync(new URL('../desktop/src-tauri/src/main.rs', import.meta.url), 'utf8').includes(`remove_file(runtime.data.join("${name}"))`));
  rmSync(path.join(dir, name)); third.child.kill('SIGKILL'); await ended;
  const fourth = start({ busy: false }); await fourth.ready; await quits(fourth); assert.doesNotMatch(fourth.log(), /Before that stop|stopped from outside/);
});

test('at most 40 lines of the last two minutes, a job that still ran, and nothing that is not ours', () => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'rex-before-stop-')), 'doings.log'), at = second => new Date(1_800_000_000_000 + second * 1000).toISOString();
  const lines = [`${at(0)} job: cloud copy of files started`, `${at(1)} job: token count started`, `${at(2)} job: token count ended`, `${at(3)} program: old.exe`];
  lines.push(`${at(290)} C:\\Users\\Sam started something`);
  for (let second = 300; second < 310; second++) lines.push(`${at(second)} program: git.exe, asked by branches.js`);
  writeFileSync(file, `${lines.join('\n')}\n${at(310)} prog`);
  const told = lastDoings(file); assert.equal(told.length, 11);
  assert.match(told[0], /cloud copy of files started/); assert.ok(told.every(line => !/old\.exe|token|Sam/.test(line)));
  for (let count = 0; count < 100; count++) lines.push(`${at(311)} program: gh.exe`);
  writeFileSync(file, lines.join('\n')); assert.equal(lastDoings(file).length, 40);
  assert.deepEqual(lastDoings(`${file}.none`), []);
});
