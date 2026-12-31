import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { WithDot } from '../classic/av';
import { RAIL } from '../classic/icons';
import { nav } from '../classic/open';
import { openSide } from '../classic/side-tab';
import { still } from '../lib/calm';
import { shortName, type Mood } from '../lib/desks';
import { t } from '../lib/i18n';
import { Head, useMood, type Person } from './alive';
import { scaleOf } from './glide';

// The agent's own desk, close up: its face and those it works with stand behind the edge, exactly as on the left side
// (classic/desks.tsx). A light runs along the edge from the one who writes to the one who reads. Styles: public/side-glass.css.
export type Mate = Person & {
  /** The agent this board belongs to. */ me: boolean;
  /** Another word with every message between the two. */ talk: string; /** The newest one was written by this mate. */ wrote: boolean;
};

const MOOD: Record<Mood, () => string> = {
  working: () => t('Working'), waiting: () => t('Needs you'), stopped: () => t('Stopped'), here: () => t('Online'), asleep: () => t('Asleep'), away: () => t('Offline'),
};
type Said = { id: string; name: string; mood: Mood; right: number; top: number };
/** The label of the face you point at stands beside the panel, over the chat. */
function Label({ said }: { said: Said }) {
  const shell = document.querySelector('.chat-shell'); if (!shell) return null;
  const style = { right: said.right, top: said.top, left: 'auto' };
  return createPortal(<span className={`desk-tag to-left${said.mood === 'waiting' ? ' ask' : ''}`} style={style} aria-hidden="true"><b>{said.name}</b><small>{MOOD[said.mood]()}</small></span>, shell);
}

const classOf = (mate: Mate, mood: Mood) => `is-${mood}${mate.me ? ' active big' : ''}`;
function Seat({ mate, say }: { mate: Mate; say: (said: Said | null) => void }) {
  const mood = useMood(mate);
  const point = (event: SyntheticEvent<HTMLElement>) => {
    const side = document.getElementById('side'), face = event.currentTarget.querySelector('.face')?.getBoundingClientRect(); if (!side || !face) return;
    const scale = scaleOf(side); say({ id: mate.id, name: mate.name, mood, right: (innerWidth - side.getBoundingClientRect().left) / scale + 8, top: (face.top + face.height / 2) / scale });
  };
  const open = () => {
    say(null); if (mate.me) { openSide('activity'); return; }
    if (mate.agent?.main) nav.open?.('main'); else nav.open?.(mate.agent?.runId ? 'run' : 'specialist', mate.agent?.runId || mate.id);
  };
  return (
    <button type="button" className={`seat ${classOf(mate, mood)}`} data-face={mate.id} aria-label={`${mate.name}, ${MOOD[mood]()}`} onClick={open}
      onPointerEnter={point} onPointerLeave={() => say(null)} onFocus={point} onBlur={() => say(null)}>
      <span className="face"><WithDot><Head person={mate} /></WithDot>{mood === 'waiting' ? <i className="hand">{RAIL.hand}</i> : null}</span>
    </button>
  );
}
const Lamp = ({ mate }: { mate: Mate }) => <i className={`lamp ${classOf(mate, useMood(mate))}`} data-lamp={mate.id} />;
const Ghost = ({ mate }: { mate: Mate }) => <span className={`ghost ${classOf(mate, useMood(mate))}`}><Head person={mate} /></span>;
const Name = ({ mate }: { mate: Mate }) => <i className={classOf(mate, useMood(mate))}>{shortName(mate.name)}</i>;

const REACH = 24;
function run(top: HTMLElement, from: string, to: string) {
  const spark = top.querySelector<HTMLElement>('.spark');
  const at = (id: string) => {
    const lamp = top.querySelector<HTMLElement>(`[data-lamp="${CSS.escape(id)}"]`);
    return lamp ? lamp.offsetLeft + lamp.offsetWidth / 2 - REACH : null;
  };
  const start = at(from), end = at(to); if (!spark || start === null || end === null) return;
  const step = (part: number, wide: number, opacity: number, offset: number) => ({ transform: `translateX(${start + (end - start) * part}px) scaleX(${wide})`, opacity, offset });
  spark.animate([step(0, 0.5, 0, 0), step(0.25, 1.5, 1, 0.25), step(0.8, 1.5, 1, 0.8), step(1, 0.5, 0, 1)], { duration: 780, easing: 'cubic-bezier(.45,.05,.3,1)' });
}
function useSparks(mates: Mate[]) {
  const top = useRef<HTMLDivElement>(null), was = useRef<Map<string, string> | null>(null), key = mates.map(mate => `${mate.id} ${mate.talk}`).join('|'), latest = useRef(mates);
  useEffect(() => { latest.current = mates; });
  useEffect(() => {
    const me = latest.current.find(mate => mate.me)?.id || '';
    for (const mate of latest.current) {
      const before = was.current?.get(mate.id);
      if (!mate.me && before !== undefined && before !== mate.talk && top.current && !still()) run(top.current, mate.wrote ? mate.id : me, mate.wrote ? me : mate.id);
    }
    was.current = new Map(latest.current.map(mate => [mate.id, mate.talk]));
  }, [key]);
  return top;
}

/** screen: what it works on right now, standing on the desk (design/line/screen.tsx). */
export function OwnDesk({ mates, children, screen }: { mates: Mate[]; children: ReactNode; screen?: ReactNode }) {
  const [said, say] = useState<Said | null>(null), top = useSparks(mates);
  return (
    <div className={`nd${screen ? ' has-screen' : ''}`} style={{ '--n': mates.length, '--me': mates.findIndex(mate => mate.me) } as CSSProperties}>
      <div className="nd-seats">{mates.map(mate => <Seat key={mate.id} mate={mate} say={say} />)}</div>
      {screen}
      <div className="nd-top" ref={top} aria-hidden="true">{mates.map(mate => <Lamp key={mate.id} mate={mate} />)}<i className="spark" /></div>
      <div className="nd-front">
        <div className="nd-pane" aria-hidden="true">{mates.map(mate => <Ghost key={mate.id} mate={mate} />)}</div>
        <div className="nd-names" aria-hidden="true">{mates.map(mate => <Name key={mate.id} mate={mate} />)}</div>
        {children}
      </div>
      {said ? <Label said={said} /> : null}
    </div>
  );
}
