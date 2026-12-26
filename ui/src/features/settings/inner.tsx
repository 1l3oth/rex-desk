import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import '../../styles/settings-inner.css';

const LINES = {
  passkey: 'M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 10v1M15 10v1M12 9.500V13h-1M9 15.600c1.800 1.400 4.200 1.400 6 0',
  phone: 'M9 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 18h2',
  list: 'M5 6h14M5 12h14M5 18h9',
  computer: 'M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 20h8M12 16v4',
  lock: 'M6.500 10.500h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 10.500v-3a4 4 0 0 1 8 0v3',
  key: 'M12 15.500a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM11 12.500 19.500 4M16 7.500l2.500 2.500',
  warn: 'M12 4 2.500 20h19zM12 10v4M12 17v.01',
  off: 'M12 3.500v8M7 6.500a7.500 7.500 0 1 0 10 0',
  shield: 'M12 3.500 5 6v5.500c0 4.300 2.900 7.300 7 9 4.100-1.700 7-4.700 7-9V6z',
};
export type LineName = keyof typeof LINES;
export const Line = ({ name, size = 20 }: { name: LineName; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={LINES[name]} /></svg>;

/** A page inside a Settings tab: the way back on top (none where there is nothing to go back to), a title, a line under it, then headings and boxes of rows. */
export function Inner({ feature, back, onBack, title, lead, children }: { feature: string; back?: string; onBack?: () => void; title: string; lead?: ReactNode; children: ReactNode }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.closest('[data-st-panel]')?.scrollTo({ top: 0 }); head.current?.focus({ preventScroll: true }); }, []);
  return <>
    {back ? <button type="button" className="in-back" data-do="back" onClick={onBack}><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>{back}</button> : null}
    <h2 ref={head} className="in-title" tabIndex={-1} data-feature={feature}>{title}</h2>
    {lead ? <p className="in-lead">{lead}</p> : null}
    {children}
  </>;
}
/** One thing in a box: its picture, what it is, how it stands, and what can be done with it. */
export const Row = ({ line, mark, title, text, children }: { line?: LineName; mark?: ReactNode; title: ReactNode; text?: ReactNode; children?: ReactNode }) =>
  <div className="st-account in-row"><span className="in-mark">{mark ?? (line ? <Line name={line} /> : null)}</span><span><b>{title}</b>{text ? <small>{text}</small> : null}</span>{children}</div>;
// A page that can only be looked at (a phone, for what is changed at the computer) draws no buttons in its rows.
export const LookOnly = createContext(false);
export function Do({ id, onClick, busy, label, children }: { id: string; onClick: () => void; busy?: boolean; label?: string; children: ReactNode }) {
  return useContext(LookOnly) ? null : <button type="button" className="btn small" data-do={id} aria-label={label} aria-disabled={busy || undefined} onClick={() => { if (!busy) onClick(); }}>{children}</button>;
}
/** One press at a time: a second one waits for the first to end. */
export function useRun() {
  const [busy, setBusy] = useState(false), now = useRef(false);
  return { busy, run: (work: () => Promise<unknown>) => () => { if (now.current) return; now.current = true; setBusy(true); void work().finally(() => { now.current = false; setBusy(false); }); } };
}
/** The buttons that end a step stay in sight, however low the window is. They stand on a bar only while something lies under them. */
export function Foot({ children }: { children: ReactNode }) {
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = foot.current?.closest('[data-st-panel]'); if (!panel) return;
    const look = () => { foot.current?.toggleAttribute('data-over', panel.scrollTop + panel.clientHeight < panel.scrollHeight - 1); }, size = new ResizeObserver(look);
    look(); size.observe(panel); panel.addEventListener('scroll', look, { passive: true });
    return () => { size.disconnect(); panel.removeEventListener('scroll', look); };
  });
  return <div ref={foot} className="in-foot">{children}</div>;
}
