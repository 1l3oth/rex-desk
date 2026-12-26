import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AgentBrowser } from '../src/agent-browser.js';
import { judge, openGate } from '../src/browser-gate.js';
import { temporary } from './helpers.js';

const network = Object.values(os.networkInterfaces()).flat().find(each => each.family === 'IPv4' && !each.internal)?.address;
// Every way of writing this computer. The last two are names that only a lookup can tell apart from a public one.
const SPELLINGS = ['127.0.0.1', 'localhost', '[::1]', '0.0.0.0', '[::]', '127.1', '2130706433', '[::ffff:127.0.0.1]', 'LOCALHOST.', 'app.localhost', os.hostname(), network].filter(Boolean);
const lookup = async (name, options) => name === 'looks-public.test' ? [{ address: '93.184.215.14', family: 4 }, { address: '127.0.0.1', family: 4 }]
  : name === 'preview.test' ? [{ address: '127.0.0.1', family: 4 }]
    : (await import('node:dns/promises')).lookup(name, options);

const listen = (server, host) => new Promise(done => server.listen(0, host, () => done(server.address().port)));
// A stand-in that notes everything that gets as far as it, a bare connection too.
async function standIn(t, host, answer = (request, response) => response.end('<!doctype html><body>inside</body>')) {
  const hits = [];
  const server = http.createServer((request, response) => { hits.push(`${request.method} ${request.url}`); answer(request, response); });
  server.on('connection', () => hits.push('connected'));
  server.on('upgrade', (request, socket) => { hits.push(`UPGRADE ${request.url}`); socket.destroy(); });
  const port = await listen(server, host);
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { port, hits };
}

// What a browser says to its proxy, and the first line it hears back.
const say = (gate, lines) => new Promise((done, failed) => {
  const socket = net.connect(gate.port, '127.0.0.1', () => socket.write(`${lines.join('\r\n')}\r\n\r\n`));
  let heard = '';
  socket.on('data', data => { heard += data; if (heard.includes('\r\n')) { done(heard.split('\r\n')[0]); socket.destroy(); } });
  socket.on('close', () => done(heard.split('\r\n')[0]));
  socket.on('error', failed);
});
const get = (gate, host, port) => say(gate, [`GET http://${host}:${port}/api/boot HTTP/1.1`, `Host: ${host}:${port}`, 'Connection: close']);
const tunnel = (gate, host, port) => say(gate, [`CONNECT ${host}:${port} HTTP/1.1`, `Host: ${host}:${port}`]);
const upgrade = (gate, host, port) => say(gate, [`GET http://${host}:${port}/ws HTTP/1.1`, `Host: ${host}:${port}`, 'Connection: Upgrade', 'Upgrade: websocket']);

test('the gate never leads to Rex Desk, however the address is written, and still leads to the preview', async t => {
  const app = await standIn(t, '::'), preview = await standIn(t, '127.0.0.1');
  for (const local of [true, false]) {
    const gate = await openGate({ local, lookup, ownPorts: () => [app.port] });
    t.after(() => gate.close());
    for (const host of [...SPELLINGS, 'looks-public.test']) {
      // A name this computer cannot look up leads nowhere, which is as good as refused.
      for (const [how, ask] of [['a page', get], ['a tunnel', tunnel], ['a websocket', upgrade]]) assert.match(await ask(gate, host, app.port), /^HTTP\/1\.1 (403|502)/, `${how} to ${host}, local ${local}`);
    }
  }
  assert.deepEqual(app.hits, [], 'nothing got as far as Rex Desk');

  const open = await openGate({ local: true, lookup, ownPorts: () => [app.port] });
  t.after(() => open.close());
  // preview.test is known to this lookup alone, so it answers only if the gate connects to what it judged.
  for (const host of ['127.0.0.1', 'localhost', 'preview.test']) {
    assert.match(await get(open, host, preview.port), /^HTTP\/1\.1 200/, host);
    assert.match(await tunnel(open, host, preview.port), /^HTTP\/1\.1 200/, host);
  }
  assert.ok(preview.hits.includes('GET /api/boot'));

  const shut = await openGate({ local: false, lookup, ownPorts: () => [app.port] });
  t.after(() => shut.close());
  preview.hits.length = 0;
  for (const host of [...SPELLINGS, 'looks-public.test']) assert.match(await get(shut, host, preview.port), /^HTTP\/1\.1 (403|502)/, `a browser with no preview, ${host}`);
  assert.deepEqual(preview.hits, []);
});

test('the gate is a proxy only, and answers nothing of its own', async t => {
  const gate = await openGate({ local: true, ownPorts: () => [] });
  t.after(() => gate.close());
  assert.match(await say(gate, ['GET /api/boot HTTP/1.1', 'Host: 127.0.0.1', 'Connection: close']), /^HTTP\/1\.1 502/);
  // Asked for itself, it passes on a bare path and stops there.
  assert.match(await get(gate, '127.0.0.1', gate.port), /^HTTP\/1\.1 502/);
});

test('a reply that cannot be passed on ends that request and nothing else', async t => {
  const odd = net.createServer(socket => socket.once('data', () => socket.end('HTTP/1.1 099 Odd\r\nContent-Length: 0\r\n\r\n')));
  const port = await listen(odd, '127.0.0.1');
  t.after(() => odd.close());
  const gate = await openGate({ local: true, ownPorts: () => [] });
  t.after(() => gate.close());
  assert.match(await get(gate, '127.0.0.1', port), /^HTTP\/1\.1 502/);
});

test('a request that cannot be sent on ends that request and nothing else', async t => {
  const preview = await standIn(t, '127.0.0.1');
  const gate = await openGate({ local: true, ownPorts: () => [] });
  t.after(() => gate.close());
  assert.match(await say(gate, [`GET http://127.0.0.1:${preview.port}/ HTTP/1.1`, 'Host: x', 'Trailer: X-Late', 'Connection: close']), /^HTTP\/1\.1 200/);
});

test('a browser that goes away while a name is looked up leaves no connection behind', async t => {
  const taken = [];
  // Silent, and holding its own end open, as a server may: only the gate can let the line go.
  const target = net.createServer({ allowHalfOpen: true }, socket => { taken.push(socket); socket.on('error', () => {}); socket.resume(); });
  const port = await listen(target, '127.0.0.1');
  t.after(() => { for (const socket of taken) socket.destroy(); target.close(); });
  const slow = async () => { await new Promise(done => setTimeout(done, 150)); return [{ address: '127.0.0.1', family: 4 }]; };
  const gate = await openGate({ local: true, ownPorts: () => [], lookup: slow });
  t.after(() => gate.close());
  const sockets = () => process.getActiveResourcesInfo().filter(each => each === 'TCPSocketWrap').length;
  const others = () => sockets() - taken.filter(socket => !socket.destroyed).length;
  const wait = ms => new Promise(done => setTimeout(done, ms));
  // How many connections this program still holds beyond the ones the stand-in took.
  const left = async (first, after = 50) => {
    // What earlier tests opened has to be gone before counting.
    await wait(500);
    const before = others();
    const socket = net.connect(gate.port, '127.0.0.1', () => socket.write(`${first}\r\nHost: x\r\n\r\n`));
    socket.on('error', () => {});
    await wait(after);
    socket.destroy();
    await wait(500);
    return others() - before;
  };
  assert.equal(await left(`GET http://slow.test:${port}/ HTTP/1.1`), 0, 'a page');
  assert.equal(await left(`CONNECT slow.test:${port} HTTP/1.1`), 0, 'a tunnel');
  assert.equal(await left(`CONNECT slow.test:${port} HTTP/1.1`, 400), 0, 'a tunnel that was already open');
});

test('a public address stays open, and the local network stays shut without a preview', async () => {
  const answering = address => ({ ownPorts: [4317], lookup: async () => [{ address, family: net.isIP(address) }] });
  for (const address of ['93.184.215.14', '2606:2800:220:1:248:1893:25c8:1946']) assert.ok(await judge('example.test', 4317, { ...answering(address), local: false }), address);
  // Beside the public ones: the edges of the shared range, and a website as an IPv6-only network writes it.
  for (const address of ['100.63.255.254', '100.128.0.1', '64:ff9b::5db8:d70e']) assert.ok(await judge('example.test', 80, { ...answering(address), local: false }), address);
  assert.equal(await judge('example.test', 80, { ownPorts: [], local: true, lookup: async () => [] }), null, 'a name that stands for no address');
  for (const address of ['10.1.2.3', '172.16.0.9', '192.168.1.1', '169.254.169.254', 'fd00::1', 'fe80::1', 'fe80::1%12', '::ffff:192.168.1.1',
    '100.64.0.1', '100.100.171.88', '198.18.0.1', '192.0.0.8', '224.0.0.251', '255.255.255.255', '64:ff9b::a00:1', '64:ff9b::6464:ab58', '64:ff9b::7f00:1', '64:ff9b:1::1', '2002:a00:1::1', '::10.0.0.1', 'fec0::1', 'ff02::1']) {
    assert.equal(await judge('example.test', 80, { ...answering(address), local: false }), null, address);
    assert.ok(await judge('example.test', 80, { ...answering(address), local: true }), `${address} from a preview`);
  }
});

function browserFor(t, { port, preview, secure, exe }) {
  const data = temporary('gate-data'), saved = new Map();
  const store = {
    directory: data,
    config: () => ({ agentBrowser: 'obscura', agentBrowserAt: 'x' }),
    media: name => { const folder = path.join(data, name); mkdirSync(folder, { recursive: true }); return folder; },
    get: (kind, id) => saved.get(`${kind}:${id}`) || null,
    put: (kind, id, value) => saved.set(`${kind}:${id}`, value),
    event: () => {},
  };
  store.put('specialist', 'qa', { name: 'QA bot' });
  store.put('run', 'run-qa', { id: 'run-qa', specialistId: 'qa', port: preview });
  store.put('run', 'run-dev', { id: 'run-dev', specialistId: 'dev', port: preview });
  const browser = new AgentBrowser({ store, port, ...(secure ? { peers: { secure, https: { made: () => ({ https: 443 }) } } } : {}) });
  if (exe) {
    mkdirSync(browser.home('obscura'), { recursive: true });
    writeFileSync(path.join(browser.home('obscura'), 'installed.json'), JSON.stringify({ version: browser.tools.obscura.version, exe }));
  }
  t.after(() => browser.closeAll());
  return browser;
}

test('the agent browser starts behind a gate that knows both of Rex Desk’s doors, and the gate closes with it', async t => {
  const started = [];
  const browser = browserFor(t, { port: 4999, preview: 4998, secure: 'https://desk.example.ts.net:8443' });
  browser.ensure = async () => ({ exe: 'obscura' });
  browser.connect = async (name, config) => { started.push(config.args); return { close: async () => {} }; };
  assert.deepEqual(browser.ownPorts(), [4999, 443, 8443]);
  for (const runId of ['run-qa', 'run-dev']) await browser.session(runId);
  for (const args of started) {
    const at = args.indexOf('--proxy');
    assert.ok(at >= 0 && at < args.indexOf('mcp'), args.join(' '));
    assert.equal(await say({ port: Number(new URL(args[at + 1]).port) }, ['GET / HTTP/1.1', 'Host: x', 'Connection: close']), 'HTTP/1.1 502 Bad Gateway');
  }
  await browser.closeAll();
  await assert.rejects(say({ port: Number(new URL(started[0][started[0].indexOf('--proxy') + 1]).port) }, ['GET / HTTP/1.1']), /ECONNREFUSED/);
});

// The pinned browser itself. It is a download of its own, so this runs where OBSCURA_EXE names the program.
const exe = process.env.OBSCURA_EXE;
test('the real browser: no way from a page leads to Rex Desk, and the preview still works', { skip: !exe && 'set OBSCURA_EXE to the pinned obscura program', timeout: 8 * 60000 }, async t => {
  const app = await standIn(t, '::');
  const preview = await standIn(t, '127.0.0.1', (request, response) => {
    const url = new URL(request.url, 'http://preview'), to = url.searchParams.get('to');
    if (url.pathname === '/redirect') { response.writeHead(302, { Location: to }); return response.end(); }
    const body = { '/frame': `<iframe src="${to}"></iframe>`, '/link': `<a id="go" href="${to}">go</a>`, '/form': `<form method="post" action="${to}"><button id="go">go</button></form>`,
      '/script': `<script>location.href=${JSON.stringify(to)}</script>`, '/own': '<p id="own">preview page</p>' }[url.pathname] || '';
    response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(`<!doctype html><body>${body}</body>`);
  });
  const browser = browserFor(t, { port: app.port, preview: preview.port, exe });
  const here = `http://127.0.0.1:${preview.port}`;
  const call = (name, input, runId = 'run-qa') => browser.call(runId, name, input);
  const open = (way, to) => call('browser_navigate', { url: `${here}/${way}?to=${encodeURIComponent(to)}` });
  const script = expression => call('browser_evaluate', { expression });
  const settle = () => new Promise(done => setTimeout(done, 700));
  // Every way that got through is listed at the end, not only the first.
  const reached = [];
  const nothing = async way => { await settle(); if (app.hits.length) reached.push(way); app.hits.length = 0; };

  assert.match((await call('browser_navigate', { url: `${here}/own` })).result, /Navigated/);
  assert.match((await call('browser_snapshot', {})).result, /preview page/, 'the preview still works');
  // The page's first fetch of a session is slow through a proxy, and a busy computer can pass the browser's limit for it.
  let answered = '';
  for (let tries = 0; tries < 4 && !/200/.test(answered); tries++) answered = (await script(`fetch('${here}/own').then(r => r.status)`)).result;
  assert.match(answered, /200/);

  for (const host of SPELLINGS) {
    const to = `http://${host}:${app.port}/api/boot`;
    await call('browser_navigate', { url: to }); await nothing(`typed, ${host}`);
    await open('redirect', to); await nothing(`redirect, ${host}`);
    await call('browser_navigate', { url: `${here}/own` });
    await script(`fetch('${to}', { mode: 'no-cors' }).then(() => 'got', () => 'no')`); await nothing(`fetch, ${host}`);
  }
  const to = `http://127.0.0.1:${app.port}`;
  for (const way of ['frame', 'script']) { await open(way, `${to}/${way}`); await nothing(way); }
  for (const way of ['link', 'form']) { await open(way, `${to}/${way}`); await call('browser_click', { selector: '#go' }); await nothing(way); }
  await call('browser_navigate', { url: `${here}/own` });
  await script(`new Promise(done => { const w = new WebSocket('ws://127.0.0.1:${app.port}/ws'); w.onopen = w.onerror = () => done('x'); setTimeout(done, 2000); })`); await nothing('websocket');
  await script(`new Promise(done => { const w = new Worker(URL.createObjectURL(new Blob(["fetch('${to}/worker').finally(()=>postMessage(1))"]))); w.onmessage = done; setTimeout(done, 3000); })`); await nothing('worker');
  await script(`import('${to}/module').catch(() => 1)`); await nothing('module');
  await script(`(() => { document.body.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="${to}/style"><img src="${to}/image"><video poster="${to}/poster"></video><style>#a{background-image:url(${to}/background);width:9px;height:9px}@font-face{font-family:q;src:url(${to}/font)}#f{font-family:q}</style><div id="a">a</div><div id="f">f</div>'); return 1; })()`);
  await call('browser_screenshot', {}); await nothing('what drawing the page loads');
  await call('browser_tab_new', { url: `http://localhost:${app.port}/tab` }); await nothing('a new tab');
  assert.deepEqual(reached, [], 'ways that got as far as Rex Desk');

  // A browser with no preview never had the local network, and a gate in between must not give it one.
  for (const host of SPELLINGS) await call('browser_navigate', { url: `http://${host}:${preview.port}/closed` }, 'run-dev');
  await settle();
  assert.ok(!preview.hits.some(hit => hit.includes('/closed')), preview.hits.filter(hit => hit.includes('/closed')).join());
});
