import { t } from './i18n.js';
// Voice recording shared by the dashboard and the Jev bar: the microphone at its own rate, turned into 16 kHz mono WAV,
// which the speech model reads. It stops by itself after a second and a half of quiet once you have spoken, or after 20 seconds.
// iPhone (every browser there runs on WebKit) starts an audio context paused unless it is made, or resumed, inside the
// tap itself. openMicrophone is the first thing a tap calls, before any await, so the context is made and unlocked
// here and handed to startRecorder; made later, after the microphone answers, it stayed paused and heard nothing.
let primed = null;
const AudioContextClass = () => window.AudioContext || window.webkitAudioContext;
export async function openMicrophone() {
  if (!primed || primed.state === 'closed') primed = new (AudioContextClass())();
  const unlocking = primed.resume?.().catch(() => {});
  const stream = await workingMicrophone();
  await unlocking;
  return stream;
}
// The microphone that works, not whichever one the browser lists first: a virtual one (the iVCam phone camera's, say) can
// come first and is muted, so nothing was ever heard. The one that worked last time is tried first, then the computer's
// default, then the others, skipping any that open muted. The one that works is remembered.
const MIC = 'rex-desk-mic';
const remembered = () => { try { return localStorage.getItem(MIC) || ''; } catch { return ''; } };
const open = deviceId => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } });
async function workingMicrophone() {
  const tried = new Set();
  const attempt = async deviceId => {
    if (tried.has(deviceId)) return null; tried.add(deviceId);
    let stream; try { stream = await open(deviceId); } catch { return null; }
    const track = stream.getAudioTracks()[0];
    if (track && !track.muted && track.readyState === 'live') { try { const id = track.getSettings?.().deviceId; if (id && id !== 'default') localStorage.setItem(MIC, id); } catch { /* private window */ } return stream; }
    stream.getTracks().forEach(item => item.stop()); return null;
  };
  for (const deviceId of [remembered(), 'default']) { if (deviceId) { const stream = await attempt(deviceId); if (stream) return stream; } }
  // Device names are only listed once the page may use the microphone, so this comes after a first open.
  const inputs = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter(device => device.kind === 'audioinput' && device.deviceId && !['default', 'communications'].includes(device.deviceId));
  // Real microphones before virtual ones (phone cameras, virtual cables, streaming tools).
  const virtual = device => /ivcam|virtual|cable|voicemeeter|obs|droidcam|vb-audio|camo/i.test(device.label);
  for (const device of [...inputs.filter(item => !virtual(item)), ...inputs.filter(virtual)]) { const stream = await attempt(device.deviceId); if (stream) return stream; }
  // None opened unmuted: the browser's own choice, so the person still gets its error or its silence.
  return open('');
}
// longest: how long a recording may go on in all (Voice mode lets the person talk for longer than a dictation).
// pause: how long a silence after speech ends it.
export function startRecorder(stream, { onQuiet = () => {}, onLevel = () => {}, longest = 20000, pause = 1500 } = {}) {
  const context = primed && primed.state !== 'closed' ? primed : new (AudioContextClass())(); primed = null;
  if (context.state !== 'running') void context.resume?.().catch(() => {});
  const source = context.createMediaStreamSource(stream), processor = context.createScriptProcessor(4096, 1, 1);
  const recorder = { chunks: [], levels: [], rate: context.sampleRate, started: performance.now(), heard: false, quietSince: 0, stopped: false };
  processor.onaudioprocess = event => {
    if (recorder.stopped) return;
    const data = event.inputBuffer.getChannelData(0); recorder.chunks.push(new Float32Array(data));
    let sum = 0; for (const value of data) sum += value * value;
    const level = Math.sqrt(sum / data.length), time = performance.now();
    recorder.levels.push(level);
    onLevel(level);
    if (level > 0.012) { recorder.heard = true; recorder.quietSince = 0; } else if (recorder.heard && !recorder.quietSince) recorder.quietSince = time;
    if ((recorder.heard && recorder.quietSince && time - recorder.quietSince > pause) || time - recorder.started > longest) onQuiet();
  };
  source.connect(processor); processor.connect(context.destination);
  recorder.stop = () => {
    if (recorder.stopped) return; recorder.stopped = true;
    processor.disconnect(); stream.getTracks().forEach(track => track.stop()); void context.close();
  };
  recorder.wav = () => wavFrom(recorder.chunks, recorder.rate);
  return recorder;
}
export function wavFrom(chunks, rate) {
  const input = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0)); let offset = 0;
  for (const chunk of chunks) { input.set(chunk, offset); offset += chunk.length; }
  const ratio = rate / 16000, length = Math.floor(input.length / ratio), samples = new Int16Array(length);
  for (let index = 0; index < length; index++) { const sample = Math.max(-1, Math.min(1, input[Math.floor(index * ratio)])); samples[index] = sample < 0 ? sample * 0x8000 : sample * 0x7FFF; }
  const header = new DataView(new ArrayBuffer(44)), text = (at, value) => [...value].forEach((char, index) => header.setUint8(at + index, char.charCodeAt(0)));
  text(0, 'RIFF'); header.setUint32(4, 36 + samples.byteLength, true); text(8, 'WAVE'); text(12, 'fmt '); header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true);
  header.setUint32(24, 16000, true); header.setUint32(28, 32000, true); header.setUint16(32, 2, true); header.setUint16(34, 16, true); text(36, 'data'); header.setUint32(40, samples.byteLength, true);
  return new Blob([header.buffer, samples.buffer], { type: 'audio/wav' });
}
// Sends the recording to Rex Desk's on-computer speech model and returns { text, fallback }.
export async function transcribe(wav, language) {
  const response = await fetch(`/api/voice/transcribe?language=${encodeURIComponent(language)}`, { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'x-rex-desk': '1' }, body: wav });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || `HTTP ${response.status}`), { starting: Boolean(result.starting) });
  if (!result.text) throw new Error(t('No words were recognized. Try again a little closer to the microphone.'));
  return result;
}
// Why the microphone did not open, in plain words, from the browser's own error name. The name is also logged, so a
// report says NotAllowedError or NotFoundError instead of "could not use the microphone". device is navigator (tests pass one).
export const MAC_MIC_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone';
// A Mac computer, not an iPad (iPadOS says Macintosh too, but has a touch screen).
const onMac = device => /Macintosh/i.test(device?.userAgent || '') && !(device?.maxTouchPoints > 1);
const blocked = name => name === 'NotAllowedError' || name === 'SecurityError';
export function micProblem(error, device = globalThis.navigator) {
  const name = String(error?.name || 'Error'), detail = String(error?.message || '').trim();
  console.warn(`Microphone: ${name}${detail ? `: ${detail}` : ''}`);
  const windows = /Windows/i.test(device?.userAgent || '');
  // Mac: macOS itself said no for Rex Desk (Privacy & Security > Microphone). A copy signed ad hoc lost that permission
  // with every update, and an entry left from an older copy can stay on while macOS no longer matches it.
  if (blocked(name) && onMac(device)) return t('The Mac blocked the microphone for Rex Desk. Press Open microphone settings and turn Rex Desk on. If Rex Desk is already on, remove it with the minus button, then reopen Rex Desk and press Allow.');
  if (blocked(name)) return windows ? t('Microphone blocked (NotAllowedError). Allow it for Rex Desk, and in Windows Settings > Privacy > Microphone turn on "Let desktop apps access your microphone".') : t('Microphone blocked (NotAllowedError). Allow it for Rex Desk in your browser or system settings, then try again.');
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return t('No microphone found (NotFoundError). Plug one in or pick one in your sound settings, then try again.');
  if (name === 'NotReadableError' || name === 'AbortError') return t('The microphone is busy (NotReadableError). Close other apps using it, like Zoom or Teams, then try again.');
  // Anything else: the browser's own words, so the real reason shows.
  return detail ? t`Rex Desk could not use the microphone (${name}: ${detail}). Try again.` : t`Rex Desk could not use the microphone (${name}). Try again.`;
}
// The button that goes with micProblem's message, or null: on a Mac that blocked the microphone, it opens the Microphone
// page of Privacy & Security (the desktop app hands the link to macOS).
export function micAction(error, device = globalThis.navigator) {
  return blocked(String(error?.name || '')) && onMac(device) ? { label: t('Open microphone settings'), url: MAC_MIC_SETTINGS } : null;
}
