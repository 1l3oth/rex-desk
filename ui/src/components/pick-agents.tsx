import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../lib/i18n';
import { showOverlay } from './overlay';

// The dialog to pick agents (a new meeting room, a group): a name, a search, and a card per agent to tick.
export type Person = { id: string; name: string; projectSlug?: string; main?: boolean };
export type PickOptions<P extends Person> = {
  key: string; className?: string; title: string; intro: string;
  name: { value?: string; placeholder: string; maxlength: number };
  people: P[]; picked?: string[];
  /** Shows the picked names as removable chips; fixed stays first and cannot be removed. */ chips?: { fixed: string };
  avatar: (person: P) => ReactNode; sub: (person: P) => string;
  countText: (size: number) => string; goText: string; goNeedsPick?: boolean; focus?: 'name' | 'find';
  submit: (result: { name: string; members: string[]; picked: Set<string>; close: () => void }) => void | Promise<void>;
};

const TICK = <span className="ra-tick" aria-hidden="true"><svg viewBox="0 0 16 16" width="12" height="12"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></span>;
const FIND_ICON = <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;

function PickAgents<P extends Person>({ options, close }: { options: PickOptions<P>; close: () => void }) {
  const { key, className = '', title, intro, name, people, chips, avatar, sub, countText, goText, goNeedsPick = false, focus = 'name', submit } = options;
  const [picked, setPicked] = useState(() => new Set(options.picked || [])), [words, setWords] = useState('');
  const nameBox = useRef<HTMLInputElement>(null), findBox = useRef<HTMLInputElement>(null);
  useEffect(() => { (focus === 'find' ? findBox : nameBox).current?.focus(); }, [focus]);
  const flip = (id: string) => setPicked(old => { const fresh = new Set(old); if (!fresh.delete(id)) fresh.add(id); return fresh; });
  const found = (person: P) => !words || `${person.name} ${person.projectSlug || ''}`.toLowerCase().includes(words);
  const chosen = people.filter(person => picked.has(person.id));
  return (
    <div className="dialog-back" onClick={event => { if (event.target === event.currentTarget) close(); }} onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      <form className={`dialog ra-dialog${className ? ` ${className}` : ''}`} aria-labelledby={`${key}-title`} onSubmit={event => { event.preventDefault(); void submit({ name: String(new FormData(event.currentTarget).get('name') || ''), members: [...picked], picked, close }); }}>
        <header className="ra-head"><div><h2 id={`${key}-title`}>{title}</h2><p>{intro}</p></div><button type="button" className="ra-x" onClick={close} aria-label={t`Close`}>×</button></header>
        <label className="ra-field"><span>{t`Name`}</span><input ref={nameBox} type="text" name="name" placeholder={name.placeholder} required maxLength={name.maxlength} defaultValue={name.value || ''} /></label>
        <div className="ra-search">{FIND_ICON}<input ref={findBox} type="search" placeholder={t`Find an agent or a project`} aria-label={t`Find an agent or a project`} {...{ [`data-${key}-find`]: '' }} onInput={event => setWords(event.currentTarget.value.trim().toLowerCase())} /></div>
        {chips ? <div className="ra-chosen" {...{ [`data-${key}-chosen`]: '' }}>
          {chips.fixed ? <span className="ra-chip fixed">{chips.fixed}</span> : null}
          {chosen.length ? chosen.map(person => <button key={person.id} type="button" className="ra-chip" data-pick={person.id} title={t`Remove`} onClick={() => flip(person.id)}>{person.name} <span aria-hidden="true">×</span></button>) : <span className="ra-none">{t`Nobody picked yet`}</span>}
        </div> : null}
        <div className="ra-grid" role="group" aria-label={t`Agents`}>
          {people.length ? people.map(person => { const on = picked.has(person.id); return (
            <button key={person.id} type="button" className={`ra-card${on ? ' on' : ''}`} data-pick={person.id} aria-pressed={on} hidden={!found(person)} onClick={() => flip(person.id)}>{avatar(person)}<span className="ra-text"><b>{person.name}</b><small>{sub(person)}</small></span>{TICK}</button>
          ); }) : <p className="muted">{t`No agents yet. Create one with the + next to Agents.`}</p>}
        </div>
        <footer className="ra-foot"><span className="ra-count" {...{ [`data-${key}-count`]: '' }}>{countText(picked.size)}</span><button className="btn" type="button" onClick={close}>{t`Cancel`}</button><button className="btn primary" {...{ [`data-${key}-go`]: '' }} disabled={goNeedsPick && !picked.size}>{goText}</button></footer>
      </form>
    </div>
  );
}

export const pickAgentsDialog = <P extends Person>(options: PickOptions<P>) => showOverlay(close => <PickAgents options={options} close={close} />);
