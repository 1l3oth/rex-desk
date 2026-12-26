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
// 100.64/10 is where a Tailscale network lives.
const PRIVATE = [['10.0.0.0', 8], ['100.64.0.0', 10], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]];
// 64:ff9b:: carries an IPv4 address inside. Only the private ones are refused: an IPv6-only network reaches every website that way.
const WRAPPED = [['127.0.0.0', 8], ['0.0.0.0', 8], ...PRIVATE].map(([address, bits]) => [`64:ff9b::${address}`, 96 + bits]);
const NETWORK = subnets([...PRIVATE, ...WRAPPED, ['64:ff9b:1::', 48], ['2002::', 16], ['::', 96], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]);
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
  if (!found.length) return null;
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
    // The browser may have gone while the name was looked up: nothing would close what is opened now.
    if (request.socket.destroyed || !request.socket.writable) return;
    if (!found) return refuse(response);
    // What was meant for a proxy stays here.
    const { trailer, 'proxy-connection': keep, 'proxy-authorization': login, ...headers } = request.headers;
    let out;
    // Neither side's request or reply may throw out of here and end Rex Desk.
    try {
      out = http.request({ host: bare(url.hostname), port: Number(url.port) || 80, method: request.method, path: url.pathname + url.search, headers, agent: false, ...pinned(found) },
        got => {
          try { response.writeHead(got.statusCode, got.headers); } catch { got.destroy(); return refuse(response, 502); }
          pipeline(got, response, () => {});
        });
    } catch { return refuse(response, 502); }
    out.on('error', () => response.headersSent ? response.destroy() : refuse(response, 502));
    response.on('close', () => out.destroy());
    request.pipe(out);
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.on('connect', async (request, socket, head) => {
    socket.on('error', () => {});
    let url, found;
    try { url = new URL(`http://${request.url}`); found = await allowed(url); } catch { return shut(socket, '502 Bad Gateway'); }
    // It may have said goodbye during the lookup, which nothing added from here on would hear.
    if (socket.destroyed || socket.readableEnded) return socket.destroy();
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
    // The other side may hold its end open for good; a browser never half-closes a tunnel it still wants.
    socket.on('end', () => socket.destroy());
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
