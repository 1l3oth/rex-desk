// The agent browser's only way to the network. A page moves on by itself (links, redirects, frames, scripts),
// so an address is judged where the connection is made, not where the agent typed it.
import http from 'node:http';
import net from 'node:net';
import { lookup as resolve } from 'node:dns/promises';
import { pipeline } from 'node:stream';
import { networkInterfaces } from 'node:os';

const family = address => net.isIPv6(address) ? 'ipv6' : 'ipv4';
const subnets = list => { const block = new net.BlockList(); for (const [address, bits] of list) block.addSubnet(address, bits, family(address)); return block; };
// A BlockList also matches the IPv4-mapped IPv6 spelling of an IPv4 address.
const LOOPBACK = subnets([['127.0.0.0', 8], ['0.0.0.0', 8], ['::1', 128], ['::', 128]]);
const NETWORK = subnets([['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['fc00::', 7], ['fe80::', 10]]);
const listed = (block, address) => block.check(address, family(address));
const bare = address => String(address).replace(/^\[|\]$/g, '');
const REFUSED = 'Rex Desk does not let the agent browser open this address.';

function thisComputer(address) {
  if (listed(LOOPBACK, address)) return true;
  const own = new net.BlockList();
  for (const each of Object.values(networkInterfaces()).flat()) own.addAddress(each.address, family(each.address));
  return listed(own, address);
}

// The addresses to connect to, or null when the browser may not. Every address a name stands for is judged.
// ownPorts: where Rex Desk itself answers, refused under any name. local: this browser may open the preview and the local network.
export async function judge(host, port, { ownPorts, local, lookup = resolve }) {
  const name = bare(host);
  const found = net.isIP(name) ? [{ address: name, family: net.isIP(name) }] : await lookup(name, { all: true });
  const addresses = found.map(each => bare(each.address));
  const here = addresses.some(thisComputer);
  if (here && ownPorts.includes(port)) return null;
  if (!local && (here || addresses.some(address => listed(NETWORK, address)))) return null;
  return found;
}

// Connects to the addresses that were judged, so a name cannot answer differently the second time.
const pinned = found => ({ autoSelectFamily: true, lookup: (name, options, done) => options.all ? done(null, found) : done(null, found[0].address, found[0].family) });

export async function openGate({ ownPorts, local = false, lookup }) {
  const sockets = new Set();
  const allowed = url => judge(url.hostname, Number(url.port) || 80, { ownPorts: ownPorts(), local, lookup });
  const refuse = (response, status = 403) => { response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' }); response.end(REFUSED); };
  const shut = (socket, status = '403 Forbidden') => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);

  const server = http.createServer(async (request, response) => {
    let url, found;
    // Only a request through a proxy names the whole address; a bare path, as one to the gate itself, goes nowhere.
    try { url = new URL(request.url); found = await allowed(url); } catch { return refuse(response, 502); }
    if (!found) return refuse(response);
    const out = http.request({ host: bare(url.hostname), port: Number(url.port) || 80, method: request.method, path: url.pathname + url.search, headers: request.headers, agent: false, ...pinned(found) },
      got => {
        // A website chooses its reply; one that cannot be sent on must not throw out of here and end Rex Desk.
        try { response.writeHead(got.statusCode, got.headers); } catch { got.destroy(); return refuse(response, 502); }
        pipeline(got, response, () => {});
      });
    out.on('error', () => response.headersSent ? response.destroy() : refuse(response, 502));
    response.on('close', () => out.destroy());
    request.pipe(out);
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.on('connect', async (request, socket, head) => {
    socket.on('error', () => {});
    let url, found;
    try { url = new URL(`http://${request.url}`); found = await allowed(url); } catch { return shut(socket, '502 Bad Gateway'); }
    if (!found) return shut(socket);
    const out = net.connect({ host: bare(url.hostname), port: Number(url.port) || 80, ...pinned(found) }, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) out.write(head);
      socket.pipe(out).pipe(socket);
    });
    sockets.add(out);
    out.on('close', () => { sockets.delete(out); socket.destroy(); });
    out.on('error', () => socket.destroy());
    socket.on('close', () => out.destroy());
  });
  await new Promise((done, failed) => { server.once('error', failed); server.listen(0, '127.0.0.1', done); });
  server.unref();
  const { port } = server.address();
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise(done => { for (const socket of sockets) socket.destroy(); server.close(() => done()); }),
  };
}
