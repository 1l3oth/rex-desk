import { useState, type CSSProperties } from 'react';
import { t } from '../lib/i18n';
import { useCalm } from '../lib/calm';
import type { Agent } from '../lib/types';
import { around, arrange } from '../lib/desks';
import { agentPicture, initials, REX_MARK, useFaces, WithDot, Av } from './av';
import { RAIL } from './icons';
import { PinRow, RailItem, type Act } from './rows';

type Member = { id: string; name?: string; writing?: boolean };
export type Room = { id: string; name: string; members: Member[]; endedAt?: string; createdAt?: string; image?: string; imageAt?: string };
type Said = { roomId: string; at: string; text?: string; from: { type: string; id?: string; name?: string } };
type Saved = { pins?: string[]; order?: string[] };

const BIG = { rx: 72, ry: 27, most: 9 }, SMALL = { rx: 14.5, ry: 11.5, most: 6 };
// A round table with the faces around it: the ones at the back behind it, the near ones in front.
function Round({ members, agents, big = false, lit = false }: { members: Member[]; agents: Agent[]; big?: boolean; lit?: boolean }) {
  const { data } = useFaces(), { rx, ry, most } = big ? BIG : SMALL;
  // Whoever writes is always at the table.
  const list = members.length > most ? [...members].sort((left, right) => Number(Boolean(right.writing)) - Number(Boolean(left.writing))).slice(0, most) : members, seats = around(list.length, rx, ry);
  return <span className={`table${big ? ' big' : ''}`} aria-hidden="true"><i className={`round${lit ? ' lit' : ''}`} />{list.map((member, index) => {
    const seat = seats[index], agent = agents.find(one => one.id === member.id), src = member.id === 'main' ? REX_MARK : agentPicture(agent || { id: member.id }, data?.AVATARS);
    return <span key={member.id} className={`chair${seat.front ? ' near' : ''}${member.writing ? ' talk' : ''}`} style={{ '--x': `${seat.x}px`, '--y': `${seat.y}px`, '--k': seat.scale } as CSSProperties}>{src ? <img src={src} alt="" /> : <b>{initials(member.name || agent?.name || '')}</b>}{big && member.writing ? <span className="saying"><i /><i /><i /></span> : null}</span>;
  })}</span>;
}

type Props = { rooms: Room[]; saved?: Saved; messages: Said[]; agents: Agent[]; current: string; unread: (key: string) => number; detached: Set<string>; ago: (at: string) => string; act: Act };
/** The meeting rooms: the one where somebody writes as a round table, the others as rows, the ended ones folded away. */
export function Meetings({ rooms, saved, messages, agents, current, unread, detached, ago, act }: Props) {
  const [past, setPast] = useState(false), [stage, setStage] = useState(''), calm = useCalm();
  const { pinned, rest } = arrange(rooms, saved), last = new Map<string, Said>();
  for (const said of messages) if (said.from?.type !== 'system') last.set(said.roomId, said);
  const writers = (room: Room) => room.members.filter(member => member.writing), busy = [...pinned, ...rest].filter(room => writers(room).length);
  // The big table stays with its room until somebody writes in another one, so the list does not jump at every pause.
  if (busy.length && !busy.some(room => room.id === stage)) setStage(busy[0].id);
  const main = calm ? undefined : rooms.find(room => room.id === stage && !room.endedAt);

  const nameOf = (id = '', name = '') => name || (id === 'main' ? t('Rex Agent') : agents.find(agent => agent.id === id)?.name) || t('Agent');
  const words = (room: Room) => {
    const now = writers(room), said = last.get(room.id);
    if (now.length) return now.length === 1 ? t`${nameOf(now[0].id, now[0].name)} is writing` : t`${now.length} are writing`;
    if (said) return `${said.from.type === 'human' ? t('You') : nameOf(said.from.id, said.from.name)}: ${String(said.text || '').replace(/\s+/g, ' ').slice(0, 90)}`;
    return room.members.length === 1 ? t('1 agent') : t`${room.members.length} agents`;
  };
  const row = (room: Room) => {
    const key = `room:${room.id}`, talks = writers(room).length > 0, news = unread(key), at = last.get(room.id)?.at || '';
    const picture = room.image ? <WithDot><Av name={room.name} image={room.image} roomId={room.id} at={room.imageAt || ''} size="sm" /></WithDot> : <Round members={room.members} agents={agents} lit={talks} />;
    return <PinRow key={room.id} kind="rooms" id={room.id} name={room.name} pinned={pinned.includes(room)} act={act}>
      <RailItem avatar={<span className="seatwrap">{picture}</span>} name={room.name} sub={words(room)} badge={news} active={current === room.id} apart={detached.has(key) ? key : ''} act={act} open={() => act.open('room', room.id)} />
      {!news && at && !detached.has(key) ? <time>{ago(at)}</time> : null}
    </PinRow>;
  };
  const others = [...pinned, ...rest].filter(room => room !== main), live = others.filter(room => !room.endedAt || pinned.includes(room)), ended = others.filter(room => room.endedAt && !pinned.includes(room));

  if (!rooms.length) return <div className="meetings"><div className="meet-none">{calm ? null : <Round members={[]} agents={agents} big />}<p>{t('No meeting rooms yet.')}</p><button type="button" className="btn small" onClick={() => act.open('rooms')}>{t('New meeting')}</button></div></div>;
  return <div className="meetings">
    {main ? <button type="button" className={`meet-now${current === main.id ? ' active' : ''}`} data-drag-kind="rooms" data-drag-id={main.id} aria-current={current === main.id ? 'page' : undefined} onClick={() => detached.has(`room:${main.id}`) ? act.front(`room:${main.id}`) : act.open('room', main.id)}>
      <Round members={main.members} agents={agents} big lit={writers(main).length > 0} />
      <span className="meet-words"><b>{main.name}</b><small>{words(main)}</small></span>{unread(`room:${main.id}`) ? <span className="badge">{unread(`room:${main.id}`)}</span> : null}
    </button> : null}
    {live.map(row)}
    {ended.length ? <div className="past"><button type="button" className="past-fold" aria-expanded={past} onClick={() => setPast(!past)}>{t('Ended')}<b>{ended.length}</b>{RAIL.down}</button>{past ? <div className="past-list">{ended.map(row)}</div> : null}</div> : null}
  </div>;
}
