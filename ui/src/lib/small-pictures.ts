// Small still pictures: each file is read, made small and kept once, and only while its place is in view. A place of 80 points never
// holds a full screenshot, and a film (a moving webp, gif or png) stands still in it: its first picture is the small one.

/** What a small place shows: its address, and whether the file itself moves. */
export type Small = { url: string; moves: boolean };
type Kept = Small & { users: number };
type Making = { done: Promise<Small>; wanted: number; /** Out of view before its turn came. */ leave: () => boolean };

const MOST_KEPT = 400, AT_ONCE = 2, STEP = 32, LONGEST = 30_000;
const kept = new Map<string, Kept>(), making = new Map<string, Making>();
// A drawing of lines has no size of its own to save.
const isDrawing = (src: string) => /\.svg(?:$|[?#&])/i.test(src);
// The files of a project change under the same address, so theirs are kept only while somebody shows them.
const mayChange = (src: string) => /^\/api\/(?:files|storage)\//.test(src);

/** How wide a small picture has to be: most pictures are wider than high, and none may look soft in its place. */
export function widthFor(wide: number, high: number, sharp: number) {
  return Math.max(1, Math.ceil(Math.max(wide, high * 16 / 9) * Math.min(sharp, 3) / STEP)) * STEP;
}

const has = (head: Uint8Array, word: string) => new TextDecoder('latin1').decode(head).includes(word);
/** Does this file move? Its first bytes say it. */
export function isFilm(head: Uint8Array) {
  const start = new TextDecoder('latin1').decode(head.subarray(0, 16));
  if (start.startsWith('GIF8')) return has(head, 'NETSCAPE2.0');
  if (start.startsWith('RIFF') && start.endsWith('WEBPVP8X')) return Boolean((head[20] || 0) & 2);
  return start.slice(1, 4) === 'PNG' && has(head, 'acTL');
}

async function drawn(file: Blob, wide: number, high: number) {
  let picture = await createImageBitmap(file, { resizeWidth: wide, resizeQuality: 'high' });
  // Wider than most: the height decides.
  if (picture.height < high) { picture.close(); picture = await createImageBitmap(file, { resizeHeight: high, resizeQuality: 'high' }); }
  const canvas = document.createElement('canvas'); canvas.width = picture.width; canvas.height = picture.height;
  canvas.getContext('2d', { willReadFrequently: true })?.drawImage(picture, 0, 0); picture.close();
  const small = await new Promise<Blob | null>(done => { canvas.toBlob(done, 'image/webp', 0.88); });
  if (!small) throw new Error('The small picture could not be made.');
  return URL.createObjectURL(small);
}
async function made(src: string, wide: number, high: number): Promise<Small> {
  const answer = await fetch(src, { signal: AbortSignal.timeout(LONGEST) }); if (!answer.ok) throw new Error(`${answer.status}`);
  const file = await answer.blob(), moves = isFilm(new Uint8Array(await file.slice(0, 65_536).arrayBuffer()));
  return { url: await drawn(file, wide, high), moves };
}

// In line, two at a time, so a long list never makes the window wait.
const line: (() => void)[] = []; let busy = 0;
function next() { while (busy < AT_ONCE && line.length) { busy += 1; line.shift()?.(); } }
function inLine(work: () => Promise<Small>): Making {
  let start = () => {};
  const done = new Promise<Small>((resolve, reject) => { start = () => { void work().then(resolve, reject).finally(() => { busy -= 1; next(); }); }; });
  line.push(start); next();
  return { done, wanted: 0, leave: () => { const at = line.indexOf(start); if (at >= 0) line.splice(at, 1); return at >= 0; } };
}
function makingOf(key: string, work: () => Promise<Small>) {
  const there = making.get(key); if (there) return there;
  const one = inLine(work); making.set(key, one);
  one.done.then(small => { kept.set(key, { ...small, users: 0 }); }).catch(() => undefined).finally(() => { making.delete(key); });
  return one;
}

function tidy() {
  for (const [key, one] of kept) {
    if (kept.size <= MOST_KEPT) return;
    if (!one.users) { kept.delete(key); URL.revokeObjectURL(one.url); }
  }
}
function letGo(key: string, src: string) {
  const one = kept.get(key); if (!one) return;
  one.users -= 1;
  if (!one.users && mayChange(src)) { kept.delete(key); URL.revokeObjectURL(one.url); }
  tidy();
}

/** Shows the small picture of a file through `show`. When it cannot be made, the file itself, as before. Gives back how to let it go. */
export function showSmall(src: string, place: { wide: number; high: number }, show: (small: Small) => void) {
  const wide = widthFor(place.wide, place.high, devicePixelRatio), high = Math.ceil(place.high * Math.min(devicePixelRatio, 3)), key = `${wide} ${high > wide ? high : ''} ${src}`;
  let gone = false, holds = false, work: Making | null = null;
  const take = () => {
    const one = kept.get(key); if (!one || gone) return false;
    // Used last stands last, so the one nobody looked at for long goes first.
    kept.delete(key); kept.set(key, one); one.users += 1; holds = true; show(one); return true;
  };
  const full = () => { if (!gone) show({ url: src, moves: false }); };
  if (isDrawing(src)) full();
  else if (!take()) {
    work = makingOf(key, () => made(src, wide, high)); work.wanted += 1;
    work.done.then(() => { if (!take()) full(); }, full);
  }
  return () => {
    if (gone) return;
    gone = true; if (holds) letGo(key, src);
    if (work && !holds) { work.wanted -= 1; if (!work.wanted && work.leave()) making.delete(key); }
  };
}
