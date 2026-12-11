// Deploying from Rex Desk: Vercel and Cloudflare Workers through their own REST APIs. The token stays on this computer
// (Settings, Connectors, saved locked like every key); agents get the desk_deploy tools in src/mcp.js, never the token.
// A production deploy asks the person in Needs you first (the tool does that); a Vercel preview goes without asking.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const VERCEL = 'https://api.vercel.com', CLOUDFLARE = 'https://api.cloudflare.com/client/v4';
export const DEPLOY_PROVIDERS = ['vercel', 'cloudflare'];
const NAMES = { vercel: 'Vercel', cloudflare: 'Cloudflare' };
const SKIP = new Set(['node_modules', '.git', '.vercel', '.wrangler', '.next', '.env']);
const MAX_FILES = 2000, MAX_BYTES = 100 * 1024 * 1024;

// The saved values of the provider's connection: { token, team } for Vercel, { token, accountId } for Cloudflare.
export function deployAccount(store, provider) {
  if (!DEPLOY_PROVIDERS.includes(provider)) throw new Error('Pick vercel or cloudflare.');
  const link = (store.list('connector') || []).find(item => item.connectorId === provider);
  const secret = link && store.get('secret', `connector:${link.id}`);
  if (!secret) throw new Error(`${NAMES[provider]} is not connected. The person connects it in Settings, Connectors.`);
  return JSON.parse(store.decrypt(secret));
}

async function call(url, { token, method = 'GET', body, headers = {}, fetcher = fetch } = {}) {
  const json = body !== undefined && !(body instanceof FormData) && !(body instanceof Uint8Array) && !Buffer.isBuffer(body);
  const response = await fetcher(url, { method, headers: { Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: json ? JSON.stringify(body) : body, signal: AbortSignal.timeout(120000) });
  const text = await response.text(); let data = text; try { data = JSON.parse(text); } catch { /* plain text */ }
  if (!response.ok || data?.success === false) throw new Error(data?.error?.message || data?.errors?.[0]?.message || (typeof data === 'string' && data.trim() ? data.trim().slice(0, 300) : `It answered ${response.status}.`));
  return data;
}

// Every file of a folder, for a Vercel upload: skips installed packages, git and secrets files.
export function folderFiles(root) {
  const out = []; let bytes = 0;
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name) || name.startsWith('.env')) continue;
      const full = path.join(dir, name), info = statSync(full);
      if (info.isDirectory()) { walk(full); continue; }
      bytes += info.size;
      if (out.length >= MAX_FILES || bytes > MAX_BYTES) throw new Error('That folder is too big to upload: deploy the built output folder (like dist), not the whole project.');
      out.push({ file: path.relative(root, full).split(path.sep).join('/'), full, size: info.size });
    }
  };
  if (!statSync(root).isDirectory()) throw new Error('folder must be a folder.');
  walk(root);
  if (!out.length) throw new Error('That folder is empty.');
  return out;
}

const vercelQuery = (values, query = {}) => {
  const team = String(values.team || '').trim(), params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined && value !== ''));
  if (team) params.set(team.startsWith('team_') ? 'teamId' : 'slug', team);
  const text = params.toString(); return text ? `?${text}` : '';
};
const cfAccount = values => { const id = String(values.accountId || '').trim(); if (!/^[a-f0-9]{32}$/i.test(id)) throw new Error('The Cloudflare account id is the 32 letters and numbers on the account home page.'); return `${CLOUDFLARE}/accounts/${id}`; };
const scriptName = name => { const text = String(name || '').trim(); if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(text)) throw new Error('A Worker name is lowercase letters, numbers and dashes.'); return text; };

export async function listProjects(provider, values, { fetcher } = {}) {
  if (provider === 'vercel') {
    const data = await call(`${VERCEL}/v9/projects${vercelQuery(values, { limit: 50 })}`, { token: values.token, fetcher });
    return (data.projects || []).map(project => ({ name: project.name, id: project.id, framework: project.framework || '', updatedAt: project.updatedAt ? new Date(project.updatedAt).toISOString() : '', url: project.targets?.production?.alias?.[0] ? `https://${project.targets.production.alias[0]}` : '' }));
  }
  const data = await call(`${cfAccount(values)}/workers/scripts`, { token: values.token, fetcher });
  return (data.result || []).map(script => ({ name: script.id, updatedAt: script.modified_on || '' }));
}

// Vercel: upload a folder as a new deployment, or deploy the project's latest deployment again. Cloudflare: upload one Worker module.
export async function deploy(provider, values, { project, folder = '', file = '', production = false }, { fetcher } = {}) {
  if (provider === 'vercel') {
    const name = String(project || '').trim(); if (!name) throw new Error('Name the Vercel project.');
    const target = production ? 'production' : undefined;
    let body;
    if (folder) {
      const files = [];
      for (const item of folderFiles(folder)) {
        const bytes = readFileSync(item.full), sha = createHash('sha1').update(bytes).digest('hex');
        await call(`${VERCEL}/v2/files${vercelQuery(values)}`, { token: values.token, method: 'POST', body: bytes, headers: { 'Content-Type': 'application/octet-stream', 'x-vercel-digest': sha }, fetcher });
        files.push({ file: item.file, sha, size: item.size });
      }
      body = { name, project: name, files, target, projectSettings: { framework: null } };
    } else {
      const found = await call(`${VERCEL}/v9/projects/${encodeURIComponent(name)}${vercelQuery(values)}`, { token: values.token, fetcher });
      const last = (await call(`${VERCEL}/v6/deployments${vercelQuery(values, { projectId: found.id, limit: 1 })}`, { token: values.token, fetcher })).deployments?.[0];
      if (!last) throw new Error('That project has no deployment yet: pass folder to upload one.');
      body = { name, project: found.id, deploymentId: last.uid, target };
    }
    const made = await call(`${VERCEL}/v13/deployments${vercelQuery(values, { skipAutoDetectionConfirmation: 1 })}`, { token: values.token, method: 'POST', body, fetcher });
    return { provider, id: made.id, url: made.url ? `https://${made.url}` : '', state: made.readyState || made.status || '', target: target || 'preview', inspect: made.inspectorUrl || '' };
  }
  const name = scriptName(project), main = String(file || '').trim();
  if (!main || !/\.m?js$/.test(main)) throw new Error('Pass file: the Worker\'s main JavaScript module (like src/index.js).');
  const base = cfAccount(values), form = new FormData(), module = path.basename(main);
  form.append('metadata', new Blob([JSON.stringify({ main_module: module, compatibility_date: '2026-11-01' })], { type: 'application/json' }));
  form.append(module, new Blob([readFileSync(main)], { type: 'application/javascript+module' }), module);
  const made = await call(`${base}/workers/scripts/${name}`, { token: values.token, method: 'PUT', body: form, fetcher });
  await call(`${base}/workers/scripts/${name}/subdomain`, { token: values.token, method: 'POST', body: { enabled: true }, fetcher }).catch(() => null);
  const sub = await call(`${base}/workers/subdomain`, { token: values.token, fetcher }).catch(() => null);
  return { provider, id: made.result?.id || name, url: sub?.result?.subdomain ? `https://${name}.${sub.result.subdomain}.workers.dev` : '', state: 'live', target: 'production' };
}

// Where a deploy stands, with its build log lines (Vercel) or the Worker's recent deployments (Cloudflare).
export async function deployStatus(provider, values, { deployment = '', project = '' }, { fetcher } = {}) {
  if (provider === 'vercel') {
    const id = String(deployment || '').trim(); if (!id) throw new Error('Pass deployment: the id desk_deploy gave back.');
    const data = await call(`${VERCEL}/v13/deployments/${encodeURIComponent(id)}${vercelQuery(values)}`, { token: values.token, fetcher });
    const events = await call(`${VERCEL}/v3/deployments/${encodeURIComponent(id)}/events${vercelQuery(values, { limit: 200 })}`, { token: values.token, fetcher }).catch(() => []);
    const log = (Array.isArray(events) ? events : []).map(event => event.text ?? event.payload?.text ?? '').filter(Boolean).slice(-80);
    return { provider, id: data.id, state: data.readyState || data.status || '', url: data.url ? `https://${data.url}` : '', target: data.target || 'preview', error: data.errorMessage || '', log };
  }
  const name = scriptName(project);
  const data = await call(`${cfAccount(values)}/workers/scripts/${name}/deployments`, { token: values.token, fetcher });
  return { provider, project: name, deployments: (data.result?.deployments || []).slice(0, 10).map(item => ({ id: item.id, at: item.created_on, source: item.source || '' })), log: ['Live Worker logs stream only through wrangler tail; this shows its deployments.'] };
}

// The Test button in Settings: the token must reach the projects (Vercel) or the Workers (Cloudflare).
export async function probeDeploy(provider, values, { fetcher } = {}) {
  if (provider === 'vercel') {
    const user = await call(`${VERCEL}/v2/user`, { token: values.token, fetcher });
    if (values.team) await call(`${VERCEL}/v9/projects${vercelQuery(values, { limit: 1 })}`, { token: values.token, fetcher });
    return { label: values.team ? String(values.team) : user.user?.username || '' };
  }
  await call(`${cfAccount(values)}/workers/scripts`, { token: values.token, fetcher });
  return { label: '' };
}
