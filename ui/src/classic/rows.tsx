import type { ReactNode } from 'react';
import { t } from '../lib/i18n';
import type { Mood } from '../lib/desks';
import { PIN } from './icons';

/** What a click in the list does. One object for as long as the list lives, so a desk that did not change is not drawn again. */
export type Act = { open: (type: string, id?: string) => void; front: (key: string) => void; pin: (kind: 'agents' | 'rooms', id: string) => void };

// The light over a working agent's line: five copies of it that fade one after the other (glass.css).
const LIT = [0, 1, 2, 3, 4];
const DETACHED = <svg className="dt-mark" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="7" width="14" height="14" rx="2.5" /><path d="M10 3h9a2 2 0 0 1 2 2v9" /></svg>;
const LOOK: Partial<Record<Mood, string>> = { working: 'is-working', waiting: 'is-waiting', stopped: 'is-stopped', asleep: 'is-asleep' };

type ItemProps = { avatar: ReactNode; name: string; sub?: string; badge?: number; title?: string; mood?: Mood | ''; active?: boolean; warm?: string; ttl?: number; spot?: string; /** The chat's window when it has one of its own. */ apart?: string; act: Act; open: () => void };
export function RailItem({ avatar, name, sub = '', badge = 0, title = '', mood = '', active = false, warm = '', ttl = 0, spot, apart = '', act, open }: ItemProps) {
  const count = badge ? <span className="badge">{badge}</span> : null;
  if (apart) return <button type="button" className="item is-detached" onClick={() => act.front(apart)} title={t('In its own window. Click to bring it to the front.')}>{avatar}<span className="name">{name}<span className="sub">{t('In its own window')}</span></span>{count}{DETACHED}</button>;
  const look = mood ? LOOK[mood] || '' : '', cools = mood === 'asleep' && Boolean(warm);
  // The warm countdown (skins.ts) writes its own title on the button, so an agent that watches or is online gets a fresh one.
  return <button key={mood === 'here' ? 'here' : 'row'} type="button" className={`item ${active ? 'active' : ''} ${look}`} onClick={open} data-spot={spot} data-warm={cools ? warm : undefined} data-ttl={cools ? ttl : undefined} title={title || undefined} aria-current={active ? 'page' : undefined}>{avatar}<span className="name">{name}{sub ? <span className="sub">{sub}{look === 'is-working' ? LIT.map(at => <i key={at} className="lit" data-t={sub} aria-hidden="true" />) : null}</span> : null}</span>{count}</button>;
}

/** A row with its pin. Right click and a long press find it by its data (components/groups.tsx). */
export function PinRow({ kind, id, name, pinned = false, hidden = false, act, children }: { kind: 'agents' | 'rooms'; id: string; name: string; pinned?: boolean; hidden?: boolean; act: Act; children: ReactNode }) {
  return <div className={`drag-row${pinned ? ' pinned' : ''}`} data-drag-kind={kind} data-drag-id={id} hidden={hidden}>
    {children}
    <button type="button" className={`pin-btn${pinned ? ' on' : ''}`} onClick={() => act.pin(kind, id)} title={pinned ? t('Unpin') : t('Pin to the top')} aria-label={pinned ? t`Unpin ${name}` : t`Pin ${name} to the top`} aria-pressed={pinned}>{PIN}</button>
  </div>;
}
