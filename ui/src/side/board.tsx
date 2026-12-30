import '../styles/side-board.css';
import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../lib/i18n';
import { openSide } from '../classic/side-tab';
import { useWide } from './alive';
import { boardNow, change, endHint, idOf, setPop, speak, useArrange, useHint } from './arrange';
import { Back, turn } from './back';
import { kindOf, nameOf } from './blocks';
import { laid, moved } from './boards';
import { PHONE, drop, follow, grab, holdsPage, move } from './drag';
import { glide, show } from './glide';
import { Icon } from './icons';
import { openMenu } from './menu';
import { endWait, keepsStill, rightClick, waitForMenu } from './press';
import { usePins } from './pins';
import { same } from './same';
import { Coming } from './sheet';
import { grow, pin, remove } from './steps';
import { Foot } from './tools';
import { Has } from './who';
import type { AnyKind, Block, SideInfo } from './types';

// The board: blocks in the order of the list. A block draws again only when its own data changed, and one out of sight waits
// until it can be seen again.
type BodyProps = { kind: AnyKind; data: unknown; block: Block; seen: boolean };

const BlockBody = memo(function BlockBody({ kind, data, block }: BodyProps) {
  const Body = kind.Body as (props: { data: unknown; block: Block; open: () => void; goTo: (page: string) => void }) => React.ReactNode;
  return <Body data={data} block={block} open={() => openSide(kind.page || '')} goTo={openSide} />;
}, (before, next) => before.kind === next.kind && same(before.block, next.block) && (!next.seen || same(before.data, next.data)));

/** Whether a block is in sight, or close to it. */
function useSeen() {
  const box = useRef<HTMLElement>(null), [seen, setSeen] = useState(true);
  useEffect(() => {
    const node = box.current; if (!node) return;
    const watch = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting), { root: node.closest('.b-scroll'), rootMargin: '120px' });
    watch.observe(node); return () => watch.disconnect();
  }, []);
  return [box, seen] as const;
}

const STEPS: Record<string, number> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }, SIZE: Record<string, number> = { '+': 1, '=': 1, '-': -1 };

function keys(event: KeyboardEvent<HTMLElement>, agent: string, block: Block) {
  if (event.target !== event.currentTarget || event.ctrlKey || event.altKey || event.metaKey) return;
  const board = boardNow(agent), at = board.findIndex(one => one.id === block.id), step = STEPS[event.key], bigger = SIZE[event.key];
  if (!step && !bigger && event.key !== 'Enter' && event.key !== 'Delete') return;
  event.preventDefault();
  if (event.key === 'Enter') { if (matchMedia(PHONE).matches) setPop({ id: block.id, kind: 'style' }); else openMenu(block.id); }
  if (event.key === 'Delete') remove(agent, block);
  if (step && board[at + step]) {
    const count = board.length, place = at + step + 1, name = nameOf(block);
    change(agent, moved(board, block.id, at + step)); speak(t`${name}, ${place} of ${count}`); requestAnimationFrame(() => show(block.id));
  }
  if (bigger) grow(agent, block, bigger);
}

function Buttons({ agent, block }: { agent: string; block: Block }) {
  const pop = useArrange(state => state.pop), name = nameOf(block);
  const open = (kind: 'size' | 'style') => setPop(pop?.id === block.id && pop.kind === kind ? null : { id: block.id, kind });
  const word = (kind: 'size' | 'style', text: string) => (
    <button type="button" data-pop={kind} aria-haspopup="dialog" aria-expanded={pop?.id === block.id && pop.kind === kind} aria-label={`${text}: ${name}`} onClick={() => open(kind)}>{text}</button>
  );
  return (
    <>
      <footer>{word('size', t('Size'))}{word('style', t('Style'))}
        <button type="button" data-pin aria-label={`${block.pinned ? t('Unpin') : t('Pin')}: ${name}`} onClick={() => pin(agent, block)}>{block.pinned ? t('Unpin') : t('Pin')}</button>
        <button type="button" data-remove aria-label={`${t('Remove')}: ${name}`} onClick={() => remove(agent, block)}>{t('Remove')}</button>
      </footer>
      <i className="b-corner" aria-hidden="true" />
    </>
  );
}

/** On a computer: the minus takes it off, the corner makes it smaller or larger. */
function Handles({ agent, block, size }: { agent: string; block: Block; size: string }) {
  return (
    <>
      <button type="button" className="b-minus" data-remove aria-label={`${t('Remove')}: ${nameOf(block)}`} onClick={() => remove(agent, block)} />
      <i className="b-corner" aria-hidden="true" />{size ? <span className="b-sized" aria-hidden="true">{size}</span> : null}
    </>
  );
}
const SIZE_NAME = { s: () => t('Small'), m: () => t('Medium'), l: () => t('Large') };

function Tools({ block, info, held, desktop }: FrameProps & { desktop: boolean }) {
  const agent = idOf(info.agent);
  return desktop ? <Handles agent={agent} block={block} size={held === 'pulled' ? SIZE_NAME[block.size]() : ''} /> : <Buttons agent={agent} block={block} />;
}

const PIN = <path d="M5.6 2.2h4.8M6.4 2.4v4L4.2 9v1h7.6V9L9.6 6.4v-4M8 10v4" />;
type FrameProps = { block: Block; info: SideInfo; wide: boolean; order: number; at: number; count: number; on: boolean; held: '' | 'moves' | 'pulled' };
function HeadButton({ block, page, turned }: { block: Block; page?: string; turned: boolean }) {
  const name = nameOf(block);
  if (turned) return <button type="button" className="b-open" data-turn aria-label={`${t('Close')}: ${name}`} onClick={() => void turn(block.id)}>{t('Close')}</button>;
  return page ? <button type="button" className="b-open" data-block-open={block.type} aria-label={t`Open ${name}`} onClick={() => openSide(page)}>{t('Open')}</button> : null;
}
function classOf({ block, wide, held }: FrameProps, turned: boolean, picked: boolean) {
  const size = turned && block.size === 's' ? 'm' : block.size, hand = { '': '', moves: ' held', pulled: ' pull' }[held];
  return `b ${size}${wide ? ' wide' : ''}${hand}${block.pinned ? ' pin' : ''}${turned ? ' flip' : ''}${picked ? ' picked' : ''} t-${block.type} look-${block.look} c-${block.colour}`;
}
function BlockFrame(props: FrameProps) {
  const { block, info, order, at, count, on } = props, desktop = useWide(), turned = useArrange(state => state.flipped === block.id) && desktop;
  const picked = useArrange(state => state.menu?.id === block.id);
  const [box, seen] = useSeen(), kind = kindOf(block.type), name = nameOf(block), page = kind?.page, agent = idOf(info.agent), busy = kind?.busy?.(info);
  const arranged = on ? { tabIndex: 0, 'aria-describedby': 'b-help', onKeyDown: (event: KeyboardEvent<HTMLElement>) => keys(event, agent, block) } : {};
  return (
    <section ref={box} className={`${classOf(props, turned, picked)}${busy ? ' busy' : ''}`}
      style={{ order }} data-block={block.id} data-far={seen ? undefined : ''} data-at={at} aria-label={on ? t`${name}, ${at} of ${count}` : name} {...arranged}>
      <i className="b-busy" aria-hidden="true" />
      <header>{kind?.face?.(info, block) || <><i className="b-dot" aria-hidden="true" /><Icon type={block.type} /></>}<h3>{name}</h3>
        {block.pinned ? <svg className="b-pin" viewBox="0 0 16 16" width="14" height="14" role="img" aria-label={t('Pinned')}>{PIN}</svg> : null}
        {desktop ? <Has info={info} block={block} /> : null}
        {on && !turned ? null : <HeadButton block={block} page={page} turned={turned} />}
      </header>
      <div className="b-body" inert={on || turned}>
        {kind ? <BlockBody kind={kind} data={kind.data(info, block)} block={block} seen={seen} /> : <p className="b-none">{t('This one comes with a newer Rex Desk.')}</p>}
      </div>
      {turned ? <Back agent={agent} block={block} /> : null}
      {on ? <Tools {...props} desktop={desktop} /> : null}
    </section>
  );
}

/** Blocks glide to where they stand now; the held one stays under the pointer. */
function useMoves(board: Block[], on: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const flipped = useArrange(state => state.flipped);
  useLayoutEffect(() => { if (box.current) glide(box.current, useArrange.getState().held || flipped); follow(); }, [board, on, flipped]);
  useEffect(() => {
    const node = box.current; if (!node) return;
    const lost = () => drop(false);
    node.addEventListener('touchmove', holdsPage, { passive: false }); addEventListener('blur', lost);
    return () => { node.removeEventListener('touchmove', holdsPage); removeEventListener('blur', lost); drop(false); };
  }, [on]);
  return box;
}

/** The line of the first visit goes with the first click in the panel: gone while the button is still down, the board would slide away under it. */
function useHintLine() {
  const on = useHint(state => state.on);
  useEffect(() => {
    if (!on) return;
    const pressed = (event: MouseEvent) => { if (event.target instanceof Element && event.target.closest('#side')) endHint(); };
    document.addEventListener('click', pressed, true); return () => document.removeEventListener('click', pressed, true);
  }, [on]);
  return on;
}

/**
 * The blocks in the order they came to the page. That order never changes while they are there: one that is moved in the page
 * loads its live page or widget anew. Where a block stands is said by `order` in its style.
 */
function useSteady(board: Block[]) {
  const [ids, setIds] = useState(() => board.map(block => block.id)), there = new Map(board.map((block, at) => [block.id, { block, at }]));
  const next = ids.filter(id => there.has(id));
  board.forEach(({ id }, at) => { if (!next.includes(id)) next.splice(at ? next.indexOf(board[at - 1].id) + 1 : 0, 0, id); });
  if (next.join() !== ids.join()) setIds(next);
  return next.flatMap(id => there.get(id) || []);
}

/** The light on the glass goes with the pointer. */
function shine(event: React.PointerEvent<HTMLElement>) {
  const block = event.target instanceof Element ? event.target.closest<HTMLElement>('.b') : null; if (!block || event.pointerType !== 'mouse') return;
  const { left, top, width } = block.getBoundingClientRect(), scale = width / block.offsetWidth || 1;
  block.style.setProperty('--mx', `${(event.clientX - left) / scale}px`); block.style.setProperty('--my', `${(event.clientY - top) / scale}px`);
}

export function Board({ board: kept, info }: { board: Block[]; info: SideInfo }) {
  const on = useArrange(state => state.on), preview = useArrange(state => state.preview), held = useArrange(state => state.held), hint = useHintLine();
  const board = preview || kept, box = useMoves(board, on), agent = idOf(info.agent);
  const flipped = useArrange(state => state.flipped), asked = useArrange(state => state.asked), blocks = useSteady(board), desktop = useWide();
  // One that shows its back is at least of medium size.
  const { order, rows } = laid(flipped ? board.map(block => block.id === flipped && block.size === 's' ? { ...block, size: 'm' as const } : block) : board);
  const pulled = useArrange(state => state.pulled), hand = (id: string) => { if (held !== id) return ''; return pulled ? 'pulled' : 'moves'; };
  const alone = new Set(rows.flatMap(row => row.length === 1 && row[0].size === 's' ? [row[0].id] : [])), scroll = usePins(box, rows);
  const hands = {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => { waitForMenu(event); grab(event, agent); },
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => rightClick(event),
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => { shine(event); keepsStill(event); move(event); },
    onPointerUp: () => { endWait(); drop(); }, onPointerCancel: () => { endWait(); drop(false); },
  };
  return (
    <div ref={scroll} className={`b-scroll${on ? ' arr' : ''}${held ? ' dragging' : ''}`}>
      {hint && !on ? <p className="b-hint">{desktop ? t('This side is yours. Press Edit.') : t('This side is yours. Press Arrange.')}</p> : null}
      <i className="b-plate" aria-hidden="true" />
      <div className="b-board" ref={box} {...hands}>
        {asked?.agent === agent ? <Coming info={info} asked={asked} /> : null}
        {blocks.map(({ block, at }) => (
          <BlockFrame key={block.id} block={block} info={info} wide={alone.has(block.id)} order={order.get(block.id) || 0} at={at + 1} count={board.length} on={on} held={hand(block.id)} />
        ))}
        {board.length ? null : <p className="b-empty">{t('This board is empty.')}</p>}
      </div>
      <Foot agent={agent} board={board} />
    </div>
  );
}
