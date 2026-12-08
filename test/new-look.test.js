import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = existsSync(path.join(root, 'public', 'app', 'index.html'));

test('the React app is the only page: / and /signin open it, and the old /next, ?classic and newLook switch are gone', async () => {
  const app = await createApp({ dataDirectory: temporary('new-look'), port: 0 });
  try {
    for (const address of ['/', '/signin', '/?classic=1', '/signin?classic=1']) {
      const answer = await fetch(app.address + address);
      const page = await answer.text();
      if (!built) { assert.match(page, /not built yet/, address); continue; }
      assert.equal(answer.status, 200, address);
      assert.equal(answer.headers.get('cache-control'), 'no-store');
      assert.match(page, /<div id="root"><div class="boot"/, 'the loading view is in the HTML itself, before any script');
      assert.doesNotMatch(page, /chat\.js|chat-signin\.js/, `${address} loads no old page code`);
      assert.doesNotMatch(page, /<script>(?!<\/)/, 'no inline script (the page CSP allows none)');
      assert.match(answer.headers.get('content-security-policy') || '', /script-src 'self'/);
    }
    assert.notEqual((await fetch(app.address + '/next')).status, 200, '/next is gone');
    for (const old of ['/chat.js', '/chat.html', '/signin.html', '/chat-settings.js']) assert.notEqual((await fetch(app.address + old)).status, 200, old);
    app.store.saveConfig({ ...app.store.publicConfig(), newLook: true });
    assert.equal(app.store.config().newLook, undefined, 'the old switch is not kept');
  } finally { await app.close(); }
});

test('signed out with accounts on, / and /signin open the React sign-in', async () => {
  const root = temporary('new-look-signed-out'), saved = { data: process.env.REX_DATA_DIR, memory: process.env.REX_DESK_MEMORY };
  process.env.REX_DATA_DIR = root; process.env.REX_DESK_MEMORY = path.join(root, 'memory');
  let app;
  try { app = await createApp({ port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, async interrupt() {}, close() {} }) }); }
  finally { for (const [key, name] of [['data', 'REX_DATA_DIR'], ['memory', 'REX_DESK_MEMORY']]) { if (saved[key] === undefined) delete process.env[name]; else process.env[name] = saved[key]; } }
  try {
    for (const address of ['/', '/signin']) {
      const answer = await fetch(app.address + address);
      assert.equal(answer.status, 200, address);
      assert.match(await answer.text(), /<script/, address);
    }
  } finally { await app.close(); }
});

test('only hashed new-look files are served from /app/assets, cached for good', async () => {
  const app = await createApp({ dataDirectory: temporary('new-look-assets'), port: 0 });
  try {
    assert.equal((await fetch(app.address + '/app/assets/missing-abc.js')).status, 404);
    assert.equal((await fetch(app.address + '/app/assets/notes.txt')).status, 404);
    assert.equal((await fetch(app.address + '/app/assets/rooms.%24id-abc.js')).status, 404, 'no encoded characters');
    assert.equal((await fetch(app.address + '/app/assets/..%2Fserver.js')).status, 404, 'no way out of the folder');
    assert.equal((await fetch(app.address + '/app/assets/chat..x.js')).status, 404, 'a route chunk name may hold a dot, never two in a row');
    if (built) {
      const chunk = readdirSync(path.join(root, 'public', 'app', 'assets')).find(name => /^[^.]+\.[^.]+-[^.]+\.js$/.test(name));
      if (chunk) assert.equal((await fetch(app.address + '/app/assets/' + chunk)).status, 200, 'route chunks like chat._runId-<hash>.js are served');
    }
    assert.equal((await fetch(app.address + '/app/index.html')).status, 404, 'the page itself only opens through / and /signin');
    if (built) {
      const sw = await (await fetch(app.address + '/sw.js')).text();
      const asset = sw.match(/"(\/app\/assets\/[^"]+\.js)"/)?.[1];
      assert.ok(asset, 'the phone precaches the new look');
      const response = await fetch(app.address + asset);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('cache-control') || '', /immutable/);
    }
  } finally { await app.close(); }
});
