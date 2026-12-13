import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { micAction, micProblem, openMicrophone, startRecorder, transcribe, wavFrom } from '../../../../public/recorder.js';
import { LIVE_EVERY_MS, livePieces, finalPass, finalChunks, voicedSeconds, looksTruncated, pickFinal, joinWindows, withinBudget, WINDOWED_FINAL_BUDGET_MS, needsWarm } from '../../../../public/voice-live.js';
import { VoiceStream, streamSupported } from '../../../../public/voice-stream.js';
import { welcomeLine, STILL_THERE, GOODBYE } from '../../../../public/voice-phrases.js';
import { mountOrb } from '../../../../public/voice-orb.js';
import { speakLive, stopLive, toggleVoiceMode, voiceModeOn, speechIdle, speechPlaying, outputLevel, welcome, wireSpeak, setSpeechEngine, synth, chosenVoice, voicesFor, toggleReadAloud, readAloudOn } from '../../lib/speak';
import { t, language } from '../../lib/i18n';
import { api } from '../../lib/api';
import { onPartial } from '../../lib/query';
import { useFlag } from '../../lib/flags';
import { useUi } from '../../lib/ui-store';
import '../../styles/voice.css';

// The recorder objects carry many fields set by the shared voice scripts, so they stay loosely typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rec = any;

function makeStore<T extends object>(initial: T) {
  let value = initial; const subs = new Set<() => void>();
  const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
  const get = () => value;
  return { get, set: (patch: Partial<T>) => { value = { ...value, ...patch }; subs.forEach(fn => fn()); }, use: () => useSyncExternalStore(subscribe, get) };
}
const toast = (text: string, bad = false) => useUi.getState().say(text, bad);
const messageOf = (error: unknown) => String((error as Error)?.message || error || '');
const missingModel = (error: unknown) => /not installed|\binstall\b/i.test(messageOf(error));

/* ---------- state shared by the mic button, hold-Space and the dialogs ---------- */

// listening: the mic is open; busy: words are being worked out; hold: Space is held; hint: text for the message box while waiting.
const voiceState = makeStore({ listening: false, busy: false, hold: false, hint: '', bottom: 96 });
type Action = { label: string; url: string } | null;
type Dialog = { kind: 'confirm'; text: string; ok: string; resolve: (yes: boolean) => void } | { kind: 'notice'; text: string; action: Action } | { kind: 'settings' };
const dialogs = makeStore<{ current: Dialog | null }>({ current: null });
const askConfirm = (text: string, ok: string) => new Promise<boolean>(resolve => dialogs.set({ current: { kind: 'confirm', text, ok, resolve } }));
export const openVoiceSettings = () => dialogs.set({ current: { kind: 'settings' } });
const micFailed = (error: unknown) => {
  const text = micProblem(error), action = micAction(error) as Action;
  if (action) dialogs.set({ current: { kind: 'notice', text, action } }); else toast(text, true);
};
const micSupported = () => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

/** Words the box should show while someone is speaking (the box text for the message hint). Empty when not waiting. */
export const useVoiceHint = () => voiceState.use().hint;
/** True while the mic is open or words are being worked out. */
export const useVoiceBusy = () => { const state = voiceState.use(); return state.listening || state.busy; };

/* ---------- live words in the message box ---------- */

type Seg = { key: string; written: string; start: number; length: number; lead: number; from: string; said: string };
/** Writes dictated words into a text value. Only the dictated part ever changes; text typed before or after it stays. Pass the box value, its setter, the chat's key and the drafts of every chat: words still coming after a switch to another chat land in the draft of the chat they started in. Give onLive and onText to MicButton and useHoldToTalk, call edit() for each typed change with the caret, and reset() when a message is sent. */
export function useLiveText(value: string, setValue: (next: string) => void, key = '', drafts?: Map<string, string>) {
  const latest = useRef(value), echo = useRef<string | null>(null), seg = useRef<Seg | null>(null), put = useRef(setValue), here = useRef(key);
  put.current = setValue; here.current = key;
  useLayoutEffect(() => { if (value !== echo.current) latest.current = value; }, [value]);
  return useMemo(() => {
    const begin = () => { const current = latest.current, kept = current.replace(/\s+$/, ''); return (seg.current = { key: here.current, written: current, start: kept.length, length: current.length - kept.length, lead: current.length - kept.length, from: '', said: '' }); };
    const show = (text: string, final: boolean) => {
      const words = String(text || '').trim();
      const live = seg.current || begin();
      const open = live.key === here.current, current = open ? latest.current : String(drafts?.get(live.key) ?? live.written);
      // An edit before the dictated part moves it; after it, no change; inside it, the edit stays and newer words go after.
      if (current !== live.written) {
        const was = live.written; let same = 0, tail = 0;
        while (same < was.length && same < current.length && was[same] === current[same]) same++;
        while (tail < was.length - same && tail < current.length - same && was[was.length - 1 - tail] === current[current.length - 1 - tail]) tail++;
        const end = was.length - tail;
        if (end <= live.start) live.start += current.length - was.length;
        else if (same < live.start + live.length) { live.start = current.length - tail; live.length = 0; live.lead = 0; live.from = live.said; }
      }
      live.said = words;
      let common = 0; if (live.from) while (common < live.from.length && live.from[common] === words[common]) common++;
      const fresh = live.from ? words.slice(common).trim() : words;
      const pre = current.slice(0, live.start), post = current.slice(live.start + live.length);
      const lead = fresh && pre && !/\s$/.test(pre) ? ' ' : '', piece = fresh ? `${lead}${fresh}${post && !/^[\s,.;:!?)]/.test(post) ? ' ' : ''}` : '';
      const next = pre + piece + post; live.length = piece.length; live.lead = lead.length; live.written = next;
      if (!open) drafts?.set(live.key, next);
      else if (next !== current) { latest.current = echo.current = next; put.current(next); }
      if (final) seg.current = null;
    };
    // A typed change with its exact place (the selection before it and the caret after it), so typed words that match the dictated ones are told apart.
    const edit = (before: string, from: number, to: number, after: string, caret: number) => {
      const live = seg.current; if (!live || live.key !== here.current || live.written !== before) return;
      const at = Math.min(from, to, caret), added = caret - at, removed = added - (after.length - before.length), end = at + removed;
      if (!(at >= 0 && added >= 0 && removed >= 0 && end <= before.length && before.slice(0, at) === after.slice(0, at) && before.slice(end) === after.slice(caret))) return;
      const delta = after.length - before.length, stop = live.start + live.length;
      // lead: the space the dictation put before its words; an edit touching only that space is typed before the words.
      if (end <= live.start && (at < live.start || removed === 0)) live.start += delta; // before the words: they move along
      else if (at >= live.start && end <= live.start + live.lead) { live.length = stop + delta - caret; live.start = caret; live.lead = 0; }
      else if (at < stop) { live.start = end <= stop ? stop + delta : caret; live.length = 0; live.lead = 0; live.from = live.said; } // inside: kept as typed, newer words go after
      live.written = after; latest.current = after;
    };
    return { onStart: () => { begin(); }, onLive: (text: string) => show(text, false), onText: (text: string) => show(text, true), edit, reset: () => { seg.current = null; } };
  }, [drafts]);
}

/* ---------- dictation engine (the classic chat-composer.js logic) ---------- */

type Sink = { live: (words: string) => void; text: (words: string) => void; start?: () => void };
type Live = { ended: boolean; said: string };
let sink: Sink | null = null, listening: Rec = null, transcribing = false, currentLive: Live | null = null;
// Counts Sends: a mic still opening when Send ended the dictation stops as soon as it opens and never starts.
let micStarts = 0, voiceTurns = 0;
const setRec = (on: boolean) => voiceState.set({ listening: on });
const setBusy = (on: boolean) => { transcribing = on; voiceState.set({ busy: on }); };
const liveStart = (): Live => { sink?.start?.(); return (currentLive = { ended: false, said: '' }); }; // the box takes its chat now, so words that come after a switch go to the chat they started in
const liveWaiting = (on: boolean, text = '') => voiceState.set({ hint: on ? text || t('Listening…') : '' });
// The final words replace the live ones; an empty final puts the box back as it was.
function liveShow(live: Live | null, text: string, final = false) {
  if (!live || live.ended) return;
  const words = String(text || '').trim(); live.said = words;
  if (final) sink?.text(words); else sink?.live(words);
}
export const voiceLanguage = () => { try { return localStorage.getItem('jev-language') || language() || 'en'; } catch { return language() || 'en'; } };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Recognition: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;
// A browser whose recognition fails (no network, blocked) is not asked again; Rex Desk's own engines take over.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let browserSpeech = Recognition && !(window as any).__REX_SHELL ? 'try' : 'no';
const SPEECH_LANG: Record<string, string> = { en: 'en-US', km: 'km-KH', ko: 'ko-KR' };
const SPEECH_FATAL = ['network', 'not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'];

let warmed: { language: string; at: number } | null = null, voiceEngine = '';
export function loadVoiceEngine() { void api<{ engine?: string }>('/voice/engines').then(info => { voiceEngine = info?.engine || ''; }).catch(() => {}); }
/** Asks the server to load the voice model so the first recording does not wait for it. */
export function warmVoice() {
  loadVoiceEngine();
  const lang = voiceLanguage(), now = Date.now(); if (!needsWarm(warmed, now, lang)) return; warmed = { language: lang, at: now };
  try { localStorage.setItem('rex-voice-used', '1'); } catch { /* private window */ }
  void fetch(`/api/voice/prepare?language=${lang}`, { method: 'POST', headers: { 'x-rex-desk': '1' } }).catch(() => { warmed = null; });
}

// The recognition API wants the working mic's track, because the browser's own choice can be a muted virtual one.
function startOn(recognition: Rec, stream: MediaStream | null) {
  const track = stream?.getAudioTracks?.()[0];
  if (track) { try { recognition.start(track); return; } catch { /* an older browser: its own microphone */ } }
  recognition.start();
}
async function browserDictate({ untilRelease = false } = {}) {
  if (browserSpeech === 'no') return false;
  let recognition: Rec; try { recognition = new Recognition(); } catch { browserSpeech = 'no'; return false; }
  const start = micStarts;
  let stream: MediaStream | null = null; try { stream = await openMicrophone(); } catch { /* the browser asks for the microphone itself */ }
  const release = () => stream?.getTracks().forEach(track => track.stop());
  if (start !== micStarts) { release(); return true; } // Send came while the mic opened
  // Continuous: on its own recognition stops at the first breath.
  recognition.lang = SPEECH_LANG[voiceLanguage()] || 'en-US'; recognition.interimResults = true; recognition.continuous = true;
  let said = '', lastWords = 0; const live = liveStart();
  const watch = untilRelease ? 0 : window.setInterval(() => { if (said && performance.now() - lastWords > 2000) turn.stop(); }, 200);
  const turn: Rec = { browser: true, live, stop: () => { clearInterval(watch); try { recognition.stop(); } catch { /* already over */ } } };
  recognition.onresult = (event: Rec) => { said = [...event.results].map((result: Rec) => result[0].transcript).join(' ').replace(/\s+/g, ' ').trim(); lastWords = performance.now(); liveShow(live, said); };
  recognition.onerror = (event: Rec) => { turn.failed = event.error; if (SPEECH_FATAL.includes(event.error)) browserSpeech = 'no'; };
  recognition.onend = () => {
    clearInterval(watch); release(); if (listening === turn) listening = null;
    setRec(false); voiceState.set({ hold: false });
    if (live.ended) return;
    liveShow(live, said, true); if (said) return;
    toast(turn.failed && browserSpeech === 'no' ? t('The browser could not turn speech into words here. Press the mic again to use Rex Desk\'s own voice engine.') : t('Nothing was heard. Hold Space (or press the mic) and speak.'), true);
  };
  try { startOn(recognition, stream); } catch { release(); browserSpeech = 'no'; return false; }
  if (browserSpeech === 'try') browserSpeech = 'yes';
  listening = turn; setRec(true);
  return true;
}

// The on-computer engine has no live results: every LIVE_EVERY_MS only the part since the last finished piece is sent.
function liveLocal(recording: Rec) {
  const live = liveStart(); recording.live = live;
  liveWaiting(true);
  let busy = false, kept = '', from = 0;
  recording.liveKept = ''; recording.liveFrom = 0;
  const hear = async (start: number, stop: number) => {
    try {
      const heard = await transcribe(wavFrom(recording.chunks.slice(start, stop), recording.rate), voiceLanguage());
      recording.notReady = false;
      return heard ? String(heard.text || '').trim() : null;
    } catch (error: Rec) {
      // The model is still loading, or not installed: keep this piece for the next try and let the box say so.
      if (error.starting || /not installed|starting|\binstall\b/i.test(error.message || '')) recording.notReady = true;
      return null;
    }
  };
  const tick = async () => {
    if (busy || recording.stopped || !recording.heard) return;
    busy = true;
    try {
      const { cut, end } = livePieces(recording, from);
      if (cut) { const words = await hear(from, cut); if (recording.stopped || words === null) return; kept = [kept, words].filter(Boolean).join(' '); from = cut; recording.liveKept = kept; recording.liveFrom = from; }
      const words = cut ? '' : await hear(from, end);
      const text = [kept, words].filter(Boolean).join(' ');
      if (recording.stopped) return;
      if (text) { liveWaiting(false); liveShow(live, text); }
      else if (recording.notReady && !live.said) liveWaiting(true, t('Preparing the voice model…'));
    } finally { busy = false; }
  };
  recording.liveTimer = window.setInterval(() => void tick(), LIVE_EVERY_MS);
}

const STARTING_TRIES = 12, STARTING_WAIT_MS = 5000;
// alive: false once the turn is cancelled (Voice mode closed), so a retry for a still-starting engine stops there.
async function hearWords(wav: Blob, { alive = (): boolean => true } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return await transcribe(wav, voiceLanguage()); }
    catch (error: Rec) {
      if (!error.starting || attempt >= STARTING_TRIES || !alive()) throw error;
      if (!attempt) toast(t('Loading the voice model. The first time after a restart takes a minute or two.'));
      await new Promise(resolve => setTimeout(resolve, STARTING_WAIT_MS));
      if (!alive()) throw Object.assign(new Error('cancelled'), { cancelled: true });
    }
  }
}
type Engines = { engine?: string; available?: Record<string, boolean>; local?: { supported?: boolean; installing?: boolean; error?: string; downloadMB?: number; progress?: { index: number; total: number; receivedMB: number; sizeMB?: number }; starting?: { seconds: number }[] } };
// The desktop webview has no browser speech: offer a connected online voice while the local model is missing or loading. Nothing is sent online until this tap.
async function onlineVoice() {
  let info: Engines; try { info = await api<Engines>('/voice/engines'); } catch { return ''; }
  if (info?.engine && info.engine !== 'local') return ''; // already on an online engine
  return info?.available?.gemini ? 'gemini' : info?.available?.elevenlabs ? 'elevenlabs' : '';
}
async function offerOnlineVoice(error: Rec, recording: Rec, live: Live) {
  if (!error.starting && !/not installed|still starting|is starting|\binstall\b/i.test(error.message || '')) return false;
  const engine = await onlineVoice(); if (!engine) return false;
  const name = engine === 'gemini' ? t('your online voice (Gemini)') : t('ElevenLabs');
  const yes = await askConfirm(t`The voice model on this computer is not ready yet.

Use ${name} instead? It turns speech into words online in a moment, and your voice stays fast from now on. This recording is sent to that service.`, t('Use online voice'));
  if (!yes) return false;
  liveWaiting(true);
  try {
    await api('/voice/engine', { method: 'POST', data: { engine } }); voiceEngine = engine;
    const heard = await transcribe(recording.wav(), voiceLanguage());
    liveShow(live, heard.text, true);
    toast(t('Voice now uses your online engine, so the words come back fast. Change it in the mic menu → Voice.'));
  } catch (failed) { toast(t`Voice input: ${messageOf(failed)}`, true); }
  finally { liveWaiting(false); }
  return true;
}
// The local voice needs a one-time download (about 1.9 GB), so the mic offers setup in place with progress, not a silent wait.
let voiceWatch = 0;
function watchInstallVoice() {
  if (voiceWatch) return;
  voiceWatch = window.setInterval(async () => {
    let info: Engines; try { info = await api<Engines>('/voice/engines'); } catch { return; }
    if (info?.available?.local) { clearInterval(voiceWatch); voiceWatch = 0; toast(t('Voice on this computer is ready. Press the mic and speak.')); }
    else if (info?.local && !info.local.installing && info.local.error) { clearInterval(voiceWatch); voiceWatch = 0; toast(t`Voice setup did not finish: ${info.local.error}`, true); }
  }, 3000);
}
async function offerInstallVoice() {
  let info: Engines; try { info = await api<Engines>('/voice/engines'); } catch { return false; }
  if (info?.available?.local || info?.local?.supported === false) return false; // already set up, or not a platform it runs on
  if (!info?.local?.installing) {
    const yes = await askConfirm(t`Set up voice on this computer?

It is free and works offline, Khmer included, with nothing sent online. One download of about ${info?.local?.downloadMB || 1900} MB, once. You can keep working while it downloads.

Or use an online voice instead: add an OpenRouter key in Settings → AI.`, t('Set up voice'));
    if (!yes) return false;
    try { await api('/voice/install', { method: 'POST' }); } catch (error) { toast(t`Could not start the voice setup: ${messageOf(error)}`, true); return true; }
  }
  toast(t('Setting up voice on this computer (free). Keep working; I will tell you when it is ready.'));
  watchInstallVoice();
  return true;
}
// Truncated so the box is cleared and nothing partial is sent when the machine is too loaded.
const tooBusy = () => Object.assign(new Error(t('This computer is too busy right now to turn all of your speech into words. Press the mic and try again in a moment.')), { truncated: true });
// Capped at the time left before `deadline`, shared by the whole final pass; a stalled request surfaces tooBusy.
async function hearWavWithin(wav: Blob, deadline: number) {
  const left = deadline - Date.now();
  if (left <= 0) throw tooBusy(); // the shared budget is already spent
  try { return String((await withinBudget(hearWords(wav), left, tooBusy)).text || '').trim(); }
  catch (error: Rec) { if (error.truncated || error.starting || missingModel(error)) throw error; throw tooBusy(); }
}
// One request per window stays short enough under a loaded machine; any failed or empty window fails the whole final.
async function hearInWindows(recording: Rec, deadline: number): Promise<string> {
  const windows = finalChunks(recording);
  if (windows.length <= 1) return hearWavWithin(recording.wav(), deadline);
  const voicedOf = (from: number, to: number) => voicedSeconds({ rate: recording.rate, levels: recording.levels.slice(from, to), chunks: [] });
  const hearOne = (from: number, to: number) => hearWavWithin(wavFrom(recording.chunks.slice(from, to), recording.rate), deadline);
  try { return await joinWindows(windows, voicedOf, hearOne); }
  catch (error: Rec) { throw error.busy ? tooBusy() : error; }
}
const joinChunks = (chunks: Float32Array[]) => { const all = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0)); let offset = 0; for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; } return all; };

// Live dictation straight to ElevenLabs; returns false when streaming is off or the token or socket fails, so callers fall back.
async function streamDictate(stream: MediaStream, { untilRelease = false } = {}) {
  if (voiceEngine !== 'elevenlabs' || !streamSupported()) return false;
  let token: string | undefined, model: string | undefined;
  try { const info = await api<{ token?: string; model?: string }>('/voice/stream-token', { method: 'POST' }); token = info?.token; model = info?.model; } catch { return false; }
  if (!token) return false;
  const live = liveStart();
  const stub = new VoiceStream({ token, model, language: voiceLanguage(), onText: (text: string) => { liveWaiting(false); liveShow(live, text); }, onError: () => {} } as Rec);
  try { await stub.opened; } catch { stub.cancel(); return false; }
  // While Space is held, a pause does not end it (only letting go does); a mic-button dictation ends on a pause.
  const recording: Rec = startRecorder(stream, { onQuiet: () => { if (!untilRelease || performance.now() - recording.started > 60000) void finishMic(); } });
  recording.live = live; recording.streaming = stub; recording.sentChunks = 0;
  recording.streamTimer = window.setInterval(() => {
    if (recording.stopped) return;
    const rest = recording.chunks.slice(recording.sentChunks); if (!rest.length) return;
    recording.sentChunks = recording.chunks.length; stub.send(joinChunks(rest), recording.rate);
  }, 250);
  listening = recording; setRec(true); liveWaiting(true);
  return true;
}
async function finishStreaming() {
  const recording = listening; if (!recording?.streaming) return;
  listening = null; const stub = recording.streaming, live = recording.live;
  clearInterval(recording.streamTimer); recording.stop(); setRec(false); setBusy(true);
  try {
    const rest = recording.chunks.slice(recording.sentChunks);
    if (rest.length) stub.send(joinChunks(rest), recording.rate);
    const text = await stub.finish();
    liveShow(live, text, true);
    if (!text.trim()) toast(t('Nothing was heard. Hold Space (or press the mic) and speak.'), true);
  } catch {
    // The stream dropped: fall back to one batch pass of the whole recording through the chosen online engine.
    try { const heard = await transcribe(recording.wav(), voiceLanguage()); liveShow(live, heard.text, true); }
    catch (failed) { liveShow(live, live?.said || ''); toast(t`Voice input: ${messageOf(failed)}`, true); }
  } finally { liveWaiting(false); setBusy(false); }
}
// Returns true when it took over (streaming, or the mic press was cancelled meanwhile), false to fall back.
async function tryStream({ untilRelease = false } = {}) {
  if (voiceEngine !== 'elevenlabs' || !streamSupported()) return false;
  const start = micStarts; let stream: MediaStream;
  try { stream = await openMicrophone(); } catch { return false; }
  if (start !== micStarts) { stream.getTracks().forEach(track => track.stop()); return true; }
  const started = await streamDictate(stream, { untilRelease });
  if (!started) stream.getTracks().forEach(track => track.stop());
  return started;
}
async function finishMic() {
  const recording = listening; if (!recording) return;
  if (recording.browser) { recording.stop(); return; }
  if (recording.streaming) return finishStreaming();
  listening = null; recording.stop(); clearInterval(recording.liveTimer); setRec(false);
  const live: Live = recording.live || liveStart();
  if (!recording.heard) { liveWaiting(false); liveShow(live, '', true); toast(t('Nothing was heard. Hold Space (or press the mic) and speak.'), true); return; }
  setBusy(true);
  const slow = window.setTimeout(() => toast(t('Loading the voice model. The first time after a restart takes a minute or two.')), 4000);
  try {
    // finalPass (voice-live.js) hears only the uncommitted tail when pieces were committed, so a long dictation finishes in seconds.
    const pass = finalPass(recording);
    // One deadline for the whole final pass, retry included, so it never passes WINDOWED_FINAL_BUDGET_MS.
    const deadline = Date.now() + WINDOWED_FINAL_BUDGET_MS;
    let finalText: string | undefined;
    if (pass.path === 'tail') {
      let tailText = '';
      try { tailText = await hearWavWithin(wavFrom(pass.tail, recording.rate), deadline); }
      catch (error: Rec) {
        // Any failure other than model-not-ready must not finalize only the committed words: hear the whole recording.
        if (error.starting || missingModel(error)) throw error;
        finalText = await hearInWindows(recording, deadline);
      }
      if (finalText === undefined) finalText = [pass.kept, tailText].filter(Boolean).join(' ');
    } else {
      // On a loaded machine one long request can time out and leave only the opening words; hearInWindows sends short ones.
      finalText = await hearInWindows(recording, deadline);
    }
    // Guard against a cold engine's cut-off answer, measured against voiced seconds, so a short phrase in long silence is not suspected.
    const voiced = voicedSeconds(recording);
    if (looksTruncated(finalText, voiced)) {
      let retry = '';
      try { retry = await hearInWindows(recording, deadline); } // the SAME deadline: the retry only gets the time left
      catch (error: Rec) { if (error.starting || missingModel(error)) throw error; }
      finalText = pickFinal(finalText, retry, voiced);
      if (looksTruncated(finalText, voiced)) throw Object.assign(new Error(t('The voice model returned only part of what was said. Press the mic and try again in a moment.')), { truncated: true });
    }
    liveShow(live, finalText ?? '', true);
  } catch (error: Rec) {
    // A failed final pass must not leave partial dictation in the box to be sent: clear it and show the error.
    liveShow(live, '', true);
    clearTimeout(slow);
    if (missingModel(error) && await offerInstallVoice()) return;
    if (await offerOnlineVoice(error, recording, live)) return;
    toast(/not installed|install/i.test(messageOf(error)) ? t('Set up voice on this computer from the mic menu → Voice, or connect an online voice there.') : t`Voice input: ${messageOf(error)}`, true);
  } finally { clearTimeout(slow); liveWaiting(false); setBusy(false); }
}
async function toggleMic(next: Sink) {
  if (transcribing) return;
  sink = next;
  if (listening) return finishMic();
  if (await tryStream()) return;
  if (await browserDictate()) return;
  warmVoice();
  let stream: MediaStream; const start = micStarts;
  try { stream = await openMicrophone(); } catch (error) { if (start === micStarts) micFailed(error); return; }
  if (start !== micStarts) { stream.getTracks().forEach(track => track.stop()); return; }
  listening = startRecorder(stream, { onQuiet: () => void finishMic() });
  liveLocal(listening); setRec(true);
}
/** Send stops the mic and drops words still on their way, so they never write the sent message back into the cleared box. Call it when a message is sent. */
export function endDictation() {
  micStarts++;
  const turn = listening, live: Live | null = turn?.live || currentLive;
  if (live) live.ended = true; currentLive = null;
  if (turn && !turn.voiceTurn) { listening = null; clearInterval(turn.liveTimer); clearInterval(turn.streamTimer); turn.streaming?.cancel(); turn.stop(); setRec(false); hold.active = false; voiceState.set({ hold: false }); }
  liveWaiting(false);
}

/* ---------- hold Space to talk ---------- */

// A quick tap does nothing; hold past the hold time to talk.
const HOLD_MS = 320;
const hold = { timer: 0, active: false, pending: false, releasedEarly: false };
let holdAnchor: RefObject<HTMLElement | null> | undefined;
const placeBadge = () => { const box = holdAnchor?.current?.getBoundingClientRect(); if (box) voiceState.set({ bottom: Math.max(16, Math.round(innerHeight - box.top + 12)) }); };
const holdOn = () => { placeBadge(); voiceState.set({ hold: true }); if (hold.releasedEarly) { hold.releasedEarly = false; hold.active = false; voiceState.set({ hold: false }); void finishMic(); } };
async function startHold() {
  if (listening || transcribing) return;
  hold.active = true; hold.pending = true; const start = micStarts;
  const cancelled = () => { hold.pending = false; if (start !== micStarts) { hold.active = hold.releasedEarly = false; return true; } return false; };
  if (await tryStream({ untilRelease: true })) { if (!cancelled()) holdOn(); return; }
  if (await browserDictate({ untilRelease: true })) { if (!cancelled()) holdOn(); return; }
  warmVoice();
  let stream: MediaStream;
  try { stream = await openMicrophone(); } catch (error) { hold.active = hold.pending = hold.releasedEarly = false; if (start === micStarts) micFailed(error); return; }
  if (start !== micStarts) { hold.active = hold.pending = hold.releasedEarly = false; stream.getTracks().forEach(track => track.stop()); return; }
  const recording: Rec = startRecorder(stream, { onQuiet: () => { if (performance.now() - recording.started > 60000) void finishMic(); } });
  listening = recording; hold.pending = false;
  liveLocal(recording); setRec(true); holdOn();
}
const holdable = (target: EventTarget | null, box?: HTMLElement | null) => target === box || !(target as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable="true"],[role="dialog"]');

/** Hold Space for about a third of a second to talk; let go to stop. Use it only while the message box is empty. */
export function useHoldToTalk({ enabled, box, anchor, onLive, onText, onStart }: {
  /** Turn it on only when the message box is empty and no menu is open. */ enabled: boolean;
  /** The message box: Space held inside it also starts talking. */ box?: RefObject<HTMLTextAreaElement | null>;
  /** Element the "let go of Space" pill floats above (the composer). */ anchor?: RefObject<HTMLElement | null>;
  /** Words so far, replaced each time. */ onLive?: (words: string) => void;
  /** The final words (empty when nothing was said). */ onText: (words: string) => void;
  /** The mic opened (the dictation starts in the open chat). */ onStart?: () => void;
}) {
  const props = useRef({ box, anchor, onLive, onText, onStart }); props.current = { box, anchor, onLive, onText, onStart };
  const holding = voiceState.use().hold;
  useEffect(() => {
    if (!enabled || !micSupported()) return;
    const mine: Sink = { live: words => props.current.onLive?.(words), text: words => props.current.onText(words), start: () => props.current.onStart?.() };
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space') { if (hold.timer) { clearTimeout(hold.timer); hold.timer = 0; } return; }
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || !holdable(event.target, props.current.box?.current)) return;
      event.preventDefault();
      if (event.repeat || hold.timer || hold.active || transcribing) return;
      hold.timer = window.setTimeout(() => { hold.timer = 0; sink = mine; holdAnchor = props.current.anchor; void startHold(); }, HOLD_MS);
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      if (hold.timer) { clearTimeout(hold.timer); hold.timer = 0; return; }
      if (!hold.active) return;
      event.preventDefault();
      if (hold.pending) { hold.releasedEarly = true; return; }
      hold.active = false; voiceState.set({ hold: false }); void finishMic();
    };
    const blur = () => { if (hold.timer) { clearTimeout(hold.timer); hold.timer = 0; } if (hold.active && !hold.pending) { hold.active = false; voiceState.set({ hold: false }); void finishMic(); } };
    document.addEventListener('keydown', down, true); document.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { document.removeEventListener('keydown', down, true); document.removeEventListener('keyup', up); window.removeEventListener('blur', blur); if (hold.timer) { clearTimeout(hold.timer); hold.timer = 0; } };
  }, [enabled]);
  return { holding };
}

/* ---------- voice mode turns (talk, the agent answers aloud) ---------- */

let micLevel = 0, heardAt = 0;
const hearLevel = (level: number) => { micLevel = level; if (level > 0.12) heardAt = Date.now(); };
/** What the mic is doing now: open, working out words, its loudness 0 to 1, and when the voice was last loud enough to be talking. */
export const voiceListening = () => ({ listening: Boolean(listening), transcribing, level: micLevel, heardAt });
export const voiceBusy = () => Boolean(listening || transcribing);
function listenLevel(stream: MediaStream) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const context = new (window.AudioContext || (window as any).webkitAudioContext)(), analyser = context.createAnalyser(); analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const data = new Float32Array(analyser.fftSize); let timer = 0;
  const tick = () => { analyser.getFloatTimeDomainData(data); let sum = 0; for (const value of data) sum += value * value; hearLevel(Math.min(1, Math.sqrt(sum / data.length) * 6)); timer = requestAnimationFrame(tick); };
  tick();
  return () => { cancelAnimationFrame(timer); micLevel = 0; stream.getTracks().forEach(track => track.stop()); void context.close(); };
}
type TurnState = 'idle' | 'listening' | 'thinking';
type Turn = { onState: (state: TurnState) => void; send: (text: string) => Promise<void>; alive: () => boolean };
async function browserTurn({ onState, send, alive }: Turn) {
  let stream: MediaStream; try { stream = await openMicrophone(); } catch (error) { return { blocked: error }; }
  if (!alive()) { stream.getTracks().forEach(track => track.stop()); return 'cancelled'; } // left Voice mode while the mic opened
  const stopLevel = listenLevel(stream), recognition = new Recognition();
  // Continuous: recognition alone cuts the person off at the first breath; end on PAUSE_MS of quiet instead.
  recognition.lang = SPEECH_LANG[voiceLanguage()] || 'en-US'; recognition.interimResults = true; recognition.continuous = true; recognition.maxAlternatives = 1;
  let said = '', lastWords = 0, ended = false;
  const PAUSE_MS = 1800, LONGEST_MS = 90000, started = performance.now();
  recognition.onresult = (event: Rec) => { said = [...event.results].map((result: Rec) => result[0].transcript).join(' ').replace(/\s+/g, ' ').trim(); lastWords = performance.now(); };
  recognition.onerror = (event: Rec) => { const failed = event.error || 'error'; if (SPEECH_FATAL.includes(failed)) browserSpeech = 'no'; };
  const finish = () => { if (ended) return; ended = true; clearInterval(watch); try { recognition.stop(); } catch { /* already over */ } };
  const watch = window.setInterval(() => {
    const now = performance.now();
    if (said && now - lastWords > PAUSE_MS && micLevel < 0.08) finish();
    else if (now - started > LONGEST_MS) finish();
  }, 150);
  const turn: Rec = { voiceTurn: true, stop: () => { ended = true; clearInterval(watch); try { recognition.abort(); } catch { /* already over */ } } };
  recognition.onend = async () => {
    clearInterval(watch); stopLevel(); if (listening !== turn) return;
    listening = null; setRec(false);
    if (!said || !alive()) { onState('idle'); return; }
    setBusy(true); onState('thinking');
    try { await send(said); } finally { setBusy(false); onState('idle'); }
  };
  try { startOn(recognition, stream); } catch { stopLevel(); browserSpeech = 'no'; return 'failed'; }
  listening = turn; setRec(true); onState('listening');
  if (browserSpeech === 'try') browserSpeech = 'yes';
  return 'started';
}
/** One spoken turn of voice mode: listens until a pause, then calls send(words). Returns false when the mic could not start. */
export async function voiceTurn({ onState, send, alive: stillOpen = () => true }: { onState?: (state: TurnState) => void; send: (text: string) => Promise<void>; alive?: () => boolean }) {
  if (listening || transcribing) return false;
  const turnOf = voiceTurns, alive = () => voiceTurns === turnOf && stillOpen(), ping = onState || (() => {});
  const turn: Turn = { onState: ping, send, alive };
  if (browserSpeech !== 'no') {
    const started = await browserTurn(turn);
    if (started === 'started' || started === 'cancelled') return true;
    if (typeof started === 'object' && started.blocked) { if (!alive()) return true; micFailed(started.blocked); return false; } // a failure after a close is a cancel
  }
  warmVoice();
  let stream: MediaStream;
  try { stream = await openMicrophone(); } catch (error) { if (!alive()) return true; micFailed(error); return false; }
  if (!alive()) { stream.getTracks().forEach(track => track.stop()); return true; }
  ping('listening');
  const recording: Rec = startRecorder(stream, { onQuiet: () => void finish(), onLevel: (level: number) => hearLevel(Math.min(1, level * 6)), longest: 90000, pause: 1800 } as Rec);
  listening = recording; recording.voiceTurn = true; setRec(true);
  async function finish() {
    if (listening !== recording) return;
    listening = null; micLevel = 0; recording.stop(); setRec(false);
    if (!recording.heard) { ping('idle'); return; }
    setBusy(true); ping('thinking');
    try { const heard = await hearWords(recording.wav(), { alive }); if (alive()) await send(String(heard.text || '').trim()); }
    catch (error: Rec) {
      if (error.cancelled || !alive()) return;
      const missing = /no voice engine|not installed|install/i.test(messageOf(error));
      if (missing && await offerInstallVoice()) return;
      toast(missing ? t('Voice mode needs a way to turn speech into words here. Install voice on this computer in Settings → Voice and control, or add an OpenRouter key in Settings → AI.') : t`Voice mode: ${messageOf(error)}`, true);
    }
    finally { setBusy(false); ping('idle'); }
  }
  return true;
}
/** Stops the open voice-mode turn (leaving voice mode, or a pause to speak). */
export function cancelVoiceTurn() { voiceTurns++; const turn = listening; if (!turn) return; listening = null; micLevel = 0; turn.stop(); setRec(false); }

/* ---------- the mic button ---------- */

const MicIcon = ({ size = 20 }: { size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>;

/** The mic button of the composer: click to dictate, right-click or long menu entry for voice settings. Shows nothing where there is no microphone. */
export function MicButton({ onText, onLive, onStart, disabled = false }: {
  /** Final words of a dictation (empty text when nothing was heard); put them in the message box. */ onText: (words: string) => void;
  /** Words so far, replacing the previous live words (optional; without it only onText fires). */ onLive?: (words: string) => void;
  /** Greys the button out (a message is being sent). */ disabled?: boolean;
  /** The mic opened (the dictation starts in the open chat). */ onStart?: () => void;
}) {
  const state = voiceState.use(), props = useRef({ onText, onLive, onStart }); props.current = { onText, onLive, onStart };
  const mine = useRef<Sink>({ live: words => props.current.onLive?.(words), text: words => props.current.onText(words), start: () => props.current.onStart?.() });
  // Warm the voice engine before the first word so the first recording does not wait for the model to load.
  useEffect(() => { try { if (localStorage.getItem('rex-voice-used')) { const timer = setTimeout(() => warmVoice(), 5000); return () => clearTimeout(timer); } } catch { /* private window */ } }, []);
  useEffect(() => () => { if (voiceBusy()) endDictation(); }, []);
  const host = useDialogHost();
  if (!micSupported()) return null;
  return (
    <>
      <button type="button" className={`icon-btn${state.listening ? ' rec' : ''}${state.busy ? ' busy' : ''}${state.hold ? ' ptt' : ''}`} data-action="mic" aria-pressed={state.listening} disabled={disabled}
        aria-label={t`Dictate`} title={t`Dictate: click, or hold Space (Khmer, English or Korean, on this computer)`}
        onPointerEnter={() => warmVoice()} onFocus={() => warmVoice()} onClick={() => void toggleMic(mine.current)}
        onContextMenu={event => { event.preventDefault(); openVoiceSettings(); }}>
        <MicIcon />
      </button>
      <HoldBadge />
      {host}
    </>
  );
}
/** The pill that says Space is held. MicButton already shows it; mount it once yourself only when you use useHoldToTalk without a MicButton. */
export function HoldBadge() {
  const { hold, bottom } = voiceState.use();
  if (!hold) return null;
  return createPortal(<div className="vx-ptt" style={{ bottom }} role="status">{t`Listening… let go of Space to stop`}</div>, document.body);
}

/* ---------- dialogs: confirm, notice, voice settings ---------- */

let hostOwner: symbol | null = null;
// Only one mounted component draws the dialogs, so a second MicButton or voice mode never doubles them.
function useDialogHost() {
  const [id] = useState(() => Symbol('voice-dialogs')), [mine, setMine] = useState(false);
  useEffect(() => { if (!hostOwner) { hostOwner = id; setMine(true); } return () => { if (hostOwner === id) hostOwner = null; }; }, [id]);
  const { current } = dialogs.use();
  return mine && current ? createPortal(<VoiceDialog dialog={current} />, document.body) : null;
}
const close = () => dialogs.set({ current: null });
function Shell({ title, onClose, children, wide = false }: { title?: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { card.current?.querySelector<HTMLElement>('button, input')?.focus(); const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); }; document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key); }, [onClose]);
  return (
    <div className="vx-back" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`vx-dialog${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={card}>
        {title ? <h2>{title}</h2> : null}
        {children}
      </div>
    </div>
  );
}
function VoiceDialog({ dialog }: { dialog: Dialog }) {
  if (dialog.kind === 'settings') return <VoiceSettings onClose={close} />;
  if (dialog.kind === 'notice') {
    const { text, action } = dialog;
    return (
      <Shell onClose={close}>
        <p className="vx-text">{text}</p>
        <div className="vx-row">{action ? <button type="button" className="vx-btn primary" onClick={() => { window.open(action.url); close(); }}>{action.label}</button> : null}<button type="button" className="vx-btn" onClick={close}>{t`Done`}</button></div>
      </Shell>
    );
  }
  const answer = (yes: boolean) => { dialog.resolve(yes); close(); };
  return (
    <Shell onClose={() => answer(false)}>
      <p className="vx-text">{dialog.text}</p>
      <div className="vx-row"><button type="button" className="vx-btn" onClick={() => answer(false)}>{t`Cancel`}</button><button type="button" className="vx-btn primary" onClick={() => answer(true)}>{dialog.ok}</button></div>
    </Shell>
  );
}

// In the language the person speaks, not the screen language (Korean has no screen language yet).
const VOICE_GUIDE: Record<string, string[]> = {
  en: ['Press the microphone and allow it when asked. On Windows, also open Settings > Privacy > Microphone and turn on "Let desktop apps access your microphone".', 'Pick the language you speak above.', 'Speak, then pause. Your words appear in the message box: check them, then send.', 'Voice stays on this computer: install "On this computer" below. To use an online voice instead, choose it below; your recordings are then sent to that service.'],
  km: ['ចុចមីក្រូហ្វូន ហើយអនុញ្ញាតវានៅពេលវាសួរ។ នៅលើ Windows សូមបើក Settings > Privacy > Microphone ហើយបើក "Let desktop apps access your microphone"។', 'ជ្រើសភាសាដែលអ្នកនិយាយនៅខាងលើ។', 'និយាយ រួចឈប់បន្តិច។ ពាក្យរបស់អ្នកនឹងបង្ហាញក្នុងប្រអប់សារ៖ ពិនិត្យវា រួចផ្ញើ។', 'សំឡេងនៅលើកុំព្យូទ័រនេះ៖ ដំឡើង "On this computer" នៅខាងក្រោម។ ចង់ប្រើសំឡេងតាមអ៊ីនធឺណិតជំនួសវិញ? ជ្រើសវានៅខាងក្រោម នោះការថតសំឡេងរបស់អ្នកនឹងត្រូវផ្ញើទៅសេវានោះ។'],
  ko: ['마이크를 누르고 권한을 물으면 허용하세요. Windows에서는 설정 > 개인 정보 > 마이크에서 "데스크톱 앱이 마이크에 액세스하도록 허용"도 켜세요.', '위에서 말할 언어를 고르세요.', '말한 뒤 잠시 멈추세요. 말한 내용이 메시지 상자에 나타납니다. 확인한 뒤 보내세요.', '음성은 이 컴퓨터에서 처리됩니다. 아래에서 "On this computer"를 설치하세요. 온라인 음성을 쓰려면 아래에서 직접 고르세요. 그러면 녹음이 해당 서비스로 전송됩니다.']
};
type Result = { engine: string; ms: number; model?: string; error?: string; text?: string };
function VoiceSettings({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<Engines | null>(null), [lang, setLang] = useState(voiceLanguage), [key, setKey] = useState('');
  const [results, setResults] = useState<Result[] | null>(null), [recording, setRecording] = useState<Rec>(null), [comparing, setComparing] = useState(false);
  const engines: Record<string, [string, string]> = { local: [t('On this computer'), t('Private and free. Weak on Khmer.')], gemini: [t('Gemini (online)'), t('Uses your OpenRouter key. Good with Khmer.')], elevenlabs: [t('ElevenLabs Scribe (online)'), t('Its own key. Strong across languages.')] };
  const languages: [string, string][] = [['km', t('Khmer')], ['en', t('English')], ['ko', t('Korean')]];
  const reload = async () => { try { const next = await api<Engines>('/voice/engines'); setInfo(next); voiceEngine = next.engine || ''; return next; } catch (error) { toast(messageOf(error), true); return null; } };
  useEffect(() => { void reload().then(next => { if (!next) onClose(); }); }, []);
  // While the model downloads the page asks again every two seconds.
  const installing = Boolean(info?.local?.installing);
  useEffect(() => {
    if (!installing) return;
    const timer = setInterval(async () => { const next = await reload(); if (next && !next.local?.installing && next.available?.local) toast(t('Voice on this computer is installed.')); }, 2000);
    return () => clearInterval(timer);
  }, [installing]);
  useEffect(() => () => { recording?.stop(); }, [recording]);
  if (!info) return null;
  const available = info.available || {}, local = info.local || {};
  const pick = async (engine: string) => { try { const done = await api<{ engine: string }>('/voice/engine', { method: 'POST', data: { engine } }); setInfo({ ...info, engine: done.engine }); voiceEngine = done.engine; toast(t`Voice now uses ${engines[engine][0]}.`); } catch (error) { toast(messageOf(error), true); } };
  const localHint = () => {
    if (local.supported === false) return t('Not available on this computer.');
    if (local.installing) { const p = local.progress; return !p ? t`Downloading… You can keep working.` : p.sizeMB ? t`Downloading ${p.index} of ${p.total}: ${Math.round(p.receivedMB)} of ${Math.round(p.sizeMB)} MB… You can keep working.` : t`Downloading ${p.index} of ${p.total}… You can keep working.`; }
    if (local.starting?.length) return t`Starting the voice engine (${local.starting[0].seconds}s). Voice messages use another engine until it is ready.`;
    return (
      <>
        {local.error ? t`Install failed: ${local.error}. ` : t('Not installed yet. ')}
        <button type="button" className="vx-btn small" onClick={async () => { try { const next = await api<Engines['local']>('/voice/install', { method: 'POST', data: {} }); setInfo({ ...info, local: next }); } catch (error) { toast(messageOf(error), true); } }}>{t`Install (${local.downloadMB || 1900} MB download)`}</button>
      </>
    );
  };
  const hintOf = (name: string) => available[name] && !(name === 'local' && local.starting?.length) ? engines[name][1] : name === 'local' ? localHint() : name === 'gemini' ? t('Needs your OpenRouter key: Settings → AI.') : t('Paste a key below to use it.');
  const saveKey = async (drop: boolean) => {
    const value = drop ? '' : key.trim();
    if (!value && !drop) { toast(t('Paste the key first.'), true); return; }
    try { await api('/voice/key', { method: 'POST', data: { key: value } }); setKey(''); await reload(); toast(value ? t('ElevenLabs key saved.') : t('ElevenLabs key removed.')); } catch (error) { toast(messageOf(error), true); }
  };
  const record = async () => {
    if (recording) {
      const done = recording; setRecording(null); done.stop(); setComparing(true);
      if (!done.heard) { setComparing(false); toast(t('Nothing was heard. Try again a little closer to the microphone.'), true); return; }
      try {
        const response = await fetch(`/api/voice/compare?language=${voiceLanguage()}`, { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'x-rex-desk': '1' }, body: done.wav() });
        const body = await response.json(); if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
        setResults(body.results);
      } catch (error) { toast(messageOf(error), true); }
      setComparing(false); return;
    }
    try { setRecording(startRecorder(await openMicrophone(), { onQuiet: () => {} })); setResults(null); } catch (error) { micFailed(error); }
  };
  return (
    <Shell title={t`Voice`} onClose={() => { recording?.stop(); onClose(); }} wide>
      <div className="vx-lang" role="radiogroup" aria-label={t`I speak`}>
        <span>{t`I speak`}</span>
        {languages.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={lang === value} className={lang === value ? 'on' : ''} onClick={() => { try { localStorage.setItem('jev-language', value); } catch { /* private window */ } setLang(value); setResults(null); }}>{label}</button>)}
      </div>
      <details className="vx-guide"><summary>{t`How to set up voice`}</summary><ol>{(VOICE_GUIDE[lang] || VOICE_GUIDE.en).map(step => <li key={step}>{step}</li>)}</ol></details>
      <fieldset className="vx-engines"><legend>{t`Turn speech into text with`}</legend>
        {Object.entries(engines).map(([name, [label]]) => (
          <label key={name} className={available[name] ? '' : 'off'}>
            <input type="radio" name="engine" value={name} checked={info.engine === name} disabled={!available[name]} onChange={() => void pick(name)} />
            <span><b>{label}</b><small>{hintOf(name)}</small></span>
          </label>
        ))}
      </fieldset>
      {browserSpeech !== 'no' ? <p className="vx-muted">{t`In a phone or web browser, dictation first uses the browser's own speech recognition, which sends your voice to the browser maker (for example Google in Chrome). The engine you pick above is used in the Rex Desk app, or when the browser has none.`}</p> : null}
      <label className="vx-key">{t`ElevenLabs API key`}
        <span>
          <input type="password" value={key} onChange={event => setKey(event.target.value)} autoComplete="off" spellCheck={false} placeholder={available.elevenlabs ? t('Saved. Paste a new key to replace it.') : t('From elevenlabs.io → Profile → API keys')} />
          <button type="button" className="vx-btn small" onClick={() => void saveKey(false)}>{t`Save key`}</button>
          {available.elevenlabs ? <button type="button" className="vx-btn small danger" onClick={() => void saveKey(true)}>{t`Remove`}</button> : null}
        </span>
      </label>
      <section className="vx-compare"><h3>{t`Which one understands you?`}</h3>
        <p className="vx-muted">{t`Press Record, say one sentence, then Stop. It goes through every engine that is ready, so you can pick the best. Online engines receive this recording.`}</p>
        <button type="button" className={`vx-btn ${recording ? 'danger' : 'primary'}`} disabled={comparing} onClick={() => void record()}>{recording ? t('Stop') : comparing ? t('Comparing…') : t('Record a sentence')}</button>
        {results ? (
          <ol className="vx-results">
            {results.map(item => (
              <li key={item.engine}>
                <div><b>{engines[item.engine]?.[0] || item.engine}</b><small>{(item.ms / 1000).toFixed(1)} s{item.model ? ` · ${item.model}` : ''}</small></div>
                <p className={item.error ? 'bad' : ''}>{item.error || item.text || t('(nothing heard)')}</p>
                {item.error ? null : <button type="button" className="vx-btn small" onClick={() => void pick(item.engine)}>{t`Use this one`}</button>}
              </li>
            ))}
          </ol>
        ) : null}
      </section>
      <div className="vx-row"><button type="button" className="vx-btn" onClick={() => { recording?.stop(); onClose(); }}>{t`Done`}</button></div>
    </Shell>
  );
}

/* ---------- read aloud: the speak button on a reply ---------- */

const SILENCE = 'UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
let player: HTMLAudioElement | null = null, speechStatus: { engine?: string; hasKey?: boolean; holding?: boolean; capped?: boolean } = {}, speechReady: Promise<void> | null = null, wired = false;
const speakStore = makeStore({ id: '', loading: false });
let playing: { id: string; audio?: HTMLAudioElement; finish?: () => void } | null = null;
// Loads the chosen voice engine once and wires the shared voice scripts (voices, leaving the chat).
const ensureSpeech = () => {
  if (!wired) { wired = true; wireSpeak(toast); }
  return speechReady ||= fetch('/api/speak/engine', { headers: { 'x-rex-desk': '1' } }).then(response => (response.ok ? response.json() : null)).then(status => { if (status) { speechStatus = status; setSpeechEngine(status); } }).catch(() => {});
};
// With Fish Audio on, every English line goes to the server whatever voice was picked here, so one voice says everything.
const fishSpeaks = (lang: string) => lang === 'en' && speechStatus.engine === 'fish' && speechStatus.hasKey && !speechStatus.holding && !speechStatus.capped;
const viaServer = (lang: string, chosen: string) => fishSpeaks(lang) || !chosen || /Neural$/.test(chosen);
// Phones only let a page make sound that starts inside the tap: a silent clip plays at the tap itself.
function unlockSound() {
  player ||= new Audio();
  try { player.src = `data:audio/wav;base64,${SILENCE}`; void player.play().catch(() => {}); } catch { /* the voice still tries */ }
  try { synth()?.speak(new SpeechSynthesisUtterance(' ')); } catch { /* no voices */ }
}
const cleanPhrase = (phrase: string) => phrase.replace(/`[^`]*`/g, match => (match.length > 40 ? ' (code) ' : match.slice(1, -1))).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/https?:\/\/\S+/g, 'a link').replace(/(\*{1,3}|_{1,3})([^*_\n]+?)\1/g, '$2').replace(/[*#>|]+/g, ' ').replace(/\s+/g, ' ').trim();
// Code blocks are not read; every paragraph ends with a pause.
function speakable(raw: string) {
  let text = String(raw || '').replace(/```[\s\S]*?```/g, ' (code) ');
  const open = text.indexOf('```'); if (open >= 0) text = text.slice(0, open);
  return text.split(/\n+/).map(cleanPhrase).filter(Boolean).join('\n');
}
// The language with the most letters wins, so a Korean name in an English reply is still read in English.
function languageOf(text: string) {
  const count = (pattern: RegExp) => (text.match(pattern) || []).length;
  const counts: Record<string, number> = { km: count(/[ក-៿]/g), ko: count(/[가-힯ᄀ-ᇿ㄰-㆏]/g), en: count(/[A-Za-z]/g) };
  return Object.entries(counts).sort((left, right) => right[1] - left[1])[0][0];
}
// Pieces of about two sentences: browsers stop very long utterances part way.
function pieces(text: string) {
  const out: string[] = []; let piece = '';
  for (const sentence of text.split(/(?<=[.!?。\n])\s+/)) { if ((piece + sentence).length > 220 && piece) { out.push(piece); piece = ''; } piece += `${sentence} `; }
  if (piece.trim()) out.push(piece);
  return out;
}
async function voiceFor(lang: string) {
  const list: SpeechSynthesisVoice[] = await voicesFor(lang), picked = chosenVoice(lang);
  // The natural voice (Ava) is a woman's, so a woman's stand-in voice sounds like the same Rex.
  const female = (voice: SpeechSynthesisVoice) => /zira|aria|jenny|ava|emma|michelle|samantha|susan|hazel|heami|sunhi|sreymom|female/i.test(voice.name);
  const natural = (voice: SpeechSynthesisVoice) => /natural|online|neural/i.test(voice.name);
  const known = (voice: SpeechSynthesisVoice) => /en-us|ko-kr|km-kh/i.test(voice.lang);
  return list.find(voice => voice.name === picked) || list.find(voice => natural(voice) && known(voice) && female(voice)) || list.find(voice => natural(voice) && known(voice)) || list.find(natural)
    || list.find(voice => /en-us/i.test(voice.lang) && female(voice)) || list.find(voice => /en-us/i.test(voice.lang)) || list[0] || null;
}
/** Stops whatever reply is being read aloud. */
export function stopSpeak() {
  synth()?.cancel?.();
  if (playing?.audio) { const audio = playing.audio; audio.pause(); audio.onended = null; audio.onerror = null; }
  // A reply stopped part way ends its wait too, so the next one queued can start.
  const finish = playing?.finish; playing = null; speakStore.set({ id: '', loading: false }); finish?.();
}
async function playLocal(text: string, lang: string, mine: NonNullable<typeof playing>) {
  const voice = await voiceFor(lang), parts = pieces(text);
  if (!voice && lang === 'en') toast(t('No English voice is installed on this computer. Add one in Windows Settings, Time & language, Speech.'));
  return new Promise<void>(resolve => {
    if (!parts.length) { resolve(); return; }
    mine.finish = resolve;
    parts.forEach((part, index) => {
      const utterance = new SpeechSynthesisUtterance(part);
      utterance.lang = voice?.lang || { en: 'en-US', ko: 'ko-KR', km: 'km-KH' }[lang] || 'en-US'; if (voice) utterance.voice = voice;
      utterance.rate = 1.05;
      if (index === parts.length - 1) utterance.onend = () => { if (playing === mine) stopSpeak(); resolve(); };
      utterance.onerror = () => { if (playing === mine) stopSpeak(); resolve(); };
      synth()?.speak(utterance);
    });
  });
}
// Reads one reply: the online or natural voice through Rex Desk first, this computer's own voice when that fails.
async function speakReply(raw: string, id: string) {
  const text = speakable(raw); if (!text) return;
  const lang = languageOf(text);
  stopSpeak(); unlockSound(); await ensureSpeech();
  const chosen = chosenVoice(lang), mine: NonNullable<typeof playing> = { id };
  playing = mine; speakStore.set({ id, loading: true });
  if (viaServer(lang, chosen)) {
    // Short pieces, so the first one plays within a moment while the next is fetched behind it.
    const parts: string[] = [];
    for (const piece of pieces(text)) { const last = parts.at(-1); if (last && (last + piece).length < 380) parts[parts.length - 1] = `${last} ${piece}`; else parts.push(piece); }
    const fetchPart = (part: string) => fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ text: part, lang, voice: chosen }) })
      .then(async response => { if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || t('The voice service did not answer.')); return URL.createObjectURL(await response.blob()); });
    try {
      let next: Promise<string> | null = fetchPart(parts[0]);
      for (let index = 0; index < parts.length; index += 1) {
        const url: string = await next!; if (playing !== mine) { URL.revokeObjectURL(url); return; }
        next = index + 1 < parts.length ? fetchPart(parts[index + 1]) : null;
        const audio = player ||= new Audio(); audio.src = url; mine.audio = audio; speakStore.set({ loading: false });
        await new Promise<void>((resolve, reject) => { mine.finish = resolve; audio.onended = () => resolve(); audio.onerror = () => reject(new Error(t('The sound could not play.'))); audio.play().catch(reject); });
        URL.revokeObjectURL(url); if (playing !== mine) return;
      }
      if (playing === mine) stopSpeak(); return;
    } catch (error) { if (playing !== mine) return; speakStore.set({ loading: false }); toast(t`Using this computer's voice: ${messageOf(error)}`, true); }
  }
  speakStore.set({ loading: false });
  if (synth()) await playLocal(text, lang, mine); else stopSpeak();
}
const SpeakerIcon = () => <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 6h2l3-2.5v9L5 10H3z" fill="currentColor" /><path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12 3.8a6 6 0 0 1 0 8.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
const StopIcon = () => <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" /></svg>;

/** Small button under an agent reply that reads that reply aloud; press again to stop. */
export function SpeakButton({ text }: {
  /** The reply as written (markdown); code blocks and links are not read out. */ text: string;
}) {
  const voice = useFlag('voice');
  const [id] = useState(() => `speak-${Math.random().toString(36).slice(2)}`), state = speakStore.use(), on = state.id === id;
  useEffect(() => () => { if (playing?.id === id) stopSpeak(); }, [id]);
  if (!voice) return null;
  return (
    <button type="button" className={`speak${on ? ' on' : ''}${on && state.loading ? ' loading' : ''}`} aria-pressed={on} aria-label={t`Listen to this message`} title={on ? t('Stop') : t('Listen')}
      onClick={() => { if (on) { readGen++; stopSpeak(); } else void speakReply(text, id); }}>
      {on ? <StopIcon /> : <SpeakerIcon />}
    </button>
  );
}

// Replies read aloud one after another; turning it off or leaving the chat drops what waited.
let reading: Promise<unknown> = Promise.resolve(), readGen = 0;
const readStore = makeStore({ version: 0 });
const heard = new Map<string, Set<string>>(), liveSaid = new Set<string>();
const fingerprint = (text: string) => cleanPhrase(text).toLowerCase().replace(/[^a-z0-9ក-៿가-힯]+/g, '').slice(0, 60);
/** Reads new agent replies aloud when the person switched it on. Pass this chat's replies; replies present when it was switched on or the chat was opened are not read. Returns whether it is on and a toggle for ReadAloudButton. */
export function useReadAloud(chatKey: string, replies: { id: string; text: string }[], { ready = true, writing = false }: {
  /** The chat's saved messages have arrived, so nothing old is read. */ ready?: boolean;
  /** The agent is still writing a reply; wait for it. */ writing?: boolean;
} = {}) {
  readStore.use();
  const on = Boolean(readAloudOn());
  useEffect(() => {
    if (!ready) { heard.delete(chatKey); return; }
    // In Voice mode, Voice mode alone decides what is said (never a written report or code), so read-aloud stays quiet.
    if (!heard.has(chatKey) || !readAloudOn() || voiceModeOn(chatKey)) { heard.set(chatKey, new Set(replies.map(reply => reply.id))); return; }
    if (writing) return;
    const seen = heard.get(chatKey)!;
    for (const reply of replies) {
      if (!reply.id || seen.has(reply.id)) continue;
      seen.add(reply.id);
      if (liveSaid.has(fingerprint(reply.text))) continue;
      const gen = readGen;
      reading = reading.then(() => (gen === readGen && readAloudOn() ? speakReply(reply.text, reply.id) : null)).catch(() => {});
    }
  }, [chatKey, replies, ready, writing, on]);
  useEffect(() => () => { readGen++; }, [chatKey]);
  const toggle = () => {
    const next = Boolean(toggleReadAloud(chatKey));
    if (next) heard.set(chatKey, new Set(replies.map(reply => reply.id))); else { readGen++; stopSpeak(); }
    readStore.set({ version: readStore.get().version + 1 });
    toast(next ? t('Replies from all your agents are read aloud, with the name for chats you are not looking at.') : t('Replies are no longer read aloud.'));
  };
  return { on, toggle };
}
/** The header toggle that reads every new reply aloud. */
export function ReadAloudButton({ on, onClick }: {
  /** Whether read-aloud is on (from useReadAloud). */ on: boolean;
  /** Called when it is pressed (the toggle from useReadAloud). */ onClick: () => void;
}) {
  return <button type="button" className={`icon-btn read-aloud${on ? ' on' : ''}`} data-action="read-aloud" aria-pressed={on} aria-label={t`Read replies aloud`} title={on ? t('Replies are read aloud. Press to stop') : t('Read replies aloud')} onClick={onClick}><SpeakerIcon /></button>;
}

/* ---------- voice mode: the orb ---------- */

// One listener for the live reply text feeds the spoken sentences; the page and the orb may both ask for it.
let speakUsers = 0, speakOff: (() => void) | null = null, speakTarget = { key: '', runId: '' };
/** Speaks the reply as the agent writes it, in voice mode or when read-aloud is on. Call it once in the chat page with the open chat key and run id. */
export function useSpeakLive(chatKey: string, runId: string) {
  useEffect(() => {
    void ensureSpeech(); speakUsers++; speakTarget = { key: chatKey, runId };
    if (speakUsers === 1) speakOff = onPartial(data => {
      const live = data as { tool?: string; done?: boolean; text?: string };
      if (!live.tool && live.done && (voiceModeOn(speakTarget.key) || readAloudOn())) { liveSaid.add(fingerprint(String(live.text || ''))); if (liveSaid.size > 50) liveSaid.delete(liveSaid.values().next().value as string); }
      speakLive(data as Rec, speakTarget.key, speakTarget.runId);
    });
    return () => { speakUsers--; if (!speakUsers) { speakOff?.(); speakOff = null; } stopLive(); };
  }, [chatKey, runId]);
}

const modeStore = makeStore({ version: 0 });
/** Voice mode on or off for a chat. toggle() must run inside a click, so the browser lets it make sound. */
export function useVoiceMode(chatKey: string) {
  modeStore.use();
  const on = Boolean(voiceModeOn(chatKey));
  const toggle = (quiet = false) => {
    const next = Boolean(toggleVoiceMode(chatKey));
    if (!next) { cancelVoiceTurn(); stopLive(); }
    modeStore.set({ version: modeStore.get().version + 1 });
    if (!quiet) toast(next ? t('Voice mode is on. Talk when the mic lights up; the reply is spoken as it is written.') : t('Voice mode is off.'));
  };
  return { on, toggle };
}
/** The header button that opens or ends voice mode. */
export function VoiceModeButton({ on, onClick }: {
  /** Whether voice mode is on (from useVoiceMode). */ on: boolean;
  /** Called when it is pressed (the toggle from useVoiceMode, called from the click). */ onClick: () => void;
}) {
  return (
    <button type="button" className={`icon-btn voice-mode${on ? ' on' : ''}`} data-action="voice-mode" aria-pressed={on} aria-label={t`Voice mode`} onClick={onClick}
      title={on ? t('Voice mode is on: talk, and the reply is spoken as it is written. Press to end') : t('Voice mode: talk with this agent')}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" /></svg>
    </button>
  );
}

let tone: AudioContext | null = null;
// A short rising beep says the mic just opened.
function micOpenTone() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tone ||= new (window.AudioContext || (window as any).webkitAudioContext)();
    if (tone.state !== 'running') void tone.resume();
    const at = tone.currentTime, osc = tone.createOscillator(), gain = tone.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(880, at); osc.frequency.exponentialRampToValueAtTime(1320, at + 0.09);
    gain.gain.setValueAtTime(0.0001, at); gain.gain.exponentialRampToValueAtTime(0.12, at + 0.02); gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    osc.connect(gain).connect(tone.destination); osc.start(at); osc.stop(at + 0.25);
  } catch { /* no sound: the badge still shows it */ }
}

/** The full-screen voice conversation: Rex's orb, a spoken welcome, the mic opening after each reply. Mount it only while voice mode is on, inside the chat area (position: relative). */
export function VoiceMode({ chatKey, runId, agentWriting, onSend, onExit }: {
  /** The chat key given to useVoiceMode. */ chatKey: string;
  /** The open run: it is told voice mode is on (POST /runs/:id/voice) so it answers in short spoken sentences. */ runId: string;
  /** True while the agent is writing a reply, except a quiet report-reading turn. */ agentWriting: boolean;
  /** Sends what the person said as a voice message (POST /runs/:id/say with voice: true). */ onSend: (text: string) => Promise<void>;
  /** Ends voice mode (call useVoiceMode().toggle(true)). */ onExit: () => void;
}) {
  const stage = useRef<HTMLDivElement>(null), cue = useRef<HTMLDivElement>(null), word = useRef<HTMLSpanElement>(null);
  const live = useRef({ agentWriting, onSend, onExit }); live.current = { agentWriting, onSend, onExit };
  const host = useDialogHost();
  useSpeakLive(chatKey, runId);
  useEffect(() => {
    const element = stage.current, face = cue.current, label = word.current; if (!element || !face || !label) return;
    void api(`/runs/${runId}/voice`, { method: 'POST', data: { on: true } }).catch(() => {});
    // Says so every two seconds while the body is on screen, so no notification pop-ups or sounds talk over the voice.
    const beat = () => { try { localStorage.setItem('rex-voice-live', String(Date.now())); } catch { /* private window */ } };
    beat(); const beating = window.setInterval(beat, 2000);
    const words: Record<string, string> = { idle: t('One moment'), listening: t('Listening, go ahead'), thinking: t('Thinking'), speaking: t('Speaking') };
    const written = () => live.current.agentWriting;
    let rest = 0; const quiet = { since: 0, asked: false };
    // "Speaking" only while sound is coming out; while a sentence's voice is still being made it is "Thinking".
    const now = () => {
      const heardNow = voiceListening();
      if (speechPlaying()) return { state: 'speaking', level: outputLevel() as number };
      if (!speechIdle()) return { state: 'thinking', level: 0 };
      if (heardNow.listening) return { state: 'listening', level: heardNow.level };
      if (heardNow.transcribing || written()) return { state: 'thinking', level: 0 };
      return { state: 'idle', level: 0 };
    };
    // The welcome is said by Rex Desk itself once the body has formed (about 2.3 s), since the AI takes a few seconds more.
    welcome(welcomeLine(), performance.now() + 2300); rest = Date.now() + 3200;
    // The orb asks for its mood every frame, so the cue is changed in place instead of through React state.
    const orb = mountOrb(element, () => {
      const mood = now();
      if (face.dataset.state !== mood.state) { if (mood.state === 'listening') micOpenTone(); face.dataset.state = mood.state; label.textContent = words[mood.state]; }
      face.style.setProperty('--level', mood.state === 'listening' ? Math.min(1, mood.level).toFixed(2) : '0');
      return mood;
    });
    // After the person spoke, give the agent a moment to start replying; after two minutes of silence the mic is not left open.
    const loop = window.setInterval(() => {
      const busy = written() || !speechIdle() || voiceListening().transcribing;
      if (busy) quiet.since = 0; else if (!quiet.since) { quiet.since = Date.now(); quiet.asked = false; }
      // Quiet counts from the last moment the voice was heard, not from when the mic opened, so a long talker is never cut off.
      const lastVoice = voiceListening().heardAt;
      if (quiet.since && lastVoice > quiet.since) { quiet.since = lastVoice; quiet.asked = false; }
      if (quiet.since && !busy) {
        const silent = Date.now() - quiet.since;
        if (silent > 120000) { quiet.since = 0; cancelVoiceTurn(); welcome(GOODBYE, 0); setTimeout(() => { if (voiceModeOn(chatKey)) live.current.onExit(); }, 3500); return; }
        if (silent > 25000 && !quiet.asked) { quiet.asked = true; cancelVoiceTurn(); welcome(STILL_THERE, 0); rest = Date.now() + 1500; return; }
      }
      if (voiceBusy() || Date.now() < rest || document.hidden) return;
      if (busy) { rest = Date.now() + 600; return; }
      void voiceTurn({ send: text => live.current.onSend(text), alive: () => voiceModeOn(chatKey), onState: state => { if (state === 'thinking') { rest = Date.now() + 4000; quiet.since = 0; } } })
        .then(started => { if (!started) live.current.onExit(); });
    }, 400);
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') live.current.onExit(); };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key); clearInterval(loop); clearInterval(beating);
      try { localStorage.removeItem('rex-voice-live'); } catch { /* private window */ }
      orb.destroy(); cancelVoiceTurn(); stopLive();
      void api(`/runs/${runId}/voice`, { method: 'POST', data: { on: false } }).catch(() => {});
    };
  }, [chatKey, runId]);
  return (
    <div className="vx-stage" ref={stage}>
      <button type="button" className="vx-exit" aria-label={t`End voice mode`} title={t`End voice mode (Esc)`} onClick={onExit}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      <div className="vx-cue" ref={cue} data-state="idle" role="status" aria-live="polite">
        <span className="vx-dot" aria-hidden="true" /><MicIcon size={15} /><span ref={word}>{t`One moment`}</span>
      </div>
      {host}
    </div>
  );
}
