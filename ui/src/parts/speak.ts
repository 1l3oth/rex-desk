import { t } from '../../../public/i18n.js';
let playing: any = null;
// With Fish Audio on, every English line goes to the server whatever voice was picked here, so one voice says everything.
let engine = { engine: 'standard', hasKey: false };
export const setSpeechEngine = (status: any) => { if (status && typeof status === 'object') engine = status; };
export const loadSpeechEngine = () => fetch('/api/speak/engine', { headers: { 'x-rex-desk': '1' } }).then(response => (response.ok ? response.json() : null)).then(setSpeechEngine).catch(() => {});
const fishSpeaks = (lang: any) => lang === 'en' && engine.engine === 'fish' && engine.hasKey && !(engine as any).holding && !(engine as any).capped;
const viaServer = (lang: any, chosen: any) => fishSpeaks(lang) || !chosen || /Neural$/.test(chosen);
const SPEAKER = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 6h2l3-2.5v9L5 10H3z" fill="currentColor"/><path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12 3.8a6 6 0 0 1 0 8.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
const STOP = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor"/></svg>';
export const speakButton = (extraClass = '') => (`<button type="button" class="speak ${extraClass}" data-speak title="${t`Listen`}" aria-label="${t`Listen to this message`}">${SPEAKER}</button>`);

function spokenText(message: any) {
  const copy = message.cloneNode(true);
  copy.querySelectorAll('.tok,.to,.rquote,.md-code,pre,.speak,button').forEach((node: any) => node.replaceWith(node.matches?.('.md-code,pre') ? ' (code) ' : ''));
  // A copy outside the page has no layout, so its lines are joined by hand: each paragraph, list item and heading ends with a pause.
  copy.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,tr,div,br').forEach((node: any) => node.append('\n'));
  return copy.textContent.replace(/https?:\/\/\S+/g, 'a link').replace(/[*_`#>|]+/g, ' ').replace(/\s+\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
}
// The language with the most letters wins, so a Korean name in an English reply is still read in English.
function language(text: any) {
  const count = (pattern: any) => (text.match(pattern) || []).length;
  const counts = { km: count(/[ក-៿]/g), ko: count(/[가-힯ᄀ-ᇿ㄰-㆏]/g), en: count(/[A-Za-z]/g) };
  return Object.entries(counts).sort((left, right) => right[1] - left[1])[0][0];
}
// The voice list arrives after the page opens; asking before gave the computer's default voice (Korean on a Korean Windows).
// Null where the browser has none (some phone and embedded browsers): touching speechSynthesis there throws.
export const synth = () => (typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined' ? speechSynthesis : null);
function voices() {
  const engine = synth(); if (!engine) return Promise.resolve([]);
  const now = engine.getVoices(); if (now.length) return Promise.resolve(now);
  return new Promise(resolve => { const done = () => resolve(engine.getVoices()); engine.addEventListener?.('voiceschanged', done, { once: true }); setTimeout(done, 1500); });
}
export const chosenVoice = (lang: any) => { try { return localStorage.getItem(`rex-desk-voice-${lang}`) || ''; } catch { return ''; } };
export async function voicesFor(lang: any) { return ((await voices()) as any).filter((voice: any) => voice.lang.toLowerCase().replace('_', '-').startsWith(lang)); }
async function voiceFor(lang: any) {
  const list = await voicesFor(lang), picked = chosenVoice(lang);
  // The natural voice (Ava) is a woman's, so a woman's stand-in voice sounds like the same Rex.
  const female = (voice: any) => /zira|aria|jenny|ava|emma|michelle|samantha|susan|hazel|heami|sunhi|sreymom|female/i.test(voice.name);
  return list.find((voice: any) => voice.name === picked) || list.find((voice: any) => /natural|online|neural/i.test(voice.name) && /en-us|ko-kr|km-kh/i.test(voice.lang) && female(voice)) || list.find((voice: any) => /natural|online|neural/i.test(voice.name) && /en-us|ko-kr|km-kh/i.test(voice.lang)) || list.find((voice: any) => /natural|online|neural/i.test(voice.name)) || list.find((voice: any) => /en-us/i.test(voice.lang) && female(voice)) || list.find((voice: any) => /en-us/i.test(voice.lang)) || list[0] || null;
}
// Pieces of about two sentences: browsers stop very long utterances part way.
function pieces(text: any) {
  const out = []; let piece = '';
  for (const sentence of text.split(/(?<=[.!?。\n])\s+/)) { if ((piece + sentence).length > 220 && piece) { out.push(piece); piece = ''; } piece += `${sentence} `; }
  if (piece.trim()) out.push(piece);
  return out;
}
// Phones only let a page make sound that starts inside the tap: fetch the voice first, then start one player with silence at the tap.
let player: any = null;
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
  if (playing) { playing.button.innerHTML = SPEAKER; playing.button.classList.remove('on', 'loading'); playing.button.title = t('Listen'); }
  // A reply stopped part way ends its wait too: otherwise the next reply read aloud waited behind it until another chat was opened.
  const finish: any = playing?.finish; playing = null; finish?.();
}
async function playLocal(text: any, lang: any, mine: any) {
  const voice = await voiceFor(lang), parts = pieces(text);
  if (!voice && lang === 'en') ctxToast?.(t('No English voice is installed on this computer. Add one in Windows Settings, Time & language, Speech.'));
  return new Promise(resolve => {
    if (!parts.length) { (resolve as any)(); return; }
    if (mine) mine.finish = resolve;
    parts.forEach((part, index) => {
      const utterance = new SpeechSynthesisUtterance(part);
      utterance.lang = voice?.lang || ({ en: 'en-US', ko: 'ko-KR', km: 'km-KH' } as any)[lang]; if (voice) utterance.voice = voice;
      utterance.rate = 1.05;
      if (index === parts.length - 1) utterance.onend = () => { if (playing === mine) stop(); (resolve as any)(); };
      utterance.onerror = () => { if (playing === mine) stop(); (resolve as any)(); };
      synth()?.speak(utterance);
    });
  });
}
async function play(button: any) {
  const message = button.closest('.bubble')?.querySelector('.md'); if (!message) return;
  const text = spokenText(message); if (!text) return;
  return speakText(text, language(text), button);
}
// button: the message's play button; other: true is a reply from a chat that is not open, which opening another chat does not cut off.
const NO_BUTTON = () => ({ innerHTML: '', title: '', classList: { add() {}, remove() {} } });
async function speakText(text: any, lang: any, button = null) {
  const other = !button; (button as any) ||= NO_BUTTON();
  stop(); unlockSound();
  const chosen = chosenVoice(lang);
  playing = { button, other }; (button as any).innerHTML = STOP; (button as any).classList.add('on', 'loading'); (button as any).title = t('Stop');
  const mine = playing;
  if (viaServer(lang, chosen)) {
    // Short pieces, so the first one plays within a moment while the next is fetched behind it.
    const parts: any = [];
    for (const piece of pieces(text)) { const last: any = parts.at(-1); if (last && (last + piece).length < 380) parts[parts.length - 1] = `${last} ${piece}`; else parts.push(piece); }
    const fetchPart = (part: any) => fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ text: part, lang, voice: chosen }) })
      .then(async response => { if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || t('The voice service did not answer.')); return URL.createObjectURL(await response.blob()); });
    try {
      let next = fetchPart(parts[0]);
      for (let index = 0; index < parts.length; index += 1) {
        const url = await next; if (playing !== mine) { URL.revokeObjectURL(url); return; }
        next = (index + 1 < parts.length ? fetchPart(parts[index + 1]) : null as any);
        const audio: any = player || new Audio(); audio.src = url; (mine as any).audio = audio; (button as any).classList.remove('loading');
        await new Promise((resolve, reject) => { (mine as any).finish = resolve; audio.onended = resolve; audio.onerror = () => reject(new Error(t('The sound could not play.'))); audio.play().catch(reject); });
        URL.revokeObjectURL(url); if (playing !== mine) return;
      }
      if (playing === mine) stop(); return;
    } catch (error) { if (playing !== mine) return; (button as any).classList.remove('loading'); ctxToast?.(t`Using this computer's voice: ${(error as any).message}`, true); }
  }
  (button as any).classList.remove('loading');
  if (synth()) await playLocal(text, lang, mine); else stop();
}
// Replies present when it was switched on or the chat was opened are not read.
const AUTO = 'rex-read-aloud-on', OLD = 'rex-read-aloud', heard = new Map();
// One queue for everything read aloud so replies never overlap; opening another chat drops only what waited from the chat that was open.
let reading = Promise.resolve(), allGen = 0, openGen = 0;
const clearQueue = () => { allGen += 1; openGen += 1; };
function autoOn() {
  try {
    const saved = localStorage.getItem(AUTO); if (saved !== null) return saved === '1';
    let old = []; try { old = JSON.parse(localStorage.getItem(OLD) || '[]'); } catch { /* unreadable: off */ }
    const on = Array.isArray(old) && old.length > 0; localStorage.setItem(AUTO, on ? '1' : '0'); localStorage.removeItem(OLD); return on;
  } catch { return false; }
}
export const readAloudOn = () => autoOn();
const replies = () => [...document.querySelectorAll('#feed-inner .msg:not(.mine) [data-speak]')];
const replyId = (button: any) => { const message = button.closest('.msg'), text = button.closest('.bubble')?.querySelector('.md')?.textContent || ''; return message?.dataset.msg || (text ? `${text.length}:${text.slice(0, 120)}` : ''); };
const markAll = (key: any) => heard.set(key, new Set(replies().map(replyId)));
export function toggleReadAloud(key: any) {
  const on = !autoOn();
  if (on) { unlockSound(); markAll(key); } else { clearQueue(); stop(); stopLive(); }
  try { localStorage.setItem(AUTO, on ? '1' : '0'); } catch { /* private window */ }
  return on;
}
// ready: the open chat's messages have come from the server; until then the feed may be stale, so nothing old is read.
export function readNewReplies(key: any, ready = true) {
  if (!ready) { heard.delete(key); return; }
  // In Voice mode, Voice mode alone decides what is said (never a written report or code), so read-aloud stays quiet.
  if (!heard.has(key) || !readAloudOn() || voiceModeOn(key)) { markAll(key); return; }
  if (document.querySelector('#feed-inner .bubble.typing')) return;
  const seen = heard.get(key);
  for (const button of replies()) {
    const id = replyId(button); if (!id || seen.has(id)) continue;
    seen.add(id);
    if (spokenLive(button.closest('.bubble')?.querySelector('.md')?.textContent || '')) continue;
    const all = allGen, open = openGen;
    reading = (reading.then(() => (all === allGen && open === openGen && readAloudOn() && document.body.contains(button) ? play(button) : null)).catch(() => {}) as any);
  }
}
// quiet(): the microphone is in use or Voice mode is on screen, so nothing is said over it.
const SAYS = { en: (name: any) => `${name} says:`, km: (name: any) => `${name} និយាយថា៖`, ko: (name: any) => `${name}님의 답장입니다.` };
const speechOf = (raw: any) => sayable(raw).split(/\n+/).map(cleanPhrase).filter(Boolean).join('\n');
export function readOtherReply({ name = '', text = '', quiet = (): boolean => false } = {}) {
  if (!readAloudOn()) return;
  const all = allGen;
  reading = (reading.then(async () => {
    const words = speechOf(await text);
    if (all !== allGen || !readAloudOn() || voiceOnIn.size || quiet() || !words || spokenLive(words)) return null;
    const lang = language(words);
    return speakText(name ? `${((SAYS as any)[lang] || SAYS.en)(name)} ${words}` : words, lang);
  }).catch(() => {}) as any);
}

// Never saved: a Voice mode that came back after a reload could make no sound (browsers block sound without a click) and open the mic unasked.
const voiceOnIn = new Set();
try { localStorage.removeItem('rex-voice-mode'); } catch { /* private window */ }
export const voiceModeOn = (key: any) => voiceOnIn.has(key);
export function toggleVoiceMode(key: any) {
  const on = !voiceOnIn.has(key);
  // Turned on by a click: the player starts inside that click, so the browser lets it make sound.
  if (on) { voiceOnIn.add(key); unlockSound(); } else { voiceOnIn.delete(key); stopLive(); }
  return on;
}
const WAVE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/></svg>';
export const voiceModeButton = (key: any) => { const on = voiceModeOn(key); return `<button type="button" class="icon-btn voice-mode${on ? ' on' : ''}" data-action="voice-mode" aria-pressed="${on}" title="${on ? t('Voice mode is on: talk, and the reply is spoken as it is written. Press to end') : t('Voice mode: talk with this agent')}" aria-label="${t`Voice mode`}">${WAVE}</button>`; };
export const speechIdle = () => live.pending === 0 && !synth()?.speaking;
// Listens to a copy of the player's sound (captureStream): routing the player through a meter made it silent before the meter started.
let meter: any = null;
function measure(audio: any) {
  if (!audio || typeof audio.captureStream !== 'function') return;
  try {
    meter ||= (() => { const context = new (window.AudioContext || (window as any).webkitAudioContext)(), analyser = context.createAnalyser(); analyser.fftSize = 512; return { context, analyser, data: new Float32Array(analyser.fftSize), source: null }; })();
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
const fingerprint = (text: any) => String(text).toLowerCase().replace(/[^a-z0-9ក-៿가-힯]+/g, '').slice(0, 60);
const live = { runId: '', text: '', said: 0, token: 0, queue: Promise.resolve(), spoken: new Set(), spokenAt: 0, pending: 0, playing: false };
const spokenLive = (text: any) => { const print = fingerprint(text); return print.length > 8 && live.spoken.has(print); };
function sayable(raw: any) {
  let text = String(raw).replace(/```[\s\S]*?```/g, ' (code) ');
  const open = text.indexOf('```'); if (open >= 0) text = text.slice(0, open);
  return text;
}
const cleanPhrase = (phrase: any) => phrase.replace(/`[^`]*`/g, (match: any) => (match.length > 40 ? ' (code) ' : match.slice(1, -1))).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/https?:\/\/\S+/g, 'a link').replace(/(\*{1,3}|_{1,3})([^*_\n]+?)\1/g, '$2').replace(/[*#>|]+/g, ' ').replace(/\s+/g, ' ').trim();
function phraseEnd(pending: any, finished: any) {
  if (finished) return pending.length;
  let end = -1;
  for (const match of pending.matchAll(/[.!?。…](?=\s)|\n/g)) end = match.index + 1;
  if (end < 0 && pending.length > 90) for (const match of pending.matchAll(/[,;:](?=\s)/g)) if (match.index > 30) end = match.index + 1;
  return end;
}
const streamable = () => typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported?.('audio/mpeg');
// A line that gets no sound at all is asked once more after a moment.
function streamSound(text: any, lang: any) {
  const sound = { chunks: [] as Uint8Array[], done: false, failed: false, waiters: [] as any[], controller: new AbortController(), cancel() { this.controller.abort(); } };
  const wake = () => sound.waiters.splice(0).forEach(resolve => (resolve as any)());
  const attempt = async () => {
    const response = await fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ text, lang }), signal: sound.controller.signal });
    if (!response.ok) throw new Error('no sound');
    // Fish Audio could not say it, so the natural voice did: ask the server how things stand, so the person's own voice takes over.
    if (response.headers.get('X-Rex-Voice') === 'standard') void loadSpeechEngine();
    const reader = (response.body as any).getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; sound.chunks.push(value as any); wake(); }
    if (!sound.chunks.length) throw new Error('no sound');
  };
  attempt().catch(async () => { if (sound.controller.signal.aborted || sound.chunks.length) return; await new Promise(resolve => setTimeout(resolve, 1500)); await attempt(); })
    .catch(() => { sound.failed = !sound.chunks.length; }).finally(() => { sound.done = true; wake(); });
  return sound;
}
const waitFor = (sound: any) => new Promise(resolve => sound.waiters.push(resolve));
async function playStreamed(sound: any, token: any) {
  player ||= new Audio(); const audio = player; let url = '';
  const ended = new Promise(resolve => {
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
    const append = (chunk: any) => new Promise((resolve, reject) => { buffer.addEventListener('updateend', resolve, { once: true }); buffer.addEventListener('error', () => reject(new Error('append')), { once: true }); buffer.appendBuffer(chunk); });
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
function sayPhrase(phrase: any, token: any, notBefore = 0) {
  const text = cleanPhrase(phrase); if (!/[\p{L}\p{N}]/u.test(text)) return;
  const lang = language(text), chosen = chosenVoice(lang);
  const due = () => (notBefore > performance.now() ? new Promise(resolve => setTimeout(resolve, notBefore - performance.now())) : null);
  if (!viaServer(lang, chosen)) {
    void Promise.all([voiceFor(lang), due()]).then(([voice]) => { if (token !== live.token || !synth()) return; const utterance = new SpeechSynthesisUtterance(text); utterance.lang = voice?.lang || { en: 'en-US', ko: 'ko-KR', km: 'km-KH' }[lang]; if (voice) utterance.voice = voice; utterance.rate = 1.05; (synth() as any).speak(utterance); });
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
  const ask = (wait: any) => fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ text, lang, voice: chosen }), signal: AbortSignal.timeout?.(wait) })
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
async function sayHere(text: any, lang: any, token: any) {
  if (!synth() || token !== live.token) return;
  const voice = await voiceFor(lang);
  await new Promise(resolve => {
    const utterance = new SpeechSynthesisUtterance(text); utterance.lang = voice?.lang || ({ en: 'en-US', ko: 'ko-KR', km: 'km-KH' } as any)[lang]; if (voice) utterance.voice = voice; utterance.rate = 1.05;
    utterance.onend = resolve; utterance.onerror = resolve; synth()?.speak(utterance); setTimeout(resolve, 20000);
  });
}
function toolWords(tool: any, input = {}) {
  if (/^desk_(background|agent_say|room_say|room_create|rooms_all|room_manage)$/.test(tool)) return '';
  if (/^(Read|Glob|Grep|LS|NotebookRead|view_file|read_file|list_dir|grep_search|find_by_name)$/.test(tool)) return t('Let me look at the files.');
  if (/^(Bash|PowerShell|run_command)$/.test(tool)) return (input as any).description && (input as any).description.length < 70 ? `${(input as any).description.replace(/\.$/, '')}.` : t('Running a command.');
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
function sayTool(tool: any, input: any) {
  const line = toolWords(tool, input), now = Date.now(); if (!line) return;
  if (line === told.last && now - told.at < 30000) return;
  if (now - told.at < 6000 || live.pending > 1) return;
  told.at = now; told.last = line; sayPhrase(line, live.token);
}
export function speakLive({ runId, text = '', done = false, tool = '', input = {} }: any, key: any, openRunId: any) {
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
  if (done) { live.spoken.add(fingerprint(cleanPhrase(text))); if (live.spoken.size > 50) live.spoken.delete(live.spoken.values().next().value); live.said = 0; live.text = ''; }
}
export function welcome(text: any, at: any) { sayPhrase(text, live.token, at); }
export function stopLive() { live.token += 1; live.queue = Promise.resolve(); live.pending = 0; live.playing = false; live.said = 0; live.text = ''; live.runId = ''; try { synth()?.cancel(); } catch { /* no voices */ } if (player) { try { player.pause(); } catch { /* not playing */ } } }
export const speakingNow: any = () => Boolean(playing) || live.pending > 0 || speechPlaying();
export function stopSpeaking() { clearQueue(); stop(); stopLive(); }
export const readAloudButton = () => { const on = readAloudOn(); return `<button type="button" class="icon-btn read-aloud${on ? ' on' : ''}" data-action="read-aloud" aria-pressed="${on}" title="${on ? t('Replies are read aloud. Press to stop') : t('Read replies aloud')}" aria-label="${t`Read replies aloud`}">${SPEAKER}</button>`; };
let ctxToast: any = null;
export function wireSpeak(toast: any) {
  ctxToast = toast; void loadSpeechEngine();
  const engine = synth(); if (engine) { engine.getVoices(); engine.addEventListener?.('voiceschanged', () => engine.getVoices()); }
  document.addEventListener('click', event => {
    const button = (event.target as any).closest?.('[data-speak]'); if (!button) return;
    event.preventDefault(); event.stopPropagation();
    if (playing?.button === button) { clearQueue(); stop(); } else play(button);
  }, true);
  // Leaving the chat stops its voice; a reply from another agent's chat (read by name) goes on.
  window.addEventListener('hashchange', () => { openGen += 1; if (playing && !playing.other) stop(); heard.clear(); stopLive(); });
}
