import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { t } from '../lib/i18n';
import { idOf, put, tell } from './arrange';
import { BLOCKS, nameOf } from './blocks';
import { READY, isReady, type ReadyMade } from './boards';
import { Choice } from './choice';
import { play, show } from './glide';
import { tellAgent } from './tell-agent';
import { readyWidgets } from './ready-widgets';
import { NAMES, add, addMade, readyOn, takeReady, pickAll, pickReady, spareOf } from './tools';
import type { AnyKind, Block, SideInfo } from './types';

// "Add widget" on a computer: a sheet over the lower part of the panel with the widgets themselves, at work, to press.
const PC = new Set(['files', 'terminal']);
const CHIPS = () => [['all', t('All')], ['agents', t('Your agents')], ['pc', t('Computer')], ['boards', t('Whole boards')]].map(([id, label]) => ({ id, label, mark: { 'data-chip': id } }));
export const closeSheet = () => { put({ sheet: '' }); requestAnimationFrame(() => document.querySelector<HTMLElement>('.b-add')?.focus({ preventScroll: true })); };

const sampleOf = (kind: AnyKind, data?: Block['data']): Block => ({
  id: `sample-${kind.type}`, type: kind.type, size: 's', view: kind.views[0]?.id || '', look: 'glass', colour: 'grey', ...(data ? { data } : {}),
});
/** The widget as it would stand on the board; it can be seen, not used. */
function Sample({ kind, block, info }: { kind: AnyKind; block: Block; info: SideInfo }) {
  const Body = kind.Body as (props: { data: unknown; block: Block; open: () => void; goTo: (page: string) => void }) => ReactNode, none = () => undefined;
  return <span className={`pv b s t-${kind.type}`} aria-hidden="true" inert><Body data={kind.data(info, block)} block={block} open={none} goTo={none} /></span>;
}
/** The new one grows out of the picture that was pressed. */
function land(from: DOMRect, before: Set<string>) {
  requestAnimationFrame(() => {
    const node = [...document.querySelectorAll<HTMLElement>('.b-board > .b')].find(one => !before.has(one.dataset.block || '')); if (!node) return;
    const to = node.getBoundingClientRect(), start = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
    play(node, [{ transform: start, opacity: 0.5, zIndex: 40 }, { transform: 'none', opacity: 1, zIndex: 40 }], 480);
  });
}
type TileProps = { id: string; name: string; has: boolean; press: () => unknown; children: ReactNode };
function Tile({ id, name, has, press, children }: TileProps) {
  const box = useRef<HTMLButtonElement>(null);
  const pressed = () => {
    const from = box.current?.querySelector('.pv')?.getBoundingClientRect(), before = new Set([...document.querySelectorAll<HTMLElement>('.b-board > .b')].map(node => node.dataset.block || ''));
    void Promise.resolve(press()).then(() => { if (from && !has) land(from, before); });
  };
  return (
    <button ref={box} type="button" className={`b-tile${has ? ' has' : ''}`} data-add={id} onClick={pressed}>
      {children}<span className="nm">{name}<small>{has ? t('On your board') : t('Add')}</small></span>
    </button>
  );
}
function Widgets({ info, board, chip }: { info: SideInfo; board: Block[]; chip: string }) {
  const agent = idOf(info.agent), made = BLOCKS.find(kind => kind.type === 'made'), on = (kind: AnyKind) => board.find(block => block.type === kind.type);
  const kinds = BLOCKS.filter(kind => kind.views.length && (chip === 'all' || PC.has(kind.type) === (chip === 'pc'))).sort((left, right) => Number(Boolean(on(left))) - Number(Boolean(on(right))));
  // One that comes with Rex Desk runs here under its own id; who takes it gets a copy.
  const ready = made ? readyWidgets().filter(one => chip === 'all' || one.pc === (chip === 'pc')) : [];
  const shelf = { ...info, snap: { ...info.snap, widgets: [...(info.snap.widgets || []), ...ready] } };
  return (
    <>
      {made && chip !== 'pc' ? spareOf(agent, board).map(one => (
        <Tile key={one.id} id={one.id} name={one.title} has={false} press={() => addMade(agent, one.id)}><Sample kind={made} block={sampleOf(made, { widget: one.id })} info={info} /></Tile>
      )) : null}
      {kinds.map(kind => (
        <Tile key={kind.type} id={kind.type} name={kind.name()} has={Boolean(on(kind))} press={() => add(agent, kind.type)}><Sample kind={kind} block={sampleOf(kind)} info={info} /></Tile>
      ))}
      {made ? ready.map(one => (
        <Tile key={one.id} id={one.id} name={one.title} has={Boolean(readyOn(board, one.ready))} press={() => takeReady(agent, one)}>
          <Sample kind={made} block={sampleOf(made, { widget: one.id })} info={shelf} />
        </Tile>
      )) : null}
    </>
  );
}
function Boards({ agent, board }: { agent: string; board: Block[] }) {
  const nameOfType = (type: string) => nameOf({ id: type, type, size: 'm', view: '', look: 'glass', colour: 'grey' }), wide = (size: string) => `${size === 's' ? '' : 'w'}${size === 'l' ? ' t' : ''}`;
  const tile = ([id, label]: [ReadyMade, () => string]) => {
    const has = isReady(id, board), specs = READY[id];
    return (
      <button key={id} type="button" className={`b-tile${has ? ' has' : ''}`} data-ready={id} aria-pressed={has} onClick={() => pickReady(agent, id, label())}>
        <span className="pv" aria-hidden="true"><span className="b-map">{specs.map(([type, size]) => <i key={type} className={wide(size)} />)}</span></span>
        <span className="nm">{label()}<small>{has ? t('You have this one') : t('Use it')}</small></span><span className="in">{specs.map(([type]) => nameOfType(type)).join(', ')}</span>
      </button>
    );
  };
  return (
    <>
      {NAMES.map(tile)}
      <div className="b-all"><span>{t('Use this board for all agents')}<small>{t('Every agent shows it from now on. You can undo it.')}</small></span>
        <button type="button" className="wk-word" data-all onClick={() => void forEveryone(agent)}>{t('For all agents')}</button>
      </div>
    </>
  );
}
/** After it, a change is one of this agent again. */
export async function forEveryone(agent: string) { await pickAll(agent); put({ scope: 'this' }); }

function AskFor({ info }: { info: SideInfo }) {
  const [words, setWords] = useState(''), [sending, setSending] = useState(false), { agent, run, snap } = info;
  const send = async (event: FormEvent) => {
    event.preventDefault(); const wish = words.trim(); if (!wish || sending) return;
    setSending(true); const before = (snap.widgets || []).map(one => one.id), sent = await tellAgent(run.id, t`Build me a widget for my right side: ${wish}`); setSending(false);
    if (!sent) return;
    put({ sheet: '', asked: { agent: idOf(agent), before } }); tell(t`${agent.name} builds it. It comes here by itself.`); document.querySelector('.b-scroll')?.scrollTo({ top: 0 });
  };
  return (
    <form className="b-askfor" onSubmit={event => void send(event)}>
      <label><input value={words} onChange={event => setWords(event.target.value)} maxLength={400} placeholder=" " /><span>{t('What do you want to see?')}</span></label>
      <button type="submit" className="wk-word main" disabled={sending || !words.trim()}>{t`Ask ${agent.name}`}</button>
    </form>
  );
}
export function Sheet({ info, board }: { info: SideInfo; board: Block[] }) {
  const [chip, setChip] = useState('all'), box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current) play(box.current, [{ transform: 'translateY(100%)' }, { transform: 'none' }], 360);
    box.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={box} className="b-sheet" role="dialog" aria-label={t('Add a widget')}>
      <div className="b-sheet-top"><b>{t('Add a widget')}</b><button type="button" className="wk-word" data-shut onClick={closeSheet}>{t('Close')}</button></div>
      <Choice whole className="b-chips" label={t('Add a widget')} list={CHIPS()} at={chip} pick={setChip} />
      <div className="b-shelf">{chip === 'boards' ? <Boards agent={idOf(info.agent)} board={board} /> : <Widgets info={info} board={board} chip={chip} />}</div>
      <AskFor info={info} />
    </div>
  );
}
/** Holds the place of the widget an agent builds at this moment. */
export function Coming({ info, asked }: { info: SideInfo; asked: { before: string[] } }) {
  const { snap, agent, working } = info, here = (snap.widgets || []).find(one => one.agentId === idOf(agent) && !asked.before.includes(one.id)), started = useRef(false);
  useLayoutEffect(() => {
    if (working) started.current = true;
    if (here) { put({ asked: null }); tell(t`${here.title} is on your board`); requestAnimationFrame(() => show(here.id)); return; }
    // It ended without one: what it says stands in the chat.
    if (started.current && !working) put({ asked: null });
  }, [here, working]);
  const line = (state: string, words: string) => <li className={state}><i aria-hidden="true" />{words}</li>;
  return (
    <section className="b m look-glass c-grey t-coming" aria-label={t`${agent.name} builds it`}><header><h3>{t`${agent.name} builds it`}</h3></header>
      <div className="b-body"><ul className="b-making">{line(working ? 'ok' : 'on', t('Reads what you want to see'))}{line(working ? 'on' : '', t('Builds it'))}{line('', t('Puts it here'))}</ul></div>
    </section>
  );
}
