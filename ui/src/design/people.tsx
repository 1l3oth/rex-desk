import './design.css';
import type { ReactNode } from 'react';
import { MiniFace, useWide } from '../side/alive';
import { OwnDesk } from '../side/own-desk';
import { useCalm } from '../lib/calm';
import type { BoardAgent } from '../side/types';

type Someone = { agent: BoardAgent; /** It asks the person something. */ waits?: boolean };
/** The real face of an agent, awake or asleep. Never a circle with letters. */
export const Face = ({ agent, waits = false }: Someone) => <MiniFace person={{ id: agent.id, name: agent.name, agent }} waits={waits} />;

type DeskProps = {
  agent: BoardAgent; /** What it works on. */ title: string; /** Short, like the time. */ end?: string;
  /** Those it works with, two at most. */ beside?: BoardAgent[]; children: ReactNode;
};
/** An agent close up. Lively: it sits at a glass desk with those it works with. In Calm and on a phone: only what stands on the desk. */
export function AgentDesk({ agent, title, end, beside = [], children }: DeskProps) {
  const calm = useCalm(), wide = useWide(), words = <><div className="nd-title"><b title={title}>{title}</b>{end ? <time>{end}</time> : null}</div>{children}</>;
  if (calm || !wide) return <div className="nd ds-desk"><div className="nd-front">{words}</div></div>;
  const mate = (one: BoardAgent, me: boolean) => ({ id: one.id, name: one.name, agent: one, me, talk: '', wrote: false }), [left, right] = beside;
  return <OwnDesk mates={[...(left ? [mate(left, false)] : []), mate(agent, true), ...(right ? [mate(right, false)] : [])]}>{words}</OwnDesk>;
}

export const Rows = ({ children }: { children: ReactNode }) => <ul className="ds-rows">{children}</ul>;
/** lead: a Face or an icon. end: a time, a number or one word. */
export function Row({ title, sub, lead, end, onClick }: { title: string; sub?: ReactNode; lead?: ReactNode; end?: ReactNode; onClick?: () => void }) {
  const inside = <>{lead ? <span className="ds-lead">{lead}</span> : null}
    <span className="tx"><b title={title}>{title}</b>{sub ? <small>{sub}</small> : null}</span>{end ? <span className="ds-end">{end}</span> : null}</>;
  return <li>{onClick ? <button type="button" className="ds-row" onClick={onClick}>{inside}</button> : <div className="ds-row">{inside}</div>}</li>;
}
