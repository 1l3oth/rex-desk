import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PhoneHttps, LINKS, consentLink } from '../src/phone-https.js';

const HOST = 'laptop.tail1234.ts.net', PORT = 4555;
const memory = () => { const rows = new Map(); return { nodeId: 'node-a', get: (k, id) => rows.get(`${k}/${id}`), put: (k, id, v) => rows.set(`${k}/${id}`, v), delete: (k, id) => rows.delete(`${k}/${id}`), rows }; };
const running = (patch = {}) => ({ BackendState: 'Running', CurrentTailnet: { MagicDNSEnabled: true }, CertDomains: [HOST], ...patch });
const entry = proxy => ({ Handlers: { '/': { Proxy: proxy } } });
function fake({ status = running(), web = {}, missing = false, create } = {}) {
  const calls = [];
  const run = async args => {
    if (missing) return { code: 1, stdout: '', stderr: '', missing: true };
    if (args[0] === 'status') return { code: 0, stdout: JSON.stringify(status), stderr: '' };
    if (args[0] === 'serve' && args[1] === 'status') return { code: 0, stdout: JSON.stringify({ Web: web }), stderr: '' };
    calls.push(args);
    if (args.at(-1) === 'off') { delete web[`${HOST}:${args[1].split('=')[1]}`]; return { code: 0, stdout: '', stderr: '' }; }
    if (create) return create(args, web);
    web[`${HOST}:${args.find(arg => arg.startsWith('--https=')).split('=')[1]}`] = entry(args.at(-1));
    return { code: 0, stdout: '', stderr: '' };
  };
  return { run, calls, web };
}
const make = (options, store = memory()) => { const tool = fake(options); const https = new PhoneHttps({ store, port: () => PORT, run: tool.run }); return { https, tool, store }; };

test('one button makes the private https address for this port, shows it, and turns off only its own', async () => {
  const { https, tool, store } = make();
  assert.equal((await https.check()).state, 'ready');
  const on = await https.create();
  assert.deepEqual([on.state, on.url, on.ours], ['on', `https://${HOST}`, true]);
  assert.deepEqual(tool.calls[0], ['serve', '--bg', '--yes', '--https=443', `http://127.0.0.1:${PORT}`]);
  assert.ok(!tool.calls.flat().some(arg => /funnel/i.test(arg)), 'never Funnel');
  const off = await https.remove();
  assert.equal(off.state, 'ready');
  assert.deepEqual(tool.calls[1], ['serve', '--https=443', 'off']);
  assert.equal(store.rows.size, 0);
});

test('an address someone else made is shown but never turned off, and a busy 443 is left alone', async () => {
  const { https, tool } = make({ web: { [`${HOST}:443`]: entry(`http://127.0.0.1:${PORT}`) } });
  const seen = await https.check();
  assert.deepEqual([seen.state, seen.ours, seen.url], ['on', false, `https://${HOST}`]);
  await https.remove(); await https.create();
  assert.equal(tool.calls.length, 0, 'nothing changed');
  const other = make({ web: { [`${HOST}:443`]: entry('http://127.0.0.1:3000') } });
  const made = await other.https.create();
  assert.equal(made.url, `https://${HOST}:8443`);
  assert.equal(other.tool.web[`${HOST}:443`].Handlers['/'].Proxy, 'http://127.0.0.1:3000', 'the other entry is untouched');
  const full = make({ web: { [`${HOST}:443`]: entry('http://127.0.0.1:1'), [`${HOST}:8443`]: entry('http://127.0.0.1:2') } });
  assert.equal((await full.https.create()).state, 'taken');
  assert.equal(full.tool.calls.length, 0);
});

test('each missing requirement says what to do and links the right Tailscale page', async () => {
  const cases = [
    [{ missing: true }, 'missing', LINKS.download],
    [{ status: running({ BackendState: 'NeedsLogin' }) }, 'signed-out', LINKS.signin],
    [{ status: running({ BackendState: 'Stopped' }) }, 'signed-out', LINKS.signin],
    [{ status: running({ CurrentTailnet: { MagicDNSEnabled: false } }) }, 'no-dns', LINKS.dns],
    [{ status: running({ CertDomains: null }) }, 'no-https', LINKS.dns],
  ];
  for (const [options, state, link] of cases) {
    const { https, tool } = make(options);
    const result = await https.create();
    assert.deepEqual([result.state, result.link], [state, link], state);
    assert.equal(tool.calls.length, 0, `${state}: nothing is run that changes Tailscale`);
  }
});

test('when Tailscale asks to allow HTTPS, the button gives its page; a failure shows the reason', async () => {
  const consent = 'https://login.tailscale.com/f/serve?node=abc123';
  const ask = make({ create: () => ({ code: 1, stdout: `Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         ${consent}\n`, stderr: '', timedOut: true }) });
  const asked = await ask.https.create();
  assert.deepEqual([asked.state, asked.link], ['allow', consent]);
  const denied = make({ create: () => ({ code: 1, stdout: '', stderr: 'Access denied: serve config denied' }) });
  const failed = await denied.https.create();
  assert.deepEqual([failed.state, failed.detail], ['failed', 'Access denied: serve config denied']);
  assert.equal(consentLink('see https://evil.example.com/x'), '');
});

test('an older Tailscale without --yes gets the same command without it', async () => {
  const { https, tool } = make({ create: (args, web) => {
    if (args.includes('--yes')) return { code: 1, stdout: '', stderr: 'flag provided but not defined: -yes' };
    web[`${HOST}:443`] = entry(args.at(-1)); return { code: 0, stdout: '', stderr: '' };
  } });
  assert.equal((await https.create()).state, 'on');
  assert.deepEqual(tool.calls.at(-1), ['serve', '--bg', '--https=443', `http://127.0.0.1:${PORT}`]);
});

test('the Devices page shows the button, a reason with its link and Check again, and Turn off only for its own address', () => {
  const page = readFileSync(new URL('../ui/src/features/pages/devices.tsx', import.meta.url), 'utf8');
  const https = page.slice(page.indexOf('export function Https('), page.indexOf('\n}', page.indexOf('export function Https(')));
  assert.match(https, /if \(state === 'ready'\) return [^\n]*data-action="dev-https-on"/);
  assert.match(https, /'no-https': \[t\('HTTPS certificates are off for your Tailscale network\. In the DNS settings press Enable HTTPS, then press Check again\.'\)/);
  assert.match(https, /\/\^https:\\\/\\\/\(\[a-z0-9-\]\+\\\.\)\*tailscale\\\.com\\\/\/i\.test\(https\.link \|\| ''\) \? <a className="btn small" href=\{https\.link\}/, 'only a Tailscale link is shown, never another address');
  assert.match(https, /data-action="dev-https-check"/);
  assert.match(https, /if \(state === 'on'\) return https\.ours \? [^\n]*data-action="dev-https-off"[^\n]*: null;/, 'Turn off only for its own address');
  assert.match(LINKS.dns, /^https:\/\/login\.tailscale\.com\/admin\/dns$/);
  assert.doesNotMatch(readFileSync(new URL('../src/phone-https.js', import.meta.url), 'utf8'), /'funnel'/i, 'never runs tailscale funnel');
});
