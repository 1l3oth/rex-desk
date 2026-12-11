import { t } from '../lib/i18n';
import { useRouterState } from '@tanstack/react-router';
import { usePanes } from './panes';
import { useSnapshot } from '../lib/query';
import { createPortal } from 'react-dom';
import { chatKey, detach, detachedHere, mainRunOf, useBarSlot } from '../lib/detach';

// The classic stage (public/chat.js renderStage): the head row, the banner, the feed, the composer, and the side panel.
// Same markup and class names, so the classic styles draw it exactly as before.
export type StageHeadProps = { title: string; meta?: string; chips?: React.ReactNode; actions?: React.ReactNode; back?: () => void; onTitle?: () => void };

export function StageHead({ title, meta = '', chips = null, actions = null, back, onTitle }: StageHeadProps) {
  const { rail, side, toggle } = usePanes();
  const path = useRouterState({ select: state => state.location.pathname }), { data: snap } = useSnapshot();
  const chat = detachedHere ? '' : chatKey(path, mainRunOf(snap)), slot = useBarSlot();
  const head = (
    <div className="stage-head">
      <button type="button" className="pane-toggle" data-pane="rail" aria-pressed={rail} onClick={() => toggle('rail')} aria-label={t('Show or hide the list')} title={t('Show or hide the list (Ctrl+B)')}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><rect className="fill" x="3" y="4" width="6.5" height="16" rx="3" fill="currentColor" stroke="none" opacity=".55" /><path d="M9.5 4v16" /></svg></button>
      <button type="button" className="m-menu" onClick={() => document.querySelector('.chat-shell')?.classList.add('show-rail')} aria-label={t('Back to the list')}><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg></button>
      {back ? <button type="button" className="head-back" onClick={back} aria-label={t('Back')} title={t('Back')}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button> : null}
      <div className="head-title"><h1>{onTitle ? <button type="button" className="head-name" onClick={onTitle} title={t`Open ${title}'s profile`}>{title}</button> : title}</h1><span className="meta">{meta}</span>{chips}</div>
      <span className="spacer" />
      <div className="head-actions">{actions}</div>
      {chat ? <button type="button" className="pane-toggle head-detach" onClick={() => detach(chat)} aria-label={t('Open this chat in its own window')} title={t('Open this chat in its own window')}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="7" width="14" height="14" rx="2.5" /><path d="M10 3h9a2 2 0 0 1 2 2v9M14 10l7-7M16 3h5v5" /></svg></button> : null}
      <button type="button" className="pane-toggle" data-pane="side" aria-pressed={side} onClick={() => toggle('side')} aria-label={t('Show or hide the side panel')} title={t('Show or hide the side panel (Ctrl+.)')}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><rect className="fill" x="14.5" y="4" width="6.5" height="16" rx="3" fill="currentColor" stroke="none" opacity=".55" /><path d="M14.5 4v16" /></svg></button>
    </div>
  );
  return slot ? createPortal(head, slot) : head;
}

export type StageProps = StageHeadProps & {
  members?: React.ReactNode; banner?: React.ReactNode; children?: React.ReactNode; composer?: React.ReactNode; side?: React.ReactNode;
  sideClass?: string; top?: boolean; start?: boolean; feedClass?: string; feedRef?: React.Ref<HTMLDivElement>; onScroll?: React.UIEventHandler<HTMLDivElement>; toEnd?: React.ReactNode;
};

export function Stage({ members = null, banner = null, children, composer = null, side = null, sideClass = '', top = false, start = false, feedClass = '', feedRef, onScroll, toEnd = null, ...head }: StageProps) {
  return (
    <>
      <div className={`stage-main${start ? ' start' : ''}`}>
        <div><div id="head"><StageHead {...head} /></div><div id="members">{members}</div></div>
        <div id="banner">{banner}</div>
        <div className={`feed ${feedClass}`} id="feed" ref={feedRef} onScroll={onScroll}><div className="feed-inner" id="feed-inner">{children}</div></div>
        {composer || <div />}
        {top ? null : toEnd}
      </div>
      <aside className={`side${side ? ' on' : ''} ${sideClass}`.trim()} id="side">{side}</aside>
    </>
  );
}
