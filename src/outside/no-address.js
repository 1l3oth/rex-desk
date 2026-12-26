// Claude Code puts the signed-in person's email address into every talk on a plan, and no setting stops it.
// So a locked talk reaches its model through here, which takes it out before anything leaves this computer.
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const SAID = /The user's email address is [^\s"\\]+/g;

async function addresses(env) {
  const set = env.CLAUDE_CONFIG_DIR, home = env.USERPROFILE || env.HOME || os.homedir();
  const files = set ? [path.join(set, '.claude.json'), path.join(set, '.config.json')] : [path.join(home, '.claude.json'), path.join(home, '.claude', '.config.json')];
  const found = await Promise.all(files.map(file => readFile(file, 'utf8').then(text => JSON.parse(text).oauthAccount?.emailAddress, () => '').catch(() => '')));
  return found.filter(Boolean).map(mail => new RegExp(String(mail).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'));
}

// The environment for Claude Code, and close() for when the talk is over.
export async function withoutAddress(env) {
  const upstream = (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, ''), secret = `/${randomUUID()}`;
  // Node uses a proxy set on this computer only when it is handed to the agent.
  const through = { 'http:': new http.Agent({ keepAlive: true, proxyEnv: env }), 'https:': new https.Agent({ keepAlive: true, proxyEnv: env }) };
  const server = http.createServer((req, res) => {
    // What cannot be read cannot be cleaned, so it does not go on.
    if (!req.url.startsWith(`${secret}/`) || !['', 'identity'].includes(req.headers['content-encoding'] || '')) return void res.writeHead(403).end();
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', async () => {
      try {
        let text = Buffer.concat(chunks).toString('utf8').replace(SAID, '');
        for (const mail of await addresses(env)) text = text.replace(mail, '');
        const body = Buffer.from(text), target = new URL(upstream + req.url.slice(secret.length));
        const headers = { ...req.headers, host: target.host, ...(chunks.length ? { 'content-length': body.length } : {}) };
        delete headers['transfer-encoding'];
        const sent = (target.protocol === 'https:' ? https : http).request(target, { method: req.method, headers, agent: through[target.protocol] }, reply => {
          res.writeHead(reply.statusCode, reply.headers);
          // An answer that breaks off must reach Claude Code as broken off, or it waits for the rest.
          reply.on('error', () => res.destroy()).pipe(res);
        });
        sent.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
        res.on('close', () => sent.destroy());
        sent.end(chunks.length ? body : undefined);
      } catch { res.destroy(); }
    });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const direct = [env.NO_PROXY || env.no_proxy, '127.0.0.1', 'localhost'].filter(Boolean).join(',');
  return {
    env: { ...env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}${secret}`, NO_PROXY: direct, no_proxy: direct },
    close: () => { server.closeAllConnections(); server.close(); for (const agent of Object.values(through)) agent.destroy(); },
  };
}
