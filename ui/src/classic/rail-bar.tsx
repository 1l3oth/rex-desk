import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { t } from '../lib/i18n';
import { isMac } from '../lib/keyboard';
import { keepClones, stopSoon, useStopping } from '../lib/stop-clones';
import { still } from '../lib/calm';
import { RAIL } from './icons';
import type { Act } from './rows';

const SLIDE = 'cubic-bezier(.35,.1,.2,1)', SOFT = 'cubic-bezier(.22,1,.36,1)';
// A drop of glass on its way: it stretches between two places. from and to in percent of its own width, grow: how wide it was before.
const slide = (drop: HTMLElement, from: number, to: number, [wide, flat]: [number, number], duration: number, grow = 1) => drop.animate([{ transform: `translateX(${from}%) scaleX(${grow})` }, { transform: `translateX(${(from + to) / 2}%) scale(${wide},${flat})`, offset: 0.4 }, { transform: `translateX(${to}%)` }], { duration, easing: SLIDE });
// Left, Right, Home and End inside one row of buttons.
function step(event: KeyboardEvent, count: number, at: number) {
  const next = ({ ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: count - 1 } as Record<string, number>)[event.key];
  if (next === undefined) return -1;
  event.preventDefault(); return (next + count) % count;
}

type Place = { type: string; icon: ReactNode; name: string; count?: number; warn?: boolean; hint?: string };
/** The four places on one sheet of glass. Search is not a page: it opens the Ctrl+K box (components/palette.tsx). */
export function Places({ places, path, act }: { places: Place[]; path: string; act: Act }) {
  return <nav className="places rail-glass" aria-label={t('Places')}>
    {places.map(({ type, icon, name, count = 0, warn = false, hint = '' }) => {
      const active = path === `/${type}`, label = [name, hint].filter(Boolean).join(' · ');
      return <button key={type} type="button" className={`place${active ? ' active' : ''}${warn && count ? ' ask' : ''}`} onClick={() => act.open(type)} data-spot={type === 'inbox' ? 'inbox' : undefined} aria-current={active ? 'page' : undefined} title={label} aria-label={count ? `${label}, ${count}` : label}>{icon}<span>{name}</span>{count ? <b>{count > 99 ? '99+' : count}</b> : null}</button>;
    })}
    <button type="button" className="place" data-palette-open title={t`Search or jump to anything (${isMac() ? '⌘ K' : t('Ctrl K')})`} aria-label={t('Search')}>{RAIL.search}<span>{t('Search')}</span></button>
  </nav>;
}

export type Tab = 'agents' | 'rooms';
export type News = '' | 'ask' | 'new';
const TABS: Tab[] = ['agents', 'rooms'];
/** Agents or Meetings. The hidden one shows a dot when something waits there. */
export function Tabs({ tab, news, pick }: { tab: Tab; news: Record<Tab, News>; pick: (tab: Tab) => void }) {
  const drop = useRef<HTMLElement>(null), was = useRef(tab), at = TABS.indexOf(tab);
  useLayoutEffect(() => { const from = TABS.indexOf(was.current); was.current = tab; if (from !== at && drop.current && !still()) slide(drop.current, from * 100, at * 100, [1.22, 0.86], 420); }, [tab, at]);
  const keys = (event: KeyboardEvent<HTMLDivElement>) => { const next = step(event, TABS.length, at); if (next < 0) return; pick(TABS[next]); event.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus(); };
  return <div className="rail-tabs" role="tablist" aria-label={t('Sections')} data-on={tab} onKeyDown={keys}><i ref={drop} className="drop" aria-hidden="true" />{TABS.map(name => {
    const on = name === tab, word = name === 'agents' ? t('Agents') : t('Meetings'), dot = on ? '' : news[name];
    return <button key={name} type="button" role="tab" id={`rail-tab-${name}`} aria-selected={on} aria-controls={on ? 'rail-pane' : undefined} tabIndex={on ? 0 : -1} aria-label={dot ? `${word}, ${dot === 'ask' ? t('Needs you') : t('Unread')}` : word} onClick={() => pick(name)}><span className="pic">{name === 'agents' ? RAIL.agents : RAIL.rooms}{dot ? <i className={`news ${dot}`} /> : null}</span>{word}</button>;
  })}</div>;
}

/** The one + of the list. It asks only when there is more than one thing to make. */
export function Add({ tab, canGroup, explain, act }: { tab: Tab; canGroup: boolean; explain: boolean; act: Act }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null), asks = tab === 'agents' && canGroup, shown = open && asks;
  useEffect(() => {
    if (!shown) return;
    box.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const off = (event: Event) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', off, true); document.addEventListener('focusin', off);
    return () => { document.removeEventListener('pointerdown', off, true); document.removeEventListener('focusin', off); };
  }, [shown]);
  const shut = () => { setOpen(false); button.current?.focus(); };
  const keys = (event: KeyboardEvent) => {
    if (!shown) return; if (event.key === 'Escape') { event.stopPropagation(); return shut(); }
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role=menuitem]') || [])], move = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[event.key]; if (!move) return;
    event.preventDefault(); items[(items.indexOf(document.activeElement as HTMLElement) + move + items.length) % items.length]?.focus();
  };
  const name = asks ? t('New') : tab === 'agents' ? t('New agent') : t('New meeting');
  return <span ref={box} className="rail-add" onKeyDown={keys}>
    <button ref={button} type="button" className="rail-round rail-glass" data-spot="add" aria-label={name} title={name} aria-haspopup={asks ? 'menu' : undefined} aria-expanded={asks ? shown : undefined} onClick={() => asks ? setOpen(!open) : act.open(tab === 'agents' ? 'agents' : 'rooms')}>{RAIL.plus}</button>
    {shown ? <span className="rail-menu" role="menu" aria-label={t('New')}>
      <button type="button" role="menuitem" onClick={() => { shut(); act.open('agents'); }}>{RAIL.person}{t('New agent')}</button>
      <button type="button" role="menuitem" data-action="group-new">{RAIL.group}{t('New group')}</button>
      {explain ? <span className="rail-menu-note">{t('A group is a folder in your agent list. Put any agents in it; it is not a chat.')}</span> : null}
    </span> : null}
  </span>;
}

/** "Clones at work, Stop all clones": one line, with five seconds to take it back. It has no number: the desks say how many work, and two numbers could disagree. */
export function ClonesLine() {
  const left = useStopping(state => state.left);
  return <div className={`rail-clones${left ? ' going' : ''}`}><i aria-hidden="true" /><span role={left ? 'timer' : undefined}>{left ? t`Stopping all clones in ${left}` : t('Clones at work')}</span><button type="button" onClick={() => left ? keepClones() : stopSoon()}>{left ? t('Undo') : <><b>{t('Stop all clones')}</b>{RAIL.stop}</>}</button></div>;
}

/** Stands at the top of the scrolling list and marks it while that is out of sight, so the edge fades only when there is more. */
export function Edge() {
  const end = useRef<HTMLElement>(null);
  useEffect(() => {
    const list = end.current?.closest('.rail-scroll'); if (!list || !end.current) return;
    const watch = new IntersectionObserver(([entry]) => list.classList.toggle('more-above', !entry.isIntersecting), { root: list });
    watch.observe(end.current); return () => watch.disconnect();
  }, []);
  return <i ref={end} className="rail-edge" aria-hidden="true" />;
}

// How much of the list the line below covers.
const VEIL = 32;
/** One quiet line where the list fades: how many desks or rows are further down, and a press goes there. */
export function Below({ tab }: { tab: Tab }) {
  const [count, setCount] = useState(0), box = useRef<HTMLDivElement>(null), list = () => box.current?.previousElementSibling as HTMLElement | null;
  useEffect(() => {
    const scroll = list(), pane = document.getElementById('rail-pane'); if (!scroll || !pane) return;
    let frame = 0;
    const read = () => {
      frame = 0; const scale = scroll.getBoundingClientRect().height / scroll.offsetHeight || 1, edge = scroll.getBoundingClientRect().bottom - VEIL * scale, end = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 2;
      const more = end ? 0 : [...pane.querySelectorAll('.desk:not(.open), .item, .meet-now')].filter(one => { const { bottom, height } = one.getBoundingClientRect(); return height > 0 && bottom > edge; }).length;
      scroll.classList.toggle('more-below', more > 0); setCount(more);
    };
    const soon = () => { frame ||= requestAnimationFrame(read); }, watch = new ResizeObserver(soon); watch.observe(scroll); watch.observe(pane); scroll.addEventListener('scroll', soon, { passive: true }); read();
    return () => { cancelAnimationFrame(frame); watch.disconnect(); scroll.removeEventListener('scroll', soon); };
  }, [tab]);
  return <div ref={box} className="rail-desk rail-more">{count ? <button type="button" tabIndex={-1} onMouseDown={event => event.preventDefault()} onWheel={event => list()?.scrollBy({ top: event.deltaY })} onClick={() => list()?.scrollBy({ top: list()!.clientHeight - VEIL * 3, behavior: still() ? 'auto' : 'smooth' })}>{count === 1 ? t('1 more below') : t`${count} more below`}{RAIL.down}</button> : null}</div>;
}

export type Tool = { type: string; name: string; word: string; hint: string; icon: ReactNode; mark?: boolean };
/** The bottom row: a word under every picture, and a drop of glass that runs to the one you point at and rests on the open page. */
export function Dock({ tools, path, act }: { tools: Tool[]; path: string; act: Act }) {
  const [point, setPoint] = useState({ at: 0, on: false }), home = tools.findIndex(tool => path === `/${tool.type}`), at = point.on ? point.at : home, away = () => setPoint(now => ({ ...now, on: false }));
  const drop = useRef<HTMLElement>(null), was = useRef<{ at: number; middle: number; wide: number } | null>(null), row = useRef<HTMLDivElement>(null);
  // The drop lies in the column of its word, so it is as wide as that word needs. Sent on before it arrived, it goes on from where it is. With no place to rest it fades where it was.
  useLayoutEffect(() => {
    const node = drop.current, from = was.current; if (!node || from?.at === at) return;
    const wide = node.offsetWidth, middle = node.offsetLeft + wide / 2, now = new DOMMatrix(getComputedStyle(node).transform); was.current = at < 0 ? null : { at, middle, wide }; if (at < 0 || still()) return;
    if (from) slide(node, (from.middle + now.e * from.wide / wide - middle) / wide * 100, 0, [1 + Math.min(0.6, Math.abs(at - from.at) * 0.3), 0.84], 380, from.wide / wide * now.a);
    else node.animate([{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: SOFT });
  }, [at]);
  // Both ends: a loose end of a floating child is the edge of the row, not of its column.
  const column = (at < 0 ? point.at : at) + 1, button = (index: number) => row.current?.querySelectorAll<HTMLElement>('.tool')[index];
  return <div ref={row} className="rail-tools rail-glass" role="toolbar" aria-label={t('Tools')} onPointerLeave={away} onBlur={away}
    onKeyDown={event => { const now = tools.findIndex((_, index) => button(index) === event.target), next = step(event, tools.length, now); if (next >= 0) button(next)?.focus(); }}>
    <i ref={drop} className="drop" style={{ opacity: at < 0 ? 0 : 1, gridColumn: `${column} / ${column + 1}` }} aria-hidden="true" />
    {tools.map((tool, index) => <button key={tool.type} type="button" className={`tool${index === at ? ' up' : ''}${tool.mark ? ' needs-name' : ''}`} data-open={tool.type} data-spot={tool.type === 'devices' ? 'phone' : undefined} tabIndex={index === Math.max(0, home) ? 0 : -1} aria-current={index === home ? 'page' : undefined} aria-label={tool.name} title={tool.hint} onClick={() => act.open(tool.type)} onPointerEnter={() => setPoint({ at: index, on: true })} onFocus={() => setPoint({ at: index, on: true })}><span className="ico">{tool.icon}</span><span className="word">{tool.word}</span></button>)}
  </div>;
}
