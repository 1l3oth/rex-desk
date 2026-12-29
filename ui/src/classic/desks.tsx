import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../lib/i18n';
import { calm as calmNow, still, useCalm } from '../lib/calm';
import type { Agent } from '../lib/types';
import { countsOf, reach, sameDesk, seating, shortName, type CloneLook, type Desk, type Mood, type SeatLook } from '../lib/desks';
import { Av, WithDot } from './av';
import { CloneLines } from './clone-lines';
import { MORE, PIN, RAIL } from './icons';
import { PinRow, RailItem, type Act } from './rows';

type Task = { id: string; title: string; status?: string; taskNumber?: string | number };
export type Seat = SeatLook<Agent>;
export type Team = Desk<Seat>;

// The desks the person opened, and in Calm, where every list starts open, the ones they closed.
const OPEN = 'rex-desk-open', SHUT = 'rex-desk-collapsed';
const readKeys = (name: string) => { try { return new Set<string>(JSON.parse(localStorage.getItem(name) || '[]')); } catch { return new Set<string>(); } };
const keepKeys = (name: string, keys: Set<string>) => { try { localStorage.setItem(name, JSON.stringify([...keys])); } catch { /* private window */ } };
const SPRING = 'cubic-bezier(.3,1.32,.45,1)', SOFT = 'cubic-bezier(.22,1,.36,1)';
// The page can be drawn smaller (Settings, text size): a place on the screen is not a place in the list.
const scaleOf = (node: HTMLElement) => node.getBoundingClientRect().width / node.offsetWidth || 1;

// Small copies of an agent around its head, over nobody else: side is how far they may stand to the left and right. Three at most, two where three would lie on each other.
const APART = 74, CLOSE = 14;
const CLONE_RANK: Partial<Record<Mood, number>> = { waiting: 0, working: 1 };
function Copies({ clones, side }: { clones: CloneLook<Agent>[]; side: number }) {
  if (!clones.length) return null;
  const list = [...clones].sort((left, right) => (CLONE_RANK[left.mood] ?? 2) - (CLONE_RANK[right.mood] ?? 2)), most = side < CLOSE * 2 ? 2 : 3, more = list.length > most ? list.length - most + 1 : 0, shown = more ? list.slice(0, most - 1) : list;
  const count = shown.length + (more ? 1 : 0), step = Math.min(APART, 2 * side / Math.max(1, count - 1)), at = (index: number) => ({ '--a': `${(index - (count - 1) / 2) * step}deg` }) as CSSProperties;
  return <>{shown.map((clone, index) => <span key={clone.id} className={`echo is-${clone.mood}`} data-clone={clone.id} style={at(index)}><Av name={clone.agent.name} agent={clone.agent} size="xs" /></span>)}{more ? <span className="echo more" style={at(count - 1)}>+{more}</span> : null}</>;
}

// under: this line stands behind another one, so the name is under the face and not on the desk.
function Face({ look, first, side, under, act }: { look: Seat; first: boolean; side: number; under: boolean; act: Act }) {
  const { id, name, mood, unread } = look, label = [name, look.apart ? t('In its own window') : look.text, unread ? t`${unread} unread` : ''].filter(Boolean).join(', ');
  const open = (event: SyntheticEvent) => { const copy = (event.target as Element).closest<HTMLElement>('[data-clone]')?.dataset.clone; if (copy) act.open('specialist', copy); else if (look.apart) act.front(look.apart); else act.open('specialist', id); };
  return <button type="button" className={`seat is-${mood}${look.active ? ' active' : ''}${look.apart ? ' is-apart' : ''}`} data-drag-kind="agents" data-drag-id={id} tabIndex={first ? 0 : -1} aria-label={label} aria-current={look.active ? 'page' : undefined} data-warm={mood === 'asleep' && look.warm ? look.warm : undefined} data-ttl={mood === 'asleep' && look.warm ? look.ttl : undefined} onClick={open}>
    <span className="face"><WithDot dot={look.dot === 'good' ? 'good' : mood === 'stopped' ? 'warn' : ''}><Av name={name} agent={look.agent} size="sm" /></WithDot>
      {mood === 'waiting' ? <i className="hand">{RAIL.hand}</i> : null}{unread ? <b className="new">{unread > 99 ? '99+' : unread}</b> : null}<Copies clones={look.clones} side={side} /></span>{under ? <span className={`under is-${mood}${look.active ? ' active' : ''}`} aria-hidden="true">{shortName(name)}</span> : null}
  </button>;
}

function Row({ look, pinned, act }: { look: Seat; pinned: boolean; act: Act }) {
  const { agent, clones } = look, folder = (agent as { projectPath?: string }).projectPath;
  const row = <RailItem avatar={<WithDot dot={look.dot}><Av name={look.name} agent={agent} size="sm" /></WithDot>} name={look.name} sub={look.text} badge={look.unread} mood={look.mood} active={look.active} warm={look.warm} ttl={look.ttl} apart={look.apart} act={act} open={() => act.open('specialist', look.id)}
    title={[agent.device && t`Works on ${agent.device}`, folder && `${t('Folder')}: ${folder}`].filter(Boolean).join(' · ')} />;
  return <PinRow kind="agents" id={look.id} name={look.name} pinned={pinned} hidden={look.hidden} act={act}>{clones.length ? <div className="cl-tree">{row}<CloneLines plain clones={clones.map(clone => clone.agent)} tasks={clones.flatMap(clone => clone.task ? [clone.task as Task] : [])} current={clones.find(clone => clone.active)?.agent.runId || ''} stateOf={one => clones.find(clone => clone.id === one.id)?.mood || ''} open={id => act.open('specialist', id)} /></div> : row}</PinRow>;
}

function Counts({ seats, short }: { seats: Seat[]; short: boolean }) {
  const { waiting, working, stopped, online, away } = countsOf(seats);
  const ask = waiting ? <em>{waiting === 1 ? t('1 needs you') : t`${waiting} need you`}</em> : null, busy = working ? <u>{t`${working} working`}</u> : null;
  if (ask || busy) return <small>{ask}{ask && busy && !short ? ' · ' : null}{ask && short ? null : busy}</small>;
  return <small>{!seats.length ? t('Empty') : away ? t('Offline') : stopped ? stopped === 1 ? t('1 stopped') : t`${stopped} stopped` : online ? t('Online') : t('Asleep')}</small>;
}

const nameOf = (desk: Team) => desk.kind === 'pinned' ? t('Pinned') : desk.kind === 'other' ? t('Other agents') : desk.kind === 'away' ? desk.name || t('On other computers') : desk.name;
type TableProps = { desk: Team; name: string; /** Faces in one line, and how far the small copies may stand to the side. */ per: number; side: number; half: boolean; open: boolean; calm: boolean; /** Not there while the filter holds the desks open. */ toggle?: (key: string) => void; act: Act };
// One team at its desk. Closed it draws only faces, open only rows, and it is drawn again only when somebody at it changed. In Calm there is no desk, only a heading over the rows.
const Table = memo(function Table({ desk, name, per, side, half, open, calm, toggle, act }: TableProps) {
  const seats = desk.list, lines = Math.max(1, Math.ceil(seats.length / per)), front = seats.slice((lines - 1) * per), columns = { '--n': per } as CSSProperties;
  return <section className={`desk${half ? ' half' : ''}${open ? ' open' : ''}${lines > 1 && !calm ? ' deep' : ''}`} data-desk={desk.key} style={columns} aria-label={name || t('Agents')}>
    {open || calm ? null : <div className="seats">{seats.map((look, index) => <Face key={look.id} look={look} first={!index} side={side} under={index < (lines - 1) * per} act={act} />)}{seats.length ? null : <i className="nobody" aria-hidden="true" />}</div>}
    {calm && !name ? null : <div className="front">
      <button type="button" className="plate" aria-expanded={open} title={name || undefined} aria-label={name ? undefined : t('Agents')} aria-disabled={!toggle || undefined} onClick={() => toggle?.(desk.key)}>
        {calm ? null : <><span className="board" aria-hidden="true">{open ? null : front.map(look => <i key={look.id} className={`lamp is-${look.mood}${look.active ? ' active' : ''}`} />)}</span>
        <span className="pane" aria-hidden="true">{open ? null : front.map(look => <span key={look.id} className={`ghost is-${look.mood}`}><Av name={look.name} agent={look.agent} size="sm" /></span>)}</span></>}
        {open || calm || !seats.length ? null : <span className="names" aria-hidden="true">{front.map(look => <i key={look.id} className={`is-${look.mood}${look.active ? ' active' : ''}`}>{shortName(look.name)}</i>)}</span>}
        {desk.kind === 'away' ? RAIL.devices : desk.kind === 'pinned' && !half ? PIN : null}<span className="sign">{name ? <b>{name}</b> : null}{calm ? RAIL.down : null}<Counts seats={seats} short={half} /></span>
      </button>
      {desk.kind === 'group' ? <button type="button" className="desk-more" data-action="group-menu" data-group={desk.id} title={t('Group options')} aria-label={t`Options for the group ${desk.name}`}>{MORE}</button> : null}
    </div>}
    {open ? <div className={`desk-rows${desk.kind === 'away' ? ' away' : ''}`}>{seats.length ? seats.map(look => <Row key={look.id} look={look} pinned={desk.kind === 'pinned'} act={act} />) : <p className="rail-empty">{t("No agents in this group yet. Use Move to group in an agent's menu, or Edit group.")}</p>}</div> : null}
  </section>;
}, (one, two) => one.name === two.name && one.per === two.per && one.side === two.side && one.half === two.half && one.open === two.open && one.calm === two.calm && one.toggle === two.toggle && one.act === two.act && sameDesk(one.desk, two.desk));

type Shot = { key: string; scale: number; desks: Map<string, DOMRect>; faces: Map<string, DOMRect> };
const facesIn = (desk: Element) => [...desk.querySelectorAll<HTMLElement>('[data-drag-id]')].flatMap(one => { const face = one.querySelector<HTMLElement>('.avwrap'); return face ? [[one, face] as const] : []; });
function shoot(floor: HTMLElement, key: string): Shot {
  const desks = [...floor.querySelectorAll<HTMLElement>('.desk')], own = desks.find(desk => desk.dataset.desk === key);
  return { key, scale: scaleOf(floor), desks: new Map(desks.map(desk => [desk.dataset.desk || '', desk.getBoundingClientRect()])), faces: new Map(own ? facesIn(own).map(([one, face]) => [one.dataset.dragId || '', face.getBoundingClientRect()]) : []) };
}
// Every face goes its own way from its seat to its row and back, and the other desks make room. All places are read before anything moves.
function play(floor: HTMLElement, { key, scale, desks, faces }: Shot) {
  const now = [...floor.querySelectorAll<HTMLElement>('.desk')], own = now.find(desk => desk.dataset.desk === key), moves: (() => void)[] = [];
  for (const desk of now) {
    const from = desks.get(desk.dataset.desk || ''), to = desk.getBoundingClientRect(), x = from ? (from.left - to.left) / scale : 0, y = from ? (from.top - to.top) / scale : 0;
    if (x || y) moves.push(() => desk.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: 'none' }], { duration: 420, easing: SOFT }));
  }
  if (own) facesIn(own).forEach(([one, face], index) => {
    const from = faces.get(one.dataset.dragId || ''), to = face.getBoundingClientRect(), delay = Math.min(index, 8) * 26; if (!from?.width || !to.width) return;
    moves.push(() => {
      face.animate([{ transform: `translate(${(from.left - to.left) / scale}px,${(from.top - to.top) / scale}px) scale(${from.width / to.width})`, transformOrigin: '0 0', zIndex: 9 }, { transform: 'none', transformOrigin: '0 0', zIndex: 9 }], { duration: 480, delay, easing: SPRING, fill: 'backwards' });
      for (const words of one.querySelectorAll('.name,.badge,.cl-lines')) words.animate([{ opacity: 0, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: 120 + delay, easing: SOFT, fill: 'backwards' });
    });
  });
  for (const move of moves) move();
}

// How wide a short name is drawn. The letters change with the look and the language, and load after the page.
function useWord(box: RefObject<HTMLElement | null>) {
  const [letters, setLetters] = useState({ font: 'sans-serif' });
  useLayoutEffect(() => {
    const read = () => { if (box.current) setLetters({ font: getComputedStyle(box.current).fontFamily }); }, watch = new MutationObserver(read); read();
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-skin', 'lang'] }); document.fonts.addEventListener('loadingdone', read);
    return () => { watch.disconnect(); document.fonts.removeEventListener('loadingdone', read); };
  }, [box]);
  return useMemo(() => {
    const pen = document.createElement('canvas').getContext('2d'), known = new Map<string, number>(); if (pen) { pen.font = `700 11px ${letters.font}`; if ('letterSpacing' in pen) pen.letterSpacing = '-.22px'; }
    return (name: string) => { let wide = known.get(name); if (wide === undefined) known.set(name, wide = pen ? pen.measureText(name).width : name.length * 6); return wide; };
  }, [letters]);
}

// x and y: where the face ends; from and wide: its desk, which the label never leaves.
type Point = { id: string; clone: string; x: number; y: number; from: number; wide: number };
/** The label under the face you point at, over the front of its own desk. It stands on the whole list, so the edge of the scrolling part never cuts it. */
function Tag({ point, desks }: { point: Point; desks: Team[] }) {
  const box = useRef<HTMLSpanElement>(null), rail = document.getElementById('rail');
  const look = desks.flatMap(desk => desk.list).find(seat => seat.id === point.id), clone = look?.clones.find(one => one.id === point.clone);
  useLayoutEffect(() => {
    const node = box.current; if (!node || !rail) return;
    const width = node.offsetWidth, left = Math.max(point.from, Math.min(point.from + point.wide - width, point.x - width / 2)), list = document.querySelector<HTMLElement>('.rail-scroll');
    node.style.left = `${left}px`; node.style.top = `${list ? Math.min(point.y, list.offsetTop + list.offsetHeight - node.offsetHeight) : point.y}px`; node.style.setProperty('--tip', `${point.x - left}px`);
  });
  if (!look || !rail) return null;
  const left = look.mood === 'asleep' && look.warm ? Math.round((Date.parse(look.warm) - Date.now()) / 1000) : 0;
  const says = clone ? (clone.task as Task | null)?.title || t('No task') : look.apart ? t('In its own window') : left > 0 ? t`Warm ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : look.text;
  return createPortal(<span ref={box} className={`desk-tag${(clone || look).mood === 'waiting' ? ' ask' : ''}`} style={{ top: point.y, maxWidth: point.wide }} aria-hidden="true"><b>{clone ? t('Clone') : look.name}</b>{says ? <small>{says}</small> : null}</span>, rail);
}

/** All desks: they share the height of the list, so few teams get big faces and many teams small ones. The names are always there. */
export function Floor({ desks, sifting, above, act }: { desks: Team[]; sifting: boolean; /** Height already used above the desks. */ above: number; act: Act }) {
  const box = useRef<HTMLDivElement>(null), before = useRef<Shot | null>(null), calm = useCalm(), word = useWord(box);
  const [open, setOpen] = useState(() => readKeys(OPEN)), [shut, setShut] = useState(() => readKeys(SHUT)), [room, setRoom] = useState({ wide: 0, height: 0 }), [point, setPoint] = useState<Point | null>(null);
  const some = sifting ? desks.filter(desk => desk.list.some(look => !look.hidden)) : desks, isOpen = (key: string) => sifting || (calm ? !shut.has(key) : open.has(key));
  const { shown, half, line, face, gap, cell } = seating(some, { ...room, taken: above + 26, word, open: isOpen }), list = calm ? some : shown;
  // "Other agents" only means something next to somebody else.
  const alone = list.length === 1 && list[0].kind === 'other';

  const toggle = useCallback((key: string) => {
    const floor = box.current; if (floor && !still()) before.current = shoot(floor, key);
    const flip = (name: string) => (now: Set<string>) => { const next = new Set(now); if (!next.delete(key)) next.add(key); keepKeys(name, next); return next; };
    setPoint(null); if (calmNow()) setShut(flip(SHUT)); else setOpen(flip(OPEN));
  }, []);
  useLayoutEffect(() => { const shot = before.current, floor = box.current; before.current = null; if (shot && floor) play(floor, shot); }, [open]);
  useLayoutEffect(() => {
    const list = box.current?.closest<HTMLElement>('.rail-scroll'); if (!list) return;
    const read = () => { const height = list.clientHeight, wide = box.current?.clientWidth || 0; setRoom(now => now.height === height && now.wide === wide ? now : { wide, height }); }, watch = new ResizeObserver(read); read(); watch.observe(list);
    return () => watch.disconnect();
  }, []);
  const pointing = Boolean(point);
  useEffect(() => {
    const list = box.current?.closest('.rail-scroll'), off = () => setPoint(null); if (!pointing || !list) return;
    list.addEventListener('scroll', off, { passive: true, once: true }); return () => list.removeEventListener('scroll', off);
  }, [pointing]);

  const over = (event: SyntheticEvent) => {
    const target = event.target as Element, seat = target.closest<HTMLElement>('.seat[data-drag-id]'), rail = document.getElementById('rail'); if (!seat || !rail) return setPoint(null);
    const id = seat.dataset.dragId || '', clone = target.closest<HTMLElement>('[data-clone]')?.dataset.clone || '';
    setPoint(now => {
      if (now?.id === id && now.clone === clone) return now;
      const scale = scaleOf(rail), list = rail.getBoundingClientRect(), cell = seat.getBoundingClientRect(), own = seat.closest('.desk')!.getBoundingClientRect(), size = seat.querySelector<HTMLElement>('.face')?.offsetWidth || 0;
      return { id, clone, x: (cell.left + cell.width / 2 - list.left) / scale, y: (cell.bottom - list.top) / scale + (seat.querySelector('.under') ? size * 0.42 + 21 : 31), from: (own.left - list.left) / scale, wide: own.width / scale };
    });
  };
  const keys = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement, desk = target.closest<HTMLElement>('.desk');
    if (event.key === 'Escape') {
      if (point) return setPoint(null);
      if (desk?.classList.contains('open') && !sifting && !calm) { toggle(desk.dataset.desk || ''); desk.querySelector<HTMLElement>('.plate')?.focus(); }
      return;
    }
    if (!desk || !target.classList.contains('seat') || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const faces = [...desk.querySelectorAll<HTMLElement>('.seat')], next = faces[faces.indexOf(target) + (event.key === 'ArrowRight' ? 1 : -1)];
    event.preventDefault(); next?.focus();
  };
  return <div ref={box} className="floor" style={calm ? undefined : { '--big': `${face}px`, rowGap: gap } as CSSProperties} onPointerOver={over} onPointerLeave={() => setPoint(null)} onFocus={over} onBlur={() => setPoint(null)} onKeyDown={keys}>
    {list.map(desk => <Table key={desk.key} desk={desk} name={alone ? '' : nameOf(desk)} per={line.get(desk.key)!} side={reach(cell(desk.key), face)} half={!calm && half.has(desk.key)} open={isOpen(desk.key)} calm={calm} toggle={sifting ? undefined : toggle} act={act} />)}
    {point ? <Tag point={point} desks={list} /> : null}
  </div>;
}

/** Nobody works here yet: one desk with a free seat. */
export function FreeDesk({ act }: { act: Act }) {
  if (useCalm()) return <div className="meet-none"><p>{t('No agents yet.')}</p><button type="button" className="btn small" onClick={() => act.open('agents')}>{t('New agent')}</button></div>;
  return <div className="floor" style={{ '--big': '48px' } as CSSProperties}><section className="desk" style={{ '--n': 1 } as CSSProperties} aria-label={t('Agents')}>
    <div className="seats"><button type="button" className="seat is-free" onClick={() => act.open('agents')} aria-label={t('New agent')}><span className="face">{RAIL.plus}</span></button></div>
    <div className="front"><div className="plate"><span className="board" /><span className="pane" /><span className="names" aria-hidden="true"><i>{t('New agent')}</i></span><small>{t('No agents yet.')}</small></div></div>
  </section></div>;
}
