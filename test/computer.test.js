import test from 'node:test';
import assert from 'node:assert/strict';
import { actions, Computer, bestMatch, parseKeys, checkParams, settingsPages } from '../src/computer.js';
import { cleanTranscript, Voice } from '../src/voice.js';

function fakeWindows(answer = () => ({})) {
  const calls = [];
  const computer = new Computer({ platform: 'win32', runner: { call: async (script, args) => { calls.push({ script, args }); return answer(script, args, calls.length); }, stop() {} } });
  return { computer, calls };
}

test('every action works on Windows, names what it does, and has a unique id', () => {
  assert.equal(new Set(actions.map(action => action.id)).size, actions.length);
  for (const action of actions) {
    assert.ok(action.win, `${action.id} has a Windows implementation`);
    assert.ok(action.does.length > 15, `${action.id} explains itself to agents`);
  }
  const mac = new Computer({ platform: 'darwin' }).catalog();
  assert.ok(mac.filter(action => action.available).length >= 50, 'most actions work on macOS too');
  assert.equal(mac.find(action => action.id === 'hibernate').available, false);
  for (const [win] of Object.values(settingsPages)) assert.match(win, /^ms-settings:/);
});

test('spoken names, keys, and values are checked before anything runs', () => {
  const apps = [{ name: 'Google Chrome' }, { name: 'Calculator' }, { name: 'Microsoft Edge' }];
  assert.equal(bestMatch('chrome', apps, app => app.name).name, 'Google Chrome');
  assert.equal(bestMatch('calc', apps, app => app.name).name, 'Calculator');
  assert.equal(bestMatch('photoshop', apps, app => app.name), null);
  assert.deepEqual(parseKeys('Ctrl + Shift + T'), ['ctrl', 'shift', 't']);
  assert.throws(() => parseKeys(''), /one to five keys/);
  const volume = actions.find(action => action.id === 'volume_set');
  assert.deepEqual(checkParams(volume, { level: '150' }), { level: 100 });
  assert.throws(() => checkParams(volume, {}), /needs level/);
  assert.throws(() => checkParams(actions.find(action => action.id === 'power_mode'), { mode: 'turbo' }), /must be one of/);
  assert.deepEqual(checkParams(actions.find(action => action.id === 'dark_mode'), { on: 'yes' }), { on: true });
});

test('Windows actions go to the worker with their values, and sleep answers before it happens', async () => {
  const { computer, calls } = fakeWindows((script, args) => script.includes('RexDesk.Audio') ? { level: args.level ?? 50, muted: false } : { done: true });
  const result = await computer.run('volume_down', { step: 20 });
  assert.equal(result.result.level, 30);
  assert.equal(calls.at(-1).args.level, 30);
  await assert.rejects(computer.run('stop_program', { name: 'csrss' }), /keeps Windows or Rex Desk running/);
  await assert.rejects(computer.run('open_url', { url: 'file:///C:/Windows' }), /Only web addresses/);
  const before = calls.length, sleep = await computer.run('sleep');
  assert.equal(sleep.scheduled, true);
  assert.equal(calls.length, before, 'the computer has not gone to sleep yet');
});

test('the voice engine answer loses its language prefix, and an uninstalled engine says how to install it', async () => {
  assert.equal(cleanTranscript('language Korean<asr_text>볼륨을 줄여 주세요.'), '볼륨을 줄여 주세요.');
  assert.equal(cleanTranscript('Turn it down'), 'Turn it down');
  const voice = new Voice('Z:/nowhere/voice', { platform: 'win32' });
  assert.equal(voice.status().installed, false);
  await assert.rejects(voice.transcribe(Buffer.from('RIFF'), 'km'), /not installed/);
  await assert.rejects(voice.transcribe(Buffer.from('RIFF'), 'fr'), /Khmer \(km\), English \(en\), and Korean \(ko\)/);
});

test('the old Jev helper is taken away once: its sign-in entry on Windows and its login agent on macOS', async () => {
  const { noteNoJev, removeJevAnywhere } = await import('../src/anywhere.js');
  const { mkdtempSync, mkdirSync, writeFileSync, existsSync } = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const folder = () => mkdtempSync(path.join(os.tmpdir(), 'rex-desk-jev-once-')), calls = [], run = async (...call) => { calls.push(call); throw new Error('nothing to take away'); };
  const old = folder(), once = directory => removeJevAnywhere({ dataRoot: 'Z:/nowhere', directory, platform: 'win32', program: 'rex-desk.exe', run });
  await once(old); await once(old); assert.deepEqual(calls, [['rex-desk.exe', ['--rex-forget-jev']]], 'once for a data folder, also when there was nothing to take away, and by our own program');
  const fresh = folder(); noteNoJev(fresh); await once(fresh); assert.equal(calls.length, 1, 'never for a new data folder');
  const checkout = folder(); assert.equal(await removeJevAnywhere({ dataRoot: 'Z:/nowhere', directory: checkout, platform: 'win32', program: null, run }), false);
  await once(checkout); assert.equal(calls.length, 2, 'what a source checkout left is taken away by the app');
  const home = mkdtempSync(path.join(os.tmpdir(), 'rex-desk-jev-gone-')), agent = path.join(home, 'Library', 'LaunchAgents', 'com.rexdesk.server.plist');
  mkdirSync(path.dirname(agent), { recursive: true }); writeFileSync(agent, '<plist/>');
  assert.equal(await removeJevAnywhere({ dataRoot: home, platform: 'darwin', home }), true);
  assert.equal(existsSync(agent), false);
  assert.equal(await removeJevAnywhere({ dataRoot: home, platform: 'darwin', home }), false, 'nothing left the second time');
});
