import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { canonical, AgentProfiles, carrySession, inheritedProfile } from '../src/agents.js';
import { temporary } from './helpers.js';

test('a turn cut off by a usage limit moves to another signed-in Claude account and continues', async () => {
  const store = new Store(temporary('acct')), turns = [];
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'),
    runnerFactory: options => ({ start: async prompt => { turns.push({ env: options.agentEnv.CLAUDE_CONFIG_DIR || '', prompt }); if (turns.length === 1) options.event('agent-text', { text: 'Claude AI usage limit reached. Your limit resets at 5pm.' }); else options.event('agent-text', { text: 'Done.' }); }, interrupt() {}, close() {} }) });
  const first = temporary('claude1'), second = temporary('claude2');
  store.saveConfig({ ...store.publicConfig(), agentProfiles: { claude: first } });
  desk.agents.alternative = async (provider, current) => current === first ? { profile: second, label: 'claude2', account: 'second@example.com', plan: 'max' } : null;
  const run = await desk.startMain({ prompt: 'Hello' });
  const waitFor = async predicate => { for (let attempt = 0; attempt < 200; attempt++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('timed out'); };
  await waitFor(() => turns.length >= 2 && desk.run(run.id).state === 'finished');
  assert.equal(store.config().agentProfiles.claude, second);
  assert.match(turns[1].env, /claude2/);
  assert.ok(store.events(run.id, { limit: 50 }).some(event => event.kind === 'account-switched' && /second@example\.com/.test(event.text)));
  desk.closed = true;
});

test('with automatic switching off, a usage limit only tells the person', async () => {
  const store = new Store(temporary('acct-off')), turns = [];
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'),
    runnerFactory: options => ({ start: async prompt => { turns.push(prompt); options.event('agent-text', { text: 'You have reached your weekly limit.' }); }, interrupt() {}, close() {} }) });
  store.put('accounts', 'auto', { id: 'auto', off: true });
  desk.agents.alternative = async () => { throw new Error('should not look for another account'); };
  const run = await desk.startMain({ prompt: 'Hello' });
  const waitFor = async predicate => { for (let attempt = 0; attempt < 200; attempt++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('timed out'); };
  await waitFor(() => desk.run(run.id).state === 'finished');
  assert.equal(turns.length, 1);
  assert.ok(store.events(run.id, { limit: 50 }).some(event => event.kind === 'account-limit'));
  desk.closed = true;
});

test('an agent moved to another Claude account takes its conversation along', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const pathModule = (await import('node:path')).default;
  const { carrySession } = await import('../src/agents.js');
  const root = mkdtempSync(pathModule.join(tmpdir(), 'carry-'));
  const first = pathModule.join(root, 'first'), second = pathModule.join(root, 'second'), cwd = pathModule.join(root, 'work');
  const folder = pathModule.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-');
  mkdirSync(pathModule.join(first, 'projects', folder), { recursive: true }); mkdirSync(second, { recursive: true });
  writeFileSync(pathModule.join(first, 'projects', folder, 'abc.jsonl'), '{"hello":1}\n');
  const profiles = [{ profile: first }, { profile: second }];
  assert.equal(carrySession('abc', cwd, second, { profiles }), true);
  assert.equal(readFileSync(pathModule.join(second, 'projects', folder, 'abc.jsonl'), 'utf8'), '{"hello":1}\n');
  assert.equal(carrySession('abc', cwd, second, { profiles }), false, 'already there, nothing to copy');
  assert.equal(carrySession('missing', cwd, second, { profiles }), false);
  assert.ok(!existsSync(pathModule.join(second, 'projects', folder, 'missing.jsonl')));
});

// Two Claude accounts on one computer, each with its own folder of talks.
function claudeAccounts() {
  const root = temporary('carry'), cwd = path.join(root, 'work'), folder = path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-');
  const first = path.join(root, 'first'), second = path.join(root, 'second'), file = (account, name = 'abc.jsonl') => path.join(account, 'projects', folder, name);
  const write = (account, text, minutesAgo, name) => { const target = file(account, name), at = new Date(Date.now() - minutesAgo * 60000); mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, text); utimesSync(target, at, at); };
  return { first, second, file, write, read: (account, name) => readFileSync(file(account, name), 'utf8'), names: account => readdirSync(path.dirname(file(account))).sort(),
    carry: (account, options) => carrySession('abc', cwd, account, { profiles: [{ profile: first }, { profile: second }], ...options }) };
}

test('an agent that comes back to an account it used before remembers what was said in between', () => {
  const { first, second, file, write, read, names, carry } = claudeAccounts();
  write(first, 'one\ntwo\nonly here\n', 600); write(second, 'one\ntwo\nthree\nfour\n', 1);
  assert.equal(carry(first), true);
  assert.equal(read(first), 'one\ntwo\nthree\nfour\n', 'the talk written last counts');
  assert.equal(read(first, 'abc.older.jsonl'), 'one\ntwo\nonly here\n', 'nothing is thrown away');
  assert.equal(read(second), 'one\ntwo\nthree\nfour\n');
  appendFileSync(file(first), 'five\n');
  assert.equal(carry(second), false, 'both accounts hold the same file, nothing to bring');
  assert.equal(read(second), 'one\ntwo\nthree\nfour\nfive\n');
  assert.deepEqual([names(first), names(second)], [['abc.jsonl', 'abc.older.jsonl'], ['abc.jsonl']]);
});

test('an account whose own talk is the newest keeps it', () => {
  const { first, second, write, read, names, carry } = claudeAccounts();
  write(first, 'one\n', 600); write(second, 'one\ntwo\n', 1);
  assert.equal(carry(second), false);
  assert.equal(read(second), 'one\ntwo\n');
  assert.deepEqual(names(second), ['abc.jsonl']);
});

test('where one file cannot have two names the talk is copied, and the side written last still counts', () => {
  const { first, second, write, read, carry } = claudeAccounts(), link = () => { throw Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' }); };
  write(first, 'one\n', 30.0001);
  assert.equal(carry(second, { link }), true);
  assert.equal(carry(second, { link }), false, 'the copy is as new as the first one');
  assert.equal(carry(first, { link }), false);
  write(second, 'one\ntwo\n', 5);
  assert.equal(carry(first, { link }), true);
  assert.equal(read(first), 'one\ntwo\n');
  write(first, 'one\ntwo\nthree\n', 1);
  assert.equal(carry(second, { link }), true);
  assert.equal(read(second), 'one\ntwo\nthree\n');
});

test('when the newer talk cannot be brought, the one that was there stays in its place', () => {
  const { first, second, write, read, names, carry } = claudeAccounts();
  write(first, 'one\n', 600); write(second, 'one\ntwo\n', 1);
  assert.throws(() => carry(first, { link: () => {} }));
  assert.equal(read(first), 'one\n');
  assert.deepEqual(names(first), ['abc.jsonl']);
});

test('the helpers of a chat come along, also one that started later on the other account', () => {
  const { first, second, file, write, read, carry } = claudeAccounts(), one = 'abc/subagents/agent-1.jsonl', two = 'abc/subagents/agent-2.jsonl', output = 'abc/tool-results/long.txt';
  write(first, 'talk\n', 5); write(first, 'helper one\n', 5, one); write(first, 'a long answer\n', 5, output);
  assert.equal(carry(second), true);
  assert.deepEqual([read(second, one), read(second, output)], ['helper one\n', 'a long answer\n']);
  const later = new Date(Date.now() + 60000); write(second, 'helper two\n', 0, two); utimesSync(path.dirname(file(second, two)), later, later);
  assert.equal(carry(first), false, 'the talk itself is the same file');
  assert.equal(read(first, two), 'helper two\n');
  assert.ok(!existsSync(file(first, 'abc/subagents/agent-1.older.jsonl')));
});

test('a Codex turn cut off by a usage limit moves to another signed-in Codex account and continues with a handoff', async () => {
  const store = new Store(temporary('acct-codex')), turns = [];
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'),
    runnerFactory: options => ({ start: async prompt => { turns.push({ env: options.agentEnv.CODEX_HOME || '', prompt }); if (turns.length === 1) options.event('agent-text', { text: "You've hit your usage limit. Try again later." }); else options.event('agent-text', { text: 'Done.' }); }, interrupt() {}, close() {} }) });
  const first = temporary('codex1'), second = temporary('codex2');
  store.saveConfig({ ...store.publicConfig(), provider: 'codex', agentProfiles: { codex: first } });
  desk.agents.alternative = async (provider, current) => provider === 'codex' && current === first ? { profile: second, label: 'codex2', account: 'second@example.com', plan: 'plus' } : null;
  const run = await desk.startMain({ prompt: 'Hello', provider: 'codex' });
  const waitFor = async predicate => { for (let attempt = 0; attempt < 200; attempt++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('timed out'); };
  await waitFor(() => turns.length >= 2 && desk.run(run.id).state === 'finished');
  assert.equal(store.config().agentProfiles.codex, second);
  assert.match(turns[1].env, /codex2/);
  assert.ok(store.events(run.id, { limit: 50 }).some(event => event.kind === 'account-switched' && /Codex/.test(event.text) && /second@example\.com/.test(event.text)));
  desk.closed = true;
});

const keyOf = value => canonical(value || '');
function threeAccounts(store, desk) {
  const accounts = [temporary('claudeA'), temporary('claudeB'), temporary('claudeC')], names = ['a@example.com', 'b@example.com', 'c@example.com'];
  store.saveConfig({ ...store.publicConfig(), agentProfiles: { claude: accounts[0] } });
  desk.agents.alternative = async (provider, current) => {
    const limited = store.get('accounts', 'limited')?.until || {};
    const index = accounts.findIndex(profile => keyOf(profile) !== keyOf(current) && !((limited[keyOf(profile)] || 0) > Date.now()));
    return index < 0 ? null : { profile: accounts[index], label: names[index], account: names[index] };
  };
  return { accounts, names };
}
const waitFor = async predicate => { for (let attempt = 0; attempt < 400; attempt++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('timed out'); };

test('three usage limits in a row switch three times, each time to a free account, and say so each time', async () => {
  const store = new Store(temporary('acct-three')), turns = [];
  let accounts;
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'),
    runnerFactory: options => ({ start: async () => {
      turns.push(options.agentEnv.CLAUDE_CONFIG_DIR || '');
      if (turns.length === 3) { const record = store.get('accounts', 'limited'); const { [keyOf(accounts[0])]: _reset, ...rest } = record.until; store.put('accounts', 'limited', { ...record, until: rest }); }
      if (turns.length <= 3) options.event('agent-text', { text: 'Claude AI usage limit reached. Your limit resets at 5pm.' }); else options.event('agent-text', { text: 'Done.' });
    }, interrupt() {}, close() {} }) });
  ({ accounts } = threeAccounts(store, desk));
  const run = await desk.startMain({ prompt: 'Hello' });
  await waitFor(() => turns.length >= 4 && desk.run(run.id).state === 'finished');
  const used = turns.map(dir => accounts.findIndex(profile => keyOf(profile) === keyOf(dir)));
  assert.deepEqual(used, [0, 1, 2, 0], 'A, then B, then C, then A again after its reset');
  const switched = store.events(run.id, { limit: 100 }).filter(event => event.kind === 'account-switched');
  assert.equal(switched.length, 3, 'every switch is said in the chat');
  assert.match(switched[2].text, /a@example\.com/);
  desk.closed = true;
});

test('when every account is full the chat says so and carries on at the reset, never a silent stop', async () => {
  const store = new Store(temporary('acct-none')), turns = [];
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'),
    runnerFactory: options => ({ start: async () => { turns.push(1); options.event('agent-text', { text: 'You have reached your weekly limit.' }); }, interrupt() {}, close() {} }) });
  threeAccounts(store, desk);
  const run = await desk.startMain({ prompt: 'Hello' });
  await waitFor(() => turns.length >= 3 && store.events(run.id, { limit: 100 }).some(event => event.kind === 'account-limit'));
  await waitFor(() => desk.run(run.id).state === 'finished');
  assert.equal(turns.length, 3, 'A, B and C each tried once');
  const notice = store.events(run.id, { limit: 100 }).find(event => event.kind === 'account-limit');
  assert.match(notice.text, /Every signed-in Claude( Code)? account has hit its usage limit. It tries again by itself at/);
  assert.ok(desk.run(run.id).resumeAt, 'a time to carry on is set');
  desk.closed = true;
});

test('a second agent hitting the limit on the old account does not mark the new account full', async () => {
  const store = new Store(temporary('acct-second')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'), runnerFactory: () => ({ start: async () => {}, interrupt() {}, close() {} }) });
  const { accounts } = threeAccounts(store, desk);
  store.saveConfig({ ...store.publicConfig(), agentProfiles: { claude: accounts[1] } });
  store.put('accounts', 'limited', { id: 'limited', until: { [keyOf(accounts[0])]: Date.now() + 3600000 } });
  const started = new Date(Date.now() - 5000).toISOString();
  store.put('run', 'second', { id: 'second', role: 'coordinator', main: true, provider: 'claude', state: 'running', turnStartedAt: started, turnAccount: accounts[0], createdAt: started });
  store.event('second', 'agent-text', { text: 'Claude AI usage limit reached.' }, true);
  desk.drain = async () => {};
  assert.equal(await desk.switchIfLimited('second'), true);
  const limited = store.get('accounts', 'limited').until;
  assert.ok(!limited[keyOf(accounts[1])], 'B is still free');
  assert.equal(keyOf(store.config().agentProfiles.claude), keyOf(accounts[1]), 'it moves to B, the free one');
  desk.closed = true;
});

test('L119: a saved Codex profile whose folder is gone does not block switching the Claude account', () => {
  const store = new Store(temporary('l119-save'));
  const claude1 = temporary('c1'), claude2 = temporary('c2'), codexDir = path.join(temporary('codexroot'), 'codex-work');
  mkdirSync(codexDir, { recursive: true });
  store.saveConfig({ ...store.publicConfig(), agentProfiles: { claude: claude1, codex: codexDir } });
  rmSync(codexDir, { recursive: true, force: true });
  assert.doesNotThrow(() => store.saveConfig({ ...store.publicConfig(), agentProfiles: { ...store.config().agentProfiles, claude: claude2 } }));
  assert.equal(store.config().agentProfiles.claude, claude2, 'the Claude switch took');
  assert.equal(store.config().agentProfiles.codex, path.resolve(codexDir), 'the gone Codex profile is kept, not blanked or throwing');
});

test('L119: choosing a folder that does not exist is still refused', () => {
  const store = new Store(temporary('l119-refuse'));
  const gone = path.join(temporary('nope'), 'never-made');
  assert.throws(() => store.saveConfig({ ...store.publicConfig(), agentProfiles: { codex: gone } }), /folder does not exist/);
});

test('L119: an agent falls back to the default when its saved profile folder is gone', () => {
  const store = new Store(temporary('l119-sel')), agents = new AgentProfiles(store);
  const codexDir = path.join(temporary('codexroot2'), 'codex-work');
  mkdirSync(codexDir, { recursive: true });
  store.saveConfig({ ...store.publicConfig(), agentProfiles: { codex: codexDir } });
  rmSync(codexDir, { recursive: true, force: true });
  assert.equal(agents.selected('codex'), inheritedProfile('codex'), 'a gone profile falls back to the inherited default, so agents still start');
  assert.notEqual(agents.selected('codex'), path.resolve(codexDir));
});

test('L119: auto-switch on a Claude usage limit still works when a saved Codex folder is gone', async () => {
  const store = new Store(temporary('l119-auto')), turns = [];
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'),
    runnerFactory: options => ({ start: async prompt => { turns.push({ env: options.agentEnv.CLAUDE_CONFIG_DIR || '', prompt }); if (turns.length === 1) options.event('agent-text', { text: 'Claude AI usage limit reached. Your limit resets at 5pm.' }); else options.event('agent-text', { text: 'Done.' }); }, interrupt() {}, close() {} }) });
  const first = temporary('claude1'), second = temporary('claude2'), codexDir = path.join(temporary('codexroot3'), 'codex-work');
  mkdirSync(codexDir, { recursive: true });
  store.saveConfig({ ...store.publicConfig(), agentProfiles: { claude: first, codex: codexDir } });
  rmSync(codexDir, { recursive: true, force: true });
  desk.agents.alternative = async (provider, current) => current === first ? { profile: second, label: 'claude2', account: 'second@example.com', plan: 'max' } : null;
  const run = await desk.startMain({ prompt: 'Hello' });
  const waitFor = async predicate => { for (let attempt = 0; attempt < 200; attempt++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('timed out'); };
  await waitFor(() => turns.length >= 2 && desk.run(run.id).state === 'finished');
  assert.equal(store.config().agentProfiles.claude, second, 'the auto-switch moved the Claude account');
  assert.equal(store.config().agentProfiles.codex, path.resolve(codexDir), 'the gone Codex profile stayed, it did not block the switch');
  desk.closed = true;
});

test('a conversation left under the old working folder name, after the data folder moved, is copied to the new one', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { carrySession } = await import('../src/agents.js');
  const root = mkdtempSync(path.join(tmpdir(), 'carry-moved-'));
  const shared = path.join(root, 'shared'), oldCwd = path.join(root, 'old', 'coordinator'), newCwd = path.join(root, 'new', 'coordinator');
  const key = cwd => path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-');
  mkdirSync(path.join(shared, 'projects', key(oldCwd)), { recursive: true });
  writeFileSync(path.join(shared, 'projects', key(oldCwd), 'abc.jsonl'), '{"hello":1}\n');
  assert.equal(carrySession('abc', newCwd, shared, { profiles: [{ profile: shared }] }), true);
  assert.equal(readFileSync(path.join(shared, 'projects', key(newCwd), 'abc.jsonl'), 'utf8'), '{"hello":1}\n');
});

test('a Claude chat whose earlier conversation is gone starts fresh with a handoff and answers the same message', async () => {
  const store = new Store(temporary('lost')), turns = [];
  const desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'),
    runnerFactory: options => ({ start: async prompt => {
      turns.push({ prompt, sessionId: options.run.sessionId });
      if (options.run.sessionId === '00000000-0000-4000-8000-000000000001') throw new Error('Claude Code returned an error result: No conversation found with session ID: 00000000-0000-4000-8000-000000000001');
      options.event('agent-text', { text: 'Done.' });
    }, interrupt() {}, close() {} }) });
  const waitFor = async predicate => { for (let attempt = 0; attempt < 200; attempt++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('timed out'); };
  const run = await desk.startMain({ prompt: 'Hello' });
  await waitFor(() => desk.run(run.id).state === 'finished');
  store.put('run', run.id, { ...desk.run(run.id), sessionId: '00000000-0000-4000-8000-000000000001' });
  await desk.resume(run.id, { prompt: 'Are you there?' });
  await waitFor(() => turns.length === 3 && desk.run(run.id).state === 'finished');
  assert.ok(!turns[2].sessionId, 'the retry starts a fresh session');
  assert.match(turns[2].prompt, /First read the handoff [\s\S]*Are you there\?/, 'the same message is sent again with the handoff');
  assert.ok(store.events(run.id, { limit: 100 }).some(event => event.kind === 'account-switched' && event.why === 'session-lost'), 'the person is told in one line');
  assert.ok(!store.events(run.id, { limit: 100 }).some(event => event.kind === 'error'), 'no error left in the chat');
  assert.equal(desk.run(run.id).sessionLostRetry, undefined);
  desk.closed = true;
});

test('a limit that is hit while no page is open: the account is asked once, so the chat knows when it ends, and it still counts as empty', async () => {
  const store = new Store(temporary('acct-ask')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory'), runnerFactory: () => ({ start: async () => {}, interrupt() {}, close() {} }) });
  const { accounts } = threeAccounts(store, desk), [first] = accounts, ends = Date.now() + 3 * 86400000, asked = [], started = new Date(Date.now() - 5000).toISOString();
  writeFileSync(path.join(first, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'made-up' } }));
  desk.limitsFetcher = async url => { asked.push(url); return { ok: true, json: async () => ({ five_hour: { utilization: 30, resets_at: new Date(Date.now() + 3600000).toISOString() }, seven_day: { utilization: 99.4, resets_at: new Date(ends).toISOString() } }) }; };
  store.saveConfig({ ...store.publicConfig(), agentProfiles: { claude: first } }); store.put('accounts', 'auto', { id: 'auto', off: true });
  store.put('run', 'one', { id: 'one', role: 'coordinator', main: true, provider: 'claude', state: 'running', turnStartedAt: started, turnAccount: first, createdAt: started });
  desk.recordUsage('claude', first, { rateLimitType: 'seven_day', status: 'rejected', resetsAt: ends });
  store.event('one', 'agent-text', { text: "You've hit your weekly limit · resets Thu 9am" }, true);
  assert.deepEqual(asked, [], 'not before a limit is hit');
  assert.equal((await desk.switchIfLimited('one')).wait, true); assert.equal(asked.length, 1);
  assert.equal(store.get('accounts', 'limited').until[keyOf(first)], ends);
  const { windows } = store.get('usage', `claude:${first}`); assert.equal(windows.seven_day.status, 'rejected'); assert.equal(windows.five_hour.used, 30);
  store.event('one', 'agent-text', { text: 'Claude AI usage limit reached.' }, true); await desk.switchIfLimited('one'); assert.equal(asked.length, 1, 'the answer is still fresh');
  desk.closed = true;
});
