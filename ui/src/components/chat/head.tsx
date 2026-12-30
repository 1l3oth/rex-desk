import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { t } from '../../lib/i18n';
import type { Badge, Plan, TrailStep } from '../../lib/chat-head';
import { askWindow, bringBack, chatKey, detach, detachedHere, LEVELS, mainRunOf, seeThroughWorks, setWindowSolid, useWindowSolid } from '../../lib/detach';
import { dragOnMove, justDragged } from '../../lib/drag';
import { keepOnTopWorks, setKeepOnTop, useKeepOnTop } from '../../lib/keep-on-top';
import { useSnapshot } from '../../lib/query';
import { useFlag } from '../../lib/flags';
import { useUi } from '../../lib/ui-store';
import { showOverlay } from '../overlay';
import { showFiles, showList, useFilesInBar, useHiddenFiles } from '../files/window';
import { FolderIcon } from '../files/list';
import { useHoverGrace } from '../../lib/hover-grace';
import { usePanes } from '../../classic/panes';
import './head.css';

/** A row with `node` draws that instead of a button (the see-through slider). */
export type MenuItem = { id: string; label: string; icon: React.ReactNode; /** Its tooltip. */ hint?: string; on?: boolean; run: () => void; node?: React.ReactNode };
export type MenuGroup = { title: string; items: MenuItem[] };
const WEB = 'https://app.rexdesk.dev';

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
  babysit: svg(<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>, 1.75),
  side: svg(<><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M14.5 4v16" /></>, 1.75),
  back: svg(<><rect x="3" y="4" width="18" height="16" rx="3" /><path d="m13 9-3 3 3 3M10 12h7" /></>, 1.75),
  pin: svg(<><path d="M12 17v5" /><path d="M9 3h6l-.8 7 3.3 3.4V17h-11v-3.6L9.8 10Z" /></>, 1.75),
  file: svg(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><path d="M14 3v5h5" /></>, 1.75),
  app: svg(<><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18h2" /></>, 1.75),
  claude: svg(<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12Z" />, 1.75),
  off: svg(<><path d="M12 3v9" /><path d="M6.5 7a8 8 0 1 0 11 0" /></>, 1.75),
  task: svg(<><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>, 1.75),
};
const shell = () => (window as unknown as { __REX_SHELL?: string }).__REX_SHELL || '';

const badgeWord = (kind: Badge) => ({ edit: t('Editing files'), search: t('Reading and searching'), test: t('Running tests'), command: t('Running a command'), think: t('Thinking') } as Record<string, string>)[kind] || '';

export type ChatHeadProps = {
  title: string; avatar: React.ReactNode; badge?: Badge; badgeText?: string; sub?: string; plan?: Plan | null; trail?: TrailStep[];
  working?: boolean; onStop?: () => void; stopTitle?: string; onProfile?: () => void; menu: MenuGroup[]; back?: () => void;
  /** One more pill beside "...". */ pill?: React.ReactNode;
  /** The chat is also open in the Claude app: a small dot on the pill, which opens it there once its link is known. */ app?: { url?: string } | null;
};

// The window part of "...": the side panel, the chat's own window (or the way back), and the see-through level of an own window.
function useWindowGroup(): MenuGroup {
  const path = useRouterState({ select: state => state.location.pathname }), { data: snap } = useSnapshot();
  const { side, toggle } = usePanes(), solid = useWindowSolid(), onTop = useKeepOnTop(), phone = useFlag('phone');
  const key = chatKey(path, mainRunOf(snap));
  const files = useHiddenFiles(), inBar = useFilesInBar(), items: MenuItem[] = files && !inBar ? [{ id: 'files', label: `${t('Files')} ${files}`, icon: ICONS.file, run: showFiles }] : [];
  items.push({ id: 'project-files', label: t('Project files'), icon: <FolderIcon />, run: showList });
  items.push({ id: 'side', label: t('Side panel'), icon: ICONS.side, on: side, run: () => toggle('side') });
  if (detachedHere) items.push({ id: 'main-window', label: t('Back to main window'), icon: ICONS.back, run: () => bringBack(key) });
  else if (key) items.push({ id: 'window', label: t('Open in its own window'), icon: ICONS.window, run: () => { detach(key); } });
  if (keepOnTopWorks()) items.push({ id: 'ontop', label: t('Keep on top'), hint: t('This window stays in front of other apps.'), icon: ICONS.pin, on: onTop, run: () => setKeepOnTop(!onTop) });
  if (phone && !matchMedia('(pointer:coarse)').matches) items.push({ id: 'phone', label: t('Open on phone'), icon: ICONS.app, run: () => showOverlay(close => <PhoneDialog close={close} />) });
  if (detachedHere && seeThroughWorks()) items.push({ id: 'solid', label: t('How solid this window is'), icon: null, run: () => {}, node: (
    <label className="ch-solid" style={{ '--solid': `${solid}%` } as React.CSSProperties} title={shell() === 'macos' ? t('Drag to see through this window. Control+1 to Control+5: 100, 80, 60, 40 or 20%. Control+` (the key left of 1): solid or the last level.') : t('Drag to see through this window. Alt+1 to Alt+5: 100, 80, 60, 40 or 20%. Alt+` (the key left of 1): solid or the last level.')}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" /></svg>
      <input type="range" data-solid min={LEVELS.at(-1)} max="100" step="1" value={solid} aria-label={t('How solid this window is')} onChange={event => setWindowSolid(Number(event.target.value))} />
      <output>{solid >= 100 ? t('Solid') : `${solid}%`}</output>
    </label>
  ) });
  return { title: t('Window'), items };
}

function PhoneDialog({ close }: { close: () => void }) {
  const copy = () => void navigator.clipboard.writeText(WEB).then(() => { useUi.getState().say(t('Link copied.')); close(); }).catch((error: Error) => useUi.getState().say(error.message, true));
  return (
    <div className="dialog-back" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="dialog" role="dialog" aria-label={t('Open on phone')}><h2>{t('Open on phone')}</h2>
        <p className="muted small">{t('On your phone, open this link and sign in with the same account:')}</p>
        <div className="dv-link"><code>{WEB}</code></div>
        <p className="muted small">{t('Needs a paid Rex Desk plan.')}</p>
        <div className="row"><button type="button" className="btn primary" onClick={copy}>{t('Copy link')}</button><button type="button" className="btn" onClick={close}>{t('Close')}</button></div></div>
    </div>
  );
}

// An own window has no title bar: the head moves it, from its empty parts, the name or the face, once the mouse moves
// (lib/drag.ts), so a plain click still opens the profile and a double click zooms the window.
export function dragFromHead(event: React.MouseEvent) {
  if (!detachedHere || !shell()) return;
  if ((event.target as Element).closest('input, a, .ch-more, .bby-pill, .top-pin, .ch-stop, .ch-trail, .ch-plan, .ch-win, .ch-back')) return;
  dragOnMove(event);
}

// An own window's buttons on Windows; closeTitle says where its content goes on close.
export const winButtons = (closeTitle: string) => <span className="ch-pill ch-win">
  <button type="button" className="win-btn" onClick={() => askWindow('minimize')} aria-label={t('Minimize')} title={t('Minimize')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 6.5h8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg></button>
  <button type="button" className="win-btn" onClick={() => askWindow('maximize')} aria-label={t('Maximize or restore')} title={t('Maximize')}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg></button>
  <button type="button" className="win-btn close" onClick={() => askWindow('close')} aria-label={t('Close')} title={closeTitle}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg></button>
</span>;
const WIN_BUTTONS = winButtons(t('Close (the chat goes back to the main window)'));

// Shown only while this window is kept on top; a click lets it go behind other windows again.
export function TopPin({ className }: { className: string }) {
  if (!useKeepOnTop()) return null;
  return <button type="button" className={`${className} top-pin`} aria-pressed="true" aria-label={t('Keep on top')} title={t('This window is kept on top. Click to stop.')} onClick={() => setKeepOnTop(false)}>{ICONS.pin}</button>;
}

// A chat page without the chat head (Rex Agent before the first message) still moves and closes its own window.
export const OwnWindowButtons = () => (detachedHere && shell() === 'windows' ? <span className="own-win"><TopPin className="ch-icon" />{WIN_BUTTONS}</span> : null);

// A narrow head beside the Babysit pill keeps only the face (styles/babysit.css). "Reconnecting…" stands under the name, so it then takes the row at the top (chat.css, --note-h).
function useFolded() {
  const meta = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = meta.current; if (!node) return;
    const look = () => { node.toggleAttribute('data-folded', node.offsetWidth <= 1); };
    look(); const size = new ResizeObserver(look); size.observe(node);
    return () => size.disconnect();
  }, []);
  return meta;
}

export function ChatHead({ title, avatar, badge = '', badgeText = '', sub = '', plan = null, trail = [], working = false, onStop, stopTitle, onProfile, menu, back, pill = null, app = null }: ChatHeadProps) {
  const windowGroup = useWindowGroup(), meta = useFolded();
  const face = <span className="ch-av">{avatar}{badge ? <span className={`ch-badge${badge === 'think' ? ' think' : ''}`} data-kind={badge} title={badgeText || badgeWord(badge)} aria-label={badgeText || badgeWord(badge)}><i>{ICONS[badge]}</i></span> : null}</span>;
  const groups = [...menu.slice(0, 1), windowGroup, ...menu.slice(1)];
  return (
    <div data-feature="chat-head" className="chat-head" data-working={working || undefined} onMouseDown={dragFromHead}
      onClickCapture={event => { if (justDragged()) { event.preventDefault(); event.stopPropagation(); } }}
      onDoubleClick={event => { if (detachedHere && shell() && !(event.target as Element).closest('button, a, input')) askWindow('maximize'); }}>
      <div className="ch-pill ch-left">
        {detachedHere ? null : <button type="button" className="ch-back m-menu" onClick={() => document.querySelector('.chat-shell')?.classList.add('show-rail')} aria-label={t('Back to the list')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>}
        {back ? <button type="button" className="ch-back head-back" onClick={back} aria-label={t('Back')} title={t('Back')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button> : null}
        <span className="ch-avwrap">
          {onProfile ? <button type="button" className="ch-face" onClick={onProfile} tabIndex={-1} aria-hidden="true">{face}</button> : face}
          {app ? (app.url ? <a className="ch-app" href={app.url} target="_blank" rel="noopener" aria-label={t('Open in Claude app')} title={t('Also open in the Claude app. Click to open it there.')} />
            : <span className="ch-app busy" role="img" aria-label={t('Connecting…')} title={t('Opening in the Claude app…')} />) : null}
        </span>
        <span className="ch-meta" ref={meta}>
          {onProfile ? <button type="button" className="ch-name" onClick={onProfile} title={t`Open ${title}'s profile`}>{title}</button> : <span className="ch-name">{title}</span>}
          <Progress plan={plan} trail={trail} sub={sub} working={working} />
          <span className="ch-away" aria-hidden="true">{t('Reconnecting…')}</span>
        </span>
      </div>
      <span className="ch-grow" />
      <div className="ch-corner">
        {detachedHere && shell() === 'windows' ? WIN_BUTTONS : null}
        {working && onStop ? <button type="button" className="ch-stop" onClick={onStop} title={stopTitle || t('Stop the agent')} aria-label={t('Stop')}><span className="ch-stop-sq" aria-hidden="true" /><span className="ch-stop-text">{t('Stop')}</span></button> : null}
        {pill}
        <div className="ch-pill ch-actions">
          {/* The main window shows its pin once, in the window bar. */}
          {detachedHere ? <TopPin className="ch-icon" /> : null}
          <HeadMenu groups={groups} mark={windowGroup.items[0].id === 'files'} />
        </div>
      </div>
    </div>
  );
}

// The plan bar ("3 of 7") under the name; hovering it (or the status line) shows the last steps.
function Progress({ plan, trail, sub, working }: { plan: Plan | null; trail: TrailStep[]; sub: string; working: boolean }) {
  const [pick, setPick] = useState(-1);
  const { open, setOpen, toggle, hover } = useHoverGrace(() => setPick(-1));
  const id = useId(), box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away); return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  if (!plan && !sub && !trail.length) return null;
  const shown = trail[pick >= 0 && pick < trail.length ? pick : trail.length - 1];
  const label = plan ? t`Step ${plan.at} of ${plan.of}${plan.steps[plan.at - 1]?.name ? `: ${plan.steps[plan.at - 1].name}` : ''}` : sub;
  return (
    <span className="ch-prog" ref={box} {...hover}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false); }}>
      <button type="button" className="ch-plan" aria-expanded={trail.length ? open : undefined} aria-controls={trail.length ? id : undefined} aria-label={label} title={trail.length ? undefined : label} onClick={toggle}>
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

// "..." opens on hover (a click or tap opens it too) and closes a moment after the pointer leaves.
export function HeadMenu({ groups, mark = false }: { groups: MenuGroup[]; /** A dot on the button: hidden files wait in the menu. */ mark?: boolean }) {
  const { open, setOpen, toggle, hover } = useHoverGrace();
  const wrap = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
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
    <div className="ch-more" ref={wrap} data-open={open || undefined} onKeyDown={onKey} {...hover}>
      <button ref={button} type="button" className="ch-icon head-more" aria-haspopup="menu" aria-expanded={open} aria-label={t('More')} title={open ? undefined : t('More')} onClick={toggle}>
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
        {mark ? <span className="ch-mark" aria-hidden="true" /> : null}
      </button>
      {open ? (
        <div className="ch-menu" role="menu" aria-label={t('More')}>
          {groups.filter(group => group.items.length).map((group, index) => (
            <div key={group.title} className="ch-group" role="group" aria-label={group.title}>
              {index ? <div className="ch-sep" /> : null}
              <div className="ch-group-title">{group.title}</div>
              {group.items.map(item => item.node ? <div key={item.id} className="ch-row" data-item={item.id}>{item.node}</div> : <button key={item.id} type="button" role={item.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.on === undefined ? undefined : item.on} data-item={item.id} title={item.hint || (item.label.length > 28 ? item.label : undefined)} className={`ch-item${item.on ? ' on' : ''}`} onClick={() => { setOpen(false); item.run(); }}>{item.icon}<span>{item.label}</span>{item.on ? <span className="ch-check" aria-hidden="true">{svg(<path d="m5 12 5 5 9-10" />, 2.2)}</span> : null}</button>)}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
