// Starts and stops the program of live-page-program.js on a free port.
import { fork } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const PROGRAM = fileURLToPath(new URL('./live-page-program.js', import.meta.url));
const freePort = () => new Promise(done => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => done(port)); }); });

export async function pageProgram(desk = '') {
  const port = await freePort(), address = `http://127.0.0.1:${port}/`;
  let child = null;
  const start = (as = '') => new Promise(done => { child = fork(PROGRAM, [String(port), desk, as], { execArgv: [], windowsHide: true }); child.once('message', done); });
  const stop = () => new Promise(done => { if (!child) { done(); return; } child.once('exit', done); child.kill(); child = null; });
  await start();
  // start('as-desk'): it answers like a Rex Desk of its own.
  return { port, address, start, stop, asked: async () => (await fetch(`${address}seen`)).json() };
}
