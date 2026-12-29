import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { temporary } from './helpers.js';

const home = temporary('long-words-home'); process.env.USERPROFILE = home; process.env.HOME = home;
const { createApp } = await import('../src/server.js'), { HostRunner } = await import('../src/hosts.js'), { shellCommand } = await import('../src/processes.js');

async function open(t) {
  const app = await createApp({ dataDirectory: temporary('long-words'), port: 0, runnerFactory: () => ({ start: async () => {}, interrupt: async () => {} }) }); t.after(() => app.close());
  const got = []; app.desk.startMain = async input => { got.push(input.prompt); return { id: 'x' }; };
  const { hostname, port } = new URL(app.address);
  const post = pieces => new Promise((resolve, reject) => {
    const request = http.request({ hostname, port, path: '/api/main', method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rex-Desk': '1' } }, response => { let text = ''; response.setEncoding('utf8').on('data', part => { text += part; }).on('end', () => resolve({ status: response.statusCode, text })); });
    request.on('error', reject); request.setNoDelay(true);
    void (async () => { for (const piece of pieces) { request.write(piece); if (pieces.length > 1) await new Promise(done => setTimeout(done, 40)); } request.end(); })();
  });
  return { got, post };
}

test('a long message in Khmer and Korean from the page arrives letter by letter', async t => {
  const { got, post } = await open(t), long = 'សួស្តី 안녕하세요 😀 '.repeat(12000).trim();
  assert.ok(Buffer.byteLength(long) > 6 * 65536);
  assert.equal((await post([JSON.stringify({ prompt: long })])).status, 200);
  assert.ok(!got[0].includes('\uFFFD'), 'no broken letter'); assert.ok(got[0] === long, 'the same words');
});

test('a letter that is cut in two on the way is put together again, wherever the cut is', async t => {
  const { got, post } = await open(t);
  for (const letter of ['ក', '안', '😀']) {
    const bytes = Buffer.from(JSON.stringify({ prompt: letter })), at = bytes.indexOf(Buffer.from(letter));
    for (let cut = 1; cut < Buffer.byteLength(letter); cut += 1) { await post([bytes.subarray(0, at + cut), bytes.subarray(at + cut)]); assert.equal(got.at(-1), letter, `${letter} cut after ${cut}`); }
  }
});

test('more than 2 MB is still refused, counted in bytes', async t => {
  const { got, post } = await open(t), answer = await post([JSON.stringify({ prompt: '안'.repeat(720000) })]).catch(error => ({ status: 0, text: String(error.code) }));
  assert.notEqual(answer.status, 200); assert.deepEqual(got, []);
});

test('an answer that is read while a letter is half written arrives whole', async () => {
  const directory = temporary('long-words-host'), line = (kind, text) => Buffer.from(JSON.stringify({ type: 'event', kind, data: { text } }) + '\n');
  for (const letter of ['ក', '안', '😀']) for (let cut = 1; cut < Buffer.byteLength(letter); cut += 1) {
    const journal = path.join(directory, `${letter.codePointAt(0)}-${cut}.jsonl`), second = line('agent-text', letter), at = second.indexOf(Buffer.from(letter)) + cut, got = [];
    writeFileSync(journal, Buffer.concat([line('agent-text', 'first'), second.subarray(0, at)]));
    const runner = new HostRunner({ run: { id: 'r' }, event: (kind, data) => got.push(data.text) }, { directory, pollMs: 15 });
    const ended = runner.attach({ pid: process.pid, port: 0, journal, stateFile: '', offset: 0 });
    await new Promise(done => setTimeout(done, 60));
    appendFileSync(journal, Buffer.concat([second.subarray(at), Buffer.from('{"type":"done"}\n')]));
    await ended; assert.deepEqual(got, ['first', letter], `${letter} cut after ${cut}`);
  }
});

// Sends the bytes in two parts, the second a moment later.
const inTwo = (stream, bytes, at) => { stream.write(bytes.subarray(0, at)); setTimeout(() => stream.end(bytes.subarray(at)), 60); };

test('a message typed while the agent works reaches its process with every letter', async () => {
  const directory = temporary('long-words-inbox'), release = path.join(directory, 'release'), back = [];
  const runner = new HostRunner({ run: { id: 'r', provider: 'claude' }, cwd: directory, mcpUrl: 'http://127.0.0.1:9/mcp', token: 'made-up', agentEnv: { CLAUDE_CONFIG_DIR: directory }, event: () => {}, requeue: text => back.unshift(text) },
    { directory, onState: () => {}, pollMs: 50, sdkModule: fileURLToPath(new URL('./fixtures/fake-sdk.mjs', import.meta.url)) });
  const ended = runner.start(`work release=${release}`), words = ['ក', '안', '😀'];
  try {
    let port = 0; for (let i = 0; i < 200 && !port; i++) { try { port = JSON.parse(readFileSync(runner.state.stateFile, 'utf8')).port; } catch { await new Promise(done => setTimeout(done, 50)); } }
    for (const letter of words) {
      const bytes = Buffer.from(JSON.stringify({ text: letter })), at = bytes.indexOf(Buffer.from(letter)) + 1;
      const status = await new Promise((resolve, reject) => { const request = http.request({ hostname: '127.0.0.1', port, path: '/inbox', method: 'POST', headers: { 'x-host-key': runner.state.key } }, response => { response.resume(); resolve(response.statusCode); }); request.on('error', reject); request.setNoDelay(true); inTwo(request, bytes, at); });
      assert.equal(status, 200);
    }
  } finally { writeFileSync(release, 'go'); await ended; }
  assert.deepEqual(back, words);
});

test('the answer of a model on this computer keeps a letter that comes in two parts', async t => {
  const { LocalRunner } = await import('../src/local-runner.js'), words = 'ក 안 😀';
  let cut = 0; const madeUp = http.createServer((request, response) => { request.resume(); response.writeHead(200, { 'Content-Type': 'application/x-ndjson' }); response.flushHeaders(); inTwo(response, Buffer.from(JSON.stringify({ message: { content: words }, done: true }) + '\n'), cut); });
  await new Promise(done => madeUp.listen(0, '127.0.0.1', done)); t.after(() => madeUp.close());
  const line = Buffer.from(JSON.stringify({ message: { content: words } })), chat = { server: () => ({ kind: 'ollama', url: `http://127.0.0.1:${madeUp.address().port}` }), local: { model: 'made-up' } };
  for (const letter of ['ក', '안', '😀']) { cut = line.indexOf(Buffer.from(letter)) + 1; assert.equal((await LocalRunner.prototype.chat.call(chat, [], [], undefined, () => {})).text, words, letter); }
});

test('the output of a command keeps a letter that comes in two parts', async () => {
  const script = path.join(temporary('long-words-shell'), 'say.mjs'), seen = [];
  writeFileSync(script, "const all = Buffer.from('ក안😀'); process.stdout.write(all.subarray(0, 1)); setTimeout(() => process.stdout.write(all.subarray(1, 5)), 80); setTimeout(() => process.stdout.write(all.subarray(5)), 160);");
  const { done } = shellCommand(`${process.platform === 'win32' ? '& ' : ''}"${process.execPath}" "${script}"`, { onData: part => seen.push(part) }), { output } = await done;
  assert.ok(!output.includes('\uFFFD') && !seen.join('').includes('\uFFFD'), output);
});
