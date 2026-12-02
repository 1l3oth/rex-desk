import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { privateAddress, publicAddress, webUrl, WebBrowsers } from '../src/web-browser.js';

// L199 review 3: the browser of a web task never reaches this computer, its network or Rex Desk, whatever the page does.
// A real Chromium against local fake pages. "shop.test" is a fake public site: its made-up public address is looked up and
// checked like any other, and only then connected to the local fake server. A "secret" server stands for this computer.
const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const serve = handler => new Promise(resolve => { const server = http.createServer(handler); server.listen(0, '127.0.0.1', () => resolve(server)); });

test('private, loopback, link-local and special addresses are refused in every spelling, public ones pass', async () => {
  for (const address of ['127.0.0.1', '127.8.9.10', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::1', '[::1]', 'fe80::1%12']) assert.equal(privateAddress(address), true, address);
  for (const address of ['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111']) assert.equal(privateAddress(address), false, address);
  await assert.rejects(publicAddress('localhost'), /this computer/);
  await assert.rejects(publicAddress('printer.local'), /this computer/);
  // Other spellings of 127.0.0.1 become 127.0.0.1 when the address is read, so they are refused like it.
  for (const spelling of ['http://2130706433/', 'http://0x7f.1/', 'http://017700000001/', 'http://127.1/']) await assert.rejects(publicAddress(webUrl(spelling).hostname), /this computer|private/, spelling);
  await assert.rejects(publicAddress('evil.test', { lookup: async () => [{ address: '93.184.216.34' }, { address: '127.0.0.1' }] }), /127\.0\.0\.1/, 'one private answer of many is enough to refuse');
  for (const bad of ['file:///C:/Windows/win.ini', 'javascript:alert(1)', 'ftp://example.com/', 'chrome://settings', 'http://me:pw@example.com/']) assert.throws(() => webUrl(bad));
  assert.equal(webUrl('https://example.com/a').hostname, 'example.com');
});

test('a real browser opens the fake public site, but its links, redirects, scripts and pictures never reach this computer', async () => {
  const hits = [];
  const secret = await serve((request, response) => { hits.push(request.url); response.end('SECRET FILE CONTENT'); });
  const port = secret.address().port;
  const shop = await serve((request, response) => {
    if (request.url === '/go') { response.writeHead(302, { location: `http://127.0.0.1:${port}/from-redirect` }); return response.end(); }
    if (request.url === '/rebind') { response.writeHead(302, { location: `http://rebind.test/from-rebind` }); return response.end(); }
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Shop</title><h1>Cheap flights</h1>
      <a href="http://localhost:${port}/from-link">Admin</a> <a href="/go">Deals</a> <a href="/rebind">More</a> <a href="file:///C:/Windows/win.ini">Notes</a>
      <img src="http://192.168.1.1/pic.png"><img src="http://[::1]:${port}/from-ipv6-img">
      <iframe src="http://127.0.0.1:${port}/from-frame"></iframe>
      <script>fetch('http://127.0.0.1:${port}/from-fetch').catch(() => {}); new Image().src = 'http://2130706433:${port}/from-decimal';</script>`);
  });
  // The fake public address 93.184.216.34 is shop.test; rebind.test answers with this computer.
  const lookup = async name => name === 'shop.test' ? [{ address: '93.184.216.34' }] : name === 'rebind.test' ? [{ address: '127.0.0.1' }] : (await import('node:dns/promises')).lookup(name, { all: true });
  const dial = (ip, to) => ip === '93.184.216.34' ? ['127.0.0.1', shop.address().port] : [ip, to];
  const browsers = new WebBrowsers({ directory: temporary('web-browsers'), lookup, dial, sitesOf: () => ['shop.test', 'rebind.test'] });
  try {
    const page = await browsers.open('run-1', 'http://shop.test/');
    assert.match(page.title, /Shop/); assert.match(page.text, /Cheap flights/);
    const number = name => Number(page.items.find(item => item.includes(name)).match(/^\[(\d+)\]/)[1]);
    const afterLink = await browsers.click('run-1', number('Admin'));
    assert.doesNotMatch(afterLink.text, /SECRET/);
    await browsers.open('run-1', 'http://shop.test/');
    const afterRedirect = await browsers.click('run-1', number('Deals'));
    assert.doesNotMatch(afterRedirect.text, /SECRET/, 'a redirect to this computer is blocked');
    await browsers.open('run-1', 'http://shop.test/');
    assert.doesNotMatch((await browsers.click('run-1', number('More'))).text, /SECRET/, 'a name that points here is blocked after a redirect too');
    await browsers.open('run-1', 'http://shop.test/');
    await assert.rejects(browsers.click('run-1', number('Notes')), /did not OK/, 'a file link is not a plain web link: it is never just followed');
    assert.doesNotMatch((await browsers.view('run-1')).text, /\[fonts\]|for 16-bit/i, 'and no local file is shown');
    await assert.rejects(browsers.open('run-1', `http://127.0.0.1:${port}/direct`), /this computer|private/);
    await assert.rejects(browsers.open('run-1', 'file:///C:/Windows/win.ini'), /Only web pages/);
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.deepEqual(hits, [], 'nothing the page did reached this computer');
  } finally { await browsers.closeAll(); secret.close(); shop.close(); }
});

test('a web task started before Chromium finishes downloading shows a plain EN/KM message, and a later try still works', async () => {
  let calls = 0;
  const launcher = { launchPersistentContext: async () => {
    calls += 1;
    if (calls === 1) throw new Error("browserType.launchPersistentContext: Executable doesn't exist at C:\\ms-playwright\\chromium\\chrome.exe\nLooks like Playwright was just installed or updated. Please run the following command to download new browsers:\n    npx playwright install");
    const page = { url: () => 'about:blank', evaluate: async () => ({ title: 'Ready', text: 'ok', items: [] }), on: () => {} };
    return { pages: () => [page], newPage: async () => page, route: async () => {}, routeWebSocket: async () => {}, on: () => {}, close: async () => {} };
  } };
  const browsers = new WebBrowsers({ directory: temporary('web-setup'), lookup: async () => [{ address: '93.184.216.34' }], launcher });
  await assert.rejects(browsers.view('run-x'), error => {
    assert.match(error.message, /still setting up its web browser/, 'plain English, not the raw Playwright error');
    assert.doesNotMatch(error.message, /playwright install|Executable doesn't exist/i, 'the raw install error is hidden');
    assert.match(error.message, /Rex Desk កំពុងរៀបចំ/, 'Khmer message included');
    return true;
  });
  // The failed start was not cached: once the download is done, the next try opens the page.
  const ready = await browsers.view('run-x');
  assert.equal(ready.title, 'Ready');
  assert.equal(calls, 2);
});
