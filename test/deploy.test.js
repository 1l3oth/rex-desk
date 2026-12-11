import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deploy, deployAccount, deployStatus, listProjects, probeDeploy, folderFiles } from '../src/deploy.js';
import { catalogItem, probe } from '../src/connector-catalog.js';

// A fake Vercel and Cloudflare API: records each call and answers like the real ones.
function fakeApi(answers = {}) {
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', headers: options.headers || {}, body: options.body });
    const key = Object.keys(answers).find(pattern => `${options.method || 'GET'} ${url}`.includes(pattern));
    const [status, body] = key ? answers[key] : [200, {}];
    return { ok: status < 400, status, text: async () => JSON.stringify(body) };
  };
  return { calls, fetcher };
}

test('Vercel: a folder uploads file by file and becomes a preview, or production only when asked; the token only goes in the header', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'deploy-'));
  writeFileSync(path.join(dir, 'index.html'), '<h1>hi</h1>');
  mkdirSync(path.join(dir, 'node_modules')); writeFileSync(path.join(dir, 'node_modules', 'x.js'), 'skip');
  writeFileSync(path.join(dir, '.env'), 'SECRET=1');
  assert.deepEqual(folderFiles(dir).map(file => file.file), ['index.html'], 'packages and secrets files never upload');

  const api = fakeApi({ 'POST https://api.vercel.com/v13/deployments': [200, { id: 'dpl_1', url: 'site-abc.vercel.app', readyState: 'QUEUED' }] });
  const values = { token: 'vercel_token_123456', team: 'team_abc' };
  const preview = await deploy('vercel', values, { project: 'site', folder: dir }, { fetcher: api.fetcher });
  assert.deepEqual([preview.id, preview.url, preview.target], ['dpl_1', 'https://site-abc.vercel.app', 'preview']);
  const [upload, made] = api.calls;
  assert.equal(upload.url, 'https://api.vercel.com/v2/files?teamId=team_abc');
  assert.equal(upload.headers['x-vercel-digest'].length, 40);
  assert.equal(upload.headers.Authorization, 'Bearer vercel_token_123456');
  const body = JSON.parse(made.body);
  assert.equal(body.target, undefined, 'a preview unless production is asked for');
  assert.deepEqual(body.files.map(file => file.file), ['index.html']);
  assert.ok(!JSON.stringify(preview).includes('vercel_token'), 'the token never comes back');

  const prod = fakeApi({ 'v9/projects/site': [200, { id: 'prj_1' }], 'v6/deployments': [200, { deployments: [{ uid: 'dpl_0' }] }], 'POST https://api.vercel.com/v13': [200, { id: 'dpl_2', url: 'site.vercel.app' }] });
  const again = await deploy('vercel', { token: 'vercel_token_123456' }, { project: 'site', production: true }, { fetcher: prod.fetcher });
  assert.equal(again.target, 'production');
  assert.deepEqual(JSON.parse(prod.calls.at(-1).body), { name: 'site', project: 'prj_1', deploymentId: 'dpl_0', target: 'production' });

  const logs = fakeApi({ 'v13/deployments/dpl_2': [200, { id: 'dpl_2', readyState: 'ERROR', errorMessage: 'Build failed', url: 'site.vercel.app' }], 'events': [200, [{ text: 'npm run build' }, { payload: { text: 'Error: missing module' } }]] });
  const state = await deployStatus('vercel', { token: 'vercel_token_123456' }, { deployment: 'dpl_2' }, { fetcher: logs.fetcher });
  assert.deepEqual([state.state, state.error, state.log], ['ERROR', 'Build failed', ['npm run build', 'Error: missing module']]);

  const list = fakeApi({ 'v9/projects': [200, { projects: [{ name: 'site', id: 'prj_1', framework: 'vite' }] }] });
  assert.deepEqual((await listProjects('vercel', { token: 'vercel_token_123456', team: 'acme' }, { fetcher: list.fetcher }))[0].name, 'site');
  assert.match(list.calls[0].url, /slug=acme/, 'a team slug works as well as a team id');
});

test('Cloudflare: a Worker module uploads with its metadata and gets its workers.dev address; a wrong account id is caught first', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'worker-')), file = path.join(dir, 'index.js');
  writeFileSync(file, 'export default { fetch() { return new Response("hi"); } };');
  const account = '0123456789abcdef0123456789abcdef';
  const api = fakeApi({ [`PUT https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/hello`]: [200, { success: true, result: { id: 'hello' } }], 'workers/subdomain': [200, { success: true, result: { subdomain: 'acme' } }] });
  const done = await deploy('cloudflare', { token: 'cf_token_123456', accountId: account }, { project: 'hello', file }, { fetcher: api.fetcher });
  assert.deepEqual([done.url, done.target], ['https://hello.acme.workers.dev', 'production']);
  const form = api.calls[0].body;
  assert.ok(form instanceof FormData);
  assert.equal(JSON.parse(await form.get('metadata').text()).main_module, 'index.js');
  assert.equal(await form.get('index.js').text(), readFileSync(file, 'utf8'));
  await assert.rejects(deploy('cloudflare', { token: 'cf_token_123456', accountId: 'nope' }, { project: 'hello', file }, { fetcher: api.fetcher }), /account id/);
  await assert.rejects(deploy('cloudflare', { token: 'cf_token_123456', accountId: account }, { project: 'Bad Name', file }, { fetcher: api.fetcher }), /lowercase/);

  const refused = fakeApi({ 'workers/scripts': [403, { success: false, errors: [{ message: 'Authentication error' }] }] });
  await assert.rejects(probeDeploy('cloudflare', { token: 'cf_token_123456', accountId: account }, { fetcher: refused.fetcher }), /Authentication error/);
});

test('the connectors: Vercel and Cloudflare take a token in Settings, the Test button checks it, and the saved key is read only by Rex Desk', async () => {
  const vercel = catalogItem('vercel'), cloudflare = catalogItem('cloudflare');
  assert.deepEqual([vercel.connect.kind, vercel.connect.fields], ['token', ['token', 'team?']]);
  assert.deepEqual([cloudflare.connect.kind, cloudflare.connect.fields], ['token', ['token', 'accountId']]);
  const ok = fakeApi({ 'v2/user': [200, { user: { username: 'sam' } }] });
  assert.deepEqual(await probe(vercel, { token: 'vercel_token_123456' }, { fetcher: ok.fetcher }).then(result => [result.ok, result.label]), [true, 'sam']);
  const bad = fakeApi({ 'v2/user': [403, { error: { message: 'Not authorized' } }] });
  const refused = await probe(vercel, { token: 'vercel_token_123456' }, { fetcher: bad.fetcher });
  assert.equal(refused.ok, false); assert.match(refused.error, /did not take that token/);

  const saved = new Map([['connector', [{ id: 'vercel-1', connectorId: 'vercel' }]]]);
  const store = { list: kind => saved.get(kind) || [], get: (kind, id) => kind === 'secret' && id === 'connector:vercel-1' ? 'sealed' : null, decrypt: () => JSON.stringify({ token: 'vercel_token_123456' }) };
  assert.equal(deployAccount(store, 'vercel').token, 'vercel_token_123456');
  assert.throws(() => deployAccount(store, 'cloudflare'), /not connected/);

  const mcp = readFileSync(new URL('../src/mcp.js', import.meta.url), 'utf8');
  assert.match(mcp, /live = input\.provider === 'cloudflare' \|\| input\.production === true;\s*if \(live\) \{[\s\S]*?desk\.ask\(resolveRun\(input\.runId\), \{ kind: 'approval', method: 'deploy'/, 'a production deploy asks the person first');
  assert.match(mcp, /if \(answer\.action !== 'accept'\) return \{ declined: true/);
});
