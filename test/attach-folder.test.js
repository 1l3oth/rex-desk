import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server.js';
import { pickFolder } from '../src/repositories.js';
import { quietRunner, testFolder } from './test-desk.js';

const fake = answer => { const calls = [], start = (command, args, options) => { calls.push([command, args, options]); return Object.assign(answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ stdout: answer }), { child: { kill() {} } }); }; return { calls, start }; };

test('the folder window of each system gives the path, and closing it gives nothing', async () => {
  const windows = fake('D:\\Photos\n'), odd = "ភ្ជាប់ថត ' $(x)";
  assert.deepEqual(await pickFolder(odd, { platform: 'win32', start: windows.start }), { path: 'D:\\Photos' });
  const [command, args, options] = windows.calls[0]; assert.equal(command, 'powershell.exe'); assert.equal(options.env.REX_FOLDER_TITLE, odd);
  assert.ok(!args.join(' ').includes('$(x)'), 'the words reach the window without being read as commands');
  const app = fake('D:\\រូបភាព'), before = process.env.REX_DESK_EXE; process.env.REX_DESK_EXE = process.execPath;
  try { assert.deepEqual(await pickFolder(odd, { platform: 'win32', start: app.start }), { path: 'D:\\រូបភាព' }); }
  finally { if (before === undefined) delete process.env.REX_DESK_EXE; else process.env.REX_DESK_EXE = before; }
  assert.deepEqual(app.calls[0].slice(0, 2), [process.execPath, ['--rex-folder', odd]], 'the app opens its own');
  const mac = fake('/Users/ann/Photos/\n'); assert.deepEqual(await pickFolder('Attach a folder', { platform: 'darwin', start: mac.start }), { path: '/Users/ann/Photos/' }); assert.equal(mac.calls[0][0], 'osascript');
  const linux = fake('/home/ann/Photos\n'); assert.deepEqual(await pickFolder('Attach a folder', { platform: 'linux', start: linux.start }), { path: '/home/ann/Photos' }); assert.equal(linux.calls[0][0], 'zenity');
  assert.deepEqual(await pickFolder('x', { platform: 'darwin', start: fake(Object.assign(new Error('no'), { stderr: 'User canceled. (-128)', code: 1 })).start }), { path: '' });
  assert.deepEqual(await pickFolder('x', { platform: 'linux', start: fake(Object.assign(new Error('no'), { stderr: '', code: 1 })).start }), { path: '' });
  await assert.rejects(pickFolder('x', { platform: 'linux', start: fake(Object.assign(new Error('spawn zenity ENOENT'), { code: 'ENOENT' })).start }), /could not open/);
});

test('a phone or another computer cannot open the folder window, and its page is told it is elsewhere', async () => {
  const { dir, remove } = testFolder('attach-folder'), app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: quietRunner });
  try {
    const { port } = app.server.address(), relay = app.desk.phoneRelay;
    const ask = (route, method, headers = {}, data = {}) => new Promise((resolve, reject) => {
      const request = http.request({ host: '127.0.0.1', port, path: route, method, headers: { 'x-rex-desk': '1', 'content-type': 'application/json', ...headers } }, answer => { let text = ''; answer.on('data', chunk => { text += chunk; }).on('end', () => resolve({ status: answer.statusCode, body: JSON.parse(text) })); });
      request.on('error', reject); request.end(method === 'GET' ? undefined : JSON.stringify(data));
    });
    relay.save({ enabled: true }); relay.account = 'user-1';
    const far = { Host: 'node-1.relay.rexdesk.dev', 'x-rex-relay': relay.secret, 'x-rex-relay-device': 'phone-1', 'x-rex-relay-account': 'user-1' };
    await ask('/api/phone-door', 'POST', far, { action: 'again' }); for (const { id, code } of relay.pending()) relay.approve(id, code);
    const refused = await ask('/api/files/pick-folder', 'POST', far); assert.deepEqual([refused.status, refused.body.code], [403, 'here_only']);
    assert.equal((await ask('/api/state', 'GET', far)).body.elsewhere, true);
    assert.equal((await ask('/api/state', 'GET')).body.elsewhere, undefined);
  } finally { await app.close?.(); await remove?.(); }
});
