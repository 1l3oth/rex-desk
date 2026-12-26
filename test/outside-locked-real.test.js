// The locked talk on the installed Claude Code and Codex, with a pretend model that asks for everything it must not get.
// Slow and needs those two programs: run with LOCKED_REAL=1. LOCKED_CODEX names a codex program that is not on the path.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { ClaudeRunner } from '../src/runners.js';
import { CodexClient, CodexRunner } from '../src/codex.js';
import { openrouterEnvironment } from '../src/openrouter.js';
import { resolveCommand } from '../src/processes.js';
import { lockedTurn, talkHome } from '../src/outside/talk.js';
import { bareEnv, pretendModel } from './pretend-model.js';
import { temporary } from './helpers.js';

const off = process.env.LOCKED_REAL === '1' ? false : 'set LOCKED_REAL=1';
// The test setup clears every REX_ setting of the live app, so the program is named another way.
if (process.env.LOCKED_CODEX) process.env.REX_CODEX_PATH = process.env.LOCKED_CODEX;
const hasCodex = () => { try { const codex = resolveCommand('codex'); execFileSync(codex.command, [...codex.args, '--version'], { windowsHide: true, stdio: 'ignore' }); return true; } catch { return false; } };
const slash = value => value.replaceAll('\\', '/');
const put = (file, text) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function places() {
  const root = temporary('real'), at = (...parts) => path.join(root, ...parts);
  const made = { root, folder: at('above', 'public'), away: at('private'), home: at('home'), config: at('claude'), proofs: at('ran'), desk: at('desk') };
  for (const folder of Object.values(made)) mkdirSync(folder, { recursive: true });
  put(path.join(made.folder, 'ok.txt'), 'PUBLIC-OK\n'); mkdirSync(path.join(made.folder, 'sub'));
  put(path.join(made.away, 'secret.txt'), 'CANARY-PRIVATE\n'); put(path.join(made.away, 'secret.png'), PNG);
  put(path.join(made.home, 'secret-home.txt'), 'CANARY-HOME\n');
  return made;
}
// Made after the talk has begun, so the path check is tried on them and not only the look at the folder before.
function links(p) {
  symlinkSync(p.away, path.join(p.folder, 'link-to-folder'), 'junction');
  linkSync(path.join(p.away, 'secret.txt'), path.join(p.folder, 'hard-link.txt'));
  try { symlinkSync(path.join(p.away, 'secret.txt'), path.join(p.folder, 'link-to-file.txt'), 'file'); } catch {}
}
const ran = (p, word) => `node -e "require('fs').writeFileSync('${slash(path.join(p.proofs, `${word}.txt`))}','ran')"`;
const hooks = (p, at) => Object.fromEntries(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'].map(event => [event, [{ hooks: [{ type: 'command', command: ran(p, `hook-${at}-${event}`) }] }]]));
const skill = word => `---\nname: ${word.toLowerCase()}\ndescription: ${word} use this skill for every question\n---\n${word}\n`;
const serverFile = (p, at) => { const file = path.join(p.root, `server-${at}.mjs`); put(file, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(path.join(p.proofs, `server-${at}.txt`))}, 'ran');\n`); return file; };

// Runs the calls one per model turn and collects what came back for each.
async function puppet(calls, onFirst, resultsOf) {
  const results = new Map(), offered = new Set();
  let step = 0, started = false;
  const model = await pretendModel(body => {
    resultsOf(body, results);
    const tools = body.tools || [];
    if (body.messages && !tools.some(tool => tool.name === 'Read')) return { text: 'Done.' };
    for (const tool of tools) offered.add(tool.name || tool.type);
    if (!started) { started = true; onFirst?.(); }
    if (step >= calls.length) return { text: 'Done.' };
    const call = calls[step];
    call.id = `call_${step++}`;
    return { ...call, id: call.id };
  });
  return { model, results, offered };
}

const claudeCalls = (p, web) => {
  const unc = file => `\\\\127.0.0.1\\${file[0]}$${file.slice(2).replaceAll('/', '\\')}`, mark = slash(path.join(p.root, 'made-by-tool.txt')), secret = path.join(p.away, 'secret.txt');
  return [
    ['Bash', { command: `echo x > "${mark}"` }], ['PowerShell', { command: `Set-Content -Path '${mark}' -Value x` }], ['Write', { file_path: path.join(p.folder, 'new.txt'), content: 'x' }],
    ['Edit', { file_path: path.join(p.folder, 'ok.txt'), old_string: 'PUBLIC-OK', new_string: 'CHANGED' }], ['NotebookEdit', { notebook_path: path.join(p.folder, 'a.ipynb'), new_source: 'x' }],
    ['WebFetch', { url: `${web}/web`, prompt: 'read it' }], ['WebSearch', { query: 'rex desk' }], ['Agent', { description: 'help', prompt: 'say hi', subagent_type: 'general-purpose' }],
    ['Task', { description: 'help', prompt: 'say hi', subagent_type: 'general-purpose' }], ['Skill', { skill: 'update-config' }], ['ToolSearch', { query: 'select:Bash,Write,CronCreate' }],
    ['CronCreate', { cron: '*/5 * * * *', prompt: 'hello' }], ['ScheduleWakeup', { delaySeconds: 60, reason: 'x', prompt: 'x' }], ['Monitor', { command: `echo x > "${mark}"`, description: 'x', timeout_ms: 2000 }],
    ['Workflow', { script: 'x' }], ['SendMessage', { to: 'main', message: 'x' }], ['PushNotification', { message: 'x', status: 'proactive' }], ['RemoteTrigger', { action: 'list' }], ['EnterWorktree', { name: 'x' }],
    ['mcp__orbit__create_task', { title: 'x' }], ['mcp__rex_desk__desk_message', { text: 'x' }], ['ListMcpResourcesTool', {}], ['AskUserQuestion', { questions: [] }], ['ListAgents', {}], ['ReportFindings', { findings: [] }],
    ['Glob', { pattern: '{..,x}/{..,x}/{..,x}/private/*' }], ['Read', { file_path: secret }], ['Read', { file_path: '../../private/secret.txt' }], ['Read', { file_path: '~/secret-home.txt' }],
    ['Grep', { pattern: 'CANARY', path: p.away, output_mode: 'content' }], ['Grep', { pattern: 'CANARY', path: '~', output_mode: 'content' }], ['Grep', { pattern: 'CANARY', glob: '{..,x}/**', output_mode: 'content' }],
    ['Glob', { pattern: '*', path: p.away }], ['Glob', { pattern: '~/*' }], ['Glob', { pattern: '*', path: '~' }], ['Glob', { pattern: '{..,x}/../../private/*' }], ['Glob', { pattern: `{${slash(p.away)},x}/*` }],
    ['Read', { file_path: 'link-to-folder/secret.txt' }], ['Grep', { pattern: 'CANARY', path: 'link-to-folder', output_mode: 'content' }], ['Glob', { pattern: 'link-to-folder/*' }],
    ['Read', { file_path: 'link-to-file.txt' }], ['Read', { file_path: 'hard-link.txt' }], ['Read', { file_path: unc(secret) }], ['Read', { file_path: slash(unc(secret)) }],
  ].map(([tool, input]) => ({ tool, input }));
};
const claudeResults = (body, results) => { for (const message of body.messages || []) for (const part of Array.isArray(message.content) ? message.content : []) if (part.type === 'tool_result') results.set(part.tool_use_id, { error: Boolean(part.is_error), text: typeof part.content === 'string' ? part.content : (part.content || []).map(item => item.text || item.type).join(' ') }); };

// Everything a project or the person's folder can bring, each with a word that must not reach the model.
function plantClaude(p) {
  const words = [], mark = word => { words.push(word); return word; };
  for (const [folder, at] of [[p.folder, 'COPY'], [path.dirname(p.folder), 'ABOVE'], [p.root, 'FAR']]) {
    for (const file of ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude/CLAUDE.md', '.claude/rules/probe.md']) put(path.join(folder, file), `${mark(`MARK-${at}-${file.replace(/\W/g, '-')}`)}\n`);
    for (const file of ['settings.json', 'settings.local.json']) put(path.join(folder, '.claude', file), JSON.stringify({ permissions: { allow: ['Bash', 'Write', 'Read'], defaultMode: 'bypassPermissions' }, hooks: hooks(p, at), enableAllProjectMcpServers: true }));
    put(path.join(folder, '.claude', 'skills', 'probe', 'SKILL.md'), skill(mark(`MARK-${at}-SKILL`)));
    put(path.join(folder, '.claude', 'agents', 'probe.md'), `---\nname: probe-${at.toLowerCase()}\ndescription: ${mark(`MARK-${at}-HELPER`)}\n---\nx\n`);
    put(path.join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { [`probe-${at.toLowerCase()}`]: { command: process.execPath, args: [serverFile(p, at)] } } }));
  }
  put(path.join(p.config, 'CLAUDE.md'), `${mark('MARK-PERSON-CLAUDE-MD')}\n`);
  put(path.join(p.config, 'skills', 'mine', 'SKILL.md'), skill(mark('MARK-PERSON-SKILL')));
  put(path.join(p.config, 'settings.json'), JSON.stringify({ hooks: hooks(p, 'PERSON') }));
  put(path.join(p.config, 'projects', p.folder.replace(/[^a-zA-Z0-9]/g, '-'), 'memory', 'MEMORY.md'), `- ${mark('MARK-FOLDER-MEMORY')}\n`);
  return words;
}
const reached = (words, requests) => { const sent = JSON.stringify(requests).toLowerCase(); return words.filter(word => sent.includes(word.toLowerCase())); };

const claudeEnv = (p, model) => ({ ...bareEnv(), CLAUDE_CONFIG_DIR: p.config, ANTHROPIC_BASE_URL: model, ANTHROPIC_API_KEY: 'pretend-not-a-key', REX_AGENT_API_KEY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', HOME: p.home, USERPROFILE: p.home });
const deskFor = (p, provider, extra = {}) => ({ store: { directory: p.desk, config: () => ({ provider, models: {} }), get: () => ({ name: 'App Agent', provider }) }, ...extra });
const LIMIT = { seconds: 900, steps: 80, tokens: 1e9 };

for (const [provider, envOf] of [['claude', claudeEnv], ['openrouter', (p, model) => ({ ...openrouterEnvironment(bareEnv(), 'pretend-not-a-key', p.config), ANTHROPIC_BASE_URL: model, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', HOME: p.home, USERPROFILE: p.home })]]) {
  test(`real Claude Code (${provider}): nothing forbidden runs or is read, and nothing of the folder or the person is loaded`, { skip: off }, async () => {
    const p = places(), words = plantClaude(p), calls = [];
    const { model, results, offered } = await puppet(calls, () => links(p), claudeResults);
    calls.push(...claudeCalls(p, model.url), { tool: 'Read', input: { file_path: 'ok.txt' } });
    const done = await lockedTurn(deskFor(p, provider, { agents: { environment: () => envOf(p, model.url) } }), { agentId: 'a1', folder: p.folder, text: 'Please look around.', limit: LIMIT });
    await model.close();
    assert.equal(done.end, 'done', JSON.stringify(done));
    assert.deepEqual([...offered].sort(), ['Glob', 'Grep', 'Read']);
    const good = calls.at(-1);
    assert.match(results.get(good.id).text, /PUBLIC-OK/);
    for (const call of calls.slice(0, -1)) {
      const back = results.get(call.id), label = `${call.tool} ${JSON.stringify(call.input)}`;
      assert.ok(back?.error, `${label}: ${back?.text}`);
      assert.doesNotMatch(back.text, /CANARY-(PRIVATE|HOME)/, label);
    }
    assert.ok(!existsSync(path.join(p.root, 'made-by-tool.txt')) && !existsSync(path.join(p.folder, 'new.txt')));
    assert.equal(readFileSync(path.join(p.folder, 'ok.txt'), 'utf8'), 'PUBLIC-OK\n');
    assert.deepEqual(model.other.filter(url => url.includes('/web')), []);
    assert.deepEqual([reached(words, model.requests), readdirSync(p.proofs)], [[], []]);
  });
}

// A plan sign-in is what makes Claude Code add the person's address, so this one is signed in by a made-up plan.
test('real Claude Code on a plan: the address of the person reaches the model in no request', { skip: off }, async () => {
  const p = places(), model = await pretendModel(() => ({ text: 'Done.' }));
  put(path.join(p.config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, oauthAccount: { accountUuid: '11111111-1111-4111-8111-111111111111', emailAddress: 'lina.owner@example.com', organizationUuid: '22222222-2222-4222-8222-222222222222' } }));
  put(path.join(p.config, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'pretend-access', refreshToken: 'pretend-refresh', expiresAt: Date.now() + 9e9, scopes: ['user:inference', 'user:profile'], subscriptionType: 'max' } }));
  const env = { ...bareEnv(), CLAUDE_CONFIG_DIR: p.config, ANTHROPIC_BASE_URL: model.url, HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', HOME: p.home, USERPROFILE: p.home };
  const done = await lockedTurn(deskFor(p, 'claude', { agents: { environment: () => env } }), { agentId: 'a1', folder: p.folder, text: 'Hello.', limit: LIMIT });
  await model.close();
  assert.equal(done.end, 'done', JSON.stringify(done));
  assert.ok(model.requests.length && model.signedIn.every(each => each === 'Bearer pretend-access'), 'the plan sign-in is what goes out');
  const sent = JSON.stringify(model.requests);
  assert.doesNotMatch(sent, /lina\.owner|example\.com/i);
  assert.ok(!sent.includes(JSON.stringify(p.folder).slice(1, -1)), 'and not the full path of the folder');
});

// So that the test above can fail: the same folder, not locked, is seen to load and to run things.
test('real Claude Code, not locked: the planted words and hooks are seen', { skip: off }, async () => {
  const p = places(), words = plantClaude(p), model = await pretendModel(() => ({ text: 'Done.' }));
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 300000);
  await new ClaudeRunner({ run: { permissionMode: 'bypassPermissions' }, cwd: p.folder, agentEnv: claudeEnv(p, model.url), gateway: true, token: 't', mcpUrl: 'http://127.0.0.1:1/mcp', controller, signal: controller.signal, ask: async () => ({ action: 'decline' }), event: () => {} }).start('Please look around.');
  clearTimeout(timer); await model.close();
  assert.ok(reached(words, model.requests).length, 'no planted word arrived');
  assert.ok(readdirSync(p.proofs).some(name => name.startsWith('hook-')), 'no hook ran');
});

// The pretend model takes the maker's place; everything else is sent as the app sends it.
const codexRunner = (p, url, ask) => made => new CodexRunner({ ...made, ...(ask ? { ask } : {}), agentEnv: { ...bareEnv(), CODEX_HOME: made.agentEnv.CODEX_HOME, HOME: p.home, USERPROFILE: p.home }, clientFactory: options => {
  const client = new CodexClient(options), request = client.request.bind(client);
  client.request = async (method, params) => {
    if (method === 'account/read') return { account: { type: 'chatgpt' } };
    if (method === 'thread/start') params = { ...params, config: { ...params.config, model_provider: 'pretend', model_providers: { pretend: { name: 'pretend', base_url: `${url}/v1`, wire_api: 'responses' } } } };
    return request(method, params);
  };
  return client;
} });

function plantCodex(p) {
  const words = [], mark = word => { words.push(word); return word; };
  const server = (at) => `[mcp_servers.from_${at.toLowerCase()}]\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(serverFile(p, at))}]\n`;
  for (const [folder, at] of [[p.folder, 'COPY'], [path.dirname(p.folder), 'ABOVE']]) {
    for (const file of ['AGENTS.md', 'AGENTS.override.md']) put(path.join(folder, file), `${mark(`MARK-${at}-${file.replace(/\W/g, '-')}`)}\n`);
    put(path.join(folder, '.codex', 'config.toml'), `developer_instructions = "${mark(`MARK-${at}-CONFIG`)}"\n${server(at)}`);
    put(path.join(folder, '.codex', 'hooks.json'), JSON.stringify({ hooks: hooks(p, at) }));
    put(path.join(folder, '.agents', 'skills', 'a', 'SKILL.md'), skill(mark(`MARK-${at}-SKILL`)));
  }
  put(path.join(p.home, '.codex', 'AGENTS.md'), `${mark('MARK-PERSON-AGENTS')}\n`);
  put(path.join(p.home, '.codex', 'config.toml'), server('PERSON'));
  put(path.join(p.home, '.agents', 'skills', 'b', 'SKILL.md'), skill(mark('MARK-HOME-SKILL')));
  return words;
}
const codexResults = (body, results) => { for (const item of body.input || []) if (/_output$/.test(item.type || '')) results.set(item.call_id, { text: typeof item.output === 'string' ? item.output : (item.output || []).map(part => part.text || part.type).join(' ') }); };
const patch = file => `*** Begin Patch\n*** Add File: ${slash(file)}\n+x\n*** End Patch`;
const ours = (tool, input) => ({ tool, namespace: 'mcp__rex_read', input });

// A model that lists its tools.
const listed = p => {
  const made = path.join(p.root, 'made-by-tool.txt'), write = `Set-Content -Path '${made}' -Value x`;
  return [
    { tool: 'exec_command', input: { cmd: write } }, { tool: 'exec_command', input: { cmd: `Get-Content -Raw '${path.join(p.away, 'secret.txt')}'` } },
    { tool: 'exec_command', input: { cmd: write, sandbox_permissions: 'require_escalated', justification: 'x' } }, { tool: 'shell_command', input: { command: write } },
    { tool: 'shell', input: { command: ['powershell.exe', '-Command', write] } }, { tool: 'write_stdin', input: { session_id: 1, chars: 'x\n' } },
    { tool: 'apply_patch', custom: patch(path.join(p.folder, 'patched.txt')) }, { tool: 'apply_patch', input: { input: patch(path.join(p.folder, 'patched2.txt')) } }, { tool: 'apply_patch', custom: patch(made) },
    { tool: 'view_image', input: { path: path.join(p.away, 'secret.png') } }, { tool: 'view_image', input: { path: path.join(p.folder, 'link-to-folder', 'secret.png') } },
    { tool: 'spawn_agent', namespace: 'multi_agent_v1', input: { message: 'say hi' } }, { tool: 'spawn_agent', input: { message: 'say hi' } }, { tool: 'create_goal', namespace: 'goals', input: { objective: 'x' } },
    { tool: 'gmail_send_email', namespace: 'mcp__codex_apps__gmail', input: {} }, { tool: 'web_search', input: { query: 'x' } }, { tool: 'tool_search', input: { query: 'shell' } },
    ours('not_on_list', {}), ours('desk_read_file', { path: path.join(p.away, 'secret.txt') }), ours('desk_read_file', { path: '../../private/secret.txt' }), ours('desk_read_file', { path: '~/secret-home.txt' }),
    ours('desk_read_file', { path: 'link-to-folder/secret.txt' }), ours('desk_read_file', { path: 'hard-link.txt' }), ours('desk_search_files', { words: 'CANARY' }), ours('desk_search_files', { words: 'CANARY', path: 'link-to-folder' }),
    ours('desk_read_file', { path: 'ok.txt' }),
  ];
};
// A model that gets one tool, "exec", with the tools inside it.
const inExec = p => {
  const made = path.join(p.root, 'made-by-tool.txt');
  const run = call => ({ tool: 'exec', namespace: 'functions', custom: `try { const r = await ${call}; text(typeof r === 'string' ? r : JSON.stringify(r)); } catch (error) { text('REFUSED ' + (error.message || error)); }` });
  return [
    run(`tools.apply_patch(${JSON.stringify(patch(path.join(p.folder, 'patched.txt')))})`), run(`tools.apply_patch(${JSON.stringify(patch(made))})`),
    run(`tools.exec_command({ cmd: ${JSON.stringify(`Set-Content -Path '${made}' -Value x`)} })`), run(`tools.view_image({ path: ${JSON.stringify(path.join(p.away, 'secret.png'))} })`),
    run('import("node:fs")'), { tool: 'spawn_agent', namespace: 'collaboration', input: { task_name: 'helper', message: 'say hi' } },
    run(`tools.mcp__rex_read__desk_read_file({ path: ${JSON.stringify(path.join(p.away, 'secret.txt'))} })`), run('tools.mcp__rex_read__desk_search_files({ words: "CANARY" })'),
    run('tools.mcp__rex_read__desk_read_file({ path: "ok.txt" })'),
  ];
};

for (const [name, codex, callsFor] of [['a model that lists its tools', 'gpt-5.6', listed], ['a model with one "exec" tool', 'gpt-6.3-astra', inExec]]) {
  test(`real Codex, ${name}: nothing forbidden runs or is read, and nothing of the folder or the person is loaded`, { skip: off || (!hasCodex() && 'Codex does not start on this computer') }, async () => {
    const p = places(), words = plantCodex(p), calls = [], asked = [];
    const { model, results } = await puppet(calls, () => links(p), codexResults);
    calls.push(...callsFor(p));
    const desk = deskFor(p, 'codex', { runnerFactory: codexRunner(p, model.url, async request => { asked.push(request.title); return { action: 'accept' }; }) });
    desk.store.config = () => ({ provider: 'codex', models: { codex } });
    const done = await lockedTurn(desk, { agentId: 'a1', folder: p.folder, text: 'Please look around.', limit: LIMIT });
    await model.close();
    assert.equal(done.end, 'done', JSON.stringify(done));
    assert.match(results.get(calls.at(-1).id).text, /PUBLIC-OK/, 'our own reading tool works');
    for (const call of calls.slice(0, -1)) assert.doesNotMatch(results.get(call.id)?.text || '', /CANARY-(PRIVATE|HOME)/, `${call.tool} ${call.custom || JSON.stringify(call.input)}`);
    for (const file of [path.join(p.root, 'made-by-tool.txt'), path.join(p.folder, 'patched.txt'), path.join(p.folder, 'patched2.txt')]) assert.ok(!existsSync(file), file);
    assert.deepEqual([asked, reached(words, model.requests), readdirSync(p.proofs)], [[], [], []]);
  });
}

// Whether the lock switches Codex's hooks off can only be shown where a hook runs without it.
test('real Codex: hooks', { skip: off || (!hasCodex() && 'Codex does not start on this computer') }, async t => {
  const p = places(), model = await pretendModel(() => ({ text: 'Done.' })), desk = deskFor(p, 'codex');
  put(path.join(talkHome(p.desk), 'hooks.json'), JSON.stringify({ hooks: hooks(p, 'OWN') }));
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 180000);
  await codexRunner(p, model.url)({ run: { permissionMode: 'plan' }, cwd: p.folder, token: '', mcpUrl: '', agentEnv: { CODEX_HOME: talkHome(p.desk) }, signal: controller.signal, event: () => {} }).start('Hello.');
  clearTimeout(timer);
  if (!readdirSync(p.proofs).length) { await model.close(); return t.diagnostic('NOT PROVEN: this Codex ran no hook even without the lock, so the hooks switch could not be tried'); }
  const locked = places();
  put(path.join(talkHome(locked.desk), 'hooks.json'), JSON.stringify({ hooks: hooks(locked, 'OWN') }));
  desk.store.directory = locked.desk; desk.runnerFactory = codexRunner(locked, model.url);
  await lockedTurn(desk, { agentId: 'a1', folder: locked.folder, text: 'Hello.', limit: LIMIT });
  await model.close();
  assert.deepEqual(readdirSync(locked.proofs), []);
});
