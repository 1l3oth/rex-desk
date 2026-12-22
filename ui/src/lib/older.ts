import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

// Scrolling up a chat or a group chat: older messages come in by themselves a while before the person reaches the top, and the
// line being read stays where it is. Safari never holds that place itself, and no browser does at the very top.
const AHEAD = 900;

// In the feed's own pixels: the text size setting zooms the page, and a rectangle comes back zoomed.
const topOf = (box: HTMLElement, row: Element) => { const edge = box.getBoundingClientRect(); return (row.getBoundingClientRect().top - edge.top) / (edge.height / box.offsetHeight || 1) + box.scrollTop; };
// The rows on screen, the first one first; inside an open list of steps that began above, its steps. More than one, because the row
// of steps at the very top is drawn anew when the steps before it join it.
function onScreen(box: HTMLElement) {
  const { top, bottom } = box.getBoundingClientRect(), seen = (row: Element) => { const at = row.getBoundingClientRect(); return at.height > 0 && at.bottom > top + 1 && at.top < bottom; };
  const rows = [...box.querySelectorAll('.feed-flow > :not(.load-earlier)')].filter(seen), [first] = rows; if (!first) return [];
  return first.getBoundingClientRect().top < top && first.matches('.steps') ? [...[...first.querySelectorAll('li.step:not(.behind)')].filter(seen), ...rows.slice(1), first] : rows;
}

// hold() is called right before older rows go on screen; `drawn` changes when they are.
export function useHold(scroller: RefObject<HTMLDivElement | null>, drawn: unknown) {
  const held = useRef<{ rows: { row: Element; at: number }[]; anchor: string } | null>(null);
  const hold = useCallback(() => {
    const box = scroller.current; if (!box) return;
    held.current = { rows: onScreen(box).map(row => ({ row, at: topOf(box, row) })), anchor: held.current?.anchor ?? box.style.overflowAnchor };
    box.style.overflowAnchor = 'none';
  }, [scroller]);
  useLayoutEffect(() => {
    const box = scroller.current, was = held.current; held.current = null; if (!box || !was) return;
    const kept = was.rows.find(item => item.row.isConnected), moved = kept ? topOf(box, kept.row) - kept.at : 0; if (moved) box.scrollTop += moved;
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
