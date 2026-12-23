import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliUpdates, claudeUpdatesOff, updatesInPlace } from '../src/cli-updates.js';
import { fetchModels, newestFirst } from '../src/models.js';
import { offeredModel } from '../src/choices.js';
import { parseLibrary } from '../src/ollama-library.js';
import { Desk } from '../src/coordinator.js';
import { Store, now } from '../src/store.js';
import { temporary } from './helpers.js';

// A program that answers --version, and moves to the version in "next" when told to update.
function fakeCli({ next = '2.0.0', fail = false } = {}) {
  const dir = temporary('fake-cli'), script = path.join(dir, 'cli.mjs'), file = path.join(dir, 'version');
  writeFileSync(file, '1.0.0');
  writeFileSync(script, `import { readFileSync, writeFileSync } from 'node:fs';
    const file = ${JSON.stringify(file)};
    if (process.argv[2] === '--version') console.log(readFileSync(file, 'utf8') + ' (Fake)');
    else if (${fail}) { console.error('No internet connection'); process.exit(1); }
    else { writeFileSync(file, ${JSON.stringify(next)}); console.log('Updated'); }`);
  return { program: { command: process.execPath, args: [script] }, version: () => readFileSync(file, 'utf8') };
}
const only = (name, program) => ({ resolve: provider => provider === name ? program : { command: 'none' }, found: item => item === program, off: () => false });
const agent = (id, model) => ({ id, name: id, slug: id, provider: 'claude', model, unsure: [], roomSeen: {}, createdAt: now() });

test('a model that comes with a new version of the program shows after the daily check, without a restart', async () => {
  const cli = fakeCli(), store = new Store(temporary('daily')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  try {
    desk.closed = true; desk.cliUpdates = new CliUpdates({ store, busy: () => false, updated: provider => desk.refreshModels({ provider }), ...only('claude', cli.program) });
    const old = [{ value: 'opus', displayName: 'Opus 5' }, { value: 'claude-opus-4', displayName: 'Opus 4' }], fresh = [{ value: 'claude-opus-4', displayName: 'Opus 4' }, { value: 'claude-opus-5', displayName: 'Opus 5' }, { value: 'opus', displayName: 'Opus 6' }];
    const sdk = { query: () => ({ supportedModels: async () => cli.version() === '1.0.0' ? old : fresh, close() {} }) }, ask = desk.askModels;
    desk.askModels = provider => provider === 'claude' ? ask.call(desk, provider, sdk) : [];
    store.put('specialist', 'follows', agent('follows', 'opus')); store.put('specialist', 'pinned', agent('pinned', 'claude-opus-4'));
    const labels = () => desk.snapshot().choices.providers.claude.models.map(item => item.label);
    await desk.refreshModels({ provider: 'claude' });
    assert.deepEqual(labels(), ['Opus 5', 'Opus 4']);
    await desk.dailyModels();
    assert.deepEqual(labels(), ['Opus 6', 'Opus 4', 'Opus 5'], 'the newest of the family is first');
    assert.equal(store.get('specialist', 'follows').model, 'opus'); assert.equal(store.get('specialist', 'pinned').model, 'claude-opus-4');
    const shown = desk.snapshot().choices.providers.claude.models; assert.equal(shown[0].follows, 'Opus'); assert.equal(shown[1].pinned, true);
    const { version, previous, state, updatedAt } = desk.snapshot().cli.claude;
    assert.deepEqual([version, previous, state, Boolean(updatedAt)], ['2.0.0', '1.0.0', 'current', true]);
    assert.equal(desk.snapshot().cli.codex, undefined, 'a program that is not installed has no version line');
  } finally { await desk.shutdown(); store.close(); }
});

test('a family name with a context size still follows the newest; only a version in the name pins it', async () => {
  const sdk = { query: () => ({ supportedModels: async () => [{ value: 'sonnet[1m]', displayName: 'Sonnet (1M context)' }, { value: 'opus[1m]', displayName: 'Opus 5 (1M context)' }, { value: 'claude-opus-4[1m]', displayName: 'Opus 4 (1M context)' }], close() {} }) };
  assert.deepEqual((await fetchModels({ sdk })).map(item => [item.follows, item.pinned]), [['Sonnet', undefined], ['Opus', undefined], [undefined, true]]);
});

test('the versions installed on this computer never go to the cloud backup', () => {
  const store = new Store(temporary('cli-private'));
  try { assert.equal(store.isPrivate('cli', { id: 'claude', version: '2.0.0' }), true); } finally { store.close(); }
});

test('a program replaced in place waits for its working agents, then updates; a turn that starts meanwhile waits for it', async () => {
  const cli = fakeCli(), store = new Store(temporary('busy')); let busy = true, refreshed = 0;
  const updates = new CliUpdates({ store, busy: () => busy, updated: async () => { refreshed += 1; }, ...only('codex', cli.program) });
  assert.equal(await updates.check('codex'), false);
  assert.equal(store.get('cli', 'codex').state, 'waiting'); assert.equal(cli.version(), '1.0.0');
  assert.equal(await updates.tick(), false, 'still working');
  busy = false; const ticking = updates.tick();
  while (!updates.holding.has('codex')) await new Promise(resolve => setTimeout(resolve, 5));
  await updates.ready('codex'); assert.equal(cli.version(), '2.0.0', 'the turn starts on the finished program');
  assert.equal(await ticking, true); assert.equal(refreshed, 1); assert.equal(updates.holding.size, 0);
  store.close();
});

test('a turn never waits longer than the limit for an update that hangs', async () => {
  const store = new Store(temporary('hang')), program = { command: 'x' };
  const updates = new CliUpdates({ store, holdMs: 30, run: (_, args) => args[0] === '--version' ? { ok: true, text: '1.0.0' } : new Promise(() => {}), ...only('gemini', program) });
  void updates.check('gemini'); while (!updates.holding.size) await new Promise(resolve => setTimeout(resolve, 5));
  await updates.ready('gemini'); assert.equal(store.get('cli', 'gemini').state, 'updating');
  store.close();
});

test('a failed update says why and keeps the version; updates the person turned off stay off', async () => {
  const cli = fakeCli({ fail: true }), store = new Store(temporary('failed'));
  await new CliUpdates({ store, ...only('claude', cli.program) }).check('claude');
  assert.deepEqual([store.get('cli', 'claude').state, store.get('cli', 'claude').error, store.get('cli', 'claude').version], ['failed', 'No internet connection', '1.0.0']);
  const fine = fakeCli(); await new CliUpdates({ store, ...only('claude', fine.program), off: () => true }).check('claude');
  assert.equal(store.get('cli', 'claude').state, 'off'); assert.equal(fine.version(), '1.0.0');
  const home = temporary('home'); mkdirSync(path.join(home, '.claude'));
  assert.equal(claudeUpdatesOff({}, home), false);
  writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ env: { DISABLE_AUTOUPDATER: '1' } }));
  assert.equal(claudeUpdatesOff({}, home), true);
  store.close();
});

test('only the native Claude Code install updates beside a running one', () => {
  assert.equal(updatesInPlace('claude', { command: 'C:\\Users\\a\\.local\\bin\\claude.exe' }), false);
  assert.equal(updatesInPlace('claude', { command: '/Users/a/.local/bin/claude' }), false);
  assert.equal(updatesInPlace('claude', { command: 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe' }), true);
  assert.equal(updatesInPlace('codex', { command: '/Users/a/.local/bin/codex' }), true);
});

test('an AI that has not listed its models keeps every agent\'s model and takes a typed one', async () => {
  const store = new Store(temporary('empty')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  try {
    store.put('models', 'local', { id: 'local', items: [{ id: 'local:ollama/x:1b', label: 'x', local: true }] });
    for (const [id, model] of [['a', 'opus'], ['b', 'claude-opus-4']]) store.put('specialist', id, agent(id, model));
    desk.specialists.normalizeModels();
    assert.deepEqual(['a', 'b'].map(id => store.get('specialist', id).model), ['opus', 'claude-opus-4']);
    assert.equal(offeredModel(store, 'claude', 'Opus 7'), 'claude-opus-7'); assert.equal(offeredModel(store, 'codex', 'some-model'), 'some-model');
    assert.equal(offeredModel(store, 'claude', '--dangerous'), '', 'a typed name can never become an option of the program');
    assert.equal(offeredModel(store, 'claude', 'local:ollama/gone'), '');
    desk.askModels = async () => { throw new Error('Sign in first.'); };
    await assert.rejects(desk.refreshModels({ provider: 'claude' }));
    assert.equal(desk.snapshot().choices.providers.claude.modelsError, 'Sign in first.');
  } finally { await desk.shutdown(); store.close(); }
});

test('the newest of each family leads, versions compare as numbers, and names without a version keep their place', () => {
  const list = ['Default', 'GPT-6-Luna', 'GPT-6-Sol', 'GPT-6.10-Luna', 'GPT-6.9-Luna'].map(label => ({ id: label, label }));
  assert.deepEqual(newestFirst(list).map(item => item.label), ['Default', 'GPT-6-Sol', 'GPT-6.10-Luna', 'GPT-6-Luna', 'GPT-6.9-Luna']);
});

test('Ollama\'s library page gives names, sizes and downloads, and leaves out cloud-only models', () => {
  const card = (name, downloads, sizes) => `<a href="/library/${name}" class="x">${downloads ? `<span title="${downloads} downloads"></span>` : '<span>1M</span>'}${sizes.map(size => `<span class="y">${size}</span>`).join('')}</a>`;
  assert.deepEqual(parseLibrary(card('one', '1,200', ['4b', 'e2b']) + card('cloud', '', []) + card('two', '30', [])).map(item => [item.id, item.downloads]), [['one:4b', 1200], ['one:e2b', 1200], ['two:latest', 30]]);
});
