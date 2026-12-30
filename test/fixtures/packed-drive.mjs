// Uses the packed app (desktop/pack.mjs) as a person would and prints what came of it: node packed-drive.mjs <app folder> <home folder>
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { READY_IDS, readyWidget } from '../../src/ready-widgets.js';

const [folder, home] = process.argv.slice(2), data = path.join(home, 'data'), file = name => path.join(folder, ...name.split('/')), load = name => import(pathToFileURL(file(name)).href);
const until = async (check, what, shown = () => '') => {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise(done => setTimeout(done, 50))) { const value = await check(); if (value) return value; }
  throw new Error(`Never came: ${what} ${shown()}`);
};
const print = (text, form) => createHash('sha256').update(text).digest(form);
// A banner that came earlier, as it is kept for a start without internet and without an account.
const notice = { id: 'n1', rev: 1, words: { en: { title: 'News' } }, banner: { html: { en: '<p>Hello from us</p>' } } };
mkdirSync(data, { recursive: true }); writeFileSync(path.join(data, 'news.json'), JSON.stringify({ who: print('', 'hex').slice(0, 16), list: [notice] }));
const seen = {}, { createApp } = await load('src/server.js');
const app = await createApp({ dataDirectory: data, port: 0, requireAccount: false }), { desk, store, address } = app;
// The programs and accounts of this computer stay out of it.
Object.assign(desk.agents, { roots: { home, appData: home }, found: () => false, run: async () => ({ ok: false, code: 1, stdout: '', stderr: '' }), ensureSignedIn: async () => {} });

async function page() {
  const first = await fetch(address), html = await first.text(), cookie = first.headers.get('set-cookie')?.split(';')[0] || '';
  const get = (name, headers = {}, more = {}) => fetch(new URL(name, address), { ...more, headers: { cookie, ...headers } });
  const own = [...html.matchAll(/(?:src|href)="(\/[^"#?]+)/g)].map(match => match[1]);
  const vendor = ['codemirror/lib/codemirror.js', 'three/three.module.js', 'three/three.core.js', 'driver/driver.js.mjs', 'driver/driver.css'].map(name => `/vendor/${name}`);
  const files = {};
  for (const name of new Set([...own, '/sw.js', '/i18n/km.json', ...vendor])) { const answer = await get(name); files[name] = [answer.status, (await answer.arrayBuffer()).byteLength > 0]; }
  const part = await get('/i18n/km.json', { range: 'bytes=2-9' });
  const away = await Promise.all(['/no-such-file.js', '/vendor/three/package.json', '/vendor/codemirror/package.json'].map(async name => (await get(name)).status));
  const bad = Object.entries(files).filter(([, [status, full]]) => status !== 200 || !full);
  seen.page = { status: first.status, own: own.length, bad, part: [part.status, (await part.arrayBuffer()).byteLength], away };
  return get;
}
async function chat() {
  const spawner = (program, args, options) => { seen.agent = { program, script: args[0] }; return spawn(program, args, options); }, patch = desk.patchRun;
  desk.hostOptions = { sdkModule: fileURLToPath(new URL('./fake-sdk.mjs', import.meta.url)), pollMs: 40, spawner };
  desk.patchRun = (runId, change) => { if (change.host?.outside) seen.agent.lasts = true; return patch.call(desk, runId, change); };
  const { id } = await desk.startMain({ prompt: 'hello' });
  await until(() => store.get('run', id).state === 'finished' && !desk.live.has(id), 'the answer of the pretend AI');
  seen.chat = store.events(id, { visible: true }).filter(event => event.kind === 'agent-text').map(event => event.text);
}
async function widget(get) {
  store.put('specialist', 'writer', { id: 'writer', kind: 'specialist', name: 'Writer', slug: 'writer', projectSlug: 'notes', provider: 'claude' });
  const { id } = desk.widgets.make('writer', { title: 'Tokens', page: '<p id="here"></p>', wants: ['tokens'] }), answer = await get(`/api/widgets/${id}/page`);
  seen.widget = [answer.status, (await answer.text()).includes('id=&quot;here&quot;')];
}
// The page of each widget that comes with Rex Desk, and of one the agent takes as its own.
async function readyWidgets(get) {
  const inFrame = id => readyWidget(id).page.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  const shows = async (id, from = id) => { const answer = await get(`/api/widgets/${id}/page`); return answer.status === 200 && (await answer.text()).includes(inFrame(from)); };
  const [first] = READY_IDS, headers = { 'x-rex-desk': '1', 'content-type': 'application/json' };
  const taken = await get(`/api/widgets/${first}/take`, headers, { method: 'POST', body: JSON.stringify({ agent: 'writer', title: 'Battery' }) }), { id } = await taken.json();
  seen.ready = { shown: await Promise.all(READY_IDS.map(each => shows(each))), taken: id !== first && await shows(id, first) };
}
async function banner(get) {
  const { list } = await (await get('/api/news')).json(), answer = await get(`/api/news/${list[0]?.id}/page`), html = await answer.text();
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] || '', rules = answer.headers.get('content-security-policy') || '';
  seen.banner = { status: answer.status, words: html.includes('<p>Hello from us</p>'), runs: script.length > 500 && rules.includes(`'sha256-${print(script, 'base64')}'`) };
}
async function terminal() {
  const run = (name, input, call = {}) => app.door.routes.get(name).run(input, call), windows = process.platform === 'win32';
  let text = ''; const stream = { write: what => { text += what; return true; }, end() {}, on() {} };
  run('look', {}, { stream: () => stream });
  const { id } = await run('open', { folder: 'home', shell: windows ? 'cmd' : 'login', cols: 80, rows: 24 });
  await until(() => desk.terminals.pid && text.includes(`"${id}","text"`), 'the first words of the shell');
  // The answer is put together by the shell, so the typed line alone does not count. Windows can end a new window title (\u0007) right before it.
  run('type', { id, text: windows ? 'set /a 40+2\r' : 'echo $((40+2))\r' });
  await until(() => /\D42\D/.test(text.replace(/\\u[\da-f]{4}/g, ' ').split(windows ? '40+2' : '40+2))').at(-1)), 'the answer of the shell', () => text.slice(-1500));
  await run('close', { id, sure: true }); seen.terminal = true;
}
async function tokens() {
  const logs = path.join(home, 'logs', 'notes'); mkdirSync(logs, { recursive: true });
  const message = { id: 'm1', model: 'model-1', usage: { input_tokens: 1000, output_tokens: 500 } };
  writeFileSync(path.join(logs, 'a.jsonl'), `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), sessionId: 's1', cwd: home, requestId: 'm1', message })}\n`);
  Object.assign(desk.usage, { roots: [{ path: path.dirname(logs), log: 'claude', ai: 'claude' }], accounts: async () => ({}) }); desk.usage.book.due = () => false;
  await desk.usage.count();
  seen.tokens = (await desk.usage.report()).ranges.today.days.map(day => day.tokens);
}
async function tools(name, args, env = {}) {
  const client = new Client({ name: 'try', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [file(name), ...args], env: { ...process.env, ...env }, cwd: home }));
  try { return (await client.listTools()).tools.map(tool => tool.name); } finally { await client.close(); }
}
// The parts that run beside the server, each started the way the app does it.
async function beside() {
  const database = path.join(home, 'small.sqlite'), db = new DatabaseSync(database); db.exec('CREATE TABLE records(kind TEXT, id TEXT, value TEXT)');
  const { logElsewhere, warmDatabase } = await load('src/db-tidy.js'), { lookAtStartCopy } = await load('src/start-copy.js');
  seen.log = await logElsewhere(db, database, async () => { db.exec("INSERT INTO records VALUES('a','b','c')"); return true; });
  seen.warm = await warmDatabase(database, { fromBytes: 1 }); seen.startCopy = await lookAtStartCopy(database, { fromBytes: 1 }); db.close();
  seen.storage = (await desk.storage.usage()).total > 0 && Boolean(desk.storage.worker);
  await load('src/chat-reads.js');
  for (const name of readdirSync(file('src/parts'))) await load(`src/parts/${name}`);
  const { default: prettier } = await load('node_modules/prettier/index.js'); seen.prettier = await prettier.format('a  =  1', { parser: 'babel' });
}
function explainer() {
  const skill = file('skills/rex-code-explainer'), out = path.join(home, 'page.html');
  execFileSync(process.execPath, [path.join(skill, 'scripts', 'render.mjs'), '--out', out, path.join(skill, 'examples', 'mm43949.json')], { windowsHide: true });
  seen.explainer = existsSync(out) && readFileSync(out, 'utf8').includes('<html');
}

try {
  const get = await page();
  await chat(); await widget(get); await readyWidgets(get); await banner(get); await terminal(); await tokens();
  seen.codex = await tools('src/stdio.js', [], { REX_DATA_DIR: data, REX_DESK_URL: `${address}/mcp` });
  seen.locked = await tools('src/outside/read-tools.js', [home]);
  await beside(); explainer();
} finally { await app.close(); }
writeFileSync(path.join(home, 'seen.json'), JSON.stringify(seen));
process.exit(0);
