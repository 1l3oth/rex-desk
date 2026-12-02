import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns/promises';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

// The browser of a Jev web task (L199 review 3). Web pages are untrusted, so the browser is Rex Desk's own, not a server the
// person installed: a fresh profile of its own (never the person's Chrome or its sign-ins), and every connection it makes goes
// through a small proxy here that looks up where the address really points and refuses this computer, its local network and
// Rex Desk itself. That is checked at the network layer, so redirects, links, page scripts, frames and pictures are all
// covered, and an address that changes between look-up and connect cannot slip through (the proxy connects to the checked IP).
// There is no tool to run code in a page or to read or upload a local file.

// Chromium downloads once in the background after the app starts (desktop ensure_browser). A web task started before that
// finishes, or after the download failed or while offline, gets this plain message in English and Khmer, never Playwright's
// raw "Executable doesn't exist / run playwright install" error.
const BROWSER_SETTING_UP = "Rex Desk is still setting up its web browser, which downloads once in the background after the app starts. Please try this web task again in a few minutes. If it keeps failing, the download may be blocked or this computer may be offline; reopen Rex Desk to let it try again.\n\nRex Desk កំពុងរៀបចំកម្មវិធីរុករកបណ្ដាញរបស់វា ដែលទាញយកម្ដងនៅផ្ទៃខាងក្រោយបន្ទាប់ពីកម្មវិធីចាប់ផ្ដើម។ សូមព្យាយាមកិច្ចការបណ្ដាញនេះម្ដងទៀតក្នុងពេលប៉ុន្មាននាទីទៀត។ បើវានៅតែបរាជ័យ ការទាញយកប្រហែលត្រូវបានរារាំង ឬកុំព្យូទ័រនេះគ្មានអ៊ីនធឺណិត សូមបើក Rex Desk ឡើងវិញ ដើម្បីឱ្យវាព្យាយាមម្ដងទៀត។";
const browserStillInstalling = error => /Executable doesn'?t exist|playwright install|Looks like Playwright|download new browsers/i.test(String(error && error.message));

const blocked = new net.BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001:db8::', 32], ['100::', 64]]) blocked.addSubnet(address, prefix, 'ipv6');

// True for an address a web page must never reach: this computer, a private or link-local network, and the special ranges.
// IPv4 written inside IPv6 (::ffff:127.0.0.1, 64:ff9b::7f00:1, 2002:7f00:1::) is checked as the IPv4 it carries.
export function privateAddress(address) {
  const text = String(address || '').replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const kind = net.isIP(text);
  if (!kind) return true;
  if (kind === 4) return blocked.check(text, 'ipv4');
  const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (mapped) return privateAddress(mapped);
  const words = expand(text);
  if (words.slice(0, 6).every(word => word === 0) || (words.slice(0, 5).every(word => word === 0) && words[5] === 0xffff)) return privateAddress(v4(words[6], words[7]));
  if (words[0] === 0x64 && words[1] === 0xff9b) return privateAddress(v4(words[6], words[7]));
  if (words[0] === 0x2002) return privateAddress(v4(words[1], words[2]));
  return blocked.check(text, 'ipv6');
}
const v4 = (high, low) => `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
function expand(text) {
  let value = text;
  const tail = value.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (tail) { const [a, b, c, d] = tail.split('.').map(Number); value = value.replace(tail, `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`); }
  const [head, rest = ''] = value.split('::');
  const left = head ? head.split(':') : [], right = value.includes('::') && rest ? rest.split(':') : [];
  const fill = value.includes('::') ? Array(8 - left.length - right.length).fill('0') : [];
  return [...left, ...fill, ...right].map(word => parseInt(word || '0', 16));
}

// Where a host name really points; refused when any of its addresses is private (no picking the one safe answer of many).
export async function publicAddress(host, { lookup = dns.lookup } = {}) {
  const name = String(host || '').replace(/^\[|\]$/g, '');
  if (!name) throw new Error('No address.');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(name)) throw new Error(`${name} is on this computer or its network.`);
  const answers = net.isIP(name) ? [{ address: name }] : await lookup(name, { all: true, verbatim: true });
  if (!answers.length) throw new Error(`${name} does not exist.`);
  const bad = answers.find(answer => privateAddress(answer.address));
  if (bad) throw new Error(`${name} points to ${bad.address}, which is on this computer or a private network.`);
  return answers[0].address;
}

// The address a tool asks to open: only http and https, never a file or Rex Desk's own pages.
export function webUrl(value) {
  let url; try { url = new URL(String(value || '').trim()); } catch { throw new Error('Give a full web address, starting with https://.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`Only web pages open here (http or https), not ${url.protocol} addresses.`);
  if (url.username || url.password) throw new Error('Addresses with a user name or password in them are not opened.');
  return url;
}

// The filtering proxy: plain http requests are re-sent from here, https goes through CONNECT; both only to a checked public IP.
// dial: where a checked address is really connected (tests point a fake public address at a local fake site).
// allowed(host): true only for a site the person allowed for this task (see siteAllowed); everything else is refused here,
// at the network layer, so a redirect, popup, frame, picture or background request to another site never gets out.
export function startFilter({ lookup, dial = (ip, port) => [ip, port], allowed = () => true } = {}) {
  const check = async host => { if (!allowed(String(host).toLowerCase())) throw new Error(`${host} is not one of the sites the person allowed for this task`); return publicAddress(host, { lookup }); };
  const server = http.createServer(async (request, response) => {
    try {
      const target = new URL(request.url);
      if (target.protocol !== 'http:') throw new Error('Only http through here.');
      const ip = await check(target.hostname);
      const [toHost, toPort] = dial(ip, Number(target.port || 80));
      const upstream = http.request({ host: toHost, port: toPort, method: request.method, path: `${target.pathname}${target.search}`, headers: { ...request.headers, host: target.host }, setHost: false }, answer => {
        response.writeHead(answer.statusCode || 502, answer.headers); answer.pipe(response);
      });
      upstream.on('error', () => { if (!response.headersSent) response.writeHead(502); response.end(); });
      request.pipe(upstream);
    } catch (error) { if (!response.headersSent) response.writeHead(403, { 'content-type': 'text/plain' }); response.end(`Blocked by Rex Desk: ${error.message}`); server.emit('blocked', String(request.url), error.message); }
  });
  server.on('connect', async (request, socket, head) => {
    const [host, port = '443'] = String(request.url).split(/:(?=\d+$)/);
    try {
      const ip = await check(host);
      const [toHost, toPort] = dial(ip, Number(port));
      const upstream = net.connect(toPort, toHost, () => { socket.write('HTTP/1.1 200 Connection Established\r\n\r\n'); if (head?.length) upstream.write(head); upstream.pipe(socket); socket.pipe(upstream); });
      upstream.on('error', () => socket.destroy()); socket.on('error', () => upstream.destroy());
    } catch (error) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); server.emit('blocked', String(request.url), error.message); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// A site the person allowed covers itself and its own subdomains (allowing example.com allows www.example.com), never a
// look-alike (badexample.com) or a parent (allowing shop.example.com does not allow example.com).
export const siteOf = value => { const text = String(value || '').trim().toLowerCase(); let host = text; try { host = new URL(text.includes('://') ? text : `https://${text}`).hostname; } catch { return ''; } return host.replace(/^www\./, ''); };
export const siteAllowed = (sites = [], host = '') => { const name = String(host).toLowerCase().replace(/\.$/, ''); return sites.some(site => name === site || name.endsWith(`.${site}`)); };
// Fields only the person fills in: passwords, card and bank numbers, codes. The agent never types into them.
const SECRET_FIELD = /password|passcode|card|cc-|cvc|cvv|csc|security.?code|expir|iban|account.?(no|num)|routing|sort.?code|\bpin\b|one-time|otp|2fa|verification.?code/i;
// Words that mean a link does something (sends, deletes, buys, signs out): such a link is asked about like a button.
const ACTION_WORDS = /delete|remove|logout|log-?out|sign-?out|unsubscribe|cancel|confirm|approve|accept|decline|send|post|submit|reply|comment|buy|order|checkout|pay|purchase|transfer|book|reserve|vote|like|follow|share|publish|archive|block|report|invite|subscribe|donate|apply|register|signup|sign-?up/i;
const SNAPSHOT_SCRIPT = () => {
  // Numbers the links, buttons and fields a person can use, and returns the visible text: what the agent reads.
  const items = [], seen = new Set();
  for (const element of document.querySelectorAll('a[href], button, input, textarea, select, [role="button"], [role="link"]')) {
    const box = element.getBoundingClientRect(); if (!box.width || !box.height || seen.has(element)) continue;
    seen.add(element); element.setAttribute('data-rex-n', String(items.length + 1));
    const label = (element.getAttribute('aria-label') || element.innerText || element.value || element.getAttribute('placeholder') || element.getAttribute('name') || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    items.push(`[${items.length + 1}] ${element.tagName.toLowerCase()}${element.type ? `(${element.type})` : ''} ${label}`);
    if (items.length >= 150) break;
  }
  return { title: document.title, text: (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').slice(0, 12000), items };
};

// Signed-in web tasks (a profile kept between tasks, where the person signs in to sites) stay off unless REX_SIGNED_IN_WEB=1.
// When on, the kept profile lives only in a separate hidden Windows account (src/web-account.js): any agent with a shell on
// the person's own account could read a profile kept there. Rex Desk's own browser here always gives each task an empty
// profile, deleted when its browser closes, so no sign-in is ever kept on the person's own account.
export const SIGNED_IN_WEB = process.env.REX_SIGNED_IN_WEB === '1';
// One browser per web task: opened on first use, closed when the task ends or after 10 quiet minutes.
export class WebBrowsers {
  // sitesOf(runId): the sites the person allowed for that web task (only the person adds them, see Desk.answer).
  // askOk(runId, { host, what, url }): asks the person for one action and resolves true only on their OK.
  // askSite(runId, host, why): asks the person to allow a site; returns at once.
  // keptProfile: only inside the web account's helper (src/web-broker.js): one profile kept between tasks, where the person
  // signed in, used by one task at a time. Without it every task gets its own empty profile, deleted on close.
  constructor({ directory, launcher, lookup, dial, idleMs = 10 * 60000, sitesOf = () => [], askOk = async () => false, askSite = () => {}, keptProfile = '' } = {}) {
    Object.assign(this, { directory, launcher, lookup, dial, idleMs, sitesOf, askOk, askSite, keptProfile }); this.sessions = new Map();
  }
  async session(runId) {
    let session = this.sessions.get(runId);
    if (!session) {
      if (this.keptProfile && this.sessions.size) throw new Error('The signed-in browser is busy with another web task. Try again when that task is done.');
      session = (async () => {
        const filter = await startFilter({ lookup: this.lookup, dial: this.dial, allowed: host => siteAllowed(this.sitesOf(runId), host) }), blockedLog = [];
        filter.on('blocked', (url, why) => blockedLog.push({ url, why }));
        const profile = this.keptProfile || path.join(this.directory, String(runId).replace(/[^\w-]/g, ''));
        if (!this.keptProfile) rmSync(profile, { recursive: true, force: true });
        mkdirSync(profile, { recursive: true });
        const chromium = this.launcher || (await import('playwright')).chromium;
        // Its own empty profile, everything through the filter, also this computer's own addresses (<-loopback>), no downloads.
        // WebRTC may only use the proxy, so a page cannot reach the local network over UDP either.
        let context;
        try {
          context = await chromium.launchPersistentContext(profile, { headless: true, acceptDownloads: false, serviceWorkers: 'block', proxy: { server: `http://127.0.0.1:${filter.address().port}`, bypass: '<-loopback>' }, args: ['--proxy-bypass-list=<-loopback>', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp'] });
        } catch (error) {
          filter.close();
          throw browserStillInstalling(error) ? new Error(BROWSER_SETTING_UP) : error;
        }
        const page = context.pages()[0] || await context.newPage();
        const state = { context, page, filter, profile, blockedLog, okUntil: 0, navUntil: 0 };
        // Sending needs the person's OK: a request that is not a plain read (GET, HEAD, OPTIONS) goes out only inside the short
        // window of one action the person OK'd. Anything else a page tries to send by itself is stopped and listed.
        await context.route('**/*', route => {
          const request = route.request(), method = request.method();
          // Only the task's own page may load anything: a popup or new window gets nothing, not even its first page, so
          // nothing typed can leave in its address. A request whose page cannot be told counts as a popup.
          let own = false; try { own = request.frame().page() === page; } catch { own = false; }
          if (!own) { blockedLog.push({ url: request.url(), why: 'popups and new windows load nothing' }); return route.abort('blockedbyclient'); }
          if (Date.now() < state.okUntil) return route.continue();
          // A page that moves itself somewhere (a script, a form sent by script, a refresh) outside the agent's own open or link
          // click could carry what was typed: it is stopped. Redirects of an allowed navigation go on (the filter still checks the site).
          let topFrame = true; try { topFrame = request.frame() === page.mainFrame() || !request.frame().parentFrame(); } catch { /* a new window: counts as the top, so it is stopped */ }
          if (request.isNavigationRequest() && topFrame && Date.now() >= state.navUntil && !request.redirectedFrom()) {
            // Cancelled like a stopped load: the browser stays on the page it was on, nothing is fetched.
            blockedLog.push({ url: request.url(), why: 'the page tried to move on by itself' }); return route.abort('aborted');
          }
          if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return route.continue();
          blockedLog.push({ url: request.url(), why: `${method} sends something, and nothing is sent without the person's OK` });
          return route.abort('blockedbyclient');
        });
        // WebSockets can send at any time without a request to check: they are closed.
        await context.routeWebSocket?.(/.*/, socket => { blockedLog.push({ url: socket.url(), why: 'a live connection can send without an OK, so it is closed' }); socket.close(); });
        // Popups and new windows are closed at once; the task works in one page only.
        context.on('page', other => { if (other !== page) { blockedLog.push({ url: other.url() || 'a popup', why: 'popups are closed' }); void other.close().catch(() => {}); } });
        page.on('download', download => { blockedLog.push({ url: download.url(), why: 'downloads are off' }); void download.cancel().catch(() => {}); });
        return state;
      })();
      this.sessions.set(runId, session);
      // A start that failed (browser still downloading, offline) is not kept, so the next try after setup finishes works.
      session.catch(() => { if (this.sessions.get(runId) === session) this.sessions.delete(runId); });
    }
    const ready = await session; this.touch(runId); return ready;
  }
  touch(runId) { clearTimeout(this.timers?.get(runId)); (this.timers ||= new Map()).set(runId, setTimeout(() => void this.close(runId), this.idleMs).unref?.() || null); }
  async close(runId) {
    const session = this.sessions.get(runId); if (!session) return;
    this.sessions.delete(runId);
    try { const { context, filter, profile } = await session; await context.close().catch(() => {}); filter.close(); if (profile !== this.keptProfile) rmSync(profile, { recursive: true, force: true }); } catch { /* already gone */ }
  }
  async closeAll() { for (const runId of [...this.sessions.keys()]) await this.close(runId); }
  async view(runId) {
    const { page, blockedLog } = await this.session(runId);
    const snap = await page.evaluate(SNAPSHOT_SCRIPT).catch(async () => { await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {}); return page.evaluate(SNAPSHOT_SCRIPT); });
    const log = blockedLog.splice(0), refused = log.map(item => `Blocked: ${item.url} (${item.why})`);
    const sites = this.sitesOf(runId), needs = [...new Set(log.map(item => { try { return new URL(/^[a-z]+:\/\//i.test(item.url) ? item.url : `https://${item.url}`).hostname; } catch { return ''; } }).filter(host => host && !siteAllowed(sites, host)))];
    return { url: page.url(), title: snap.title, text: snap.text, items: snap.items, ...(refused.length ? { blocked: refused.slice(0, 10) } : {}), ...(needs.length ? { otherSites: needs.slice(0, 10), note: 'These sites are not allowed for this task. If the page needs one, ask the person with desk_web_ask_site.' } : {}) };
  }
  async open(runId, address) {
    const url = webUrl(address);
    await publicAddress(url.hostname, { lookup: this.lookup });
    if (!siteAllowed(this.sitesOf(runId), url.hostname)) { this.askSite(runId, siteOf(url.hostname), `to open ${url.href}`); return { opened: false, asked: `${siteOf(url.hostname)} is not allowed for this task yet. The person was asked in Needs you; open it again once they allow it.` }; }
    const state = await this.session(runId), { page } = state;
    state.navUntil = Date.now() + 30000;
    try { await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(error => { if (!/ERR_|net::|Timeout/.test(String(error.message))) throw error; }); } finally { state.navUntil = 0; }
    return this.view(runId);
  }
  // What an item is: a plain link that only reads, or anything else. When unsure, it counts as an action.
  async describe(target) {
    return target.first().evaluate(element => ({ tag: element.tagName.toLowerCase(), type: (element.getAttribute('type') || '').toLowerCase(), href: element.href || '', inForm: Boolean(element.closest('form')),
      label: (element.getAttribute('aria-label') || element.innerText || element.value || element.getAttribute('placeholder') || element.getAttribute('name') || '').trim().replace(/\s+/g, ' ').slice(0, 80),
      secret: [element.getAttribute('type'), element.getAttribute('autocomplete'), element.getAttribute('name'), element.id, element.getAttribute('aria-label'), element.getAttribute('placeholder')].join(' ') }), null, { timeout: 5000 })
      .catch(() => { throw new Error('That item is gone from the page (it changed). Read the page again with desk_web_read.'); });
  }
  plainLink(item) { return item.tag === 'a' && /^https?:/i.test(item.href) && !item.inForm && !ACTION_WORDS.test(`${item.href} ${item.label}`); }
  // One action the person OK'd: sending is let through for a few seconds, only around that action, then shut again.
  async withOk(runId, state, request, act) {
    const ok = await this.askOk(runId, request);
    if (!ok) throw new Error(`The person did not OK this: ${request.what}. Do not try it another way.`);
    state.okUntil = Date.now() + 15000; state.navUntil = state.okUntil;
    try { await act(); await state.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {}); } finally { state.okUntil = 0; state.navUntil = 0; }
  }
  async click(runId, number) {
    const state = await this.session(runId), { page } = state;
    const target = page.locator(`[data-rex-n="${Number(number)}"]`);
    if (!(await target.count())) throw new Error(`No item [${number}] on the page. Read the page again with desk_web_read.`);
    const item = await this.describe(target), host = siteOf(page.url());
    const press = () => Promise.all([page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {}), target.first().click({ timeout: 10000 })]);
    if (this.plainLink(item)) { state.navUntil = Date.now() + 15000; try { await press(); } finally { state.navUntil = 0; } }
    else await this.withOk(runId, state, { host, url: page.url(), what: `click "${item.label || item.tag}" (${item.tag === 'a' ? 'a link that may do something' : 'a button or form'}) on ${host}` }, press);
    return this.view(runId);
  }
  async type(runId, number, text, { submit = false } = {}) {
    const { page } = await this.session(runId);
    const target = page.locator(`[data-rex-n="${Number(number)}"]`);
    if (!(await target.count())) throw new Error(`No item [${number}] on the page. Read the page again with desk_web_read.`);
    const item = await this.describe(target);
    if (item.type === 'file') throw new Error('Files from this computer are never given to a web page.');
    if (SECRET_FIELD.test(item.secret)) throw new Error('Passwords, card and bank numbers and codes are typed only by the person, never by an agent. Stop and tell the person what is left for them.');
    await target.first().fill(String(text || '').slice(0, 2000), { timeout: 10000 });
    if (submit) {
      const state = await this.session(runId), host = siteOf(page.url());
      await this.withOk(runId, state, { host, url: page.url(), what: `press Enter in "${item.label || 'a field'}" on ${host}, which may send the form` }, () => Promise.all([page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {}), target.first().press('Enter')]));
    }
    return this.view(runId);
  }
  async back(runId) { const state = await this.session(runId); state.navUntil = Date.now() + 15000; try { await state.page.goBack({ timeout: 15000 }).catch(() => {}); } finally { state.navUntil = 0; } return this.view(runId); }
}
