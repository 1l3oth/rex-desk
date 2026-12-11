import { useEffect, useRef, useState } from 'react';

export const HOVER_OPEN_MS = 60;
export const HOVER_CLOSE_MS = 250;

// Opens on a mouse hover and stays a moment after the pointer leaves (coyote time), so a slip off the edge or the
// trip from the button to its popup does not close it. Touch and pen keep their tap; setOpen acts at once.
export function useHoverGrace(onClose?: () => void) {
  const [open, setNow] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closed = useRef(onClose); closed.current = onClose;
  const hoveredAt = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const setOpen = (value: boolean) => { clearTimeout(timer.current); setNow(value); if (!value) closed.current?.(); };
  const later = (value: boolean, wait: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => { if (value) hoveredAt.current = Date.now(); setOpen(value); }, wait); };
  // A click that lands just after the hover opened it means "open", not "close again".
  const toggle = () => setOpen(!open || Date.now() - hoveredAt.current < 500);
  const hover = {
    onPointerEnter: (event: React.PointerEvent) => { if (event.pointerType === 'mouse') later(true, open ? 0 : HOVER_OPEN_MS); },
    onPointerLeave: (event: React.PointerEvent) => { if (event.pointerType === 'mouse') later(false, HOVER_CLOSE_MS); },
  };
  return { open, setOpen, toggle, hover };
}
