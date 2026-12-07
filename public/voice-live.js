// Pure logic for live dictation, shared by the app (chat-composer.js) and the QA harness (test/voice-timing.mjs) so both decide alike.
// A recording is { rate, chunks, levels, liveFrom?, liveKept? }: chunks are 4096-sample Float32Array frames, levels[i] their RMS.
// The server lets an unused voice model go and a cold one holds back every live piece, so ask again after WARM_AGAIN_MS.
export const WARM_AGAIN_MS = 60000;
export const needsWarm = (last, now, language) => !last || last.language !== language || now - last.at >= WARM_AGAIN_MS;
export const LIVE_EVERY_MS = 1500, LIVE_PIECE_S = 5, LIVE_CUT_S = 2.5, VOICE_FLOOR = 0.012, PAUSE_S = 0.5, FRAME = 4096;

// The engine has no live results, so the part not yet heard is cut at a sustained pause between LIVE_CUT_S and LIVE_PIECE_S.
// One quiet chunk can be a soft syllable, and a split word cannot be repaired by the tail-only final pass: no pause means cut 0.
export function livePieces(recording, from = 0) {
  const per = FRAME / recording.rate, end = recording.chunks.length;
  if ((end - from) * per <= LIVE_PIECE_S) return { cut: 0, end };
  const first = from + Math.ceil(LIVE_CUT_S / per), last = Math.min(end, from + Math.floor(LIVE_PIECE_S / per));
  const need = Math.max(2, Math.ceil(PAUSE_S / per));
  let run = 0;
  for (let index = first; index < last; index++) {
    if ((recording.levels[index] ?? 1) < VOICE_FLOOR) { if (++run >= need) return { cut: index - need + 1, end }; }
    else run = 0;
  }
  return { cut: 0, end };
}

// Final-pass choice from liveFrom (chunk of the last committed cut) and liveKept (committed words):
//   { path: 'tail',  from, kept, tail } - a pause was committed; re-hear only the uncommitted tail (one
//                                         live window at most) and join it to the kept words.
//   { path: 'whole', from: 0, kept: '' } - nothing committed (short clip, or no pause); hear it all.
export function finalPass(recording) {
  const from = recording.liveFrom || 0, kept = (recording.liveKept || '').trim();
  const tail = from > 0 ? recording.chunks.slice(from) : [];
  if (tail.length) return { path: 'tail', from, kept, tail };
  return { path: 'whole', from: 0, kept: '', tail: recording.chunks };
}

export function audioSeconds(recording) { return recording.chunks.length * FRAME / recording.rate; }

// Long speech in one request can return only the opening words under load, so hear it in windows cut at confirmed pauses, never mid-word.
export function finalChunks(recording, maxChunks = Math.floor(LIVE_PIECE_S * recording.rate / FRAME)) {
  const n = recording.chunks.length, per = FRAME / recording.rate, windows = [];
  const need = Math.max(2, Math.ceil(PAUSE_S / per)); // frames of sustained silence that confirm a pause
  const minChunks = Math.max(1, Math.floor(LIVE_CUT_S / per)); // do not cut before this, so windows are not tiny
  let from = 0;
  while (from < n) {
    const target = Math.min(n, from + maxChunks);
    if (target >= n) { windows.push([from, n]); break; }
    // Latest confirmed pause at or before the target end (a run of `need` sub-floor frames, past minChunks).
    let cut = 0, run = 0;
    for (let index = from; index < target; index++) {
      if ((recording.levels[index] ?? 1) < VOICE_FLOOR) { if (++run === need && index - need + 1 >= from + minChunks) cut = index - need + 1; }
      else run = 0;
    }
    if (cut > from) { windows.push([from, cut]); from = cut; continue; }
    let end = n; run = 0;
    for (let index = target; index < n; index++) {
      if ((recording.levels[index] ?? 1) < VOICE_FLOOR) { if (++run === need) { end = index - need + 1; break; } }
      else run = 0;
    }
    windows.push([from, end]);
    from = end;
  }
  return windows;
}

// One overall budget for the windowed final, longer than one request's engine timeout (voice.js aborts one at 120s).
export const WINDOWED_FINAL_BUDGET_MS = 180000;
// Race a promise against the time left in a budget: on expiry it rejects with expired(), and the timer is always cleared.
export function withinBudget(promise, msLeft, expired) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(expired()), Math.max(0, msLeft)); timer.unref?.(); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// Fails closed: a window with any speech that comes back empty or rejects fails the whole final with { busy }, never a partial transcript.
export async function joinWindows(windows, voicedOf, hearOne) {
  const parts = [];
  for (const [from, to] of windows) {
    if (voicedOf(from, to) <= 0) continue;
    const text = String(await hearOne(from, to) || '').trim();
    if (!text) throw Object.assign(new Error('a spoken window came back empty'), { busy: true }); // never join a subset
    parts.push(text);
  }
  return parts.join(' ').trim();
}

// Voiced seconds only (frames at or above the speech floor), so a short phrase in long silence is measured by what was said.
export function voicedSeconds(recording) {
  const per = FRAME / recording.rate; let voiced = 0;
  for (const level of recording.levels) if ((level ?? 0) >= VOICE_FLOOR) voiced++;
  return voiced * per;
}

// Retry hint only: a cold engine can answer with just the opening words (5 of 30 words once), so a too-short final is re-heard.
// Spaceless scripts (Khmer, CJK) count characters, others words, so a full Khmer transcript is not read as one truncated word.
export const MIN_WORDS_PER_S = 0.5, MIN_CHARS_PER_S = 1.5, MIN_CHECK_S = 8;
const SPACELESS_SCRIPT = /[ក-៿぀-ヿ㐀-䶿一-鿿]/g; // Khmer, Kana, CJK ideographs
// Reach is the one measure for flagging a cut-off and for comparing candidates, so a longer string is never taken for a fuller one.
export function transcriptReach(text) {
  const trimmed = String(text || '').trim(), bare = trimmed.replace(/\s+/g, '');
  if (!bare) return 0;
  const spaceless = (trimmed.match(SPACELESS_SCRIPT) || []).length * 2 >= bare.length; // mostly a no-space script
  return spaceless ? bare.length / MIN_CHARS_PER_S : trimmed.split(/\s+/).filter(Boolean).length / MIN_WORDS_PER_S;
}
export function looksTruncated(text, voicedSeconds) {
  if (!(voicedSeconds >= MIN_CHECK_S)) return false; // too little speech to judge a cut-off
  return transcriptReach(text) < voicedSeconds;
}
// The retry wins a tie, since the engine is warmer by then; the caller still decides whether to discard the result.
export function pickFinal(first, retry, voicedSeconds) {
  const firstBad = looksTruncated(first, voicedSeconds), retryBad = looksTruncated(retry, voicedSeconds);
  if (firstBad !== retryBad) return firstBad ? retry : first;
  return transcriptReach(retry) >= transcriptReach(first) ? retry : first;
}
