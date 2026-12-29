import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cancelGithubLogin, startGithubLogin } from '../src/github.js';

// A stand-in for the GitHub CLI: it says the code and waits, as the real one does.
const cli = () => { const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: { write: () => setImmediate(() => child.stderr.emit('data', '! First copy your one-time code: ABCD-1234\nOpen this URL to continue in your web browser: https://github.com/login/device\n')) }, kill() {} }); return child; };

test('a GitHub sign-in gives the code, and opens the browser only when asked to', async () => {
  for (const browser of [true, false]) {
    const opened = [];
    try {
      const login = await startGithubLogin({ browser, run: cli, open: address => opened.push(address) });
      assert.equal(login.state, 'waiting'); assert.equal(login.code, 'ABCD-1234'); assert.equal(login.url, 'https://github.com/login/device');
      assert.deepEqual(opened, browser ? ['https://github.com/login/device'] : []);
    } finally { cancelGithubLogin(); }
  }
});
