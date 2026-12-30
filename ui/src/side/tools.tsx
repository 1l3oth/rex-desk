import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { askConfirm } from '../components/files/confirm';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { queryClient } from '../lib/query';
import { useWide } from './alive';
import { boardNow, change, focusBlock, forAll, forThis, setPop, tell, useArrange, wayBack } from './arrange';
import { BLOCKS, kindOf, nameOf } from './blocks';
import { isReady, othersWithBoard, readyMade, takenOff, withMade, withNew, type ReadyMade } from './boards';
import { Choice } from './choice';
import { play, scaleOf, show } from './glide';
import { SizeRow, StyleRows } from './style-rows';
import { sayNo } from './tell-agent';
import type { Block, BoardSnap, Made, Size } from './types';

// What stands around the board while it is arranged: the ready-made boards on top, the tray below, and the window for size and style.
export const NAMES: [ReadyMade, () => string][] = [['default', () => t('Default')], ['essentials', () => t('Only the essentials')], ['builder', () => t('Builder')]];
const desk = () => queryClient.getQueryData<BoardSnap>(['state']);

export function pickReady(agent: string, name: ReadyMade, label: string) {
  const snap = desk(), clone = snap?.specialists?.some(one => one.id === agent && one.shadowOf);
  const next = readyMade(name, boardNow(agent)), back = wayBack(agent, next), plain = name === 'default' && !next.some(block => block.data);
  // The board Rex Desk brings is not kept as a copy, so it goes along when a later version has a better one.
  const follows = plain && !clone && (useArrange.getState().scope === 'all' || !snap?.sideBoard);
  setPop(null); change(agent, next, follows ? null : next); tell(t`The board "${label}" is on`, back);
  document.querySelector('.b-scroll')?.scrollTo({ top: 0 });
}
export async function pickAll(agent: string) {
  if (useArrange.getState().scope === 'all') return;
  const snap = desk(), others = snap ? othersWithBoard(snap, agent) : 0;
  const question = others === 1 ? t('This replaces the board of 1 agent.') : t`This replaces the boards of ${others} agents.`;
  if (!others || await askConfirm(question, { ok: t('For all agents') })) forAll(agent);
}
/** Ready-made boards, and whether the changes are for this agent or for all. */
export function TopStrip({ agent, board }: { agent: string; board: Block[] }) {
  const scope = useArrange(state => state.scope);
  const boards = NAMES.map(([id, label]) => ({ id, label: label(), mark: { 'data-ready': id } }));
  const who = [{ id: 'this', label: t('For this agent'), mark: { 'data-scope': 'this' } }, { id: 'all', label: t('For all agents'), mark: { 'data-scope': 'all' } }];
  const ready = (id: string) => { const one = NAMES.find(([name]) => name === id); if (one) pickReady(agent, one[0], one[1]()); };
  return (
    <div className="b-strip">
      <Choice whole className="b-ready" label={t('Ready-made boards')} list={boards} at={NAMES.find(([name]) => isReady(name, board))?.[0] || ''} pick={ready} />
      <Choice whole className="b-seg" label={t('Who this is for')} list={who} at={scope} pick={id => { if (id === 'all') void pickAll(agent); else if (scope === 'all') forThis(); }} />
    </div>
  );
}

export const PLUS = <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>;
/** Shows the new board and the way back, and goes to what came. */
function comes(agent: string, board: Block[], next: Block[]) {
  const back = wayBack(agent, next), came = next.find(block => !board.includes(block)); change(agent, next);
  if (came) { tell(t`${nameOf(came)} is on your board`, back); requestAnimationFrame(() => show(came.id)); }
}
/** A widget an agent made comes back. */
export function addMade(agent: string, id: string) { const board = boardNow(agent); comes(agent, board, withMade(id, board)); }
/** One that comes with Rex Desk becomes the agent's own first, so it can be changed like every other. */
export const readyOn = (board: Block[], ready = '') => board.find(block => desk()?.widgets?.find(one => one.id === block.data?.widget)?.ready === ready);
export async function takeReady(agent: string, { id, title, size, ready }: Made & { size: Size }) {
  const there = readyOn(boardNow(agent), ready); if (there) { show(there.id); return; }
  try {
    const { id: mine } = await api<{ id: string }>(`/widgets/${id}/take`, { method: 'POST', data: { agent, title } });
    await queryClient.refetchQueries({ queryKey: ['state'] });
    const board = boardNow(agent); comes(agent, board, withMade(mine, board, size));
  } catch (error) { sayNo(error); }
}
export function add(agent: string, type: string) {
  const board = boardNow(agent), had = board.find(block => block.type === type); if (had) { show(had.id); return; }
  const next = withNew(type, kindOf(type)?.views[0].id || '', board); comes(agent, board, next);
}
/** The agent's own widgets, and the ones it was given, that are not on this board. */
export function spareOf(agent: string, board: Block[]) {
  const snap = desk(), main = agent === 'main', one = main ? snap?.mainAgent : snap?.specialists?.find(item => item.id === agent);
  const off = snap && one ? takenOff(snap, { ...one, main }) : new Set();
  return (snap?.widgets || []).filter(widget => ((widget.agentId === agent && !widget.ready) || off.has(widget.id)) && !board.some(block => block.data?.widget === widget.id));
}
function Spare({ agent, board }: { agent: string; board: Block[] }) {
  const spare = spareOf(agent, board);
  return spare.map(one => <button key={one.id} type="button" data-add={one.id} onClick={() => addMade(agent, one.id)}><b>{one.title}</b><small>{t('Add')}</small></button>);
}
function Tray({ agent, board }: { agent: string; board: Block[] }) {
  const open = useArrange(state => state.tray), turn = () => useArrange.setState({ tray: !open });
  if (!open) return (
    <div className="b-tray"><button type="button" className="b-add" aria-expanded={false} onClick={turn}>{PLUS}{t('Add a block')}</button></div>
  );
  return (
    <div className="b-tray">
      <div className="b-tray-head"><h4>{t('Add a block')}</h4>
        <button type="button" className="wk-word b-add" aria-expanded onClick={turn}>{t('Hide')}</button>
      </div>
      <div className="b-tiles">
        {BLOCKS.filter(kind => kind.views.length).map(kind => (
          <button key={kind.type} type="button" data-add={kind.type} onClick={() => add(agent, kind.type)}>
            <b>{kind.name()}</b><small>{board.some(block => block.type === kind.type) ? t('Added') : t('Add')}</small>
          </button>
        ))}
        <Spare agent={agent} board={board} />
      </div>
      <p className="b-none">{t('Want another one? Tell your agent in the chat what you want to see. It builds it.')}</p>
    </div>
  );
}
/** The button goes with the line it stands in, so the keyboard goes back to what is open. */
function undo(run: () => void) {
  run(); if (!useArrange.getState().on) return;
  requestAnimationFrame(() => { const back = document.querySelector<HTMLElement>('.b-back [aria-pressed=true]'); if (back) back.focus({ preventScroll: true }); else focusBlock(); });
}
/** Stays at the lower edge: what just happened with its way back, and the tray. */
export function Foot({ agent, board }: { agent: string; board: Block[] }) {
  const on = useArrange(state => state.on), note = useArrange(state => state.note), spoken = useArrange(state => state.spoken), wide = useWide();
  return (
    <div className="b-foot">
      {note ? (
        <div className="b-note" role="status"><span>{note.text}</span>
          {note.more ? <button type="button" className="wk-word" data-more onClick={note.more.run}>{note.more.text}</button> : null}
          {note.undo ? <button type="button" className="wk-word" data-undo onClick={() => { if (note.undo) undo(note.undo); }}>{t('Undo')}</button> : null}
        </div>
      ) : null}
      {on && !wide ? <Tray agent={agent} board={board} /> : null}
      {on && wide && !note ? <p className="b-help">{t('Drag to move. Pull the corner to resize. Click one for more.')}</p> : null}
      {on ? <p className="b-unseen" id="b-help">{t('Arrow keys move it, plus and minus change its size, Enter opens its menu, Delete removes it.')}</p> : null}
      <p className="b-unseen" aria-live="polite">{spoken}</p>
    </div>
  );
}

/** Closes the window for size and style; the keyboard goes back to the button that opened it. */
export function closePop() {
  const { pop } = useArrange.getState(); if (!pop) return;
  setPop(null); document.querySelector<HTMLElement>(`.b[data-block="${CSS.escape(pop.id)}"] [data-pop=${pop.kind}]`)?.focus({ preventScroll: true });
}
function place(node: HTMLElement, id: string) {
  const block = document.querySelector<HTMLElement>(`.b[data-block="${CSS.escape(id)}"]`), board = block?.offsetParent, side = document.getElementById('side'), shell = node.parentElement;
  if (!block || !(board instanceof HTMLElement) || !side || !shell) return;
  const scale = scaleOf(side), left = side.getBoundingClientRect().left / scale - node.offsetWidth - 10, top = board.getBoundingClientRect().top / scale + block.offsetTop;
  node.style.left = `${Math.max(8, left)}px`;
  node.style.top = `${Math.max(48, Math.min(top, innerHeight / scale - node.offsetHeight - 14))}px`;
}
function trap(event: KeyboardEvent) {
  if (event.key !== 'Tab' || !(event.currentTarget instanceof HTMLElement)) return;
  const all = [...event.currentTarget.querySelectorAll('button')], at = all.findIndex(one => one === document.activeElement);
  event.preventDefault(); all[(at + (event.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
}
/** Size or style of one block. It stands beside the panel, so the block stays in sight; the panel cuts what stands inside it. */
export function Pop({ agent, board }: { agent: string; board: Block[] }) {
  const pop = useArrange(state => state.pop), box = useRef<HTMLDivElement>(null), block = pop ? board.find(one => one.id === pop.id) : undefined, id = block?.id || '', kind = pop?.kind;
  useLayoutEffect(() => { if (box.current && id) place(box.current, id); });
  useLayoutEffect(() => {
    const node = box.current, scroll = document.querySelector('.b-scroll'); if (!node || !id) return;
    const again = () => place(node, id);
    node.addEventListener('keydown', trap);
    const away = (event: PointerEvent) => { if (event.target instanceof Element && !event.target.closest('.b-pop, [data-pop]')) setPop(null); };
    play(node, [{ opacity: 0, transform: 'translateX(8px)' }, { opacity: 1, transform: 'none' }], 170);
    (node.querySelector<HTMLElement>('[aria-pressed=true]') || node.querySelector('button'))?.focus({ preventScroll: true });
    scroll?.addEventListener('scroll', again); addEventListener('resize', again); document.addEventListener('pointerdown', away, true);
    return () => {
      node.removeEventListener('keydown', trap); scroll?.removeEventListener('scroll', again);
      removeEventListener('resize', again); document.removeEventListener('pointerdown', away, true);
    };
  }, [id, kind]);
  const shell = document.querySelector('.chat-shell');
  if (!block || !shell) return null;
  const name = nameOf(block);
  return createPortal(
    <div ref={box} className="b-pop" role="dialog" aria-label={`${kind === 'size' ? t('Size') : t('Style')}: ${name}`}>
      <div className="b-tray-head"><h4>{name}</h4><button type="button" className="b-open" onClick={closePop}>{t('Close')}</button></div>
      {kind === 'size' ? <SizeRow agent={agent} block={block} /> : <StyleRows agent={agent} block={block} />}
    </div>, shell);
}
