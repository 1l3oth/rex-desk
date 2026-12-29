import { t } from '../lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { SideEdge } from './edge';
import { usePanes } from './panes';
import { useSnapshot } from '../lib/query';
import { chatKey, detach, detachedHere, mainRunOf } from '../lib/detach';
import { dragFromHead, OwnWindowButtons } from '../components/chat/head';

// The classic stage (public/chat.js renderStage): the head row, the banner, the feed, the composer, and the side panel.
// Same markup and class names, so the classic styles draw it exactly as before.
export type StageHeadProps = { title: string; meta?: string; chips?: React.ReactNode; actions?: React.ReactNode; back?: () => void; onTitle?: () => void;
  /** Stands in for the title: a face with a name and a line under it. */ who?: React.ReactNode; /** One page up. On a phone the arrow goes there instead of to the list. */ up?: () => void };

export function LeadButtons({ back, up }: { back?: () => void; up?: () => void }) {
  const { rail, toggle } = usePanes();
  return <>
    <button type="button" className="pane-toggle" data-pane="rail" aria-pressed={rail} onClick={() => toggle('rail')} aria-label={t('Show or hide the list')} title={t('Show or hide the list (Ctrl+B)')}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><rect className="fill" x="3" y="4" width="6.5" height="16" rx="3" fill="currentColor" stroke="none" opacity=".55" /><path d="M9.5 4v16" /></svg></button>
    <button type="button" className="m-menu" onClick={() => up ? up() : document.querySelector('.chat-shell')?.classList.add('show-rail')} aria-label={up ? t('Back') : t('Back to the list')}><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg></button>
    {back ? <button type="button" className="head-back" onClick={back} aria-label={t('Back')} title={t('Back')}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button> : null}
  </>;
}

export function SideToggle() {
  const { side, toggle } = usePanes();
  return <button type="button" className="pane-toggle" data-pane="side" aria-pressed={side} onClick={() => toggle('side')} aria-label={t('Show or hide the side panel')} title={t('Show or hide the side panel (Ctrl+.)')}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><rect className="fill" x="14.5" y="4" width="6.5" height="16" rx="3" fill="currentColor" stroke="none" opacity=".55" /><path d="M14.5 4v16" /></svg></button>;
}

export function useDetachKey() {
  const path = useRouterState({ select: state => state.location.pathname }), { data: snap } = useSnapshot();
  return detachedHere ? '' : chatKey(path, mainRunOf(snap));
}

export function StageHead({ title, meta = '', chips = null, actions = null, back, onTitle, who, up }: StageHeadProps) {
  const chat = useDetachKey();
  const head = (
    <div className="stage-head">
      <LeadButtons back={back} up={up} />
      {who || <div className="head-title"><h1>{onTitle ? <button type="button" className="head-name" onClick={onTitle} title={t`Open ${title}'s profile`}>{title}</button> : title}</h1><span className="meta">{meta}</span>{chips}</div>}
      <span className="spacer" />
      <div className="head-actions">{actions}</div>
      {chat ? <button type="button" className="pane-toggle head-detach" onClick={() => detach(chat)} aria-label={t('Open this chat in its own window')} title={t('Open this chat in its own window')}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="7" width="14" height="14" rx="2.5" /><path d="M10 3h9a2 2 0 0 1 2 2v9M14 10l7-7M16 3h5v5" /></svg></button> : null}
      <SideToggle />
    </div>
  );
  return head;
}

export type StageProps = StageHeadProps & {
  feature?: string;
  members?: React.ReactNode; banner?: React.ReactNode; children?: React.ReactNode; composer?: React.ReactNode; side?: React.ReactNode;
  sideClass?: string; top?: boolean; start?: boolean; feedClass?: string; feedRef?: React.Ref<HTMLDivElement>; onScroll?: React.UIEventHandler<HTMLDivElement>; toEnd?: React.ReactNode;
  /** A chat: the head (given in `head`) and the composer float over the feed, which scrolls under both. */ float?: boolean; head?: React.ReactNode;
};

// The floating head slides away while the person scrolls up to read, and comes back on the way down, at the top and at the end.
function useHeadAway(feed: HTMLDivElement | null, top: HTMLDivElement | null) {
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (!feed) return;
    let last = feed.scrollTop, touched = 0;
    // Only the person's own scroll hides it: a reload going back to the reading place, or a jump to the end, is not reading.
    const hand = () => { touched = Date.now(); };
    const kinds = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;
    for (const kind of kinds) feed.addEventListener(kind, hand, { passive: true });
    const seen = () => {
      const at = feed.scrollTop, step = at - last;
      if (Math.abs(step) < 8) return;
      last = at;
      const edge = at < 40 || feed.scrollHeight - at - feed.clientHeight < 40;
      const held = Boolean(top?.querySelector(':focus-visible, [data-open], .ch-trail'));
      setAway(!edge && !held && step < 0 && Date.now() - touched < 1000);
    };
    feed.addEventListener('scroll', seen, { passive: true });
    return () => { feed.removeEventListener('scroll', seen); for (const kind of kinds) feed.removeEventListener(kind, hand); };
  }, [feed, top]);
  return away;
}

export function Stage({ members = null, banner = null, children, composer = null, side = null, sideClass = '', top = false, start = false, feedClass = '', feedRef, onScroll, toEnd = null, float = false, head: floatHead = null, feature, ...head }: StageProps) {
  const [feed, setFeed] = useState<HTMLDivElement | null>(null), [over, setOver] = useState<HTMLDivElement | null>(null);
  const main = useRef<HTMLDivElement>(null), foot = useRef<HTMLDivElement>(null);
  const feedSet = useCallback((node: HTMLDivElement | null) => {
    setFeed(node);
    if (typeof feedRef === 'function') feedRef(node); else if (feedRef) (feedRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
  }, [feedRef]);
  const away = useHeadAway(float ? feed : null, over);
  useEffect(() => {
    if (!float || !main.current) return;
    const box = main.current;
    const size = () => { box.style.setProperty('--head-h', `${over?.offsetHeight || 0}px`); box.style.setProperty('--foot-h', `${foot.current?.offsetHeight || 0}px`); };
    const watch = new ResizeObserver(size);
    if (over) watch.observe(over); if (foot.current) watch.observe(foot.current);
    size();
    return () => watch.disconnect();
  }, [float, over]);
  if (float) return (
    <>
      <div ref={main} data-feature={feature} data-spot="chat" className={`stage-main float${away ? ' head-away' : ''}`}>
        <div className={`feed ${feedClass}`} id="feed" ref={feedSet} onScroll={onScroll}><div className="feed-inner" id="feed-inner">{banner ? <div id="banner">{banner}</div> : null}{children}</div></div>
        <div className="float-top" ref={setOver}><div id="head">{floatHead}</div><div id="members">{members}</div></div>
        <div className="float-foot" ref={foot}>{composer}</div>
        {top ? null : toEnd}
      </div>
      <aside className={`side${side ? ' on' : ''} ${sideClass}`.trim()} id="side">{side}</aside>
      {side && sideClass.includes('wk') ? <SideEdge /> : null}
    </>
  );
  return (
    <>
      <div data-feature={feature} data-spot="chat" className={`stage-main${start ? ' start' : ''}`}>
        <div><div id="head" onMouseDown={detachedHere ? dragFromHead : undefined}><StageHead {...head} /><OwnWindowButtons /></div><div id="members">{members}</div></div>
        <div id="banner">{banner}</div>
        <div className={`feed ${feedClass}`} id="feed" ref={feedRef} onScroll={onScroll}><div className="feed-inner" id="feed-inner">{children}</div></div>
        {composer || <div />}
        {top ? null : toEnd}
      </div>
      <aside className={`side${side ? ' on' : ''} ${sideClass}`.trim()} id="side">{side}</aside>
    </>
  );
}
