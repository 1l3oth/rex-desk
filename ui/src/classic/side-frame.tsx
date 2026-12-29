import '../styles/side.css';
import type { ReactNode } from 'react';
import { t } from '../lib/i18n';

// The frame of the right side of an agent's chat: its head and the bar at the bottom.
export const SIDE_PAGES = ['activity', 'messages', 'gallery', 'files', 'terminal', 'about'] as const;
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

export type Doing = { line: string; tone: '' | 'on' | 'ask'; step: string };
/** What the agent does now, in sight where the board does not say it. */
export function NowBar({ face, doing, open }: { face: ReactNode; doing: Doing; open: () => void }) {
  return <button type="button" className={`wk-now ${doing.tone}`} data-side-now onClick={open} title={t('Show what it does')}>
    <span className={`wk-face ${doing.tone}`}>{face}</span><span className="wk-words"><b>{doing.line}</b>{doing.step ? <small>{doing.step}</small> : null}</span>
  </button>;
}
