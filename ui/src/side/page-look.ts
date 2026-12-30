import { useEffect, useRef } from 'react';
import { lookAt, useLooks } from './made-wire';
import type { Colour, Size } from './types';

// A running page of this computer hears the look of Rex Desk: when it is loaded, when it asks, and at every change (the guide in
// src/widget-guide.js has the lines for it). Our empty page around it is of the same window, so nothing in there has to pass it on.
type Asks = { rex?: number; kind?: string } | null;
const inOurs = (frame: HTMLIFrameElement | null) => frame?.contentDocument?.querySelector('iframe') || null;
const GROUND = 'var(--solid)';

function tell(frame: HTMLIFrameElement | null, size: Size) {
  const ours = frame?.contentDocument, page = inOurs(frame), place = frame?.parentElement;
  if (!ours || !page || !place) return;
  const { look, ...rest } = lookAt(place, size), drop = place.appendChild(document.createElement('i'));
  drop.style.color = GROUND; const ground = getComputedStyle(drop).color; drop.remove();
  // With this the page's own prefers-color-scheme follows too, where the browser hands it down.
  ours.documentElement.style.colorScheme = rest.dark ? 'dark' : 'light';
  // Only to the address the person allowed.
  page.contentWindow?.postMessage({ rex: 1, look: { ...look, ground }, ...rest }, new URL(page.src).origin);
}

export function usePageLook(size: Size, colour: Colour) {
  const frame = useRef<HTMLIFrameElement>(null), looks = useLooks(), ready = useRef(false), now = useRef(size);
  useEffect(() => { now.current = size; if (ready.current) tell(frame.current, size); }, [size, colour, looks]);
  useEffect(() => {
    let queued = 0;
    const hear = (event: MessageEvent<Asks>) => {
      const page = inOurs(frame.current);
      if (!page || event.source !== page.contentWindow || event.origin !== new URL(page.src).origin || event.data?.rex !== 1 || event.data.kind !== 'look') return;
      ready.current = true;
      // However often it asks, one answer for each picture is enough.
      queued ||= requestAnimationFrame(() => { queued = 0; tell(frame.current, now.current); });
    };
    addEventListener('message', hear);
    return () => { removeEventListener('message', hear); cancelAnimationFrame(queued); };
  }, []);
  // It may load itself again, so its own frame is listened to as well.
  const loaded = () => { const again = () => tell(frame.current, now.current); ready.current = true; inOurs(frame.current)?.addEventListener('load', again); again(); };
  return { frame, loaded };
}
