import '../styles/side.css';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { t } from '../lib/i18n';

// The frame of the right side of an agent's chat: its five tabs, the edge that makes it wider, and the bar at the bottom.
export const SIDE_TABS = ['activity', 'messages', 'files', 'terminal', 'about'] as const;
export type SideTab = typeof SIDE_TABS[number];
const OLD: Record<string, SideTab> = { profile: 'about', connectors: 'about', team: 'messages', subagents: 'activity', worktrees: 'files' };
/** The tab for a saved name, also one of an older Rex Desk. */
export const sideTab = (saved: string): SideTab => SIDE_TABS.includes(saved as SideTab) ? saved as SideTab : OLD[saved] || 'activity';
const words = (): Record<SideTab, string> => ({ activity: t('Activity'), messages: t('Messages'), files: t('Files'), terminal: t('Terminal'), about: t('About') });

export function Tabs({ tab, waits, pick, close }: { tab: SideTab; waits: boolean; pick: (tab: SideTab) => void; close: () => void }) {
  const names = words();
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = SIDE_TABS.indexOf(tab), count = SIDE_TABS.length;
    const next = ({ ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: count - 1 } as Record<string, number>)[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const to = (next + count) % count; pick(SIDE_TABS[to]); event.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[to]?.focus();
  };
  return (
    <div className="side-head wk-bar">
      <div className="wk-tabs" role="tablist" aria-label={t('Side panel')} onKeyDown={keys}>{SIDE_TABS.map(name => {
        const on = name === tab, dot = name === 'messages' && waits && !on;
        return <button key={name} type="button" role="tab" id={`side-tab-${name}`} data-side-tab={name} aria-selected={on} aria-controls={on ? 'side-page' : undefined} tabIndex={on ? 0 : -1} aria-label={dot ? `${names[name]}, ${t('Waits for an answer')}` : undefined} onClick={() => pick(name)}>{names[name]}{dot ? <i aria-hidden="true" /> : null}</button>;
      })}</div>
      <button type="button" className="side-x" onClick={close} aria-label={t('Close the side panel')} title={t('Close')}><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></button>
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
/** What the agent does now, in sight on every tab but Activity. */
export function NowBar({ face, doing, open }: { face: ReactNode; doing: Doing; open: () => void }) {
  return <button type="button" className={`wk-now ${doing.tone}`} data-side-now onClick={open} title={t('Show what it does')}>
    <span className={`wk-face ${doing.tone}`}>{face}</span><span className="wk-words"><b>{doing.line}</b>{doing.step ? <small>{doing.step}</small> : null}</span>
  </button>;
}
