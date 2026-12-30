// The commands of the installed app's own program, with a pretend one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { programsHere, startServer } from '../src/native.js';

test('programsHere reads one program a line, also one without a command line or with a tab in it', async () => {
  const asked = [], answer = 'programs\n4\t0\t0\t2500\t1048576\tSystem\t\n9\t4\t1767000000000\t0\t0\tខ្មែរ.exe\t"C:\\ខ្មែរ.exe"\t-x\n';
  const run = async (program, args) => { asked.push([program, ...args]); return Buffer.from(answer); };
  assert.deepEqual(await programsHere({ program: 'own.exe', run }), [
    { pid: 4, ppid: 0, started: 0, cpu: 2.5, mb: 1, name: 'System', cmd: '' },
    { pid: 9, ppid: 4, started: 1767000000000, cpu: 0, mb: 0, name: 'ខ្មែរ.exe', cmd: '"C:\\ខ្មែរ.exe" -x' }]);
  await programsHere({ pid: 9, program: 'own.exe', run });
  assert.deepEqual(asked, [['own.exe', '--rex-programs'], ['own.exe', '--rex-programs', '9']]);
  assert.deepEqual(await programsHere({ program: 'own.exe', run: async () => Buffer.from('programs\n') }), [], 'no such program');
});

test('startServer names the settings the new server keeps and never holds its lines open', async () => {
  const calls = [];
  const ends = code => (command, args, options) => {
    calls.push({ command, args, options }); const child = new EventEmitter();
    setImmediate(() => (code === null ? child.emit('error', new Error('gone')) : child.emit('exit', code)));
    return child;
  };
  const how = { node: 'node.exe', folder: 'C:\\Rex Desk', log: 'D:\\log.txt', names: ['PORT', 'TEMP'], env: { PORT: '1' } };
  await startServer('own.exe', how, { spawner: ends(0) });
  const [{ command, args, options }] = calls;
  assert.deepEqual([command, ...args], ['own.exe', '--rex-serve', 'node.exe', 'C:\\Rex Desk', 'D:\\log.txt', 'PORT', 'TEMP']);
  assert.deepEqual([options.stdio, options.windowsHide, options.env.PORT], ['ignore', true, '1']);
  await assert.rejects(startServer('own.exe', how, { spawner: ends(1) }), /could not start the server \(1\)/);
  await assert.rejects(startServer('own.exe', how, { spawner: ends(null) }), /gone/);
});
