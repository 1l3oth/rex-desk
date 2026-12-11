import { forwardRef, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const PHONE = '(max-width: 640px)';

// A popup over the message box, drawn on the page body: the glass box's blur would otherwise trap it inside the box.
// Above its button on a computer, a sheet along the bottom on a phone.
export const FloatPop = forwardRef<HTMLDivElement, { anchor: React.RefObject<HTMLElement | null>; className: string; id?: string; role?: string; label?: string; children: ReactNode }>(
  function FloatPop({ anchor, className, id, role, label, children }, ref) {
    const own = useRef<HTMLDivElement | null>(null);
    useLayoutEffect(() => {
      const pop = own.current, button = anchor.current; if (!pop || !button) return;
      const place = () => {
        if (matchMedia(PHONE).matches) { pop.style.left = ''; pop.style.bottom = ''; return; }
        const rect = button.getBoundingClientRect();
        pop.style.left = `${Math.max(12, Math.min(rect.left, innerWidth - pop.offsetWidth - 12))}px`;
        pop.style.bottom = `${innerHeight - rect.top + 10}px`;
      };
      place();
      const watch = new ResizeObserver(place); watch.observe(pop); watch.observe(document.body);
      return () => watch.disconnect();
    }, [anchor]);
    const setRef = (node: HTMLDivElement | null) => { own.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node; };
    return createPortal(<div ref={setRef} className={`float-pop ${className}`} id={id} role={role} aria-label={label}>{children}</div>, document.body);
  },
);
