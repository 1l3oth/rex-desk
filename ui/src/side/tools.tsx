import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { askConfirm } from '../components/files/confirm';
import { t } from '../lib/i18n';
import { queryClient } from '../lib/query';
import { boardNow, change, forAll, forThis, setPop, tell, useArrange, wayBack } from './arrange';
import { BLOCKS, kindOf, nameOf } from './blocks';
import { widgetOf } from './blocks/made';
import { pageOf } from './blocks/page';
import { isReady, othersWithBoard, readyMade, withMade, withNew, type ReadyMade } from './boards';
import { Choice } from './choice';
import { play, scaleOf, show } from './glide';
import { answerPage } from './live-page';
import { allow } from './made-wire';
import { controls } from './made-words';
import type { Block, BoardSnap } from './types';

// What stands around the board while it is arranged: the ready-made boards on top, the tray below, and the window for size and style.
const NAMES: [ReadyMade, () => string][] = [['default', () => t('Default')], ['essentials', () => t('Only the essentials')], ['builder', () => t('Builder')]];
const desk = () => queryClient.getQueryData<BoardSnap>(['state']);

function pickReady(agent: string, name: ReadyMade, label: string) {
  const snap = desk(), clone = snap?.specialists?.some(one => one.id === agent && one.shadowOf);
  const next = readyMade(name, boardNow(agent)), back = wayBack(agent, next), plain = name === 'default' && !next.some(block => block.data);
  // The board Rex Desk brings is not kept as a copy, so it goes along when a later version has a better one.
  const follows = plain && !clone && (useArrange.getState().scope === 'all' || !snap?.sideBoard);
  setPop(null); change(agent, next, follows ? null : next); tell(t`The board "${label}" is on`, back);
  document.querySelector('.b-scroll')?.scrollTo({ top: 0 });
}
async function pickAll(agent: string) {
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

const PLUS = <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>;
function add(agent: string, type: string) {
  const board = boardNow(agent), had = board.find(block => block.type === type); if (had) { show(had.id); return; }
  const next = withNew(type, kindOf(type)?.views[0].id || '', board), id = next.find(block => !board.includes(block))?.id || '';
  change(agent, next); requestAnimationFrame(() => show(id));
}
/** The agent's own widgets that are not on this board. */
function Spare({ agent, board }: { agent: string; board: Block[] }) {
  const spare = (desk()?.widgets || []).filter(one => one.agentId === agent && !board.some(block => block.data?.widget === one.id));
  const back = (id: string) => { change(agent, withMade(id, boardNow(agent))); requestAnimationFrame(() => show(id)); };
  return spare.map(one => <button key={one.id} type="button" data-add={one.id} onClick={() => back(one.id)}><b>{one.title}</b><small>{t('Add')}</small></button>);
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
/** Stays at the lower edge: what just happened with its way back, and the tray. */
export function Foot({ agent, board }: { agent: string; board: Block[] }) {
  const on = useArrange(state => state.on), note = useArrange(state => state.note), spoken = useArrange(state => state.spoken);
  return (
    <div className="b-foot">
      {note ? (
        <div className="b-note" role="status"><span>{note.text}</span>
          {note.undo ? <button type="button" className="wk-word" data-undo onClick={note.undo}>{t('Undo')}</button> : null}
        </div>
      ) : null}
      {on ? <Tray agent={agent} board={board} /> : null}
      {on ? <p className="b-unseen" id="b-help">{t('Arrow keys move it, plus and minus change its size, Enter opens its style, Delete removes it.')}</p> : null}
      <p className="b-unseen" aria-live="polite">{spoken}</p>
    </div>
  );
}

type Named = [value: string, label: string];
const SIZES = (): Named[] => [['s', t('Small')], ['m', t('Medium')], ['l', t('Large')]];
const LOOKS = (): Named[] => [['glass', t('Glass')], ['solid', t('Solid')], ['none', t('No frame')]];
const COLOURS = (): Named[] => [['grey', t('Grey')], ['blue', t('Blue')], ['green', t('Green')], ['amber', t('Amber')], ['coral', t('Coral')], ['violet', t('Violet')]];
type RowProps = { label: string; field: 'size' | 'view' | 'look' | 'colour'; list: Named[]; block: Block; agent: string };
function Row({ label, field, list, block, agent }: RowProps) {
  const pick = (value: string) => change(agent, boardNow(agent).map(one => one.id === block.id ? { ...one, [field]: value } : one));
  return (
    <div className="b-row"><span id={`b-row-${field}`}>{label}</span>
      {field === 'size' || field === 'look' ? (
        <Choice whole className={`b-seg ${field}`} labelledBy={`b-row-${field}`} at={block[field]} pick={pick}
          list={list.map(([id, name]) => ({ id, label: name, mark: { 'data-pick': `${field}:${id}` } }))} />
      ) : <div className={`b-seg ${field}`} role="group" aria-labelledby={`b-row-${field}`}>
        {list.map(([value, name]) => (
          <button key={value} type="button" data-pick={`${field}:${value}`} aria-pressed={block[field] === value} onClick={() => pick(value)}>
            {field === 'colour' ? <i className={`c-${value}`} aria-hidden="true" /> : null}{name}
          </button>
        ))}
      </div>}
    </div>
  );
}

/** What the person let a widget control on this computer, and the way back. */
function Allowed({ block }: { block: Block }) {
  const { id = '', allowed = [] } = widgetOf(block) || {};
  if (!allowed.length) return null;
  const back = async () => { if (await allow(id, false)) await queryClient.refetchQueries({ queryKey: ['state'] }); };
  return (
    <div className="b-row b-may"><span>{t`It may control ${controls(allowed)}`}</span>
      <button type="button" className="b-open" data-take-back onClick={() => void back()}>{t('Take it back')}</button>
    </div>
  );
}
/** The same for a page of this computer. */
function PageAllowed({ block }: { block: Block }) {
  const page = pageOf(block);
  if (page?.answer !== 'yes') return null;
  return (
    <div className="b-row b-may"><span>{t`It may show ${page.address.replace(/^http:\/\/|\/$/g, '')}`}</span>
      <button type="button" className="b-open" data-take-back onClick={() => void answerPage(page, null)}>{t('Take it back')}</button>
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
  const name = nameOf(block), views = (kindOf(block.type)?.views || []).map((view): Named => [view.id, view.name()]), row = { block, agent };
  return createPortal(
    <div ref={box} className="b-pop" role="dialog" aria-label={`${kind === 'size' ? t('Size') : t('Style')}: ${name}`}>
      <div className="b-tray-head"><h4>{name}</h4><button type="button" className="b-open" onClick={closePop}>{t('Close')}</button></div>
      {kind === 'size' ? <Row label={t('Size')} field="size" list={SIZES()} {...row} /> : (
        <>
          {views.length > 1 ? <Row label={t('View')} field="view" list={views} {...row} /> : null}
          <Row label={t('Look')} field="look" list={LOOKS()} {...row} />
          <Row label={t('Colour')} field="colour" list={COLOURS()} {...row} />
          {block.type === 'made' ? <Allowed block={block} /> : null}
          {block.type === 'page' ? <PageAllowed block={block} /> : null}
        </>
      )}
    </div>, shell);
}
