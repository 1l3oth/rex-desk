import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

function listen(address) {
  const seen = [];
  const request = http.get(`${address}/api/events`, { headers: { 'x-rex-desk': '1', accept: 'text/event-stream' } }, response => {
    response.setEncoding('utf8');
    let buffer = '';
    response.on('data', chunk => { buffer += chunk; for (let at = buffer.indexOf('\n\n'); at >= 0; at = buffer.indexOf('\n\n')) { const block = buffer.slice(0, at); buffer = buffer.slice(at + 2); if (/^event: change/m.test(block)) seen.push(JSON.parse(block.match(/^data: (.*)$/m)[1])); } });
  });
  return { seen, stop: () => request.destroy() };
}

test('a change event names the chat a new message belongs to, and other changes name none', async t => {
  const app = await createApp({ dataDirectory: temporary('change-events'), port: 0, requireAccount: false, runnerFactory: () => ({ start: async () => {}, interrupt() {}, close() {} }) });
  t.after(() => app.close());
  const stream = listen(app.address);
  t.after(() => stream.stop());
  await new Promise(done => setTimeout(done, 300));
  app.store.event('run-a', 'human-message', { text: 'hi' });
  app.store.put('sidebar', 'main', { agents: {} });
  for (let i = 0; i < 50 && stream.seen.length < 2; i++) await new Promise(done => setTimeout(done, 50));
  assert.ok(stream.seen.some(data => data.runId === 'run-a'), 'the message names its chat');
  assert.ok(stream.seen.some(data => !data.runId), 'a change that is not a message names no chat');
  const from = stream.seen.length; app.store.put('run', 'run-b', { id: 'run-b', role: 'task', state: 'finished', createdAt: new Date().toISOString() });
  for (let i = 0; i < 50 && stream.seen.length <= from; i++) await new Promise(done => { setTimeout(done, 50); });
  assert.deepEqual(stream.seen.slice(from), [{ activity: true }], 'the record of a turn is no message: no open chat is read again for it');
});
