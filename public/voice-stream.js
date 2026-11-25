// Realtime (live) dictation through ElevenLabs Scribe. The desktop app runs in a webview with no browser speech, so without
// this the words only came piece by piece from the on-computer model (slow, no live text). Here the browser streams the
// microphone straight to ElevenLabs over a WebSocket, using a single-use token the desk server mints (the account key stays
// on the computer). Words appear live while the person talks; on stop the committed transcript replaces the live text in
// place. Used only when the person picked ElevenLabs as their voice engine, so the "audio stays here unless you chose an
// online engine" promise still holds. Any failure falls back to the existing batch path, so there is never a dead end.
const ISO3 = { km: 'khm', en: 'eng', ko: 'kor' };
export const SCRIBE_MODEL = 'scribe_v3_live';
const TARGET_RATE = 16000;

// This browser can stream (every modern one can). Guarded so a very old webview falls back instead of throwing.
export function streamSupported() { return typeof WebSocket === 'function' && typeof btoa === 'function'; }

// The realtime socket URL. The single-use token rides in the query because a browser cannot set a WebSocket header.
// commit_strategy=manual: Rex Desk decides when the final pass runs (on stop), like the on-computer and browser paths.
export function scribeWsUrl({ token, language, model = SCRIBE_MODEL }) {
  const params = new URLSearchParams({ model_id: model, token, audio_format: 'pcm_16000', commit_strategy: 'manual' });
  if (ISO3[language]) params.set('language_code', ISO3[language]);
  return `wss://api.elevenlabs.io/v1/speech-to-text/realtime?${params}`;
}

// Resample float32 PCM at any microphone rate to 16 kHz signed 16-bit, the format Scribe expects (same maths as recorder.js).
export function toPcm16(floats, rate) {
  const ratio = rate / TARGET_RATE, length = Math.floor(floats.length / ratio), out = new Int16Array(length);
  for (let index = 0; index < length; index++) { const sample = Math.max(-1, Math.min(1, floats[Math.floor(index * ratio)])); out[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff; }
  return out;
}
export function base64Of(int16) {
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  let binary = ''; for (let index = 0; index < bytes.length; index++) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}
export function audioChunkMessage(int16) { return JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: base64Of(int16), commit: false, sample_rate: TARGET_RATE }); }
export const commitMessage = () => JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: '', commit: true, sample_rate: TARGET_RATE });

// One server message to a small shape. kind: 'session' (ready), 'partial' (live, replaced by later ones), 'committed'
// (stable, never changes), 'error', or 'other' (timestamps, keepalives, anything we ignore).
export function parseScribeMessage(raw) {
  let data; try { data = JSON.parse(raw); } catch { return { kind: 'other' }; }
  const type = data.message_type;
  if (type === 'session_started') return { kind: 'session' };
  if (type === 'partial_transcript') return { kind: 'partial', text: String(data.text || '') };
  if (type === 'committed_transcript') return { kind: 'committed', text: String(data.text || '') };
  if (typeof type === 'string' && /error|exceeded|rate_limited|overflow|unaccepted/.test(type)) return { kind: 'error', error: String(data.message || data.error || type) };
  return { kind: 'other' };
}

// Holds a live transcription. The caller pushes microphone float chunks as they arrive, reads text through onText, and calls
// finish() on stop to get the final committed text. makeSocket is injectable for tests; in the browser it is a real WebSocket.
export class VoiceStream {
  constructor({ token, language, model = SCRIBE_MODEL, onText = () => {}, onError = () => {}, makeSocket } = {}) {
    this.onText = onText; this.onError = onError;
    this.committed = []; this.partial = ''; this.ready = false; this.closed = false; this.committing = false;
    const url = scribeWsUrl({ token, language, model });
    this.ws = makeSocket ? makeSocket(url) : new WebSocket(url);
    this.opened = new Promise((resolve, reject) => {
      const timer = setTimeout(() => this._settleOpen(reject, new Error('The voice stream did not start.')), 8000); timer.unref?.();
      this._resolveOpen = () => this._settleOpen(resolve); this._rejectOpen = error => this._settleOpen(reject, error);
      this._clearOpenTimer = () => clearTimeout(timer);
    });
    this.ws.onmessage = event => this._onMessage(event.data);
    this.ws.onerror = () => { this._rejectOpen?.(new Error('The voice stream could not connect.')); this.onError(new Error('The voice stream could not connect.')); };
    this.ws.onclose = () => { this.closed = true; this._rejectOpen?.(new Error('The voice stream closed.')); this._finalResolve?.(this.text()); };
  }
  _settleOpen(settle, value) { this._clearOpenTimer?.(); this._resolveOpen = this._rejectOpen = null; settle(value); }
  text() { return [...this.committed, this.partial].map(piece => piece.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(); }
  _onMessage(raw) {
    const message = parseScribeMessage(raw);
    if (message.kind === 'session') { this.ready = true; this._resolveOpen?.(); return; }
    if (message.kind === 'partial') { this.partial = message.text; this.onText(this.text(), false); return; }
    if (message.kind === 'committed') {
      if (message.text.trim()) this.committed.push(message.text.trim());
      this.partial = ''; this.onText(this.text(), false);
      if (this.committing) this._finalResolve?.(this.text());
      return;
    }
    if (message.kind === 'error') { this._rejectOpen?.(new Error(message.error)); this.onError(new Error(message.error)); }
  }
  // Send one batch of microphone samples (float32 at the given rate). Quietly ignored before the session is ready or once closed.
  send(floats, rate) {
    if (!this.ready || this.closed || !floats?.length || this.ws.readyState !== 1) return;
    const pcm = toPcm16(floats, rate); if (pcm.length) this.ws.send(audioChunkMessage(pcm));
  }
  // Ask for the final pass and wait for the committed text (or waitMs, whichever comes first), then close.
  async finish({ waitMs = 4000 } = {}) {
    if (this.closed) return this.text();
    this.committing = true;
    const final = new Promise(resolve => { this._finalResolve = resolve; setTimeout(() => resolve(this.text()), waitMs); });
    try { if (this.ws.readyState === 1) this.ws.send(commitMessage()); } catch { /* socket already gone */ }
    const text = await final; this.cancel(); return text;
  }
  cancel() { this.closed = true; this._finalResolve = null; this._clearOpenTimer?.(); try { this.ws.close(); } catch { /* already closed */ } }
}
