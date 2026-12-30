import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { Av } from '../classic/av';
import { Floor } from '../classic/desks';
import { t } from '../lib/i18n';
import { useSeated } from '../lib/seated';
import { Head } from './alive';
import { focusBlock, idOf, put, useArrange } from './arrange';
import { nameOf } from './blocks';
import { give, giftOf, nameOfWho, whoAt, whoHas } from './give';
import { play } from './glide';
import type { Block, BoardAgent, BoardSnap, SideInfo, Who } from './types';

// "Who has it": the desks of the left side once more, the group chats, and everyone. One press gives it.
const MOST = 4, NOTHING = { open: () => undefined, front: () => undefined, pin: () => undefined };
/** Small faces in a row, and how many more there are. */
export function Faces({ agents }: { agents: BoardAgent[] }) {
  return (
    <span className="hs" aria-hidden="true">
      {agents.slice(0, MOST).map(agent => <Head key={idOf(agent)} person={{ id: idOf(agent), name: agent.name, agent }} />)}
      {agents.length > MOST ? <i>{agents.length}</i> : null}
    </span>
  );
}
/** In the head of a widget that others have too. */
export function Has({ info, block }: { info: SideInfo; block: Block }) {
  const { snap, agent } = info, gift = snap.sideGifts?.length ? giftOf(snap, agent, block) : undefined;
  if (!gift) return null;
  const { name } = nameOfWho(snap, gift.who);
  return <span className="b-has" role="img" title={name} aria-label={t`${name} has it`}><Faces agents={whoHas(snap, gift.who)} /></span>;
}
export const openWho = (id = '') => put({ menu: null, flipped: '', sheet: 'who', whose: id });
export const closeWho = () => { const { whose } = useArrange.getState(); put({ sheet: '', whose: '' }); requestAnimationFrame(() => focusBlock(whose)); };

function sayWho(snap: BoardSnap, agent: BoardAgent, block?: Block) {
  const gift = block && giftOf(snap, agent, block), press = t('Press one agent, a whole desk, a group chat, or everyone.');
  if (!gift) return `${t`Only ${agent.name} has it now.`} ${press}`;
  const { name, many } = nameOfWho(snap, gift.who);
  return `${many ? t`${name} have it now.` : t`${name} has it now.`} ${press}`;
}
/** Which agent or desk a press on the desks means. */
function pressed(event: MouseEvent): Who | null {
  const at = event.target instanceof Element ? event.target : null, seat = at?.closest<HTMLElement>('[data-drag-id]')?.dataset.dragId;
  if (seat) return { kind: 'agent', id: seat };
  return at?.closest('.plate') ? whoAt(at.closest<HTMLElement>('[data-desk]')?.dataset.desk || '') : null;
}
export function WhoSheet({ info, board }: { info: SideInfo; board: Block[] }) {
  const whose = useArrange(state => state.whose), desks = useSeated(state => state.desks), box = useRef<HTMLDivElement>(null), { snap, agent } = info;
  const block = whose ? board.find(one => one.id === whose) : undefined, name = block ? nameOf(block) : t('this board'), rooms = snap.rooms || [];
  useLayoutEffect(() => {
    if (box.current) play(box.current, [{ transform: 'translateY(100%)' }, { transform: 'none' }], 360);
    box.current?.querySelector<HTMLElement>('[data-shut]')?.focus({ preventScroll: true });
  }, []);
  const to = (who: Who) => { closeWho(); void give(agent, who, block); };
  // The desks are the ones of the left side, so a press must not open a chat or a desk here.
  const press = (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); const who = pressed(event); if (who) to(who); };
  if (whose && !block) return null;
  return (
    <div ref={box} className="b-sheet whos" role="dialog" aria-label={t`Who has ${name}?`}>
      <div className="b-sheet-top"><b>{t`Who has ${name}?`}</b><button type="button" className="wk-word" data-shut onClick={closeWho}>{t('Close')}</button></div>
      <div className="who-in">
        <p>{sayWho(snap, agent, block)}</p>
        {snap.mainAgent ? (
          <button type="button" className="who-main" data-who="main" onClick={() => to({ kind: 'agent', id: 'main' })}>
            <Head person={{ id: 'main', name: snap.mainAgent.name, agent: { ...snap.mainAgent, main: true } }} /><b>{snap.mainAgent.name}</b>
          </button>
        ) : null}
        <div className="rail whorail" onClickCapture={press}><div className="rail-scroll"><Floor desks={desks} sifting={false} above={0} act={NOTHING} /></div></div>
        {rooms.length ? <div className="who-rooms">{rooms.map(room => (
          <button key={room.id} type="button" data-room={room.id} onClick={() => to({ kind: 'room', id: room.id })}>
            {room.image ? <Av name={room.name} image={room.image} roomId={room.id} size="sm" /> : <Faces agents={whoHas(snap, { kind: 'room', id: room.id })} />}
            <span><b>{room.name}</b><small>{t('Group chat')}</small></span>
          </button>
        ))}</div> : null}
      </div>
      <div className="who-foot"><button type="button" className="wk-word main" data-every onClick={() => to({ kind: 'all', id: '' })}>{t('Everyone')}</button></div>
    </div>
  );
}
