import { Children, type CSSProperties, type ReactNode } from 'react';
import type { WorkKind } from './count';
import { Swap } from './swap';

// The small screen on the right side: it shows the work itself, never a face. Seven kinds of work, seven moving pictures (public/work-line.css).
const own = (vars: Record<string, string | number>) => vars as CSSProperties;
const Ln = ({ w, by = 0, more = '' }: { w: number; by?: number; more?: string }) => <i className={`ln ${more}`} style={own({ '--w': w, '--in': by })} />;
/** Drawn once and never in another order, so the pieces need no names of their own. */
const each = <T,>(list: T[], draw: (one: T) => ReactNode) => Children.toArray(list.map(one => draw(one)));
const TEXT = [[40], [28, 6], [34, 6], [22], [44], [30, 6], [38], [16], [42]], twice = <T,>(list: T[]) => [...list, ...list];
const PAGES: [string, number[]][] = [['var(--accent) 80%', [24, 20, 14]], ['var(--good) 65%', [18, 24, 20]], ['var(--warn) 70%', [24, 14, 22]], ['var(--ink) 40%', [20, 22, 12]]];
const GO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 5 8 7-8 7" /></svg>;
const Page = ({ head, lines }: { head: string; lines: number[] }) => (
  <span className="pg" style={own({ '--hd': `color-mix(in srgb,${head},transparent)` })}><b className="hd" />{each(lines, w => <Ln w={w} />)}</span>
);
const Row = ({ w }: { w: number }) => <span className="rw"><b /><Ln w={w} /></span>;
const SCENES: Record<WorkKind, ReactNode> = {
  think: <><i /><i /></>,
  read: <><i className="eye" /><span className="roll">{each(twice(TEXT), ([w, by]) => <Ln w={w} by={by} />)}</span></>,
  web: <span className="strip">{each(twice(PAGES), ([head, lines]) => <Page head={head} lines={lines} />)}</span>,
  write: <span className="roll"><Ln w={40} /><Ln w={30} by={6} /><Ln w={40} /><Ln w={30} by={6} /><Ln w={40} more="g1" /><Ln w={30} by={6} more="g2" /><i className="car" /></span>,
  run: <><span className="box"><span className="roll">{each([30, 24, 30, 24, 30, 24], w => <Row w={w} />)}</span></span><span className="ask">{GO}<i /></span></>,
  look: <><span className="shot"><Ln w={26} /><i className="big" /><Ln w={44} /><Ln w={34} /><Ln w={40} /><i className="big" /><Ln w={30} /></span><i className="ray" /></>,
  talk: <><span className="bb q"><Ln w={26} /><Ln w={18} /></span><span className="bb a"><Ln w={22} /><Ln w={14} /></span></>,
};
/** picture: the one it looks at, when there is one. */
export const Scene = ({ kind, picture = '' }: { kind: WorkKind; picture?: string }) => (
  <span className="ws"><span className={`in ws-${kind}`}>{kind === 'look' && picture ? <><img src={picture} alt="" /><i className="ray" /></> : SCENES[kind]}</span></span>
);
/** The screen as it stands on a desk: another kind of work melts into the one before. */
export const WorkScreen = ({ kind }: { kind: WorkKind }) => <Swap className="ws-on" id={kind} ms={700} into="scale(1.08)" away="scale(.94)"><Scene kind={kind} /></Swap>;
