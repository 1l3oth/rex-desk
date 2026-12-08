export const WARM_AGAIN_MS = 60000;
export const needsWarm = (last, now, language) => !last || last.language !== language || now - last.at >= WARM_AGAIN_MS;
export const LIVE_EVERY_MS = 1500, LIVE_PIECE_S = 5, LIVE_CUT_S = 2.5, VOICE_FLOOR = 0.012, PAUSE_S = 0.5, FRAME = 4096;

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

export function finalPass(recording) {
  const from = recording.liveFrom || 0, kept = (recording.liveKept || '').trim();
  const tail = from > 0 ? recording.chunks.slice(from) : [];
  if (tail.length) return { path: 'tail', from, kept, tail };
  return { path: 'whole', from: 0, kept: '', tail: recording.chunks };
}

export function audioSeconds(recording) { return recording.chunks.length * FRAME / recording.rate; }

export function finalChunks(recording, maxChunks = Math.floor(LIVE_PIECE_S * recording.rate / FRAME)) {
  const n = recording.chunks.length, per = FRAME / recording.rate, windows = [];
  const need = Math.max(2, Math.ceil(PAUSE_S / per));
  const minChunks = Math.max(1, Math.floor(LIVE_CUT_S / per));
  let from = 0;
  while (from < n) {
    const target = Math.min(n, from + maxChunks);
    if (target >= n) { windows.push([from, n]); break; }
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

export const WINDOWED_FINAL_BUDGET_MS = 180000;
export function withinBudget(promise, msLeft, expired) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(expired()), Math.max(0, msLeft)); timer.unref?.(); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

export async function joinWindows(windows, voicedOf, hearOne) {
  const parts = [];
  for (const [from, to] of windows) {
    if (voicedOf(from, to) <= 0) continue;
    const text = String(await hearOne(from, to) || '').trim();
    if (!text) throw Object.assign(new Error('a spoken window came back empty'), { busy: true });
    parts.push(text);
  }
  return parts.join(' ').trim();
}

export function voicedSeconds(recording) {
  const per = FRAME / recording.rate; let voiced = 0;
  for (const level of recording.levels) if ((level ?? 0) >= VOICE_FLOOR) voiced++;
  return voiced * per;
}

export const MIN_WORDS_PER_S = 0.5, MIN_CHARS_PER_S = 1.5, MIN_CHECK_S = 8;
const SPACELESS_SCRIPT = /[ក-៿぀-ヿ㐀-䶿一-鿿]/g;
export function transcriptReach(text) {
  const trimmed = String(text || '').trim(), bare = trimmed.replace(/\s+/g, '');
  if (!bare) return 0;
  const spaceless = (trimmed.match(SPACELESS_SCRIPT) || []).length * 2 >= bare.length;
  return spaceless ? bare.length / MIN_CHARS_PER_S : trimmed.split(/\s+/).filter(Boolean).length / MIN_WORDS_PER_S;
}
export function looksTruncated(text, voicedSeconds) {
  if (!(voicedSeconds >= MIN_CHECK_S)) return false;
  return transcriptReach(text) < voicedSeconds;
}
export function pickFinal(first, retry, voicedSeconds) {
  const firstBad = looksTruncated(first, voicedSeconds), retryBad = looksTruncated(retry, voicedSeconds);
  if (firstBad !== retryBad) return firstBad ? retry : first;
  return transcriptReach(retry) >= transcriptReach(first) ? retry : first;
}
