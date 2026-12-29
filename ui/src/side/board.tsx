import '../styles/side-board.css';
import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../lib/i18n';
import { openSide } from '../classic/side-tab';
import { boardNow, change, endHint, idOf, setPop, speak, tell, useArrange, useHint, wayBack } from './arrange';
import { kindOf } from './blocks';
import { moved } from './boards';
import { drop, follow, grab, holdsPage, move } from './drag';
import { glide, show } from './glide';
import { same } from './same';
import { Foot } from './tools';
import type { AnyKind, Block, SideInfo, Size } from './types';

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

const SIZES: Size[] = ['s', 'm', 'l'], STEPS: Record<string, number> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }, SIZE: Record<string, number> = { '+': 1, '=': 1, '-': -1 };
export const nameOf = (block: Block) => kindOf(block.type)?.name() || t('New block');

function remove(agent: string, block: Block) {
  const board = boardNow(agent), at = board.findIndex(one => one.id === block.id), name = nameOf(block), back = wayBack(agent);
  if (at < 0) return;
  const next = board.filter(one => one.id !== block.id), after = next[at] || next.at(-1);
  setPop(null); change(agent, next); tell(t`${name} block removed`, back); speak(t`${name} block removed`);
  requestAnimationFrame(() => (document.querySelector<HTMLElement>(after ? `.b[data-block="${CSS.escape(after.id)}"]` : '.b-add') || null)?.focus({ preventScroll: true }));
}
function keys(event: KeyboardEvent<HTMLElement>, agent: string, block: Block) {
  if (event.target !== event.currentTarget || event.ctrlKey || event.altKey || event.metaKey) return;
  const board = boardNow(agent), at = board.findIndex(one => one.id === block.id), step = STEPS[event.key], bigger = SIZE[event.key];
  if (!step && !bigger && event.key !== 'Enter' && event.key !== 'Delete') return;
  event.preventDefault();
  if (event.key === 'Enter') setPop({ id: block.id, kind: 'style' });
  if (event.key === 'Delete') remove(agent, block);
  if (step && board[at + step]) {
    const count = board.length, place = at + step + 1, name = nameOf(block);
    change(agent, moved(board, block.id, at + step)); speak(t`${name}, ${place} of ${count}`); requestAnimationFrame(() => show(block.id));
  }
  const size = bigger ? SIZES[SIZES.indexOf(board[at].size) + bigger] : undefined;
  if (size) change(agent, board.map(one => one.id === block.id ? { ...one, size } : one));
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
        <button type="button" data-remove aria-label={`${t('Remove')}: ${name}`} onClick={() => remove(agent, block)}>{t('Remove')}</button>
      </footer>
      <i className="b-corner" aria-hidden="true" />
    </>
  );
}

type FrameProps = { block: Block; info: SideInfo; wide: boolean; at: number; count: number; on: boolean; held: boolean };
function BlockFrame({ block, info, wide, at, count, on, held }: FrameProps) {
  const [box, seen] = useSeen(), kind = kindOf(block.type), name = nameOf(block), page = kind?.page, agent = idOf(info.agent);
  const arranged = on ? { tabIndex: 0, 'aria-describedby': 'b-help', onKeyDown: (event: KeyboardEvent<HTMLElement>) => keys(event, agent, block) } : {};
  return (
    <section ref={box} className={`b ${block.size}${wide ? ' wide' : ''}${held ? ' held' : ''} t-${block.type} look-${block.look} c-${block.colour}`}
      data-block={block.id} aria-label={on ? t`${name}, ${at} of ${count}` : name} {...arranged}>
      <header><i className="b-dot" aria-hidden="true" /><h3>{name}</h3>
        {page && !on ? <button type="button" className="b-open" data-block-open={block.type} aria-label={t`Open ${name}`} onClick={() => openSide(page)}>{t('Open')}</button> : null}
      </header>
      <div className="b-body" inert={on}>
        {kind ? <BlockBody kind={kind} data={kind.data(info, block)} block={block} seen={seen} /> : <p className="b-none">{t('This one comes with a newer Rex Desk.')}</p>}
      </div>
      {on ? <Buttons agent={agent} block={block} /> : null}
    </section>
  );
}

/** Blocks glide to where they stand now; the held one stays under the pointer. */
function useMoves(board: Block[], on: boolean) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (box.current) glide(box.current, useArrange.getState().held); follow(); }, [board, on]);
  useEffect(() => {
    const node = box.current; if (!node || !on) return;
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

export function Board({ board: kept, info }: { board: Block[]; info: SideInfo }) {
  const on = useArrange(state => state.on), preview = useArrange(state => state.preview), held = useArrange(state => state.held), hint = useHintLine();
  const board = preview || kept, box = useMoves(board, on), agent = idOf(info.agent);
  // Small blocks stand in twos; one that is left over takes the whole width.
  const small = board.filter(block => block.size === 's'), lone = small.length % 2 ? small.at(-1) : null;
  const hands = on ? { onPointerDown: (event: React.PointerEvent<HTMLElement>) => grab(event, agent), onPointerMove: move, onPointerUp: () => drop(), onPointerCancel: () => drop(false) } : {};
  return (
    <div className={`b-scroll${on ? ' arr' : ''}${held ? ' dragging' : ''}`}>
      {hint && !on ? <p className="b-hint">{t('This side is yours. Press Arrange.')}</p> : null}
      <div className="b-board" ref={box} {...hands}>
        {board.map((block, at) => <BlockFrame key={block.id} block={block} info={info} wide={block === lone} at={at + 1} count={board.length} on={on} held={held === block.id} />)}
        {board.length ? null : <p className="b-empty">{t('This board is empty.')}</p>}
      </div>
      <Foot agent={agent} board={board} />
    </div>
  );
}
