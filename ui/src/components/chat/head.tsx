import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../lib/i18n';
import type { Badge, Plan, TrailStep } from '../../lib/chat-head';
import { useBarSlot } from '../../lib/detach';
import { LeadButtons, SideToggle } from '../../classic/stage';
import './head.css';

export type MenuItem = { id: string; label: string; icon: React.ReactNode; on?: boolean; run: () => void };
export type MenuGroup = { title: string; items: MenuItem[] };

const svg = (body: React.ReactNode, width = 2) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>;
export const ICONS = {
  edit: svg(<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />, 2.2),
  search: svg(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.4-3.4" /></>, 2.4),
  test: svg(<><path d="M9 3h6" /><path d="M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3" /></>, 2.2),
  command: svg(<><path d="m5 8 5 4-5 4" /><path d="M12 16h7" /></>, 2.4),
  think: svg(<><circle cx="6" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18" cy="12" r="1.2" /></>, 2.4),
  handoff: svg(<><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>, 1.75),
  add: svg(<><circle cx="9" cy="8" r="3.5" /><path d="M3 19c0-3 2.7-5 6-5s6 2 6 5" /><path d="M19 8v6M16 11h6" /></>, 1.75),
  window: svg(<><path d="M14 4h6v6" /><path d="M10 14 20 4" /><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6" /></>, 1.75),
  speaker: svg(<><path d="M11 5 6 9H2v6h4l5 4V5Z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 5.5a9 9 0 0 1 0 13" /></>, 1.75),
  phone: svg(<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z" />, 1.75),
  wave: svg(<path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />, 1.75),
  terminal: svg(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m7 9 3 3-3 3M13 15h4" /></>, 1.75),
  close: svg(<><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></>, 1.75),
  move: svg(<><path d="M4 12h12" /><path d="m12 7 5 5-5 5" /><path d="M20 4v16" /></>, 1.75),
  end: svg(<><rect x="6" y="6" width="12" height="12" rx="2" /></>, 1.75),
  away: svg(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>, 1.75),
};

const badgeWord = (kind: Badge) => ({ edit: t('Editing files'), search: t('Reading and searching'), test: t('Running tests'), command: t('Running a command'), think: t('Thinking') } as Record<string, string>)[kind] || '';

export type ChatHeadProps = {
  title: string; avatar: React.ReactNode; badge?: Badge; badgeText?: string; sub?: string; plan?: Plan | null; trail?: TrailStep[];
  working?: boolean; onStop?: () => void; stopTitle?: string; onProfile?: () => void; menu: MenuGroup[]; extra?: React.ReactNode; strip?: React.ReactNode; back?: () => void;
};

export function ChatHead({ title, avatar, badge = '', badgeText = '', sub = '', plan = null, trail = [], working = false, onStop, stopTitle, onProfile, menu, extra = null, strip = null, back }: ChatHeadProps) {
  const slot = useBarSlot();
  const face = <span className="ch-av">{avatar}{badge ? <span className={`ch-badge${badge === 'think' ? ' think' : ''}`} data-kind={badge} title={badgeText || badgeWord(badge)} aria-label={badgeText || badgeWord(badge)}>{ICONS[badge]}</span> : null}</span>;
  const head = (
    <div className="chat-head" data-working={working || undefined}>
      <LeadButtons back={back} />
      <div className="ch-pill ch-left">
        {onProfile ? <button type="button" className="ch-face" onClick={onProfile} tabIndex={-1} aria-hidden="true">{face}</button> : face}
        <span className="ch-meta">
          {onProfile ? <button type="button" className="ch-name" onClick={onProfile} title={t`Open ${title}'s profile`}>{title}</button> : <span className="ch-name">{title}</span>}
          <Progress plan={plan} trail={trail} sub={sub} working={working} />
        </span>
      </div>
      <span className="ch-grow" />
      {extra ? <div className="ch-extra">{extra}</div> : null}
      {working && onStop ? <button type="button" className="ch-stop" onClick={onStop} title={stopTitle || t('Stop the agent')}><span className="ch-stop-sq" aria-hidden="true" /><span className="ch-stop-text">{t('Stop')}</span></button> : null}
      <div className="ch-pill ch-actions">
        <SideToggle />
        {menu.some(group => group.items.length) ? <HeadMenu groups={menu} /> : null}
      </div>
    </div>
  );
  if (slot) return createPortal(head, slot);
  return <>{head}{strip ? <div className="ch-strip">{strip}</div> : null}</>;
}

// The plan bar ("3 of 7") under the name; hovering it (or the status line) shows the last steps.
function Progress({ plan, trail, sub, working }: { plan: Plan | null; trail: TrailStep[]; sub: string; working: boolean }) {
  const [open, setOpen] = useState(false), [pick, setPick] = useState(-1);
  const id = useId(), box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) { setOpen(false); setPick(-1); } };
    document.addEventListener('pointerdown', away); return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  if (!plan && !sub && !trail.length) return null;
  const shown = trail[pick >= 0 && pick < trail.length ? pick : trail.length - 1];
  const label = plan ? t`Step ${plan.at} of ${plan.of}${plan.steps[plan.at - 1]?.name ? `: ${plan.steps[plan.at - 1].name}` : ''}` : sub;
  return (
    <span className="ch-prog" ref={box} onPointerEnter={event => { if (event.pointerType === 'mouse') setOpen(true); }} onPointerLeave={event => { if (event.pointerType === 'mouse') { setOpen(false); setPick(-1); } }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) { setOpen(false); setPick(-1); } }}>
      <button type="button" className="ch-plan" aria-expanded={trail.length ? open : undefined} aria-controls={trail.length ? id : undefined} aria-label={label} title={trail.length ? undefined : label} onClick={() => setOpen(!open)}>
        {plan ? <><span className="ch-segs" aria-hidden="true">{plan.steps.map((step, index) => <i key={index} className={step.phase} />)}</span><span className="ch-plan-label">{t`${plan.at} of ${plan.of}`}</span></> : <span className="ch-sub">{sub}</span>}
      </button>
      {open && trail.length ? (
        <span className="ch-trail" id={id} role="group" aria-label={t('Last steps')}>
          {plan ? <span className="ch-trail-title">{label}</span> : null}
          <span className="ch-trail-row">
            {trail.map((step, index) => <span key={index} className={`ch-step${step.current ? ' current' : ''}${index === pick ? ' picked' : ''}`} data-kind={step.kind} tabIndex={0} aria-label={step.text} onPointerEnter={() => setPick(index)} onFocus={() => setPick(index)}>{ICONS[step.kind || 'think']}</span>)}
          </span>
          {shown ? <span className="ch-trail-text">{shown.text}{shown.current && working ? <span className="ch-now">{t('now')}</span> : null}</span> : null}
        </span>
      ) : null}
    </span>
  );
}

// "..." opens on hover after a short wait (a click or tap opens it too), and closes a moment after the pointer leaves.
export function HeadMenu({ groups }: { groups: MenuGroup[] }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const later = (value: boolean, wait: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(value), wait); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away); return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  const items = () => [...(wrap.current?.querySelectorAll<HTMLButtonElement>('.ch-item') || [])];
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); button.current?.focus(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (!open) { setOpen(true); requestAnimationFrame(() => items()[0]?.focus()); return; }
    const list = items(), at = list.indexOf(document.activeElement as HTMLButtonElement);
    list[(at + (event.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
  };
  return (
    <div className="ch-more" ref={wrap} data-open={open || undefined} onKeyDown={onKey}
      onPointerEnter={event => { if (event.pointerType === 'mouse') later(true, open ? 0 : 250); }}
      onPointerLeave={event => { if (event.pointerType === 'mouse') later(false, 200); }}>
      <button ref={button} type="button" className="ch-icon head-more" aria-haspopup="menu" aria-expanded={open} aria-label={t('More')} title={open ? undefined : t('More')} onClick={() => { clearTimeout(timer.current); setOpen(!open); }}>
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
      </button>
      {open ? (
        <div className="ch-menu" role="menu" aria-label={t('More')}>
          {groups.filter(group => group.items.length).map((group, index) => (
            <div key={group.title} className="ch-group" role="group" aria-label={group.title}>
              {index ? <div className="ch-sep" /> : null}
              <div className="ch-group-title">{group.title}</div>
              {group.items.map(item => <button key={item.id} type="button" role={item.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.on === undefined ? undefined : item.on} data-item={item.id} className={`ch-item${item.on ? ' on' : ''}`} onClick={() => { setOpen(false); item.run(); }}>{item.icon}<span>{item.label}</span>{item.on ? <span className="ch-check" aria-hidden="true">{svg(<path d="m5 12 5 5 9-10" />, 2.2)}</span> : null}</button>)}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
