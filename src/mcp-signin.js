// Rex Desk owns the sign-in of remote MCP servers (L30), the way the MCP authorization spec says: it reads the server's
// protected-resource and authorization-server metadata, registers itself as a public client (dynamic client registration),
// opens the browser with PKCE (S256) and the resource parameter, and catches the answer on a one-time local port. The tokens
// stay encrypted on this computer (never in the cloud copy), are refreshed before they run out, and go only to the exact
// address they were made for, as an Authorization header on the connections Rex Desk itself makes. No agent gets them, and
// no CLI file is touched.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import { createHash, randomBytes } from 'node:crypto';
import { discoverOAuthServerInfo, extractWWWAuthenticateParams, registerClient, startAuthorization, exchangeAuthorization, refreshAuthorization, selectResourceURL } from '@modelcontextprotocol/sdk/client/auth.js';

const KIND = 'mcpauth';
const EARLY_MS = 10 * 60000, TICK_MS = 60000, WAIT_MS = 5 * 60000, ASK_MS = 30000, REVOKE_MS = 3000;
// The server said this sign-in is over (not a network blip): only a new sign-in helps.
const OVER = new Set(['invalid_grant', 'invalid_client', 'unauthorized_client']);
export const SIGN_IN_HELP = 'Needs sign-in. Ask the person to press Sign in for it in Rex Desk, Settings, Connectors. Rex Desk does the whole sign-in: never tell them to use a terminal, /mcp or a config file.';

// Pre-registered OAuth providers that do not support RFC 7591 dynamic client registration.
// Credentials stay in env/runtime config (never in public/connectors/catalog.json) and are only
// used for explicitly supported resource URLs whose discovered issuer and endpoints match this
// hard-coded trusted configuration.
function exactHttpsUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { return ''; }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return '';
  return url.href;
}
function normalizedBaseUrl(value) {
  const href = exactHttpsUrl(value);
  return href ? href.replace(/\/$/, '') : '';
}
const OAUTH_PROVIDERS = {
  google: {
    clientIdEnv: 'REX_GOOGLE_OAUTH_CLIENT_ID',
    clientSecretEnv: 'REX_GOOGLE_OAUTH_CLIENT_SECRET',
    scopesEnv: 'REX_GOOGLE_OAUTH_SCOPES',
    resourceUrls: new Set(['https://drivemcp.googleapis.com/mcp/v1', 'https://gmailmcp.googleapis.com/mcp/v1']),
    // Which Google service each MCP server is, for the Rex Desk server that holds our Google client (src/google-connect.ts there).
    services: { 'https://drivemcp.googleapis.com/mcp/v1': 'drive', 'https://gmailmcp.googleapis.com/mcp/v1': 'gmail' },
    issuers: new Set(['https://accounts.google.com']),
    endpoints: {
      authorization: new Set(['https://accounts.google.com/o/oauth2/v2/auth']),
      token: new Set(['https://oauth2.googleapis.com/token']),
      revocation: new Set(['https://oauth2.googleapis.com/revoke']),
      userinfo: new Set([
        'https://openidconnect.googleapis.com/v1/userinfo',
        'https://www.googleapis.com/oauth2/v3/userinfo',
      ]),
    },
    includeResource: false,
    // The Rex Desk server holds our Google client and does the sign-in (startBroker): no client is needed on this computer.
    brokered: true,
    authParams: { access_type: 'offline', prompt: 'select_account consent' },
    defaultScopes: ['https://www.googleapis.com/auth/drive.readonly', 'openid', 'email'],
    revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
    managePermissionsUrl: 'https://myaccount.google.com/permissions',
    unsupportedUrlMessage: 'This server address is not a supported Google MCP server, so Rex Desk will not use Google sign-in credentials there.',
    missingMessage: (name = 'Google') => `${name} cannot be connected from this copy of Rex Desk. Sign in to your Rex Desk account and try again.`,
  },
};
const normalizeScopes = value => {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,]+/) : [];
  return list.map(item => String(item || '').trim()).filter(Boolean).join(' ');
};
// Only explicitly supported resource URLs match a pre-registered provider; a connector name or
// server-claimed issuer is never enough on its own.
export function oauthProviderFor({ provider, url } = {}) {
  const normalizedUrl = normalizedBaseUrl(url);
  if (!normalizedUrl) return null;
  for (const [id, spec] of Object.entries(OAUTH_PROVIDERS)) {
    if (provider && provider !== id) continue;
    if (spec.resourceUrls.has(normalizedUrl)) return { id, ...spec };
  }
  return null;
}
export function trustedProviderEndpoint(spec, kind, value) {
  const allowed = spec?.endpoints?.[kind];
  if (!allowed) return false;
  return allowed.has(exactHttpsUrl(value));
}
export function preRegisteredOAuthClient({ provider, url, env = process.env, oauthClients = {} } = {}) {
  const spec = oauthProviderFor({ provider, url });
  if (!spec) return null;
  const configured = oauthClients?.[spec.id] || {};
  const clientId = String(configured.clientId ?? configured.client_id ?? env?.[spec.clientIdEnv] ?? '').trim();
  const clientSecret = String(configured.clientSecret ?? configured.client_secret ?? env?.[spec.clientSecretEnv] ?? '').trim();
  const scopes = normalizeScopes(configured.scopes ?? (spec.scopesEnv ? env?.[spec.scopesEnv] : ''));
  const client = clientId && clientSecret ? { client_id: clientId, client_secret: clientSecret, token_endpoint_auth_method: 'client_secret_post' } : null;
  return { provider: spec, client, scopes };
}
const sanitizeEmail = value => {
  const email = String(value || '').replace(/[\r\n\t\0]/g, '').trim();
  return email && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
};
// Non-secret account email from an OIDC id_token payload (received directly over TLS from the pinned token endpoint).
export function emailFromIdToken(idToken) {
  if (typeof idToken !== 'string') return '';
  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[1]) return '';
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return sanitizeEmail(payload?.email);
  } catch { return ''; }
}

// What the person reads when a sign-in fails: always Rex Desk's own words. What the server wrote can hold sensitive values
// (tokens, codes, addresses with keys), so only its OAuth error code picks the message (RFC 6749, RFC 7591).
const FAILED = 'The sign-in failed. Try again.';
const BY_CODE = {
  access_denied: 'The sign-in was refused. Try again and allow Rex Desk.',
  invalid_grant: 'The sign-in was no longer valid. Try again.',
  invalid_client: 'The server did not accept Rex Desk as an app. Try again.',
  unauthorized_client: 'The server does not let Rex Desk sign in this way.',
  invalid_client_metadata: 'The server did not let Rex Desk register to sign in.',
  invalid_redirect_uri: 'The server did not accept the address Rex Desk uses to finish the sign-in.',
  invalid_scope: 'The server refused the access Rex Desk asked for.',
  invalid_request: 'The server did not accept the sign-in request.',
  invalid_target: 'The server did not accept the sign-in request.',
  unsupported_grant_type: 'The server does not offer this kind of sign-in.',
  unsupported_response_type: 'The server does not offer this kind of sign-in.',
  server_error: 'The sign-in server had a problem. Try again later.',
  temporarily_unavailable: 'The sign-in server is busy. Try again later.',
};
// A message Rex Desk wrote itself, so it may be shown as it is.
class Plain extends Error {}
export function validatePreRegisteredOAuth(spec, { authorizationServerUrl = '', issuer = '', authorizationEndpoint = '', tokenEndpoint = '', revocationEndpoint = '', userinfoEndpoint = '' } = {}) {
  if (!spec) return;
  if (authorizationServerUrl && !spec.issuers.has(normalizedBaseUrl(authorizationServerUrl))) {
    throw new Plain('This server named an untrusted sign-in issuer, so Rex Desk stopped to keep your sign-in safe.');
  }
  if (!spec.issuers.has(normalizedBaseUrl(issuer))) {
    throw new Plain('This server named an untrusted sign-in issuer, so Rex Desk stopped to keep your sign-in safe.');
  }
  if (!trustedProviderEndpoint(spec, 'authorization', authorizationEndpoint)) {
    throw new Plain('The sign-in page does not match the trusted sign-in addresses, so Rex Desk stopped to keep your sign-in safe.');
  }
  if (!trustedProviderEndpoint(spec, 'token', tokenEndpoint)) {
    throw new Plain('The token address does not match the trusted sign-in addresses, so Rex Desk stopped to keep your sign-in safe.');
  }
  if (revocationEndpoint && !trustedProviderEndpoint(spec, 'revocation', revocationEndpoint)) {
    throw new Plain('The revocation address does not match the trusted sign-in addresses, so Rex Desk stopped to keep your sign-in safe.');
  }
  if (userinfoEndpoint && !trustedProviderEndpoint(spec, 'userinfo', userinfoEndpoint)) {
    throw new Plain('The account info address does not match the trusted sign-in addresses, so Rex Desk stopped to keep your sign-in safe.');
  }
}
// What the person reads when connecting Google through the Rex Desk server did not work.
const brokerError = error => {
  const code = String(error?.errorCode || '');
  if (code === 'scope_missing') return 'Google did not give Rex Desk the access it needs. Press Connect again and leave the boxes ticked.';
  if (code === 'exchange_failed') return 'Google did not finish the sign-in. Try again.';
  if (error instanceof Plain) return error.message;
  return signInError(error);
};
export const signInError = error => {
  if (error instanceof Plain) return error.message;
  const code = String(error?.errorCode || error?.constructor?.errorCode || '');
  return Object.hasOwn(BY_CODE, code) ? BY_CODE[code] : FAILED;
};
export const addressOf = config => {
  if (!config?.url) return '';
  try { const url = new URL(String(config.url)); url.hash = ''; return url.href; } catch { return ''; }
};
const idOf = url => createHash('sha256').update(url).digest('hex').slice(0, 24);
const local = url => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
// A private or loopback destination: a loopback or .local/localhost name, a mapped IPv6 form, the IPv6 ranges ::1, fc00::/7
// and fe80::/10, or the IPv4 ranges 0/8, 127/8, 10/8, 192.168/16, 172.16-31, 169.254/16 and 100.64/10
// (shared address space, which Tailscale and carrier NAT use for devices on the person's own network). A tool server must never be able to
// name one for Rex Desk to reach, so it cannot point the sign-in at this computer or the private network around it.
export function privateHost(host) {
  let name = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  // IPv4-mapped IPv6 in either canonical form: the dotted ::ffff:127.0.0.1 and the hex ::ffff:7f00:1 both mean the IPv4 address.
  const hex = name.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) { const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16); name = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`; }
  else name = name.replace(/^::ffff:/, '');
  if (!name || name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local') || name === '::1' || name === '0.0.0.0') return true;
  if (/^(fc|fd)[0-9a-f]{2}:/.test(name) || name.startsWith('fe80:')) return true;
  const parts = name.split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part))) return false;
  return parts[0] === 0 || parts[0] === 127 || parts[0] === 10 || (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) || (parts[0] === 192 && parts[1] === 168) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 169 && parts[1] === 254);
}
const originOf = value => { try { return new URL(String(value)).origin; } catch { return ''; } };
// Only https; plain http only to this computer, and only when the owner allowed it (tests and local servers under test).
function safeAddress(value, what, loopback = false) {
  let url; try { url = new URL(String(value)); } catch { throw new Plain(`The ${what} is not a valid address, so Rex Desk does not sign in there.`); }
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:' && local(url))) throw new Plain(`The ${what} is not a secure address, so Rex Desk does not sign in there.`);
  return url;
}
// An address that carries a credential of its own (a user and password, or a key or token in the query) is the person's
// typed key, not something to sign in to: such an address is refused, so this flow never sends it around or keeps it.
const CARRIES = /auth|token|key|secret|passw|credential|sig|code/i;
export const carriesCredential = url => Boolean(url.username || url.password || [...url.searchParams.keys()].some(name => CARRIES.test(name)));
export const MOVED_SIGN_IN = 'The sign-in server tried to send Rex Desk to another address, so Rex Desk stopped there to keep your sign-in safe.';
// The fetch for a request that carries a code, a PKCE verifier, a refresh token or a registration: only to the one address
// found at sign-in, over https, never following a redirect, and never waiting long.
function pinnedTo(address, what, { fetcher, loopback, ms = ASK_MS, guard }) {
  const home = safeAddress(address, what, loopback); home.hash = '';
  if (carriesCredential(home)) throw new Plain(`The ${what} has a key or password in it, so Rex Desk does not sign in there.`);
  return async (target, init = {}) => {
    const to = new URL(String(target)); to.hash = '';
    if (to.href !== home.href) throw new Plain(MOVED_SIGN_IN);
    // Resolve and check the address right before the token leaves, and pin the connection to that same resolved address.
    const pin = guard ? await guard(to, what) : null;
    const limit = AbortSignal.timeout(ms), signal = init.signal ? AbortSignal.any([init.signal, limit]) : limit;
    const response = await fetcher(to.href, { ...init, pin, redirect: 'manual', signal });
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) { await response.body?.cancel?.().catch(() => {}); throw new Plain(MOVED_SIGN_IN); }
    return response;
  };
}
// Discovery sends no secret, but the addresses it reads come from the server: each one, and each redirect, is checked (secure,
// no key in it) before Rex Desk asks there, every request is bounded, and a chain of redirects stops after a few.
const REDIRECTS = 3;
function checkedFetch(fetcher, check, ms = ASK_MS) {
  return async (target, init = {}) => {
    let to = String(target);
    for (let hop = 0; ; hop++) {
      const pin = await check(to);
      const limit = AbortSignal.timeout(ms), signal = init.signal ? AbortSignal.any([init.signal, limit]) : limit;
      const response = await fetcher(to, { ...init, pin, redirect: 'manual', signal });
      const next = response.status >= 300 && response.status < 400 && response.headers?.get?.('location');
      if (!next) return response;
      await response.body?.cancel?.().catch(() => {});
      if (hop >= REDIRECTS || String(init.method || 'GET').toUpperCase() !== 'GET') throw new Plain(MOVED_SIGN_IN);
      to = new URL(next, to).href;
    }
  };
}
// A small fetch over node:http/https that connects to an already-resolved, already-checked address (init.pin) while keeping
// the host name for TLS (SNI) and the Host header. The one resolution that passed the private-address check is the one the
// socket uses, so a name that answers public on the check and private on the connect (DNS rebinding) cannot slip through.
// Only the simple sign-in shapes are needed: GET/POST, a string body, headers, an abort signal, and no redirect following.
export function nodeFetch(target, init = {}) {
  return new Promise((resolve, reject) => {
    let url; try { url = new URL(String(target)); } catch (error) { reject(error); return; }
    const mod = url.protocol === 'https:' ? https : http;
    const pin = init.pin;
    // The OAuth SDK passes a Headers object and a URLSearchParams body, neither of which survives a plain spread or
    // Buffer.from: normalize the headers to a flat object (covering Headers, arrays of pairs and plain objects) and the
    // body to a string so the content-type and form the SDK set actually reach the token and refresh endpoints.
    const headers = {};
    if (init.headers) for (const [key, value] of new Headers(init.headers)) headers[key] = value;
    let body = init.body;
    if (body != null && typeof body !== 'string') body = body instanceof URLSearchParams ? body.toString() : Buffer.from(body);
    if (body != null && headers['content-length'] == null) headers['content-length'] = String(Buffer.byteLength(body));
    const options = { method: (init.method || 'GET').toUpperCase(), headers };
    if (pin?.address) {
      const family = pin.family || (pin.address.includes(':') ? 6 : 4);
      // Node asks for either one address (cb(err, address, family)) or, with autoselect, all of them (cb(err, [{...}])).
      options.lookup = (_host, opts, cb) => opts?.all ? cb(null, [{ address: pin.address, family }]) : cb(null, pin.address, family);
      if (url.protocol === 'https:') options.servername = url.hostname; // TLS still sees the real host name, not the pinned IP
    }
    let settled = false;
    const done = fn => { if (!settled) { settled = true; fn(); } };
    const fail = error => done(() => reject(error instanceof Error ? error : new Error(String(error))));
    const request = mod.request(url, options, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      // If the connection drops after the headers but before the body ends, Node fires 'aborted'/'error'/'close' without
      // 'end': reject instead of waiting forever, so a sign-in or refresh that loses its server fails rather than hangs.
      response.on('aborted', () => fail(new Error('the connection dropped before the response finished')));
      response.on('error', fail);
      response.on('close', () => { if (!response.complete) fail(new Error('the connection closed before the response finished')); });
      response.on('end', () => done(() => {
        const text = Buffer.concat(chunks).toString('utf8');
        const get = name => { const value = response.headers[String(name).toLowerCase()]; return Array.isArray(value) ? value.join(', ') : (value ?? null); };
        const make = () => ({ ok: response.statusCode >= 200 && response.statusCode < 300, status: response.statusCode, statusText: response.statusMessage || '', url: url.href, type: 'basic', redirected: false,
          headers: { get, has: name => get(name) !== null, forEach: fn => { for (const [key, value] of Object.entries(response.headers)) fn(Array.isArray(value) ? value.join(', ') : value, key); } },
          async json() { return JSON.parse(text); }, async text() { return text; }, body: { cancel: async () => {} }, clone: () => make() });
        resolve(make());
      }));
    });
    request.on('error', fail);
    if (init.signal) {
      if (init.signal.aborted) request.destroy(new Error('aborted'));
      else init.signal.addEventListener('abort', () => request.destroy(new Error('aborted')), { once: true });
    }
    if (body != null) request.write(body);
    request.end();
  });
}
// The transport for every sign-in request: once a destination is resolved and checked (pin set), reach exactly that address;
// the person's own loopback server (no pin) uses the platform fetch unchanged.
const pinnedTransport = (target, init = {}) => init.pin ? nodeFetch(target, init) : fetch(target, init);

// Resolve a host once and refuse it if it is private: a literal private address, or a name the injected resolver maps to
// one (so a public name pointed at a private IP is caught too). Returns the resolved address to pin the connection to, so
// the address checked is the address reached. Fails closed: a name that does not resolve (lookup error or empty answer)
// is refused, never left to an unpinned fetch that could reach an unchecked address.
async function resolvePublicAddress(host, what, resolver) {
  const inside = () => new Plain(`The ${what} this server named points inside this computer or network, so Rex Desk does not sign in there.`);
  if (privateHost(host)) throw inside();
  let addresses; try { addresses = await resolver(host); } catch { addresses = null; }
  if (!addresses?.length) throw new Plain(`The ${what} this server named could not be checked, so Rex Desk did not sign in there.`);
  if (addresses.some(entry => privateHost(entry.address))) throw inside();
  return { address: addresses[0].address, family: addresses[0].family };
}

// Guarded, DNS-pinned discovery fetch shared by mcp-signin and connector-catalog: every request and every redirect hop is
// checked (secure, no credential in the URL, resolved to a public IP when off-origin) and pinned before it is sent.
export function discoveryFetch({ fetcher = pinnedTransport, loopback = false, ms = ASK_MS, resolver = host => dns.lookup(host, { all: true }), home = '' } = {}) {
  const check = async address => {
    const url = safeAddress(address, 'sign-in information address', loopback);
    if (carriesCredential(url)) throw new Plain('The sign-in information address this server named has a key or password in it, so Rex Desk does not sign in there.');
    if (loopback) return null;
    if (home && url.origin === home) return null;
    return resolvePublicAddress(url.hostname, 'sign-in information address', resolver);
  };
  return checkedFetch(fetcher, check, ms);
}

// A promise with its two ends, handled from the start: a failure before anyone waits on it is never left unhandled.
const waitable = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); promise.catch(() => {}); return { promise, resolve, reject }; };
// Answers the browser's sign-in tab with a small page, once.
const sayTo = (response, status, text) => { if (response && !response.writableEnded) response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', connection: 'close' }).end(page(text)); };
// The callback's address, or nothing after answering a request that is not the callback (the sign-in keeps waiting).
const callbackAddress = (request, say) => {
  let asked; try { asked = new URL(request.url, 'http://127.0.0.1'); } catch { say(400, 'This is not the sign-in Rex Desk is waiting for. Start it again from Rex Desk.'); return null; }
  if (asked.pathname !== '/callback') { say(404, 'Nothing here.'); return null; }
  return asked;
};
const page = text => `<!doctype html><meta charset="utf-8"><title>Rex Desk</title><body style="font:18px system-ui;padding:40px">${text}</body>`;

export class McpSignIn {
  constructor(store, { fetcher = pinnedTransport, changed = () => {}, loopback = false, askMs = ASK_MS, resolver = host => dns.lookup(host, { all: true }), env = process.env, oauthClients = {}, oauthFor = null } = {}) {
    this.store = store; this.fetcher = fetcher; this.changed = changed; this.loopback = loopback; this.ms = askMs; this.resolver = resolver; this.env = env; this.oauthClients = oauthClients; this.oauthFor = oauthFor;
    this.waiting = new Map(); this.refreshing = new Map(); this.timer = null;
  }
  record(url) { return url ? this.store.get(KIND, idOf(url)) || null : null; }
  secret(record) { try { return JSON.parse(this.store.decrypt(record.sealed)); } catch { return null; } }
  save(url, name, secret, status = 'connected', accountEmail = '') {
    const id = idOf(url), email = sanitizeEmail(accountEmail);
    this.store.put(KIND, id, { id, url, name, status, ...(email ? { accountEmail: email } : {}), expiresAt: secret.expiresAt || 0, sealed: this.store.encrypt(JSON.stringify(secret)), at: new Date().toISOString() });
  }
  expire(record) {
    const now = this.store.get(KIND, record.id); if (!now || now.status === 'expired') return;
    this.store.put(KIND, record.id, { ...now, status: 'expired', at: new Date().toISOString() }); this.changed(now.url);
  }
  // Every secret held for a server's address, so it can be taken out of whatever that server sends back.
  secrets(config) { const record = this.record(addressOf(config)), held = record && this.secret(record); return held ? [held.accessToken, held.refreshToken, held.client?.client_secret, held.client?.registration_access_token].filter(Boolean) : []; }
  // What the pages show: no token and no address, ever. Non-secret accountEmail is included when known.
  state(url) {
    const record = this.record(url);
    return {
      state: record?.status || '',
      waiting: this.waiting.has(url),
      link: this.waiting.get(url)?.link || '',
      error: this.waiting.get(url)?.error || '',
      ...(record?.accountEmail ? { accountEmail: record.accountEmail } : {}),
    };
  }
  expired() { return this.store.list(KIND).filter(record => record.status === 'expired').map(({ id, name, at }) => ({ id, name, at })); }

  // ---- signing in ----
  async discover(url, oauth = {}, name = '') {
    if (oauth?.provider && Object.hasOwn(OAUTH_PROVIDERS, oauth.provider) && !oauthProviderFor({ provider: oauth.provider, url })) {
      throw new Plain(OAUTH_PROVIDERS[oauth.provider].unsupportedUrlMessage);
    }
    // The person's own server, and its own same-origin sign-in endpoints, may be private; every other destination must be public.
    const home = originOf(url);
    // The server's 401 may name where its metadata is; without that the well-known addresses are tried (the SDK does both).
    let challenge = {};
    try {
      this.endpoint(url, 'server address');
      const response = await this.fetcher(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), signal: AbortSignal.timeout(15000), redirect: 'manual' });
      challenge = extractWWWAuthenticateParams(response); await response.body?.cancel?.().catch(() => {});
    } catch { /* discovery below reports a server that cannot be reached */ }
    let discoveredRevocation = '';
    const guardedDiscovery = discoveryFetch({ fetcher: this.fetcher, loopback: this.loopback, ms: this.ms, resolver: this.resolver, home });
    const captureMeta = async (target, init) => {
      const response = await guardedDiscovery(target, init);
      if (response.ok && /\/\.well-known\/(?:openid-configuration|oauth-authorization-server)/i.test(String(target))) {
        try { const data = await response.clone().json(); if (data?.authorization_endpoint) discoveredRevocation = typeof data.revocation_endpoint === 'string' ? data.revocation_endpoint : ''; } catch { /* ignore */ }
      }
      return response;
    };
    const info = await discoverOAuthServerInfo(url, { resourceMetadataUrl: challenge.resourceMetadataUrl, fetchFn: captureMeta });
    const metadata = info.authorizationServerMetadata;
    if (!metadata) throw new Plain('This server does not say how to sign in to it.');
    const discoveredRevocationEndpoint = metadata.revocation_endpoint || discoveredRevocation || '';
    const userinfoEndpoint = metadata.userinfo_endpoint || '';
    const pre = preRegisteredOAuthClient({ provider: oauth?.provider, url, env: this.env, oauthClients: this.oauthClients });
    if (pre?.provider) {
      validatePreRegisteredOAuth(pre.provider, {
        authorizationServerUrl: info.authorizationServerUrl,
        issuer: metadata.issuer,
        authorizationEndpoint: metadata.authorization_endpoint,
        tokenEndpoint: metadata.token_endpoint,
        revocationEndpoint: discoveredRevocationEndpoint,
        userinfoEndpoint,
      });
    }
    // Every address the server named is checked like the one the person added: secure, with no key or password in it, and
    // never a private or loopback destination off the server's own origin.
    await this.named(info.authorizationServerUrl, 'sign-in server', home);
    for (const [key, what] of [['authorization_endpoint', 'sign-in page'], ['token_endpoint', 'token address']]) await this.named(metadata[key], what, home);
    if (discoveredRevocationEndpoint) await this.named(discoveredRevocationEndpoint, 'revocation address', home);
    if (userinfoEndpoint) await this.named(userinfoEndpoint, 'account info address', home);
    if (!metadata.code_challenge_methods_supported?.includes('S256')) throw new Plain('This server does not offer the safe sign-in (PKCE) that MCP requires.');
    let client = null;
    if (pre?.provider) {
      if (!pre.client) throw new Plain(pre.provider.missingMessage(name || 'This server'));
      client = pre.client;
    } else if (metadata.registration_endpoint) {
      await this.named(metadata.registration_endpoint, 'registration address', home);
    } else {
      throw new Plain('This server lets only apps it approved sign in, so Rex Desk cannot sign in to it yet.');
    }
    const includeResource = oauth?.includeResource ?? pre?.provider?.includeResource ?? true;
    let resourceValue;
    if (includeResource) {
      const resource = await selectResourceURL(url, {}, info.resourceMetadata);
      if (resource) await this.named(info.resourceMetadata.resource, 'server address', home);
      resourceValue = resource ? String(info.resourceMetadata.resource) : url;
    }
    const explicitScope = pre?.scopes || normalizeScopes(oauth?.scopes) || normalizeScopes(pre?.provider?.defaultScopes);
    // The MCP server often names only its own scopes (Vercel: "openid"), while its sign-in server gives a refresh token only
    // for offline_access. Without it the sign-in ended when the access token ran out, so it is asked for whenever the sign-in
    // server offers it and can refresh. A connector that names its scopes itself keeps exactly those.
    const named = explicitScope || challenge.scope || info.resourceMetadata?.scopes_supported?.join(' ') || '';
    const canRefresh = !metadata.grant_types_supported || metadata.grant_types_supported.includes('refresh_token');
    const offline = !explicitScope && canRefresh && metadata.scopes_supported?.includes('offline_access') && !named.split(' ').includes('offline_access');
    const scope = [named, offline ? 'offline_access' : ''].filter(Boolean).join(' ') || undefined;
    const authParams = { ...(pre?.provider?.authParams || {}), ...(oauth?.authParams || {}) };
    const revocationEndpoint = discoveredRevocationEndpoint || pre?.provider?.revocationEndpoint || '';
    return { server: info.authorizationServerUrl, metadata, resource: resourceValue, scope, client, authParams, revocationEndpoint, userinfoEndpoint };
  }
  async fetchAccountEmail(userinfoEndpoint, accessToken, home) {
    if (!userinfoEndpoint || !accessToken) return '';
    try {
      const pinned = this.pinned(userinfoEndpoint, 'account info address', home);
      const response = await pinned(userinfoEndpoint, { method: 'GET', headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } });
      if (!response.ok) return '';
      const data = await response.json();
      return sanitizeEmail(data?.email);
    } catch { return ''; }
  }
  // Starts a sign-in and gives back the page to open. done resolves when the browser came back and the tokens are saved.
  async start(name, address, oauth = null) {
    const url = addressOf({ url: address }); if (!url) throw new Plain('This server has no web address to sign in to.');
    const home = originOf(url);
    const couldNot = error => new Error(error instanceof Plain ? error.message : `Rex Desk could not start the sign-in. ${signInError(error)}`);
    const options = oauth || this.oauthFor?.(name, url) || {};
    const google = oauthProviderFor({ provider: 'google', url });
    if (google && this.broker && !preRegisteredOAuthClient({ provider: 'google', url, env: this.env, oauthClients: this.oauthClients })?.client) return this.startBroker(name, url, google);
    let found;
    try {
      if (carriesCredential(safeAddress(url, 'server address', this.loopback))) throw new Plain('This address has a key or password in it, so Rex Desk does not sign in there.');
      this.cancel(url); found = await this.discover(url, options, name);
    } catch (error) { throw couldNot(error); }
    const state = randomBytes(24).toString('base64url');
    const { promise: code, resolve: answer, reject: fail } = waitable();
    // The browser's callback response is held open and answered only once the token exchange and save finish, so the tab
    // says "Signed in" only when the sign-in really is saved, and a plain failure page when it is not.
    let reply = null;
    const finish = (status, text) => sayTo(reply, status, text);
    const listener = http.createServer((request, response) => {
      const say = (status, text) => sayTo(response, status, text);
      // A request whose address cannot be read is answered and ignored; the sign-in keeps waiting for the real one.
      const asked = callbackAddress(request, say); if (!asked) return;
      const issuer = asked.searchParams.get('iss');
      if (asked.searchParams.get('state') !== state || (issuer && issuer !== found.metadata.issuer)) return say(400, 'This is not the sign-in Rex Desk is waiting for. Start it again from Rex Desk.');
      if (!asked.searchParams.get('code')) { say(400, 'The sign-in did not finish. You can close this tab and try again from Rex Desk.'); fail(Object.assign(new Error('refused'), { errorCode: asked.searchParams.get('error') || '' })); return; }
      // Hold this tab open: the exchange and save happen below, and only then is it told the outcome.
      reply = response;
      answer(asked.searchParams.get('code'));
    });
    listener.on('clientError', (error, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n'); else socket.destroy(); });
    await new Promise((resolve, reject) => { listener.once('error', reject); listener.listen(0, '127.0.0.1', resolve); });
    const redirectUri = `http://127.0.0.1:${listener.address().port}/callback`;
    let timer = null; const close = () => { clearTimeout(timer); listener.close(); };
    try {
      // Registration is bounded by its own fetch (pinnedTo); pre-registered clients skip DCR.
      const client = found.client || await registerClient(found.server, { metadata: found.metadata, scope: found.scope, fetchFn: this.pinned(found.metadata.registration_endpoint, 'registration address', home),
        clientMetadata: { client_name: 'Rex Desk', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' } });
      const { authorizationUrl, codeVerifier } = await startAuthorization(found.server, { metadata: found.metadata, clientInformation: client, redirectUrl: redirectUri, scope: found.scope, state, ...(found.resource ? { resource: found.resource } : {}) });
      for (const [key, value] of Object.entries(found.authParams || {})) {
        if (value !== undefined && value !== null && value !== '') authorizationUrl.searchParams.set(key, String(value));
      }
      // The page handed to the screen is the checked sign-in page with Rex Desk's own sign-in values added, nothing else.
      const opened = new URL(authorizationUrl), signInPage = this.endpoint(found.metadata.authorization_endpoint, 'sign-in page');
      if (opened.origin !== signInPage.origin || opened.pathname !== signInPage.pathname) throw new Plain('The sign-in page this server named does not match, so Rex Desk stopped.');
      const attempt = { link: authorizationUrl.toString(), error: '', cancel: () => fail(new Plain('The sign-in was cancelled.')) };
      this.waiting.set(url, attempt);
      attempt.done = code.then(async value => {
        const tokens = await exchangeAuthorization(found.server, { metadata: found.metadata, clientInformation: client, authorizationCode: value, codeVerifier, redirectUri, ...(found.resource ? { resource: found.resource } : {}), fetchFn: this.pinned(found.metadata.token_endpoint, 'token address', home) });
        const accountEmail = emailFromIdToken(tokens.id_token) || await this.fetchAccountEmail(found.userinfoEndpoint, tokens.access_token, home);
        // Saved first, then the tab is told it worked: "Signed in" shows only after the sign-in is really saved.
        if (this.waiting.get(url) === attempt) { this.save(url, name, this.kept({ server: found.server, metadata: found.metadata, ...(found.resource ? { resource: found.resource } : {}), client, ...(found.revocationEndpoint ? { revocationEndpoint: found.revocationEndpoint } : {}) }, tokens), 'connected', accountEmail); this.waiting.delete(url); this.changed(url); }
        finish(200, 'Signed in. You can close this tab and go back to Rex Desk.');
      }).catch(error => {
        // The sign-in did not complete: the tab gets a plain failure page, never a false "Signed in".
        finish(200, 'Rex Desk could not finish the sign-in. Close this tab and try it again from Rex Desk.');
        if (this.waiting.get(url) !== attempt) return;
        // The reason stays on the row until the next try, in Rex Desk's own words.
        this.waiting.set(url, { error: signInError(error), link: '', cancel: () => {}, failed: true }); this.changed(url);
      }).finally(close);
      timer = setTimeout(() => fail(new Plain('The sign-in took too long. Try again.')), WAIT_MS); timer.unref?.();
      return { url: attempt.link, done: attempt.done };
    } catch (error) { close(); throw couldNot(error); }
  }
  // ---- Google Drive and Gmail through the Rex Desk server ----
  // Google asks for our client secret on every code swap and refresh, and the secret stays on the Rex Desk server, never in
  // this app. So the person only signs in to Google: the server opens Google's page, takes Google's answer, and hands this
  // computer a one-time code on its own port, which only this computer can swap (it alone knows the verifier). The tokens
  // then stay encrypted here like any other sign-in. Needs the Rex Desk account sign-in (the server only serves its accounts).
  async brokerCall(route, body) {
    const token = this.broker.token();
    if (!token) throw new Plain('Sign in to your Rex Desk account first, then press Connect again.');
    const base = this.endpoint(this.broker.base, 'Rex Desk server'), to = new URL(`v1/connect/google/${route}`, `${base.href.replace(/\/$/, '')}/`);
    let response;
    try { response = await (this.broker.fetcher || fetch)(to.href, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(this.ms) }); }
    catch { throw new Plain('Rex Desk could not reach its server. Check the internet connection and try again.'); }
    const data = await response.json().catch(() => ({}));
    if (response.ok) return data;
    const code = String(data?.error?.code || '');
    if (response.status === 401) throw new Plain('Your Rex Desk sign-in ended. Sign in again, then press Connect again.');
    if (code === 'not_set_up') throw new Plain('Google is not set up on the Rex Desk server yet. Try again later.');
    throw Object.assign(new Plain('Google did not answer just now. Try again.'), { errorCode: code });
  }
  async startBroker(name, url, provider) {
    const service = provider.services?.[url];
    if (!service) throw new Error('Rex Desk could not start the sign-in. This server is not a Google service Rex Desk connects.');
    this.cancel(url);
    const state = randomBytes(24).toString('base64url'), verifier = randomBytes(48).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
    const { promise: code, resolve: answer, reject: fail } = waitable();
    let reply = null;
    const finish = (status, text) => sayTo(reply, status, text);
    const listener = http.createServer((request, response) => {
      const say = (status, text) => sayTo(response, status, text);
      const asked = callbackAddress(request, say); if (!asked) return;
      if (asked.searchParams.get('state') !== state) return say(400, 'This is not the sign-in Rex Desk is waiting for. Start it again from Rex Desk.');
      const given = asked.searchParams.get('code');
      if (!given || !/^[A-Za-z0-9_-]{43}$/.test(given)) { say(200, 'The connection did not finish. You can close this tab and try again from Rex Desk.'); fail(Object.assign(new Error('refused'), { errorCode: asked.searchParams.get('error') || '' })); return; }
      // Hold this tab open: it is told the outcome only once the tokens are saved.
      reply = response;
      answer(given);
    });
    listener.on('clientError', (error, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n'); else socket.destroy(); });
    await new Promise((resolve, reject) => { listener.once('error', reject); listener.listen(0, '127.0.0.1', resolve); });
    let timer = null; const close = () => { clearTimeout(timer); listener.close(); };
    try {
      const begun = await this.brokerCall('begin', { service, port: String(listener.address().port), state, challenge });
      // Only Google's own sign-in page is ever opened.
      let link; try { link = new URL(String(begun?.url || '')); } catch { link = null; }
      if (!link || !trustedProviderEndpoint(provider, 'authorization', `${link.origin}${link.pathname}`)) throw new Plain('The Rex Desk server named a sign-in page that is not Google, so Rex Desk stopped.');
      const attempt = { link: link.href, error: '', cancel: () => fail(new Plain('The sign-in was cancelled.')) };
      this.waiting.set(url, attempt);
      attempt.done = code.then(async value => {
        const got = await this.brokerCall('exchange', { code: value, verifier });
        if (got?.service !== service || typeof got.accessToken !== 'string' || !got.accessToken) throw new Plain('The connection did not finish. Try again.');
        const email = sanitizeEmail(got.email);
        const secret = { broker: this.broker.base, service, accessToken: got.accessToken, refreshToken: typeof got.refreshToken === 'string' ? got.refreshToken : '', expiresAt: got.expiresIn ? Date.now() + Number(got.expiresIn) * 1000 : 0, revocationEndpoint: provider.revocationEndpoint };
        // Saved first, then the tab is told it worked: "Connected" shows only after the connection is really saved.
        if (this.waiting.get(url) === attempt) { this.save(url, name, secret, 'connected', email); this.waiting.delete(url); this.changed(url); }
        // The address is shown on a page, so it is escaped even though it comes from Google.
        const shown = email.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
        finish(200, `Connected${shown ? ` as ${shown}` : ''}. You can close this tab and go back to Rex Desk.`);
      }).catch(error => {
        finish(200, 'Rex Desk could not finish connecting. Close this tab and try again from Rex Desk.');
        if (this.waiting.get(url) !== attempt) return;
        this.waiting.set(url, { error: brokerError(error), link: '', cancel: () => {}, failed: true }); this.changed(url);
      }).finally(close);
      timer = setTimeout(() => fail(new Plain('The sign-in took too long. Try again.')), WAIT_MS); timer.unref?.();
      return { url: attempt.link, done: attempt.done };
    } catch (error) { close(); throw new Error(error instanceof Plain ? error.message : `Rex Desk could not start the sign-in. ${signInError(error)}`); }
  }
  async renewBroker(record, secret) {
    try {
      const got = await this.brokerCall('refresh', { service: secret.service, refreshToken: secret.refreshToken });
      // Signed out or connected again while this ran: the old answer is dropped.
      if (this.store.get(KIND, record.id)?.sealed !== record.sealed) return false;
      if (typeof got?.accessToken !== 'string' || !got.accessToken) return false;
      this.save(record.url, record.name, { ...secret, accessToken: got.accessToken, expiresAt: got.expiresIn ? Date.now() + Number(got.expiresIn) * 1000 : 0 }, 'connected', record.accountEmail || '');
      return true;
    } catch (error) {
      // Google said this connection is over (removed in the Google account, or expired): only connecting again helps.
      if (error?.errorCode === 'invalid_grant' && this.store.get(KIND, record.id)?.sealed === record.sealed) this.expire(record);
      return false;
    }
  }
  // A discovered address: secure, and with no credential of its own, so nothing the server named carries one onward.
  endpoint(value, what) { const url = safeAddress(value, what, this.loopback); if (carriesCredential(url)) throw new Plain(`The ${what} this server named has a key or password in it, so Rex Desk does not sign in there.`); return url; }
  // Resolve a host once and refuse it if it is private: a literal private address, or a name the injected resolver maps to
  // one (so a public name pointed at a private IP is caught too). Returns the resolved address to pin the connection to, so
  // the address checked is the address reached. Fails closed: a name that does not resolve (lookup error or empty answer)
  // is refused, never left to an unpinned fetch that could reach an unchecked address. Only home / loopback destinations
  // skip this (ensurePublic returns before calling here), so a private server the person set up themselves still signs in.
  async publicAddress(host, what) { return resolvePublicAddress(host, what, this.resolver); }
  // Check a request that would reach an address the server named, and give back the resolved address to pin the connection
  // to so the one resolution that passed the check is the one the socket uses. The server the person configured (home) and
  // its own same-origin endpoints may be private, so a private server they set up still signs in (no pin, reached as named);
  // every other destination must resolve to a public address.
  async ensurePublic(url, what, home) {
    if (this.loopback) return null;
    if (home && url.origin === home) return null;
    return this.publicAddress(url.hostname, what);
  }
  // An address the SERVER named (a discovery address, a redirect, its sign-in, token or registration address): checked like
  // the one the person added (secure, no key), and then resolved and refused if it points at a private destination off the
  // server's own origin.
  async named(value, what, home) {
    const url = this.endpoint(value, what);
    await this.ensurePublic(url, what, home);
    return url;
  }
  pinned(address, what, home, ms = this.ms) { return pinnedTo(address, what, { fetcher: this.fetcher, loopback: this.loopback, ms, guard: to => this.ensurePublic(to, what, home) }); }
  cancel(url) { const attempt = this.waiting.get(url); if (!attempt) return; this.waiting.delete(url); attempt.cancel(); }
  async signOut(url) {
    this.cancel(url);
    const record = this.record(url), secret = record && this.secret(record);
    if (record) { this.store.delete(KIND, record.id); this.changed(url); }
    const provider = oauthProviderFor({ url });
    const manageUrl = provider?.managePermissionsUrl || '';
    const endpoint = secret?.revocationEndpoint || secret?.metadata?.revocation_endpoint || (secret && provider?.revocationEndpoint) || '';
    const token = secret?.refreshToken || secret?.accessToken || '';
    if (!endpoint || !token) return { localCleared: Boolean(record), revocation: 'none', revoked: false, ...(manageUrl ? { manageUrl } : {}) };
    // Google drops every access the person gave Rex Desk's Google project when one token is revoked ("Revocation removes all
    // OAuth 2.0 scopes previously granted to a project"), so revoking Drive would quietly end Gmail too. While another Google
    // service on this computer still uses the same Google account (or an account Rex Desk could not name), its tokens here are
    // removed but the access at Google is kept, and the person is told why. The last one to go revokes it.
    const sameAccount = other => !other.accountEmail || !record?.accountEmail || other.accountEmail.toLowerCase() === record.accountEmail.toLowerCase();
    const keptFor = provider?.brokered ? this.store.list(KIND).filter(other => other.status === 'connected' && other.url !== url && oauthProviderFor({ url: other.url })?.id === provider.id && sameAccount(other)) : [];
    if (keptFor.length) return { localCleared: Boolean(record), revocation: 'kept', revoked: false, keptFor: keptFor.map(other => other.name), ...(manageUrl ? { manageUrl } : {}) };
    const revoked = await this.revoke(url, endpoint, token, secret?.client, provider);
    return { localCleared: Boolean(record), revocation: revoked ? 'revoked' : 'failed', revoked, ...(manageUrl ? { manageUrl } : {}) };
  }
  async revoke(url, endpoint, token, client, provider = oauthProviderFor({ url })) {
    try {
      if (provider && !trustedProviderEndpoint(provider, 'revocation', endpoint)) return false;
      const form = new URLSearchParams({ token });
      if (client?.client_id) form.set('client_id', client.client_id);
      if (client?.client_secret) form.set('client_secret', client.client_secret);
      const pinned = this.pinned(endpoint, 'revocation address', originOf(url), Math.min(this.ms, REVOKE_MS));
      const response = await pinned(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
      await response.body?.cancel?.().catch(() => {});
      return Boolean(response.ok);
    } catch { return false; }
  }
  kept(base, tokens, before = {}) {
    return { ...base, accessToken: tokens.access_token, refreshToken: tokens.refresh_token || before.refreshToken || '', expiresAt: tokens.expires_in ? Date.now() + Number(tokens.expires_in) * 1000 : 0 };
  }

  // ---- keeping it alive ----
  // One refresh at a time for a server: the refresh token is replaced each time, so two at once would lose the sign-in.
  refresh(url) {
    let running = this.refreshing.get(url);
    if (!running) { running = this.renew(url).finally(() => this.refreshing.delete(url)); this.refreshing.set(url, running); }
    return running;
  }
  async renew(url) {
    const record = this.record(url), secret = record && this.secret(record);
    if (!secret || record.status === 'expired') return false;
    if (!secret.refreshToken) { if (secret.expiresAt && secret.expiresAt <= Date.now()) this.expire(record); return false; }
    if (secret.broker) return this.renewBroker(record, secret);
    const provider = oauthProviderFor({ url });
    if (provider && !trustedProviderEndpoint(provider, 'token', secret.metadata?.token_endpoint)) return false;
    try {
      const tokens = await refreshAuthorization(secret.server, { metadata: secret.metadata, clientInformation: secret.client, refreshToken: secret.refreshToken, ...(secret.resource ? { resource: secret.resource } : {}), fetchFn: this.pinned(secret.metadata?.token_endpoint, 'token address', originOf(url)) });
      // Signed out or signed in again while this ran: the old answer is dropped.
      if (this.store.get(KIND, record.id)?.sealed !== record.sealed) return false;
      const accountEmail = emailFromIdToken(tokens.id_token) || record.accountEmail || '';
      this.save(url, record.name, this.kept(secret, tokens, secret), 'connected', accountEmail);
      return true;
    } catch (error) {
      if (OVER.has(error?.errorCode || error?.constructor?.errorCode) && this.store.get(KIND, record.id)?.sealed === record.sealed) this.expire(record);
      return false;
    }
  }
  async tick() {
    await Promise.all(this.store.list(KIND).filter(record => record.status === 'connected' && record.expiresAt && record.expiresAt - Date.now() < EARLY_MS).map(record => this.refresh(record.url)));
  }
  startTimer() { if (this.timer) return; this.timer = setInterval(() => void this.tick().catch(() => {}), TICK_MS); this.timer.unref?.(); void this.tick().catch(() => {}); }
  stop() { clearInterval(this.timer); this.timer = null; for (const url of [...this.waiting.keys()]) this.cancel(url); }

  // A server's config with this computer's sign-in on it. Only the exact address the sign-in was made for gets the token.
  async authorize(config) {
    const url = addressOf(config); let record = this.record(url);
    if (!record || record.status === 'expired') return config;
    if (record.expiresAt && record.expiresAt - Date.now() < EARLY_MS) { await this.refresh(url); record = this.record(url); }
    const secret = record && record.status === 'connected' && this.secret(record);
    if (!secret) return config;
    const headers = Object.fromEntries(Object.entries(config.headers || {}).filter(([key]) => key.toLowerCase() !== 'authorization'));
    return { ...config, type: config.type || 'http', headers: { ...headers, Authorization: `Bearer ${secret.accessToken}` } };
  }
  // Refused even with a renewed token: this sign-in is over, so the person is asked to sign in again.
  rejected(config) { const record = this.record(addressOf(config)); if (record) this.expire(record); }
  // The server refused the token: try a fresh one. True when it is worth trying the server again.
  async refused(config) {
    const url = addressOf(config), record = this.record(url);
    if (!record || record.status === 'expired') return false;
    const renewed = await this.refresh(url);
    if (!renewed && !this.secret(record)?.refreshToken) this.expire(record);
    return renewed;
  }
}
