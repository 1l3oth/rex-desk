// Signed-in web tasks: the helper that runs as the separate hidden Windows account (src/web-account.js). It holds the kept
// browser profile, where the person signed in to sites, inside that account's own folder, which the person's account (and so
// every agent that runs commands there) cannot read. Rex Desk talks to it over one local connection and can only ask for what
// the web tools do (open, read, click, type, back), plus the person's own sign-in view. There is no call that hands out the
// profile, its cookies or saved passwords. The helper never listens: it connects out to Rex Desk with a one-time key.
//
// Started by Windows (a scheduled task of the web account) as: node web-broker.js --hello <file> [--browsers <folder>]
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { WebBrowsers, startFilter, webUrl, publicAddress } from './web-browser.js';

// Newline-delimited JSON both ways. Calls from Rex Desk: { id, call, args }; answers: { id, result } or { id, error }.
// Questions to Rex Desk (the person's OK, asking for a site): { rid, ask, args }; Rex Desk answers { rid, result }.
export function lines(socket, onMessage) {
  let buffer = '';
  socket.setEncoding('utf8');
  socket.on('data', chunk => {
    buffer += chunk;
    if (buffer.length > 8 * 1024 * 1024) { socket.destroy(); return; }
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, end); buffer = buffer.slice(end + 1); if (!line.trim()) continue; let message; try { message = JSON.parse(line); } catch { socket.destroy(); return; } onMessage(message); }
  });
  return message => socket.write(`${JSON.stringify(message)}\n`);
}

// The person's own sign-in view: a picture of the page and their clicks and keys, every public site allowed (signing in sends
// forms), nothing on this computer or a private network. Only the person starts it, from Settings.
class SignInView {
  constructor({ profile, launcher, lookup, dial }) { Object.assign(this, { profile, launcher, lookup, dial }); this.state = null; }
  async open(address) {
    const url = webUrl(address); await publicAddress(url.hostname, { lookup: this.lookup });
    if (!this.state) {
      const filter = await startFilter({ lookup: this.lookup, dial: this.dial, allowed: () => true });
      mkdirSync(this.profile, { recursive: true });
      const chromium = this.launcher || (await import('playwright')).chromium;
      const context = await chromium.launchPersistentContext(this.profile, { headless: true, acceptDownloads: false, viewport: { width: 1100, height: 760 }, proxy: { server: `http://127.0.0.1:${filter.address().port}`, bypass: '<-loopback>' }, args: ['--proxy-bypass-list=<-loopback>', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp'] });
      const page = context.pages()[0] || await context.newPage();
      // A sign-in popup (Google, Apple) opens in the same view instead of a window nobody sees.
      context.on('page', other => { if (other !== page) { const next = other.url(); void other.close().catch(() => {}); if (/^https?:/.test(next)) void page.goto(next).catch(() => {}); } });
      this.state = { context, page, filter };
    }
    await this.state.page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    return this.shot();
  }
  need() { if (!this.state) throw new Error('Open a site first.'); return this.state.page; }
  async shot() { const page = this.need(); const picture = await page.screenshot({ type: 'jpeg', quality: 70 }); return { url: page.url(), title: await page.title().catch(() => ''), picture: picture.toString('base64'), width: 1100, height: 760 }; }
  async click({ x, y }) { const page = this.need(); await page.mouse.click(Math.max(0, Math.min(1100, Number(x) || 0)), Math.max(0, Math.min(760, Number(y) || 0))); await page.waitForTimeout(600); return this.shot(); }
  async type({ text = '', key = '' }) {
    const page = this.need();
    if (key) { if (!/^(Enter|Tab|Backspace|Escape|ArrowUp|ArrowDown|ArrowLeft|ArrowRight)$/.test(key)) throw new Error('That key is not used here.'); await page.keyboard.press(key); }
    else await page.keyboard.type(String(text).slice(0, 500));
    await page.waitForTimeout(400); return this.shot();
  }
  async back() { await this.need().goBack({ timeout: 15000 }).catch(() => {}); return this.shot(); }
  async close() { const state = this.state; this.state = null; if (state) { await state.context.close().catch(() => {}); state.filter.close(); } return { closed: true }; }
}

// The helper itself. hello: { port, key } written by Rex Desk; connect is replaceable for tests.
export async function runBroker({ hello, profile = path.join(process.env.LOCALAPPDATA || os.homedir(), 'RexDeskWeb', 'profile'), launcher, lookup, dial, connect = net.connect } = {}) {
  const { port, key } = hello;
  const socket = connect({ host: '127.0.0.1', port: Number(port) });
  const sites = new Map(), waiting = new Map(); let next = 0;
  const send = lines(socket, async message => {
    if (message.rid !== undefined) { waiting.get(message.rid)?.(message.result); waiting.delete(message.rid); return; }
    const { id, call, args = {} } = message;
    try {
      if (args.runId && Array.isArray(args.sites)) sites.set(String(args.runId), args.sites.map(String));
      const result = await handle(call, args);
      send({ id, result });
    } catch (error) { send({ id, error: String(error?.message || error) }); }
  });
  const ask = (name, args) => new Promise(resolve => { const rid = next++; waiting.set(rid, resolve); send({ rid, ask: name, args }); });
  const browsers = new WebBrowsers({ directory: path.dirname(profile), keptProfile: profile, launcher, lookup, dial,
    sitesOf: runId => sites.get(String(runId)) || [],
    askOk: async (runId, request) => (await ask('ok', { runId, ...request })) === true,
    askSite: (runId, site, why) => void ask('site', { runId, site, why }) });
  const view = new SignInView({ profile, launcher, lookup, dial });
  const busyWith = () => view.state ? 'signin' : browsers.sessions.size ? 'task' : '';
  async function handle(call, args) {
    const runId = String(args.runId || '');
    switch (call) {
      case 'status': return { busy: busyWith(), user: os.userInfo().username };
      case 'open': if (view.state) throw new Error('The person is signing in to a site right now. Try again in a few minutes.'); return browsers.open(runId, args.url);
      case 'view': return browsers.view(runId);
      case 'click': return browsers.click(runId, args.item);
      case 'type': return browsers.type(runId, args.item, args.text, { submit: args.submit === true });
      case 'back': return browsers.back(runId);
      case 'close': await browsers.close(runId); return { closed: true };
      case 'signin.open': if (browsers.sessions.size) throw new Error('A web task is using the signed-in browser. Sign in when it is done.'); return view.open(args.url);
      case 'signin.shot': return view.shot();
      case 'signin.click': return view.click(args);
      case 'signin.type': return view.type(args);
      case 'signin.back': return view.back();
      case 'signin.close': return view.close();
      default: throw new Error(`Unknown call ${call}.`);
    }
  }
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject); });
  send({ hello: key, user: os.userInfo().username });
  // Rex Desk gone: everything closes and the helper ends.
  await new Promise(resolve => socket.once('close', resolve));
  await browsers.closeAll().catch(() => {}); await view.close().catch(() => {});
}

const argument = name => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : ''; };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (argument('--browsers')) process.env.PLAYWRIGHT_BROWSERS_PATH = argument('--browsers');
  const hello = JSON.parse(readFileSync(argument('--hello'), 'utf8'));
  runBroker({ hello }).then(() => process.exit(0), () => process.exit(1));
}
