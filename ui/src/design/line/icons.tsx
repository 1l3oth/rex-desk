import type { ReactNode } from 'react';
import type { Small, WorkKind } from './count';

// Seven kinds of work, seven small pictures, each moves the way the work moves (public/work-line.css). What moves is always an HTML
// box, never a part of an SVG: only then the graphics card moves it by itself.
const line = (path: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
const GO = line('m8 5 8 7-8 7'), PAGE = <><b /><b /><b /><i /></>;
const PICTURES: Record<WorkKind, ReactNode> = {
  think: <i><b /></i>, read: PAGE, web: PAGE, write: <><i /><b>{line('M5 19l1-4L16 5l3 3L9 18z')}</b></>, run: <><i>{GO}</i><i>{GO}</i><b /></>,
  look: <><i><b /><b /><b /><b /></i><b /></>, talk: <><b /><b /></>,
};
export const ARROW = line('m6 9 6 6 6-6');

/** still: a finished step, or one that waits. */
export const WorkIcon = ({ kind, still = false }: { kind: WorkKind; still?: boolean }) => <span className={`wi wi-${kind}${still ? ' still' : ''}`} aria-hidden="true">{PICTURES[kind]}</span>;
export const SmallIcon = ({ one }: { one: Small }) => <span className={`wl-sm${one.failed ? ' bad' : ''}`} data-step={one.id} data-kind={one.kind}><WorkIcon kind={one.kind} still /></span>;
