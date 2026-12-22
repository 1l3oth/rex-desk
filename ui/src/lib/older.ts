import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

// Scrolling up a chat or a group chat: older messages come in by themselves a while before the person reaches the top, and the
// line being read stays where it is. Safari never holds that place itself, and no browser does at the very top.
const AHEAD = 900;

// In the feed's own pixels: the text size setting zooms the page, and a rectangle comes back zoomed.
const topOf = (box: HTMLElement, row: Element) => { const edge = box.getBoundingClientRect(); return (row.getBoundingClientRect().top - edge.top) / (edge.height / box.offsetHeight || 1) + box.scrollTop; };
// The first row on screen; inside an open list of steps that began above, the first step on screen.
function firstSeen(box: HTMLElement) {
  const edge = box.getBoundingClientRect().top, seen = (row: Element) => { const at = row.getBoundingClientRect(); return at.height > 0 && at.bottom > edge + 1; };
  const row = [...box.querySelectorAll('.feed-flow > :not(.load-earlier)')].find(seen); if (!row) return null;
  if (row.getBoundingClientRect().top >= edge || !row.matches('.steps')) return row;
  return [...row.querySelectorAll('li.step:not(.behind)')].find(seen) || row;
}

// hold() is called right before older rows go on screen; `drawn` changes when they are.
export function useHold(scroller: RefObject<HTMLDivElement | null>, drawn: unknown) {
  const held = useRef<{ row: Element; at: number; anchor: string } | null>(null);
  const hold = useCallback(() => {
    const box = scroller.current, row = box && firstSeen(box); if (!box || !row) return;
    held.current = { row, at: topOf(box, row), anchor: held.current?.anchor ?? box.style.overflowAnchor };
    box.style.overflowAnchor = 'none';
  }, [scroller]);
  useLayoutEffect(() => {
    const box = scroller.current, was = held.current; held.current = null; if (!box || !was) return;
    if (was.row.isConnected) { const moved = topOf(box, was.row) - was.at; if (moved) box.scrollTop += moved; }
    requestAnimationFrame(() => { if (!held.current && box.style.overflowAnchor === 'none') box.style.overflowAnchor = was.anchor; });
  }, [drawn, scroller]);
  return hold;
}

// Puts `load` to work while the mark (a row above the oldest one) is near the screen. next: changes with every part that came in.
export function useNear(mark: RefObject<Element | null>, on: boolean, next: unknown, load: () => Promise<unknown>, ahead = AHEAD) {
  const [busy, setBusy] = useState(false), [tries, setTries] = useState(0), latest = useRef(load), running = useRef(false); latest.current = load;
  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true; setBusy(true);
    // A read that failed is tried again after a moment, while the person still waits there.
    try { await latest.current(); } catch { await new Promise(resolve => { setTimeout(resolve, 2000); }); setTries(count => count + 1); }
    finally { running.current = false; setBusy(false); }
  }, []);
  useEffect(() => {
    const row = mark.current; if (!on || busy || !row) return;
    const watch = new IntersectionObserver(seen => { if (seen.some(item => item.isIntersecting)) void run(); }, { root: row.closest('#feed'), rootMargin: `${ahead}px 0px ${ahead}px 0px` });
    watch.observe(row); return () => watch.disconnect();
  }, [mark, on, busy, next, tries, run, ahead]);
  return { busy, run };
}
