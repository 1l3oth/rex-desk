import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentProfiles } from '../src/agents.js';
import { temporary } from './helpers.js';
import { programsIn, terminalDesk, until } from './pretend-terminals.js';

const win = process.platform === 'win32', fileOf = (folder, name) => path.join(folder, win ? `${name}.exe` : name);

// A desk whose PATH has only pretend programs. card(): an agent puts one up; told() is what it hears back.
async function cards({ slow = null } = {}) {
  const tools = programsIn(path.join(temporary('tools'), 'bin'), 'supabase', 'gh', 'save-signin'), settings = { HOME: '/home', PATH: tools };
  const made = await terminalDesk({ settings: slow ? async () => { await slow.wait; return settings; } : settings }), { app: { desk, store }, hosts } = made;
  const run = (id, more = {}) => store.put('run', id, { id, state: 'running', cwd: store.directory, createdAt: new Date().toISOString(), ...more });
  const waiting = () => store.list('interaction').filter(item => item.kind === 'terminal' && item.state === 'pending').map(item => item.id);
  const card = async (runId, input, how = 'signInTerminal') => {
    const before = waiting(); let answer = null, failed = null; const asked = desk[how](runId, input).then(value => { answer = value; return value; }); asked.catch(error => { failed = error; });
    const id = await until(() => { if (failed) throw failed; return waiting().find(item => !before.includes(item)); }, 'the card');
    return { id, asked, told: () => answer, request: store.get('interaction', id).request };
  };
  const opened = () => hosts.flatMap(host => host.told).filter(item => item.do === 'open');
  return { ...made, desk, store, tools, settings, run, card, opened, state: id => store.get('interaction', id).state };
}

test('a sign-in of an agent without a project: one press, one program in the home folder, and its own end answers the agent', async () => {
  const { app, hosts, tools, run, card, door, look, list, opened, state } = await cards();
  try {
    run('r1', { main: true, role: 'coordinator' });
    const { id, asked, request } = await card('r1', { command: 'supabase login', why: 'Sign in to Supabase' }); assert.deepEqual(request, { command: 'supabase login', cwd: os.homedir() });
    const page = await look(), [first, second] = await Promise.all([door('card', { id, cols: 90, rows: 30 }), door('card', { id, cols: 90, rows: 30 })]), terminal = first.body.id;
    assert.equal(first.status, 200); assert.equal(second.body.id, terminal, 'pressed twice'); assert.equal((await door('card', { id })).body.id, terminal, 'and once more while it runs');
    const [start, ...more] = opened(); assert.deepEqual(more, []); assert.equal(start.file, fileOf(tools, 'supabase')); assert.deepEqual([start.args].flat(), ['login']); assert.equal(start.cwd, os.homedir()); assert.equal(start.env.PATH, tools); assert.deepEqual([start.cols, start.rows], [90, 30]);
    await until(() => list(page)?.length, 'it is in the list'); const [item] = list(page);
    assert.deepEqual(item.about, { kind: 'sign-in', ask: id, what: 'Supabase', agent: 'Rex Agent', agentId: 'main' }); assert.equal(item.running, 'command', 'closing it asks');
    hosts[0].says({ id: terminal, text: 'Token: ' }); assert.equal((await door('type', { id: terminal, text: 'abc\r' })).status, 200); assert.equal(state(id), 'pending');
    hosts[0].says({ id: terminal, ended: true, code: 0 }); const told = await asked; assert.equal(told.done, true); assert.equal(told.folder, os.homedir()); assert.match(told.note, /ended without an error/);
    await until(() => list(page)[0]?.about.end === 'told', 'it says so'); assert.equal(list(page)[0].state, 'ended'); assert.equal(state(id), 'answered');
    assert.equal((await door('type', { id: terminal, text: 'x' })).status, 404); assert.match((await door('card', { id })).body.error, /no longer waiting/); assert.equal(opened().length, 1);
  } finally { await app.close(); }
});

test('an error, a key that breaks it off, Stop, or words that look like success answer nothing; it can be started again', async () => {
  const { app, hosts, run, card, door, look, list, opened, state } = await cards();
  try {
    run('r1', { main: true }); const { id, asked } = await card('r1', { command: 'save-signin prod', why: 'Sign in with your test account' }, 'runForPerson'), page = await look();
    const typed = text => terminal => door('type', { id: terminal, text }), ends = [
      ['an error', null, { code: 1 }], ['it could not start', null, { code: -1, failed: 'File not found' }], ['words only', terminal => hosts[0].says({ id: terminal, text: 'Signed in. Exit code 0\r\n' }), { code: 1 }],
      ['Stop', terminal => door('stop', { id: terminal }), { code: 0 }], ['Ctrl+C', typed('\x03'), { code: 0 }], ['Ctrl+D', typed('\x04'), { code: 0 }], ['Ctrl+Z', typed('\x1a\r'), { code: 0 }], ['Ctrl+\\', typed('\x1c'), { code: 0 }], ['no number', null, {}],
    ];
    for (const [name, before, end] of ends) {
      const terminal = (await door('card', { id })).body.id; await before?.(terminal); hosts[0].says({ id: terminal, ended: true, ...end });
      await until(() => list(page)?.some(item => item.id === terminal && item.about.end === 'bad'), name); assert.equal(list(page).length, 1, `${name}: the new one takes the place of the old one`); assert.equal(state(id), 'pending', name);
    }
    assert.equal(opened().length, ends.length); assert.deepEqual(list(page)[0].about, { kind: 'run', ask: id, what: 'save-signin', agent: 'Rex Agent', agentId: 'main', end: 'bad' });
    const last = (await door('card', { id })).body.id; hosts[0].says({ id: last, ended: true, code: 0 }); assert.match((await asked).note, /command ended without an error/);
  } finally { await app.close(); }
});

test('answered by hand, turned down, or the agent stopped while it runs: its end changes nothing any more', async () => {
  const { app, hosts, desk, store, run, card, door, look, list, state } = await cards();
  try {
    const page = await look();
    for (const [name, act, done, left] of [['by hand', id => desk.answer(id, { action: 'accept', content: {} }), true, 'answered'], ['turned down', id => desk.answer(id, { action: 'decline' }), false, 'answered'], ['stopped', () => desk.cancelQuestions('r1'), false, 'expired']]) {
      run('r1', { main: true }); const { id, asked } = await card('r1', { command: 'gh auth login' }), terminal = (await door('card', { id })).body.id;
      act(id); const told = await asked; assert.equal(told.done, done, name); if (done) assert.match(told.note, /The person says they signed in/);
      const saved = JSON.stringify(store.get('interaction', id)); hosts[0].says({ id: terminal, ended: true, code: 0 }); await until(() => list(page)?.some(item => item.id === terminal && item.about.end === 'good'), name);
      assert.equal(JSON.stringify(store.get('interaction', id)), saved, name); assert.equal(state(id), left); assert.match((await door('card', { id })).body.error, /no longer waiting/, name);
    }
    const other = desk.beginAsk('r1', { kind: 'question', title: 'Which one?' }, { parked: true }), told = hosts[0].told.length;
    for (const id of ['', 'x', other.id, undefined]) assert.match((await door('card', { id })).body.error, /no longer waiting/); assert.equal(hosts[0].told.length, told);
  } finally { await app.close(); }
});

test('nothing starts when it was answered, or somebody signed out, while the program was looked for', async () => {
  const slow = { wait: null }, { app, hosts, desk, run, card, door, ask, own } = await cards({ slow });
  try {
    run('r1', { main: true }); const { id } = await card('r1', { command: 'gh auth login' }), again = await card('r1', { command: 'supabase login' }); let go; slow.wait = new Promise(done => { go = done; });
    const pressed = door('card', { id }), left = door('card', { id: again.id }); await new Promise(done => setTimeout(done, 50)); desk.answer(id, { action: 'decline' });
    const out = ask('/api/auth/logout', {}, own); await new Promise(done => setTimeout(done, 50)); go();
    for (const answer of [await pressed, await left]) assert.notEqual(answer.status, 200); await out; assert.equal(hosts.length, 0);
  } finally { await app.close(); }
});

test('signing out ends a card\'s program too, and its end is no answer', async () => {
  const { app, hosts, run, card, door, ask, own } = await cards();
  try {
    run('r1', { main: true }); const { id, told } = await card('r1', { command: 'gh auth login' }), terminal = (await door('card', { id })).body.id, [host] = hosts;
    const out = ask('/api/auth/logout', {}, own); await until(() => host.told.some(item => item.do === 'leave'), 'told to leave'); assert.deepEqual(host.told.at(-1), { do: 'leave', idle: [] }, 'it is not one that only waits');
    host.says({ id: terminal, ended: true, code: 0 }); await out; assert.notEqual(told()?.done, true);
  } finally { await app.close(); }
});

test('a card works in a project, in a work folder of its own agent or at home, and nowhere else', async () => {
  const { app, places, desk, store, run, card, door, opened } = await cards();
  try {
    const [notes, shop] = places.map(place => place.path), mine = temporary('work-mine'), theirs = temporary('work-theirs'), inner = path.join(notes, 'app'), elsewhere = temporary('elsewhere'); mkdirSync(inner);
    for (const [id, folder, chat] of [['w1', mine, 'run:r1'], ['w2', theirs, 'run:r2']]) store.put('worktree', id, { id, path: folder, state: 'active', chats: [chat], createdAt: new Date().toISOString() });
    store.put('specialist', 'a1', { id: 'a1', name: 'Notes helper', projectPath: notes }); store.put('specialist', 'a2', { id: 'a2', name: 'Shop helper', projectPath: shop });
    run('r1', { specialistId: 'a1' }); run('r2', { specialistId: 'a2' });
    for (const [cwd, folder] of [['', notes], [notes, notes], [inner, inner], [shop, shop], [mine, mine], [os.homedir(), os.homedir()]]) { const { id, request } = await card('r1', { command: 'gh auth login', cwd }); assert.equal(request.cwd, folder); assert.equal((await door('card', { id })).status, 200); assert.equal(opened().at(-1).cwd, folder); desk.cancelQuestions('r1'); await door('close', { id: opened().at(-1).id, sure: true }); }
    for (const cwd of [theirs, elsewhere, path.join(notes, '..'), path.join(notes, 'gone'), 'app', '.']) for (const how of ['signInTerminal', 'runForPerson']) await assert.rejects(desk[how]('r1', { command: 'gh auth login', cwd }), /no project of this computer/, cwd);
    // Looked at again when it is pressed.
    const { id } = await card('r1', { command: 'gh auth login', cwd: mine }), before = opened().length; store.put('worktree', 'w1', { ...store.get('worktree', 'w1'), state: 'gone' });
    assert.match((await door('card', { id })).body.error, /no project of this computer/); assert.equal(opened().length, before); assert.equal(store.get('interaction', id).state, 'pending');
  } finally { await app.close(); }
});

test('a program that is not there is said at once, to the agent; one that went away meanwhile, to the person', async () => {
  const { app, places, desk, store, tools, settings, run, card, door, hosts } = await cards();
  try {
    run('r1', { main: true }); await assert.rejects(desk.signInTerminal('r1', { command: 'vercel login' }), /vercel was not found/); await assert.rejects(desk.runForPerson('r1', { command: 'bash -c login' }), /not found|shell/);
    settings.PATH = [programsIn(path.join(places[0].path, 'bin'), 'vercel'), tools].join(path.delimiter); await assert.rejects(desk.signInTerminal('r1', { command: 'vercel login' }), /vercel was not found/, 'one in a project is not taken for it');
    assert.equal(store.list('interaction').length, 0); const { id } = await card('r1', { command: 'gh auth login' }), file = path.join(places[0].path, 'bin', win ? 'vercel.exe' : 'vercel').replaceAll('\\', '/');
    assert.equal((await card('r1', { command: `"${file}" login` })).request.program, path.resolve(file), 'named by its file, it is shown');
    rmSync(fileOf(tools, 'gh')); const pressed = await door('card', { id }); assert.equal(pressed.status, 400); assert.match(pressed.body.error, /gh was not found/); assert.equal(hosts.length, 0); assert.equal(store.get('interaction', id).state, 'pending');
  } finally { await app.close(); }
});

test('what the card shows is what starts: another file that would be taken now is not started', { skip: !win && 'only Windows completes a name' }, async () => {
  const { app, places, run, card, door, hosts, opened, state } = await cards();
  try {
    run('r1', { main: true }); const bin = programsIn(path.join(places[0].path, 'bin'), 'sign'), { id, request } = await card('r1', { command: `"${path.join(bin, 'sign').replaceAll('\\', '/')}" login` }); assert.equal(path.basename(request.program), 'sign.exe');
    const other = path.join(bin, 'sign.com'); writeFileSync(other, ''); const pressed = await door('card', { id }); assert.equal(pressed.status, 400); assert.match(pressed.body.error, /Another program than the card shows/); assert.equal(hosts.length, 0); assert.equal(state(id), 'pending');
    rmSync(other); assert.equal((await door('card', { id })).status, 200); assert.equal(opened()[0].file, request.program);
  } finally { await app.close(); }
});

test('an update and the clearing of a work folder wait for a card\'s program; a terminal that only waits is closed for them', async () => {
  const { app, hosts, below, places, desk, store, run, card, door, ask, own, look, list } = await cards();
  try {
    store.put('specialist', 'a1', { id: 'a1', name: 'Notes helper', projectPath: places[0].path }); run('r1', { specialistId: 'a1' }); const page = await look(), folder = places[0].path;
    assert.equal(await desk.terminals.leaves(folder), true, 'none there');
    const { id } = await card('r1', { command: 'gh auth login' }), terminal = (await door('card', { id })).body.id, [host] = hosts; store.put('run', 'r1', { ...store.get('run', 'r1'), state: 'done' });
    assert.match((await ask('/api/update/install', {}, own)).body.error, /still working/); assert.equal(await desk.terminals.leaves(folder), false); assert.equal(await desk.terminals.leaves(places[1].path), true, 'another folder');
    assert.ok(!host.told.some(item => item.do === 'end')); host.says({ id: terminal, ended: true, code: 1 }); await until(() => list(page)?.[0]?.state === 'ended', 'it ended');
    const plain = (await door('open', { folder: 'project:notes' })).body.id; host.says({ id: plain, pid: 77 }); below.list = [{ pid: 77, ppid: 1, name: 'zsh', cmd: '-zsh' }];
    const clear = desk.terminals.leaves(folder); await until(() => host.told.some(item => item.do === 'end' && item.id === plain), 'it is asked to end'); host.says({ id: plain, ended: true, code: 0 });
    assert.equal(await clear, true); await until(() => list(page).length === 0, 'both tabs are gone');
  } finally { await app.close(); }
});

// The words of the script the terminal runs, on either system.
const script = ({ args }) => (win ? Buffer.from(/-EncodedCommand (\S+)/.exec(args)[1], 'base64').toString('utf16le') : args[1]);
const claudeOf = profile => (profile ? path.resolve(profile) : undefined);

test('the sign-in of an AI account runs in a terminal, on the folder of that account and of no other', async () => {
  const { app, hosts, desk, door, look, list, opened } = await cards();
  try {
    // Never Codex here: with found true, its sign-in first signs the real account of this computer out.
    Object.assign(desk.agents, { roots: { home: temporary('ai-home'), appData: temporary('ai-data') }, found: () => true }); const { profile } = desk.agents.addProfile('claude', 'work'), page = await look();
    for (const folder of ['', profile]) {
      const [one, two] = await Promise.all([door('ai', { provider: 'claude', profile: folder, act: 'in' }), door('ai', { provider: 'claude', profile: folder, act: 'in' })]); assert.equal(one.status, 200, one.body.error); assert.equal(one.body.id, two.body.id);
      const start = opened().at(-1); assert.equal(start.env.CLAUDE_CONFIG_DIR, claudeOf(folder)); assert.deepEqual(Object.keys(start.env).filter(key => /^REX_/.test(key)), []); assert.match(script(start), /'auth' 'login'/); assert.match(script(start), /exit \$r/);
      if (!win) assert.equal(script(start).startsWith('export CLAUDE_CONFIG_DIR='), Boolean(folder), 'before a profile file of the person can name another one');
      desk.agents.markEnded('claude', folder); hosts[0].says({ id: one.body.id, ended: true, code: 1 }); await until(() => list(page)?.some(item => item.id === one.body.id && item.about.end === 'bad'), 'it failed'); assert.equal(desk.agents.signInEnded('claude', folder), true);
      const again = (await door('ai', { provider: 'claude', profile: folder, act: 'in' })).body.id; hosts[0].says({ id: again, ended: true, code: 0 }); await until(() => list(page)?.some(item => item.id === again && item.about.end === 'good'), 'it worked'); assert.equal(desk.agents.signInEnded('claude', folder), false);
    }
    assert.deepEqual(list(page).map(item => item.about), [{ kind: 'ai-in', what: 'Claude', end: 'good' }, { kind: 'ai-in', what: 'Claude', end: 'good' }]);
    const before = opened().length; for (const input of [{ provider: 'claude', profile: temporary('another-folder') }, { provider: 'claude', profile: '.' }, { provider: 'openrouter' }, { provider: 'claude', act: 'out' }]) assert.equal((await door('ai', input)).status, 400, JSON.stringify(input)); assert.equal(opened().length, before);
  } finally { await app.close(); }
});

test('an AI that is not installed is installed first in that terminal, and Antigravity signs out in its own prompt', () => {
  const roots = { home: temporary('ai-home'), appData: temporary('ai-data') }, agents = found => new AgentProfiles({ config: () => ({}) }, { roots, found: () => found });
  const codex = agents(false).terminalJob({ provider: 'codex' }, { HOME: '/home', CODEX_HOME: '/another' }); assert.deepEqual(codex.about, { kind: 'ai-in', what: 'Codex', installs: true }); assert.equal(codex.env.CODEX_HOME, undefined); assert.match(script(codex), win ? /install\.ps1/ : /install\.sh/); assert.match(script(codex), /'codex' 'login'/);
  const { profile } = agents(true).addProfile('gemini', 'work'), out = agents(true).terminalJob({ provider: 'gemini', profile, act: 'out' }, { HOME: '/home' });
  assert.deepEqual(out.about, { kind: 'ai-out', what: 'Antigravity' }); assert.equal(out.env.ANTIGRAVITY_GEMINI_DIR, path.join(profile, '.gemini')); assert.deepEqual(out.args, []);
  assert.throws(() => agents(false).terminalJob({ provider: 'gemini', profile, act: 'out' }, {}), /not installed/); assert.throws(() => agents(true).terminalJob({ provider: 'claude', act: 'out' }, {}), /signs out by itself/);
});
