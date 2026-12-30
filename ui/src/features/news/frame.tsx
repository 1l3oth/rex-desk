import { useLayoutEffect, useRef, useState } from 'react';
import { still } from '../../lib/calm';
import { t } from '../../lib/i18n';
import { openAddress } from '../../lib/open-address';
import { isDark, useLooks } from '../../side/made-wire';
import { copyCode, withCode } from './code';
import type { News } from './data';

interface Said { rex?: number; kind?: string; shows?: unknown; height?: unknown; url?: unknown; code?: unknown }
const COLOURS = { ink: '--ink', muted: '--muted', accent: '--accent', 'accent-ink': '--accent-ink', good: '--good', warn: '--warn', bad: '--bad', line: '--line', ground: '--solid' };
/** The person's own colours, worked out: the frame cannot see ours. */
function coloursIn(box: HTMLElement) {
  const drop = box.appendChild(document.createElement('i'));
  const list = Object.entries(COLOURS).map(([name, from]) => { drop.style.color = `var(${from})`; return [name, getComputedStyle(drop).color]; });
  drop.remove(); return Object.fromEntries(list) as Record<string, string>;
}
const isCode = (code: unknown): code is string => typeof code === 'string' && /^[\w-]{2,40}$/.test(code);

/** shows: there is something to see in it. height: of its content, in px. */
export interface Told { shows: boolean; height: number }
/**
 * The HTML of a banner in its locked frame (src/news-page.js). The frame belongs to nobody's address, runs only our own small script
 * (public/news/frame.js) and loads only our own pictures. What comes out of it is a wish, and only one of these few.
 */
export function Frame({ item, ready, grown }: { item: News; ready: (told: Told) => void; grown: (height: number) => void }) {
  const box = useRef<HTMLIFrameElement>(null), looks = useLooks(), dark = isDark();
  const [src] = useState(() => `/api/news/${item.id}/page?${String(new URLSearchParams({ lang: item.lang, dark: dark ? '1' : '0', rev: String(item.rev) }))}`);
  const dress = () => {
    const frame = box.current; if (!frame?.parentElement) return;
    frame.contentWindow?.postMessage({ rex: 1, look: coloursIn(frame.parentElement), dark: isDark(), still: still(), copied: t('Copied') }, '*');
  };
  useLayoutEffect(() => {
    const on: Record<string, (said: Said) => void> = {
      here: dress,
      ready: said => ready({ shows: said.shows === true, height: Number(said.height) || 0 }),
      height: said => { const height = Number(said.height); if (height > 0) grown(height); },
      open: said => { if (typeof said.url === 'string' && said.url.startsWith('https://')) openAddress(said.url); },
      copy: said => { if (isCode(said.code)) void copyCode(said.code); },
      use: said => { if (isCode(said.code)) void withCode(said.code); },
    };
    const hear = ({ source, data }: MessageEvent<Said | null>) => {
      if (source && source === box.current?.contentWindow && data?.rex === 1 && data.kind && Object.hasOwn(on, data.kind)) on[data.kind](data);
    };
    addEventListener('message', hear);
    return () => removeEventListener('message', hear);
  });
  useLayoutEffect(dress, [looks]);
  return <iframe ref={box} src={src} title={item.title} sandbox="allow-scripts" referrerPolicy="no-referrer" style={{ colorScheme: dark ? 'dark' : 'light' }} />;
}
