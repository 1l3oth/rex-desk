import { useEffect, useRef, useState } from 'react';
import { showSmall, type Small } from '../lib/small-pictures';

// Nothing yet: the place keeps its size, and no "broken picture" shows.
const EMPTY = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const NEAR = '120px';
type Props = { src: string; alt: string; className?: string; draggable?: boolean; onError?: () => void };

/** Is this place in view, or almost? Asked once: what was seen stays. */
function useSeen(box: React.RefObject<HTMLElement | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = box.current; if (!node || seen) return;
    const watch = new IntersectionObserver(rows => { if (rows.some(row => row.isIntersecting)) setSeen(true); }, { rootMargin: NEAR });
    watch.observe(node); return () => watch.disconnect();
  }, [box, seen]);
  return seen;
}
/** Is the mouse or the keyboard on the button around the picture? */
function useOver(box: React.RefObject<HTMLElement | null>, wanted: boolean) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const node = box.current?.closest('a, button') || box.current; if (!node || !wanted) return;
    const on = (event: Event) => { if (!(event instanceof PointerEvent) || event.pointerType === 'mouse') setOver(true); }, off = () => setOver(false);
    const pairs = [['pointerenter', on], ['pointermove', on], ['focusin', on], ['pointerleave', off], ['focusout', off]] as const;
    for (const [name, work] of pairs) node.addEventListener(name, work);
    return () => { for (const [name, work] of pairs) node.removeEventListener(name, work); };
  }, [box, wanted]);
  return over;
}

/** A file as a small picture in a list. It is a small still one, made once; the file itself opens with a press. A film plays while the pointer is on it. */
export function SmallPicture({ src, alt, className, draggable, onError }: Props) {
  const box = useRef<HTMLImageElement>(null), seen = useSeen(box), [small, setSmall] = useState<Small & { of: string } | null>(null);
  useEffect(() => {
    const node = box.current; if (!seen || !node) return;
    return showSmall(src, { wide: node.clientWidth, high: node.clientHeight }, one => setSmall({ ...one, of: src }));
  }, [src, seen]);
  const mine = small?.of === src ? small : null, over = useOver(box, Boolean(mine?.moves));
  const still = mine?.url || EMPTY, shown = over ? src : still;
  return <img ref={box} className={className} src={shown} alt={alt} draggable={draggable} data-small={mine ? 'ready' : ''} onError={() => { if (shown === src) onError?.(); }} />;
}
