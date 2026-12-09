import { useLayoutEffect, useRef, type RefObject } from 'react';

// Keeps a chat feed at its newest message while the person is at the end.
// Only the person scrolling up leaves the end. A scroll event from our own jump to the end can arrive after newer rows
// already made the feed taller; reading that as "left the end" used to stop following, so chats opened above the newest message.
export function useFollowEnd(scroller: RefObject<HTMLDivElement | null>, ready: boolean, onEnd?: (end: boolean) => void) {
  const stick = useRef(true), mark = useRef(0);
  const jump = (box: HTMLElement) => { box.scrollTop = box.scrollHeight; mark.current = box.scrollTop; };
  useLayoutEffect(() => {
    const box = scroller.current, inner = box?.querySelector<HTMLElement>('#feed-inner'); if (!box || !inner) return;
    const follow = () => { if (stick.current) jump(box); };
    follow();
    // The feed grows (new rows, pictures loading) or the box shrinks (keyboard, a sheet): stay at the end either way.
    const watch = new ResizeObserver(follow); watch.observe(inner); watch.observe(box);
    return () => watch.disconnect();
  }, []);
  // The first messages arrive: open at the newest, every time.
  useLayoutEffect(() => { const box = scroller.current; if (!ready || !box) return; stick.current = true; jump(box); onEnd?.(true); }, [ready]);
  const onScroll = () => {
    const box = scroller.current; if (!box) return;
    const end = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (end) stick.current = true; else if (box.scrollTop < mark.current - 2) stick.current = false;
    mark.current = box.scrollTop;
    onEnd?.(stick.current);
  };
  const toEnd = () => { const box = scroller.current; stick.current = true; onEnd?.(true); if (box) { mark.current = box.scrollTop; box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' }); } };
  return { onScroll, toEnd };
}
