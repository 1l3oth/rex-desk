import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { holdIdleConnections } from '../src/keep-alive.js';

// Two calls on one socket with a quiet gap longer than Node's 5 s default: the second must still be answered on the same socket.
const twoCalls = (port, gap) => new Promise((resolve) => {
  const socket = net.connect(port, '127.0.0.1'); let data = '', closed = false;
  const ask = () => socket.write('POST /mcp HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\n{}');
  socket.on('data', chunk => { data += chunk; });
  socket.on('close', () => { closed = true; });
  socket.on('error', () => {});
  socket.on('connect', () => { ask(); setTimeout(() => { if (!closed) ask(); setTimeout(() => { socket.destroy(); resolve({ answers: (data.match(/HTTP\/1\.1 200/g) || []).length, closed }); }, 300); }, gap); });
});

test('an idle tool connection is kept open past 5 s, so the next call is not reset (ECONNRESET 1 in 6)', async () => {
  const handler = (q, s) => { q.resume(); q.on('end', () => s.end('ok')); };
  const plain = http.createServer(handler), held = holdIdleConnections(http.createServer(handler));
  for (const s of [plain, held]) await new Promise(r => s.listen(0, '127.0.0.1', r));
  plain.keepAliveTimeout = 300; // stands in for Node's 5 s default, so the test is fast
  try {
    assert.ok(held.keepAliveTimeout >= 60_000);
    const [before, after] = await Promise.all([twoCalls(plain.address().port, 2000), twoCalls(held.address().port, 2000)]);
    assert.deepEqual(before, { answers: 1, closed: true }, 'a short idle limit closes the socket under the client');
    assert.deepEqual(after, { answers: 2, closed: false });
  } finally { for (const s of [plain, held]) { s.closeAllConnections(); s.close(); } }
});
