import { useLayoutEffect, useRef, type RefObject } from 'react';
import { chatPath, placeAtLoad, rememberPlace } from './last-chat';

// Keeps a chat feed at its newest message while the person is at the end.
// Only the person (wheel, touch, keys, the scrollbar) leaves the end. The browser also moves the feed up by itself: it keeps
// the rows in view when the oldest rows leave the loaded window of a long chat, and it clamps when the feed gets shorter.
// Reading those moves as "scrolled up" stopped following, so long chats opened and stayed above the newest message.
const KEYS = new Set(['ArrowUp', 'PageUp', 'Home', 'ArrowDown', 'PageDown', 'End', ' ']);
// The free space between the last row and the message box (.feed-inner in components/chat/head.css).
const UNDER_BOX = 12;
export function useFollowEnd(scroller: RefObject<HTMLDivElement | null>, ready: boolean, onEnd?: (end: boolean) => void, remember = false) {
  const stick = useRef(true), mark = useRef(0), touched = useRef(0), held = useRef(false);
  const open = useRef(false);
  // data-end says it to those who make the chat longer and glide with it (ui/src/design/line/moves.ts).
  const pin = (box: HTMLElement, on: boolean) => { stick.current = on; box.style.overflowAnchor = on ? 'none' : ''; if (open.current) box.dataset.end = on ? 'on' : ''; };
  // data-bare: the chat stands at its very end, so nothing of it lies under the message box (styles/glass.css takes the blur of the box away then).
  const bare = (box: HTMLElement) => { box.toggleAttribute('data-bare', box.scrollHeight - box.scrollTop - box.clientHeight <= UNDER_BOX); };
  const jump = (box: HTMLElement) => { box.scrollTop = box.scrollHeight; mark.current = box.scrollTop; bare(box); };
  useLayoutEffect(() => {
    const box = scroller.current, inner = box?.querySelector<HTMLElement>('#feed-inner'); if (!box || !inner) return;
    pin(box, stick.current);
    const follow = () => { if (stick.current) jump(box); else bare(box); };
    follow();
    // The feed grows (new rows, pictures loading), the box shrinks (keyboard, a sheet), or the floating message box gets taller and
    // pads the feed's bottom (a border-box size, so padding counts): stay at the end every time.
    const watch = new ResizeObserver(follow); watch.observe(inner, { box: 'border-box' }); watch.observe(box);
    const touch = () => { touched.current = performance.now(); };
    const key = (event: KeyboardEvent) => { if (KEYS.has(event.key)) touch(); };
    const down = (event: PointerEvent) => { if (event.target === box) { held.current = true; touch(); } };
    const up = () => { if (held.current) { held.current = false; touch(); } };
    // The person unrolled something to read it: the chat stays there when its end went out of sight.
    const read = () => { pin(box, box.scrollHeight - box.scrollTop - box.clientHeight < 80); onEnd?.(stick.current); };
    box.addEventListener('rex-read', read);
    box.addEventListener('wheel', touch, { passive: true }); box.addEventListener('touchmove', touch, { passive: true });
    box.addEventListener('pointerdown', down); window.addEventListener('pointerup', up); window.addEventListener('keydown', key);
    return () => {
      watch.disconnect(); box.removeEventListener('rex-read', read);
      box.removeEventListener('wheel', touch); box.removeEventListener('touchmove', touch);
      box.removeEventListener('pointerdown', down); window.removeEventListener('pointerup', up); window.removeEventListener('keydown', key);
    };
  }, []);
  // The first messages arrive: open at the newest, except the chat a reload brings back, which goes back to where it was read.
  useLayoutEffect(() => {
    const box = scroller.current; if (!ready || !box) return;
    open.current = true;
    const back = remember ? placeAtLoad(chatPath()) : 0;
    if (back > 80) { pin(box, false); box.scrollTop = Math.max(0, box.scrollHeight - box.clientHeight - back); mark.current = box.scrollTop; onEnd?.(false); return; }
    pin(box, true); jump(box); onEnd?.(true);
  }, [ready]);
  const onScroll = () => {
    const box = scroller.current; if (!box) return;
    const end = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    const person = held.current || performance.now() - touched.current < 1000;
    if (end) pin(box, true);
    else if (box.scrollTop < mark.current - 2) { if (person) pin(box, false); else if (stick.current) jump(box); }
    mark.current = box.scrollTop; bare(box);
    if (remember) rememberPlace(chatPath(), stick.current ? 0 : box.scrollHeight - box.scrollTop - box.clientHeight);
    onEnd?.(stick.current);
  };
  const toEnd = () => { const box = scroller.current; if (!box) return; pin(box, true); onEnd?.(true); mark.current = box.scrollTop; box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' }); };
  return { onScroll, toEnd };
}
