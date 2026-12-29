import '../styles/side.css';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { t } from '../lib/i18n';

// The frame of the right side of an agent's chat: its head, the edge that makes it wider, and the bar at the bottom.
export const SIDE_PAGES = ['activity', 'messages', 'files', 'terminal', 'about'] as const;
export type SidePage = 'board' | typeof SIDE_PAGES[number];
const OLD: Record<string, SidePage> = { profile: 'about', connectors: 'about', team: 'messages', subagents: 'activity', worktrees: 'files' };
/** The page for a saved name, also a tab of an older Rex Desk; without one it is the board. */
export const sidePage = (saved: string): SidePage => SIDE_PAGES.find(page => page === saved) || OLD[saved] || 'board';

const BACK = <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" /></svg>;
type HeadProps = { title: string; note?: string; back?: () => void; close: () => void; children?: ReactNode };
/** Whose board this is, or the way back to it from a page. */
export function SideHead({ title, note = '', back, close, children }: HeadProps) {
  return (
    <div className="side-head wk-bar">
      {back ? <button type="button" className="wk-word wk-back" data-side-back onClick={back}>{BACK}{t('Back')}</button> : null}
      <div className="wk-name"><h2>{title}</h2>{note ? <span>{note}</span> : null}</div>
      {children}
      <button type="button" className="side-x" onClick={close} aria-label={t('Close the side panel')} title={t('Close')}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
      </button>
    </div>
  );
}

const KEY = 'rex-side-width', MIN = 312, MAX = 560, CHAT = 400;
const root = document.documentElement;
const saved = () => { try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; } };
const keep = (width: number) => { try { if (width) localStorage.setItem(KEY, String(width)); else localStorage.removeItem(KEY); } catch { /* private window */ } };
const show = (width: number) => { if (width) root.style.setProperty('--side-pick', `${width}px`); else root.style.removeProperty('--side-pick'); };
show(saved());

/** The left edge of the panel: drag it, or use the arrow keys; a double click puts it back. The chat keeps its room. */
export function Grip() {
  const from = useRef<{ x: number; width: number; scale: number; most: number } | null>(null), [width, setWidth] = useState(0), [drags, setDrags] = useState(false);
  const measure = () => {
    const side = document.getElementById('side')!, chat = document.querySelector<HTMLElement>('.stage-main');
    // The page can be drawn smaller or larger (text size), the pointer cannot.
    return { width: side.offsetWidth, scale: side.getBoundingClientRect().width / side.offsetWidth || 1, most: Math.max(MIN, Math.min(MAX, side.offsetWidth + (chat?.offsetWidth || 0) - CHAT)) };
  };
  useEffect(() => { const side = document.getElementById('side'); if (!side) return; const watch = new ResizeObserver(() => setWidth(side.offsetWidth)); watch.observe(side); return () => watch.disconnect(); }, []);
  const set = (next: number, most: number) => { const to = Math.round(Math.min(most, Math.max(MIN, next))); show(to); return to; };
  const down = (event: PointerEvent<HTMLElement>) => { if (event.button) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); from.current = { x: event.clientX, ...measure() }; setDrags(true); };
  const move = (event: PointerEvent<HTMLElement>) => { const start = from.current; if (start) set(start.width + (start.x - event.clientX) / start.scale, start.most); };
  const up = (event: PointerEvent<HTMLElement>) => { const start = from.current; if (!start) return; from.current = null; setDrags(false); if (Math.abs(event.clientX - start.x) > 2) keep(set(start.width + (start.x - event.clientX) / start.scale, start.most)); else show(saved()); };
  const lost = () => { if (!from.current) return; from.current = null; setDrags(false); show(saved()); };
  const back = () => { keep(0); show(0); };
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    const now = measure(), to = ({ ArrowLeft: now.width + 16, ArrowRight: now.width - 16, Home: MIN, End: MAX } as Record<string, number>)[event.key];
    if (to !== undefined) { event.preventDefault(); keep(set(to, now.most)); } else if (event.key === 'Enter') { event.preventDefault(); back(); }
  };
  return <i className={`wk-grip${drags ? ' on' : ''}`} role="separator" aria-orientation="vertical" tabIndex={0} aria-label={t('Width of the side panel')} title={t('Drag to make it wider. Double-click puts it back.')} aria-valuenow={width} aria-valuemin={MIN} aria-valuemax={MAX}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={lost} onDoubleClick={back} onKeyDown={keys} />;
}

export type Doing = { line: string; tone: '' | 'on' | 'ask'; step: string };
/** What the agent does now, in sight where the board does not say it. */
export function NowBar({ face, doing, open }: { face: ReactNode; doing: Doing; open: () => void }) {
  return <button type="button" className={`wk-now ${doing.tone}`} data-side-now onClick={open} title={t('Show what it does')}>
    <span className={`wk-face ${doing.tone}`}>{face}</span><span className="wk-words"><b>{doing.line}</b>{doing.step ? <small>{doing.step}</small> : null}</span>
  </button>;
}
