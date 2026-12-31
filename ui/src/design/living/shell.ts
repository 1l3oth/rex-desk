import './shell.css';

// The page around the two moods: it builds the same document twice and tells both what to wear. No server, no internet: everything is in this file.
type Kept = { css: string; app: string; words: Record<string, Record<string, string>>; skins: [string, string][] };
type Wish = { theme: string; skin: string; lang: string; wide: string };
const kept = (): Kept => {
  const read = (id: string) => document.getElementById(id)?.textContent || '';
  return { css: read('rex-css'), app: read('rex-app'), ...JSON.parse(read('rex-words')) as Pick<Kept, 'words' | 'skins'> };
};
const { css, app, words, skins } = kept(), wish: Wish = { theme: 'dark', skin: 'midnight', lang: 'en', wide: 'computer' };
const frames = [...document.querySelectorAll<HTMLIFrameElement>('iframe')], heights = new Map<Window, number[]>(), ready = new Set<Window>();
const WIDTH: Record<string, number> = { computer: 800, phone: 390 };

function wear() {
  document.documentElement.dataset.wide = wish.wide;
  Object.assign(document.documentElement.dataset, { theme: wish.theme, skin: wish.skin, calm: 'off' });
  for (const [index, frame] of frames.entries()) {
    const there = frame.contentWindow; if (!there || !ready.has(there)) continue;
    there.postMessage({ living: 'wear', theme: wish.theme, skin: wish.skin, lang: wish.lang, words: words[wish.lang] || {}, calm: index === 1 }, '*');
  }
}
/** The frames are drawn at the width of a real window and made smaller to stand beside each other. */
function fit() {
  const both = frames.map(frame => heights.get(frame.contentWindow as Window) || []), count = Math.max(0, ...both.map(one => one.length));
  const parts = Array.from({ length: count }, (_, index) => Math.ceil(Math.max(...both.map(one => one[index] || 0))));
  const high = parts.reduce((sum, part) => sum + part + 12 + 32, 20);
  for (const frame of frames) {
    const room = frame.parentElement?.clientWidth || WIDTH.computer, wide = wish.wide === 'phone' ? WIDTH.phone : Math.max(room, WIDTH.computer), scale = Math.min(1, room / wide);
    Object.assign(frame.style, { width: `${wide}px`, height: `${high}px`, transform: `scale(${scale})` });
    if (frame.parentElement) Object.assign(frame.parentElement.style, { height: `${high * scale}px`, maxWidth: wish.wide === 'phone' ? `${WIDTH.phone}px` : '' });
    frame.contentWindow?.postMessage({ living: 'even', parts }, '*');
  }
}
addEventListener('message', ({ data, source }: MessageEvent<{ living?: string; parts?: number[] } | null>) => {
  const from = frames.find(frame => frame.contentWindow === source)?.contentWindow; if (!from || !data) return;
  if (data.living === 'ready') { ready.add(from); wear(); }
  if (data.living === 'heights' && data.parts) { heights.set(from, data.parts); fit(); }
});
addEventListener('resize', fit);

const skinBox = document.querySelector<HTMLSelectElement>('[data-wish=skin]');
for (const [value, name] of skins) skinBox?.append(new Option(name, value));
for (const box of document.querySelectorAll<HTMLSelectElement>('[data-wish]')) box.addEventListener('change', () => { Object.assign(wish, { [String(box.dataset.wish)]: box.value }); wear(); fit(); });

const close = '</scr' + 'ipt>';
const page = `<!doctype html><html lang="en" data-theme="dark" data-skin="midnight" data-calm="off">`
  + `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head>`
  + `<body><div id="root"></div><script type="module">${app}${close}</body></html>`;
for (const frame of frames) frame.srcdoc = page;
wear();
