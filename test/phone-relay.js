import http from 'node:http';

// The phone reaches the desk through the relay, which gives up after 30 s; this one passes everything through like it.
export function relay(target) {
  const server = http.createServer((request, response) => {
    const upstream = http.request({ host: '127.0.0.1', port: target, method: request.method, path: request.url, headers: request.headers }, reply => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response); });
    upstream.setTimeout(30000, () => { upstream.destroy(); response.writeHead(504); response.end('desk did not answer'); });
    upstream.on('error', () => response.destroy());
    request.pipe(upstream);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}
