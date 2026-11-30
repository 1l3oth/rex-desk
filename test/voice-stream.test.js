import test from 'node:test';
import assert from 'node:assert/strict';
import { scribeWsUrl, toPcm16, base64Of, audioChunkMessage, commitMessage, parseScribeMessage, VoiceStream } from '../public/voice-stream.js';
import { mintScribeToken } from '../src/cloud-voice-stream.js';

test('the realtime URL carries the token, pcm_16000, manual commit, and the Khmer language code', () => {
  const url = new URL(scribeWsUrl({ token: 'sutkn_1', language: 'km' }));
  assert.equal(url.protocol, 'wss:');
  assert.equal(url.pathname, '/v1/speech-to-text/realtime');
  assert.equal(url.searchParams.get('model_id'), 'scribe_v3_live');
  assert.equal(url.searchParams.get('token'), 'sutkn_1');
  assert.equal(url.searchParams.get('audio_format'), 'pcm_16000');
  assert.equal(url.searchParams.get('commit_strategy'), 'manual');
  assert.equal(url.searchParams.get('language_code'), 'khm');
  // An unknown language is left off, so ElevenLabs detects it.
  assert.equal(new URL(scribeWsUrl({ token: 't', language: 'zz' })).searchParams.has('language_code'), false);
});

test('float audio is resampled to 16 kHz signed 16-bit and clamped', () => {
  const floats = new Float32Array(64).fill(0.5);
  const pcm = toPcm16(floats, 32000);
  assert.equal(pcm.length, 32, 'half the samples at twice the rate');
  assert.equal(pcm[0], 16383, '0.5 scaled to 16-bit, truncated by the Int16 store');
  // Out-of-range samples are clamped, not wrapped.
  assert.equal(toPcm16(new Float32Array([2, -2]), 16000)[0], 0x7fff);
  assert.equal(toPcm16(new Float32Array([2, -2]), 16000)[1], -0x8000);
});

test('an audio chunk message is base64 PCM that decodes back to the same bytes', () => {
  const pcm = new Int16Array([1, -1, 1000, -1000]);
  const message = JSON.parse(audioChunkMessage(pcm));
  assert.equal(message.message_type, 'input_audio_chunk');
  assert.equal(message.commit, false);
  assert.equal(message.sample_rate, 16000);
  const bytes = Buffer.from(message.audio_base_64, 'base64');
  assert.deepEqual(new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2), pcm);
  const end = JSON.parse(commitMessage());
  assert.equal(end.commit, true);
  assert.equal(end.audio_base_64, '');
});

test('server messages are read into partial, committed, error and ignored kinds', () => {
  assert.equal(parseScribeMessage(JSON.stringify({ message_type: 'session_started' })).kind, 'session');
  assert.deepEqual(parseScribeMessage(JSON.stringify({ message_type: 'partial_transcript', text: 'he' })), { kind: 'partial', text: 'he' });
  assert.deepEqual(parseScribeMessage(JSON.stringify({ message_type: 'committed_transcript', text: 'hello' })), { kind: 'committed', text: 'hello' });
  assert.equal(parseScribeMessage(JSON.stringify({ message_type: 'quota_exceeded', message: 'no credit' })).kind, 'error');
  assert.equal(parseScribeMessage(JSON.stringify({ message_type: 'committed_transcript_with_timestamps' })).kind, 'other');
  assert.equal(parseScribeMessage('not json').kind, 'other');
});

class FakeSocket {
  constructor(url) { this.url = url; this.readyState = 1; this.sent = []; }
  send(message) { this.sent.push(message); }
  close() { this.readyState = 3; this.onclose?.(); }
  emit(object) { this.onmessage?.({ data: JSON.stringify(object) }); }
}

test('a live stream opens on session_started, grows text through partials, and the final pass returns the committed words', async () => {
  let socket; const live = [];
  const stub = new VoiceStream({ token: 't', language: 'en', makeSocket: url => (socket = new FakeSocket(url)), onText: text => live.push(text) });
  socket.emit({ message_type: 'session_started' });
  await stub.opened;
  assert.equal(stub.ready, true);
  // Audio only flows once the session is ready.
  stub.send(new Float32Array(32).fill(0.1), 16000);
  assert.equal(socket.sent.length, 1);
  socket.emit({ message_type: 'partial_transcript', text: 'hello wor' });
  socket.emit({ message_type: 'partial_transcript', text: 'hello world' });
  assert.deepEqual(live.slice(-1), ['hello world'], 'later partials replace earlier ones');
  const finishing = stub.finish();
  assert.ok(JSON.parse(socket.sent.at(-1)).commit, 'finish asks for the commit');
  socket.emit({ message_type: 'committed_transcript', text: 'hello world.' });
  assert.equal(await finishing, 'hello world.', 'the committed text is the final result');
  assert.equal(stub.closed, true);
});

test('a stream that cannot open rejects so the caller can fall back', async () => {
  let socket;
  const stub = new VoiceStream({ token: 't', language: 'en', makeSocket: url => (socket = new FakeSocket(url)) });
  socket.onerror?.();
  await assert.rejects(stub.opened);
});

test('minting a token sends the account key as a header and returns the token and model', async () => {
  const calls = [];
  const fetcher = async (url, options) => { calls.push({ url, options }); return { ok: true, status: 200, json: async () => ({ token: 'sutkn_abc' }) }; };
  const result = await mintScribeToken('xi-key', { fetcher });
  assert.deepEqual(result, { token: 'sutkn_abc', model: 'scribe_v3_live' });
  assert.match(calls[0].url, /single-use-token\/realtime_scribe/);
  assert.equal(calls[0].options.headers['xi-api-key'], 'xi-key');
  assert.match(calls[0].url, /max_session_duration_seconds=120/);
});

test('a refused key and a missing token give plain messages', async () => {
  await assert.rejects(mintScribeToken('bad', { fetcher: async () => ({ ok: false, status: 401, json: async () => ({}) }) }), /refused the key/);
  await assert.rejects(mintScribeToken('x', { fetcher: async () => ({ ok: true, status: 200, json: async () => ({}) }) }), /ElevenLabs/);
  await assert.rejects(mintScribeToken(''), /needs its API key/);
});
