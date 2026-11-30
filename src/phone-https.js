// The private https address of this Rex Desk on the person's Tailscale network (https://<computer>.<tailnet>.ts.net), made
// with "tailscale serve" in the background. A phone's browser only lets a page use the microphone over https, so voice on the
// phone needs it. Private only: never Funnel, so nothing is on the public internet.
// How serve works (tailscale.com/kb/1242/tailscale-serve, kb/1312/serve, kb/1153/enabling-https): it needs the person
// signed in, MagicDNS and HTTPS certificates on in the tailnet; "tailscale serve --bg --https=<port> <target>" keeps
// running until "tailscale serve --https=<port> off" (the same flags, target optional) turns that one entry off.
// Rex Desk only ever turns off the entry it made itself, and never one it did not make.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';

const WINDOWS_CLI = 'C:\\Program Files\\Tailscale\\tailscale.exe';
export const tailscaleCommand = () => process.platform === 'win32' && existsSync(WINDOWS_CLI) ? WINDOWS_CLI : 'tailscale';
// Runs the tailscale command and resolves { code, stdout, stderr, missing, timedOut }; never rejects.
export const runTailscale = (args, { timeout = 10000 } = {}) => new Promise(resolve => {
  execFile(tailscaleCommand(), args, { windowsHide: true, timeout, killSignal: 'SIGKILL' }, (error, stdout, stderr) => resolve({
    code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''),
    missing: error?.code === 'ENOENT', timedOut: Boolean(error?.killed),
  }));
});

export const LINKS = {
  download: 'https://tailscale.com/download',
  signin: 'https://login.tailscale.com/start',
  dns: 'https://login.tailscale.com/admin/dns',
  serve: 'https://tailscale.com/kb/1312/serve',
};
// The https ports Rex Desk may use: 443 gives an address with no port; 8443 only when 443 already serves something else.
const PORTS = [443, 8443];
const proxyTo = (entry, port) => /^http:\/\/(127\.0\.0\.1|localhost):(\d+)\/?$/.exec(String(entry?.Handlers?.['/']?.Proxy || ''))?.[2] === String(port);
// A sign-in or consent link that "tailscale serve" prints when HTTPS still has to be allowed (only Tailscale's own pages).
export const consentLink = text => (String(text).match(/https:\/\/(?:login\.)?tailscale\.com\/[^\s"']+/) || [])[0] || '';

export class PhoneHttps {
  // store: Rex Desk's store (remembers the entry it made); port: this server's real port; run: the tailscale command (tests pass a fake).
  constructor({ store, port, run = runTailscale, onAddress = () => {} }) {
    this.store = store; this.port = port; this.run = run; this.onAddress = onAddress;
    this.state = { state: 'unknown' };
  }
  // Kept per computer (a backed-up record from another computer never counts as made here).
  key() { return `node:${this.store.nodeId || 'local'}`; }
  made() { return this.store.get('phone-https', this.key()) || null; }
  view() { return { ...this.state, busy: Boolean(this.busy) }; }
  async status() {
    const result = await this.run(['status', '--json']);
    if (result.missing) return { state: 'missing', link: LINKS.download };
    let status = null; try { status = JSON.parse(result.stdout); } catch { status = null; }
    if (!status) return { state: 'signed-out', link: LINKS.signin };
    if (status.BackendState !== 'Running') return { state: 'signed-out', link: LINKS.signin };
    if (!status.CurrentTailnet?.MagicDNSEnabled) return { state: 'no-dns', link: LINKS.dns };
    const host = String(status.CertDomains?.[0] || '').toLowerCase();
    if (!host) return { state: 'no-https', link: LINKS.dns };
    return { state: 'ready', host };
  }
  async serveConfig() {
    const result = await this.run(['serve', 'status', '--json']);
    try { return JSON.parse(result.stdout || '{}') || {}; } catch { return {}; }
  }
  // Reads where things stand (read only) and keeps it for the Devices page.
  async check() {
    const port = this.port();
    let next = await this.status();
    if (next.state === 'ready' && port) {
      const web = (await this.serveConfig()).Web || {}, made = this.made();
      const found = Object.keys(web).find(key => key.toLowerCase().startsWith(`${next.host}:`) && proxyTo(web[key], port));
      if (found) {
        const https = Number(found.split(':').pop());
        next = { state: 'on', url: `https://${next.host}${https === 443 ? '' : `:${https}`}`, ours: Boolean(made && made.https === https && made.port === port) };
      } else {
        const free = PORTS.find(https => !web[`${next.host}:${https}`]);
        next = free ? { state: 'ready', host: next.host } : { state: 'taken', link: LINKS.serve };
      }
    }
    // An entry Rex Desk made that is gone (turned off in Tailscale) is forgotten, so Turn off never touches a later one.
    if (next.state === 'ready' && this.made()) this.store.delete('phone-https', this.key());
    this.state = next;
    this.onAddress(next.state === 'on' ? next.url : '');
    return this.view();
  }
  // The one button: makes the private https address for this Rex Desk in the background.
  async create() {
    if (this.busy) return this.view();
    this.busy = true;
    try {
      const before = await this.check(), port = this.port();
      if (before.state !== 'ready') return before;
      const web = (await this.serveConfig()).Web || {}, host = this.state.host;
      const https = PORTS.find(item => !web[`${host}:${item}`]);
      if (!https) { this.state = { state: 'taken', link: LINKS.serve }; return this.view(); }
      const args = ['serve', '--bg', '--yes', `--https=${https}`, `http://127.0.0.1:${port}`];
      let result = await this.run(args, { timeout: 25000 });
      // An older Tailscale without --yes: the same command without it.
      if (result.code && /flag provided but not defined: -yes/.test(result.stderr + result.stdout)) result = await this.run(args.filter(arg => arg !== '--yes'), { timeout: 25000 });
      const link = consentLink(result.stdout + result.stderr);
      const after = await this.check();
      if (after.state === 'on') {
        if (!this.made() || !after.ours) { this.store.put('phone-https', this.key(), { https, port, at: new Date().toISOString() }); return this.check(); }
        return after;
      }
      // Tailscale asked to allow HTTPS once in the browser (and waited); the person allows it, then presses Check again.
      if (link) { this.state = { state: 'allow', link }; return this.view(); }
      const detail = (result.stderr || result.stdout).trim().split(/\r?\n/).filter(Boolean).at(-1) || (result.timedOut ? 'Tailscale did not answer.' : '');
      this.state = { state: 'failed', detail: detail.slice(0, 300), link: LINKS.serve };
      return this.view();
    } finally { this.busy = false; }
  }
  // Turns off only the entry Rex Desk made, and only while it still points at this Rex Desk.
  async remove() {
    const made = this.made();
    if (!made) return this.check();
    const now = await this.check();
    if (now.state === 'on' && now.ours) await this.run(['serve', `--https=${made.https}`, 'off'], { timeout: 15000 });
    this.store.delete('phone-https', this.key());
    return this.check();
  }
}
