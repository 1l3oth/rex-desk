import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { calm, less } from '../../lib/calm';
import { fadeIn, move } from './moves';

type Shown = { id: string; node: ReactNode; key: number };
type SwapProps = { id: string; ms: number; into: string; away: string; className: string; children: ReactNode; status?: boolean };
function Side({ away, into, ms, leaves, first, done, children }: { away: string; into: string; ms: number; leaves: boolean; first: boolean; done: () => void; children: ReactNode }) {
  const node = useRef<HTMLSpanElement>(null), gone = useRef(done);
  useLayoutEffect(() => { gone.current = done; });
  useLayoutEffect(() => {
    if (!node.current || first) return;
    if (calm()) fadeIn(node.current); else move(node.current, [{ opacity: 0, transform: into }, { opacity: 1, transform: 'none' }], { duration: ms });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- it comes once
  useLayoutEffect(() => {
    if (!leaves || !node.current) return;
    const over = () => gone.current(), run = calm() ? null : move(node.current, [{ opacity: 0, transform: away }], { duration: ms * 0.72, fill: 'forwards' });
    if (run) run.finished.then(over, over); else over();
  }, [leaves]); // eslint-disable-line react-hooks/exhaustive-deps -- it goes once
  return <span ref={node} aria-hidden={leaves || undefined}>{children}</span>;
}
/** One thing at a time: a new one comes in while the old one is still leaving. */
export function Swap({ id, ms, into, away, className, children, status = false }: SwapProps) {
  const [now, setNow] = useState<Shown>({ id, node: children, key: 0 }), [old, setOld] = useState<Shown[]>([]);
  if (now.id !== id) { setOld(less() ? [] : [...old, now].slice(-2)); setNow({ id, node: children, key: now.key + 1 }); }
  return (
    <span className={className} role={status ? 'status' : undefined}>
      {[...old, { ...now, node: children }].map(one => (
        <Side key={one.key} into={into} away={away} ms={ms} first={one.key === 0} leaves={one.key !== now.key} done={() => setOld(list => list.filter(item => item.key !== one.key))}>{one.node}</Side>
      ))}
    </span>
  );
}
