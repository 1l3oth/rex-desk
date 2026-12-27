import { useEffect, useRef } from 'react';

// It opens by itself or under a finger that taps twice: the first moment takes no press.
export const SETTLE_MS = 600;

/** A box that stands in front of everything: it has the focus, the keys stay inside it, and Escape or a press beside it put it away. */
export function useInFront(onAway: () => void) {
  const box = useRef<HTMLDivElement>(null), since = useRef(0);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null; since.current = Date.now(); box.current?.focus();
    return () => before?.focus?.();
  }, []);
  const settled = () => since.current > 0 && Date.now() - since.current >= SETTLE_MS;
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); onAway(); return; }
    if (event.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>('button') || [])], edge = event.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge || (event.shiftKey && document.activeElement === box.current)) { event.preventDefault(); (event.shiftKey ? all[all.length - 1] : all[0])?.focus(); }
  };
  const onMouseDown = (event: React.MouseEvent) => { if (event.target === event.currentTarget && settled()) onAway(); };
  return { box, settled, back: { className: 'dialog-back pd-back', role: 'presentation', onMouseDown, onKeyDown } };
}
