import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = existsSync(path.join(root, 'public', 'app', 'index.html'));

test('the new look opens at /next, and at / only once Settings turns it on; ?classic keeps the classic page', async () => {
  const app = await createApp({ dataDirectory: temporary('new-look'), port: 0 });
  try {
    const next = await fetch(app.address + '/next');
    assert.equal(next.status, 200);
    assert.equal(next.headers.get('cache-control'), 'no-store');
    const page = await next.text();
    if (built) {
      assert.match(page, /<div id="root"><div class="boot"/, 'the loading view is in the HTML itself, before any script');
      assert.match(page, /data-rex-new="(true|false)"/);
      assert.doesNotMatch(page, /<script>(?!<\/)/, 'no inline script (the page CSP allows none)');
      assert.match(next.headers.get('content-security-policy') || '', /script-src 'self'/);
    } else assert.match(page, /not built yet/);

    const classic = await (await fetch(app.address + '/')).text();
    assert.match(classic, /\/chat\.js/, 'the classic page stays the default');
    assert.match(await (await fetch(app.address + '/signin')).text(), /chat-signin\.js/, 'and so does the classic sign-in');

    app.store.saveConfig({ ...app.store.publicConfig(), newLook: true });
    assert.equal(app.store.config().newLook, true, 'the switch is kept when Settings saves');
    const switched = await (await fetch(app.address + '/')).text();
    if (built) assert.match(switched, /<div id="root">/);
    if (built) assert.match(await (await fetch(app.address + '/signin')).text(), /<div id="root">/, 'the sign-in page is the new look too once it is on');
    assert.match(await (await fetch(app.address + '/signin?classic=1')).text(), /chat-signin\.js/);
    assert.match(await (await fetch(app.address + '/?classic=1')).text(), /\/chat\.js/, '?classic opens the classic page while the switch is on');
  } finally { await app.close(); }
});

test('signed out with accounts on, the classic pages still open (no desk yet to read the switch from)', async () => {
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
    assert.equal((await fetch(app.address + '/next')).status, 200);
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
    assert.equal((await fetch(app.address + '/app/index.html')).status, 404, 'the page itself only opens through /next or /');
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
