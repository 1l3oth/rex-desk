import { t } from '../../../public/i18n.js';

// Speech for the whole app: replies read aloud, Voice mode's live voice, and the voice of a reply from another chat.
type Engine = { engine: string; hasKey: boolean; holding?: boolean; capped?: boolean };
type Playing = { other: boolean; audio?: HTMLAudioElement; finish?: (value?: unknown) => void };
type Toast = (text: string, bad?: boolean) => void;
const TAG: Record<string, string> = { en: 'en-US', ko: 'ko-KR', km: 'km-KH' };
let playing: Playing | null = null;
// With Fish Audio on, every English line goes to the server whatever voice was picked here, so one voice says everything.
let engine: Engine = { engine: 'standard', hasKey: false };
export const setSpeechEngine = (status: unknown) => { if (status && typeof status === 'object') engine = status as Engine; };
export const loadSpeechEngine = () => fetch('/api/speak/engine', { headers: { 'x-rex-desk': '1' } }).then(response => (response.ok ? response.json() : null)).then(setSpeechEngine).catch(() => {});
const fishSpeaks = (lang: string) => lang === 'en' && engine.engine === 'fish' && engine.hasKey && !engine.holding && !engine.capped;
const viaServer = (lang: string, chosen: string) => fishSpeaks(lang) || !chosen || /Neural$/.test(chosen);

// The language with the most letters wins, so a Korean name in an English reply is still read in English.
function language(text: string) {
  const count = (pattern: RegExp) => (text.match(pattern) || []).length;
  const counts = { km: count(/[ក-៿]/g), ko: count(/[가-힯ᄀ-ᇿ㄰-㆏]/g), en: count(/[A-Za-z]/g) };
  return Object.entries(counts).sort((left, right) => right[1] - left[1])[0][0];
}
// The voice list arrives after the page opens; asking before gave the computer's default voice (Korean on a Korean Windows).
// Null where the browser has none (some phone and embedded browsers): touching speechSynthesis there throws.
export const synth = () => (typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined' ? speechSynthesis : null);
function voices(): Promise<SpeechSynthesisVoice[]> {
  const speech = synth(); if (!speech) return Promise.resolve([]);
  const now = speech.getVoices(); if (now.length) return Promise.resolve(now);
  return new Promise(resolve => { const done = () => resolve(speech.getVoices()); speech.addEventListener?.('voiceschanged', done, { once: true }); setTimeout(done, 1500); });
}
export const chosenVoice = (lang: string) => { try { return localStorage.getItem(`rex-desk-voice-${lang}`) || ''; } catch { return ''; } };
export async function voicesFor(lang: string) { return (await voices()).filter(voice => voice.lang.toLowerCase().replace('_', '-').startsWith(lang)); }
async function voiceFor(lang: string) {
  const list = await voicesFor(lang), picked = chosenVoice(lang);
  // The natural voice (Ava) is a woman's, so a woman's stand-in voice sounds like the same Rex.
  const female = (voice: SpeechSynthesisVoice) => /zira|aria|jenny|ava|emma|michelle|samantha|susan|hazel|heami|sunhi|sreymom|female/i.test(voice.name);
  const natural = (voice: SpeechSynthesisVoice) => /natural|online|neural/i.test(voice.name);
  return list.find(voice => voice.name === picked) || list.find(voice => natural(voice) && /en-us|ko-kr|km-kh/i.test(voice.lang) && female(voice)) || list.find(voice => natural(voice) && /en-us|ko-kr|km-kh/i.test(voice.lang)) || list.find(natural) || list.find(voice => /en-us/i.test(voice.lang) && female(voice)) || list.find(voice => /en-us/i.test(voice.lang)) || list[0] || null;
}
const utter = (text: string, lang: string, voice: SpeechSynthesisVoice | null) => { const utterance = new SpeechSynthesisUtterance(text); utterance.lang = voice?.lang || TAG[lang]; if (voice) utterance.voice = voice; utterance.rate = 1.05; return utterance; };
// Pieces of about two sentences: browsers stop very long utterances part way.
function pieces(text: string) {
  const out: string[] = []; let piece = '';
  for (const sentence of text.split(/(?<=[.!?。\n])\s+/)) { if ((piece + sentence).length > 220 && piece) { out.push(piece); piece = ''; } piece += `${sentence} `; }
  if (piece.trim()) out.push(piece);
  return out;
}
// Phones only let a page make sound that starts inside the tap: fetch the voice first, then start one player with silence at the tap.
let player: HTMLAudioElement | null = null;
const SILENCE = Uint8Array.from(atob('UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='), char => char.charCodeAt(0));
function unlockSound() {
  player ||= new Audio();
  try { player.src = URL.createObjectURL(new Blob([SILENCE], { type: 'audio/wav' })); const started = player.play(); started?.catch?.(() => {}); } catch { /* the voice still tries */ }
  // The computer's own voices on a phone need the same first touch.
  try { synth()?.speak(new SpeechSynthesisUtterance(' ')); } catch { /* no voices */ }
}
function stop() {
  synth()?.cancel?.();
  if (playing?.audio) { playing.audio.pause(); playing.audio.onended = null; playing.audio.onerror = null; URL.revokeObjectURL(playing.audio.src); }
  // A reply stopped part way ends its wait too: otherwise the next reply read aloud waited behind it until another chat was opened.
  const finish = playing?.finish; playing = null; finish?.();
}
async function playLocal(text: string, lang: string, mine: Playing) {
  const voice = await voiceFor(lang), parts = pieces(text);
  if (!voice && lang === 'en') ctxToast?.(t('No English voice is installed on this computer. Add one in Windows Settings, Time & language, Speech.'));
  return new Promise(resolve => {
    if (!parts.length) { resolve(null); return; }
    mine.finish = resolve;
    parts.forEach((part, index) => {
      const utterance = utter(part, lang, voice);
      if (index === parts.length - 1) utterance.onend = () => { if (playing === mine) stop(); resolve(null); };
      utterance.onerror = () => { if (playing === mine) stop(); resolve(null); };
      synth()?.speak(utterance);
    });
  });
}
// A reply from a chat that is not open: opening another chat does not cut it off.
async function speakText(text: string, lang: string) {
  stop(); unlockSound();
  const chosen = chosenVoice(lang), mine: Playing = { other: true };
  playing = mine;
  if (viaServer(lang, chosen)) {
    // Short pieces, so the first one plays within a moment while the next is fetched behind it.
    const parts: string[] = [];
    for (const piece of pieces(text)) { const last = parts.at(-1); if (last && (last + piece).length < 380) parts[parts.length - 1] = `${last} ${piece}`; else parts.push(piece); }
    const fetchPart = (part: string) => fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ text: part, lang, voice: chosen }) })
      .then(async response => { if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || t('The voice service did not answer.')); return URL.createObjectURL(await response.blob()); });
    try {
      let next: Promise<string> | null = fetchPart(parts[0]);
      for (let index = 0; index < parts.length && next; index += 1) {
        const url: string = await next; if (playing !== mine) { URL.revokeObjectURL(url); return; }
        next = index + 1 < parts.length ? fetchPart(parts[index + 1]) : null;
        const audio = player || new Audio(); audio.src = url; mine.audio = audio;
        await new Promise((resolve, reject) => { mine.finish = resolve; audio.onended = resolve; audio.onerror = () => reject(new Error(t('The sound could not play.'))); audio.play().catch(reject); });
        URL.revokeObjectURL(url); if (playing !== mine) return;
      }
      if (playing === mine) stop(); return;
    } catch (error) { if (playing !== mine) return; ctxToast?.(t`Using this computer's voice: ${(error as Error).message}`, true); }
  }
  if (synth()) await playLocal(text, lang, mine); else stop();
}

// Reply out loud: one switch for the whole app.
const AUTO = 'rex-read-aloud-on', OLD = 'rex-read-aloud';
// One queue for everything read aloud so replies never overlap.
let reading: Promise<unknown> = Promise.resolve(), allGen = 0;
const clearQueue = () => { allGen += 1; };
function autoOn() {
  try {
    const saved = localStorage.getItem(AUTO); if (saved !== null) return saved === '1';
    let old: unknown = []; try { old = JSON.parse(localStorage.getItem(OLD) || '[]'); } catch { /* unreadable: off */ }
    const on = Array.isArray(old) && old.length > 0; localStorage.setItem(AUTO, on ? '1' : '0'); localStorage.removeItem(OLD); return on;
  } catch { return false; }
}
export const readAloudOn = (_key?: string) => autoOn();
export function toggleReadAloud(_key?: string) {
  const on = !autoOn();
  if (on) unlockSound(); else { clearQueue(); stop(); stopLive(); }
  try { localStorage.setItem(AUTO, on ? '1' : '0'); } catch { /* private window */ }
  return on;
}
// quiet(): the microphone is in use or Voice mode is on screen, so nothing is said over it.
const SAYS: Record<string, (name: string) => string> = { en: name => `${name} says:`, km: name => `${name} និយាយថា៖`, ko: name => `${name}님의 답장입니다.` };
const speechOf = (raw: string) => sayable(raw).split(/\n+/).map(cleanPhrase).filter(Boolean).join('\n');
export function readOtherReply({ name = '', text = '' as string | Promise<string>, quiet = (): boolean => false } = {}) {
  if (!readAloudOn()) return;
  const all = allGen;
  reading = reading.then(async () => {
    const words = speechOf(await text);
    if (all !== allGen || !readAloudOn() || voiceOnIn.size || quiet() || !words || spokenLive(words)) return null;
    const lang = language(words);
    return speakText(name ? `${(SAYS[lang] || SAYS.en)(name)} ${words}` : words, lang);
  }).catch(() => {});
}

// Never saved: a Voice mode that came back after a reload could make no sound (browsers block sound without a click) and open the mic unasked.
const voiceOnIn = new Set<string>();
try { localStorage.removeItem('rex-voice-mode'); } catch { /* private window */ }
export const voiceModeOn = (key: string) => voiceOnIn.has(key);
export function toggleVoiceMode(key: string) {
  const on = !voiceOnIn.has(key);
  // Turned on by a click: the player starts inside that click, so the browser lets it make sound.
  if (on) { voiceOnIn.add(key); unlockSound(); } else { voiceOnIn.delete(key); stopLive(); }
  return on;
}
export const speechIdle = () => live.pending === 0 && !synth()?.speaking;
// Listens to a copy of the player's sound (captureStream): routing the player through a meter made it silent before the meter started.
type Meter = { context: AudioContext; analyser: AnalyserNode; data: Float32Array<ArrayBuffer>; source: MediaStreamAudioSourceNode | null };
let meter: Meter | null = null;
function measure(audio: HTMLAudioElement & { captureStream?: () => MediaStream }) {
  if (typeof audio.captureStream !== 'function') return;
  try {
    meter ||= (() => { const Context = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext, context = new Context(), analyser = context.createAnalyser(); analyser.fftSize = 512; return { context, analyser, data: new Float32Array(analyser.fftSize), source: null }; })();
    const stream = audio.captureStream(); if (!stream.getAudioTracks().length) return;
    meter.source?.disconnect(); meter.source = meter.context.createMediaStreamSource(stream); meter.source.connect(meter.analyser);
  } catch { /* the made-up rhythm stands in */ }
}
const rhythm = () => 0.18 + 0.12 * Math.abs(Math.sin(performance.now() / 160));
export function outputLevel() {
  if (live.pending && meter?.source) {
    if (meter.context.state !== 'running') void meter.context.resume().catch(() => {});
    meter.analyser.getFloatTimeDomainData(meter.data); let sum = 0; for (const value of meter.data) sum += value * value;
    const level = Math.sqrt(sum / meter.data.length) * 3;
    return level > 0.01 ? Math.min(1, level) : rhythm();
  }
  if (live.pending || synth()?.speaking) return rhythm();
  return 0;
}
const fingerprint = (text: string) => String(text).toLowerCase().replace(/[^a-z0-9ក-៿가-힯]+/g, '').slice(0, 60);
const live = { runId: '', text: '', said: 0, token: 0, queue: Promise.resolve() as Promise<unknown>, spoken: new Set<string>(), spokenAt: 0, pending: 0, playing: false };
const spokenLive = (text: string) => { const print = fingerprint(text); return print.length > 8 && live.spoken.has(print); };
function sayable(raw: string) {
  let text = String(raw).replace(/```[\s\S]*?```/g, ' (code) ');
  const open = text.indexOf('```'); if (open >= 0) text = text.slice(0, open);
  return text;
}
const cleanPhrase = (phrase: string) => phrase.replace(/`[^`]*`/g, match => (match.length > 40 ? ' (code) ' : match.slice(1, -1))).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/https?:\/\/\S+/g, 'a link').replace(/(\*{1,3}|_{1,3})([^*_\n]+?)\1/g, '$2').replace(/[*#>|]+/g, ' ').replace(/\s+/g, ' ').trim();
function phraseEnd(pending: string, finished: boolean) {
  if (finished) return pending.length;
  let end = -1;
  for (const match of pending.matchAll(/[.!?。…](?=\s)|\n/g)) end = match.index + 1;
  if (end < 0 && pending.length > 90) for (const match of pending.matchAll(/[,;:](?=\s)/g)) if (match.index > 30) end = match.index + 1;
  return end;
}
const streamable = () => typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported?.('audio/mpeg');
// A line that gets no sound at all is asked once more after a moment.
type Sound = { chunks: Uint8Array<ArrayBuffer>[]; done: boolean; failed: boolean; waiters: (() => void)[]; controller: AbortController; cancel: () => void };
function streamSound(text: string, lang: string) {
  const controller = new AbortController();
  const sound: Sound = { chunks: [], done: false, failed: false, waiters: [], controller, cancel: () => controller.abort() };
  const wake = () => sound.waiters.splice(0).forEach(resolve => resolve());
  const attempt = async () => {
    const response = await fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ text, lang }), signal: controller.signal });
    if (!response.ok || !response.body) throw new Error('no sound');
    // Fish Audio could not say it, so the natural voice did: ask the server how things stand, so the person's own voice takes over.
    if (response.headers.get('X-Rex-Voice') === 'standard') void loadSpeechEngine();
    const reader = response.body.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; sound.chunks.push(value as Uint8Array<ArrayBuffer>); wake(); }
    if (!sound.chunks.length) throw new Error('no sound');
  };
  attempt().catch(async () => { if (controller.signal.aborted || sound.chunks.length) return; await new Promise(resolve => setTimeout(resolve, 1500)); await attempt(); })
    .catch(() => { sound.failed = !sound.chunks.length; }).finally(() => { sound.done = true; wake(); });
  return sound;
}
const waitFor = (sound: Sound) => new Promise<void>(resolve => sound.waiters.push(resolve));
async function playStreamed(sound: Sound, token: number) {
  player ||= new Audio(); const audio = player; let url = '';
  const ended = new Promise<boolean>(resolve => {
    audio.onended = () => { live.playing = false; resolve(true); }; audio.onerror = () => { live.playing = false; resolve(false); };
    audio.onplaying = () => { live.playing = true; measure(audio); };
  });
  try {
    if (!sound.chunks.length && !sound.done) await waitFor(sound);
    while (!sound.chunks.length && !sound.done) await waitFor(sound);
    if (sound.failed || token !== live.token) return sound.failed ? false : true;
    if (sound.done) { url = URL.createObjectURL(new Blob(sound.chunks, { type: 'audio/mpeg' })); audio.src = url; await audio.play(); return await ended; }
    const source = new MediaSource(); url = URL.createObjectURL(source); audio.src = url;
    await new Promise(resolve => source.addEventListener('sourceopen', resolve, { once: true }));
    const buffer = source.addSourceBuffer('audio/mpeg');
    const append = (chunk: Uint8Array<ArrayBuffer>) => new Promise((resolve, reject) => { buffer.addEventListener('updateend', resolve, { once: true }); buffer.addEventListener('error', () => reject(new Error('append')), { once: true }); buffer.appendBuffer(chunk); });
    let next = 0, started = false;
    while (next < sound.chunks.length || !sound.done) {
      if (token !== live.token) { audio.pause(); return true; }
      if (next < sound.chunks.length) { await append(sound.chunks[next++]); if (!started) { started = true; void audio.play().catch(() => {}); } }
      else await waitFor(sound);
    }
    if (source.readyState === 'open') source.endOfStream();
    if (!started) return false;
    return await ended;
  } catch { if (live.playing) return true; if (sound.done && sound.chunks.length) { try { audio.src = URL.createObjectURL(new Blob(sound.chunks, { type: 'audio/mpeg' })); await audio.play(); return await ended; } catch { return false; } } return false; }
  finally { if (url) setTimeout(() => URL.revokeObjectURL(url), 5000); }
}
// notBefore: a performance.now() time the phrase must not start before; its sound is still fetched at once.
function sayPhrase(phrase: string, token: number, notBefore = 0) {
  const text = cleanPhrase(phrase); if (!/[\p{L}\p{N}]/u.test(text)) return;
  const lang = language(text), chosen = chosenVoice(lang);
  const due = () => (notBefore > performance.now() ? new Promise(resolve => setTimeout(resolve, notBefore - performance.now())) : null);
  if (!viaServer(lang, chosen)) {
    void Promise.all([voiceFor(lang), due()]).then(([voice]) => { if (token !== live.token || !synth()) return; synth()?.speak(utter(text, lang, voice)); });
    return;
  }
  // A different voice mid-conversation sounds like another person, so the computer's voice is last resort: wait up to 30 s, ask once more.
  if (fishSpeaks(lang) && streamable()) {
    const sound = streamSound(text, lang);
    live.pending += 1;
    live.queue = live.queue.then(async () => {
      await due();
      if (token !== live.token) { sound.cancel(); return; }
      const played = await playStreamed(sound, token);
      if (!played && token === live.token) await sayHere(text, lang, token);
    }).finally(() => { live.pending = Math.max(0, live.pending - 1); });
    return;
  }
  const ask = (wait: number) => fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ text, lang, voice: chosen }), signal: AbortSignal.timeout?.(wait) })
    .then(response => (response.ok ? response.blob() : null)).then(blob => (blob ? URL.createObjectURL(blob) : null)).catch(() => null);
  const sound = ask(30000).then(url => url || new Promise(resolve => setTimeout(resolve, 1500)).then(() => ask(30000)));
  live.pending += 1;
  live.queue = live.queue.then(async () => {
    await due();
    const url = await sound; if (token !== live.token) { if (url) URL.revokeObjectURL(url); return; }
    // The online voice did not answer (no network, the service down): this computer's own voice says it instead of silence.
    if (!url) { await sayHere(text, lang, token); return; }
    player ||= new Audio(); const audio = player; audio.src = url;
    const played = await new Promise(resolve => {
      audio.onended = () => { live.playing = false; resolve(true); }; audio.onerror = () => { live.playing = false; resolve(false); };
      audio.onplaying = () => { live.playing = true; measure(audio); };
      audio.play().catch(() => { live.playing = false; resolve(false); });
    });
    URL.revokeObjectURL(url);
    if (!played && token === live.token) await sayHere(text, lang, token);
  }).finally(() => { live.pending = Math.max(0, live.pending - 1); });
}
export const speechPlaying = () => live.playing || Boolean(synth()?.speaking);
async function sayHere(text: string, lang: string, token: number) {
  if (!synth() || token !== live.token) return;
  const voice = await voiceFor(lang);
  await new Promise(resolve => {
    const utterance = utter(text, lang, voice);
    utterance.onend = resolve; utterance.onerror = resolve; synth()?.speak(utterance); setTimeout(resolve, 20000);
  });
}
function toolWords(tool: string, input: { description?: unknown } = {}) {
  const description = typeof input.description === 'string' ? input.description : '';
  if (/^desk_(background|agent_say|room_say|room_create|rooms_all|room_manage)$/.test(tool)) return '';
  if (/^(Read|Glob|Grep|LS|NotebookRead|view_file|read_file|list_dir|grep_search|find_by_name)$/.test(tool)) return t('Let me look at the files.');
  if (/^(Bash|PowerShell|run_command)$/.test(tool)) return description && description.length < 70 ? `${description.replace(/\.$/, '')}.` : t('Running a command.');
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return t('Making the change now.');
  if (/^(WebSearch|search_web)$/.test(tool)) return t('Searching the web.');
  if (/^(WebFetch|read_url_content)$/.test(tool)) return t('Reading a web page.');
  if (/^(Agent|Task)$/.test(tool)) return t('Working on it.');
  if (/^desk_(specialists|rooms|room_read|tasks|task|progress)/.test(tool)) return t('Checking on the agents.');
  if (/^desk_memory/.test(tool)) return t('Checking my notes.');
  if (/browser|playwright|screenshot/i.test(tool)) return t('Looking at it in the browser.');
  return t('One moment, I am working on it.');
}
const told = { at: 0, last: '' };
function sayTool(tool: string, input: { description?: unknown }) {
  const line = toolWords(tool, input), now = Date.now(); if (!line) return;
  if (line === told.last && now - told.at < 30000) return;
  if (now - told.at < 6000 || live.pending > 1) return;
  told.at = now; told.last = line; sayPhrase(line, live.token);
}
export type LivePart = { runId?: string; text?: string; done?: boolean; tool?: string; input?: { description?: unknown } };
export function speakLive({ runId, text = '', done = false, tool = '', input = {} }: LivePart, key: string, openRunId: string) {
  if (!runId || runId !== openRunId || !(voiceModeOn(key) || readAloudOn())) return;
  if (tool) { if (voiceModeOn(key)) sayTool(tool, input); return; }
  const said = sayable(text);
  if (runId !== live.runId || !said.startsWith(live.text.slice(0, live.said))) { live.runId = runId; live.said = 0; }
  live.text = said;
  const pending = said.slice(live.said), end = phraseEnd(pending, done);
  // One sentence at a time, made side by side: a whole paragraph took the voice service so long the computer's voice stood in.
  if (end > 0) {
    for (const sentence of pending.slice(0, end).split(/(?<=[.!?。…])\s+|\n+/)) if (sentence.trim()) sayPhrase(sentence, live.token);
    live.said += end; live.spokenAt = Date.now();
  }
  if (done) { live.spoken.add(fingerprint(cleanPhrase(text))); const first = live.spoken.values().next().value; if (live.spoken.size > 50 && first) live.spoken.delete(first); live.said = 0; live.text = ''; }
}
export function welcome(text: string, at: number) { sayPhrase(text, live.token, at); }
export function stopLive() { live.token += 1; live.queue = Promise.resolve(); live.pending = 0; live.playing = false; live.said = 0; live.text = ''; live.runId = ''; try { synth()?.cancel(); } catch { /* no voices */ } if (player) { try { player.pause(); } catch { /* not playing */ } } }
export const speakingNow = () => Boolean(playing) || live.pending > 0 || speechPlaying();
export function stopSpeaking() { clearQueue(); stop(); stopLive(); }
let ctxToast: Toast | null = null;
export function wireSpeak(toast: Toast) {
  ctxToast = toast; void loadSpeechEngine();
  const speech = synth(); if (speech) { speech.getVoices(); speech.addEventListener?.('voiceschanged', () => speech.getVoices()); }
  // Leaving the chat stops its voice; a reply from another agent's chat (read by name) goes on.
  window.addEventListener('hashchange', () => { if (playing && !playing.other) stop(); stopLive(); });
}
