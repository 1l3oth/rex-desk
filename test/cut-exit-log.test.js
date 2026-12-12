import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { cutLog } from '../src/cut-log.js';
import { exitLog } from '../src/exit-log.js';

test('a connection the server cuts, or a call that ends before its answer, is logged with its reason', async () => {
  const lines = [], cuts = cutLog({ write: line => lines.push(line) });
  const server = http.createServer((request, response) => {
    const at = Date.now();
    response.once('close', () => cuts.closed(request, response, `${request.method} ${request.url}`, at));
    if (request.url === '/slow') return; // never answers: the caller hangs up
    request.resume(); request.on('end', () => response.end('ok'));
  });
  server.on('clientError', (error, socket) => cuts.clientError(error, socket));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    await new Promise(r => { const s = net.connect(port, '127.0.0.1', () => s.write('NOT HTTP AT ALL\r\n\r\n')); s.on('data', () => {}); s.on('close', r); s.on('error', r); });
    await new Promise(r => { const q = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/slow' }); q.on('error', r); q.end('{}'); setTimeout(() => { q.destroy(); setTimeout(r, 300); }, 200); });
    await new Promise(r => http.get({ port, host: '127.0.0.1', path: '/fine' }, res => { res.resume(); res.on('end', r); }));
    await new Promise(r => setTimeout(r, 200));
    assert.ok(lines.some(line => /cut a connection: HPE_/.test(line)), lines.join('\n'));
    assert.ok(lines.some(line => /ended POST \/slow after \d+ ms without its answer \(the caller closed it/.test(line)), lines.join('\n'));
    assert.ok(!lines.some(line => /\/fine/.test(line)), 'a finished call is not logged');
  } finally { server.close(); }
});

test('cut lines are capped per minute and the rest counted', () => {
  let clock = 60000 * 10; const lines = [], cuts = cutLog({ write: line => lines.push(line), perMinute: 2, now: () => clock });
  const fake = { writable: false, destroy() {} };
  for (let i = 0; i < 5; i++) cuts.clientError(Object.assign(new Error('x'), { code: 'ECONNRESET' }), fake);
  clock += 60000; cuts.clientError(Object.assign(new Error('x'), { code: 'ECONNRESET' }), fake);
  assert.equal(lines.filter(line => /cut a connection/.test(line)).length, 3);
  assert.ok(lines.some(line => /3 more cut connections last minute/.test(line)));
});

test('a server stopped from outside is named at the next start, and an exit from inside says why', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rex-exit-')), file = path.join(dir, 'server-alive.json');
  // A process that has already ended stands in for a server killed from Task Manager.
  const gone = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(file, JSON.stringify({ pid: Number(gone), version: '0.0.189', at: '2026-12-12T09:00:00.000Z' }));
  const lines = [], proc = Object.assign(new EventEmitter(), { pid: 4242, exit: code => proc.emit('exit', code) });
  const life = exitLog({ file, version: '0.0.190', write: line => lines.push(line), proc });
  assert.match(lines[0], new RegExp(`The last Rex Desk server \\(pid ${gone}, app 0\\.0\\.189, started 2026-12-12T09:00:00\\.000Z\\) ended without a line of its own`));
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).pid, 4242);
  life.because('asked to stop'); proc.exit(0);
  assert.match(lines.at(-1), /Rex Desk server exits with code 0 \(asked to stop\)/);
  assert.equal(existsSync(file), false, 'a clean exit removes the alive file, so the next start says nothing');
  const crash = [], proc2 = Object.assign(new EventEmitter(), { pid: 4343, exit: code => proc2.emit('exit', code) });
  exitLog({ file, write: line => crash.push(line), proc: proc2 });
  assert.equal(crash.length, 0);
  proc2.emit('uncaughtException', new Error('boom'));
  assert.match(crash.join('\n'), /Rex Desk server crashed: Error: boom[\s\S]*exits with code 1 \(crash\)/);
});
