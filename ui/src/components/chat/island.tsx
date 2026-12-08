import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { stepText } from '../../../../public/chat-playbook.js';
import { api } from '../../lib/api';
import type { Interaction } from '../../lib/chat';
import { queryClient, useSnapshot } from '../../lib/query';
import { t } from '../../lib/i18n';
import { useUi } from '../../lib/ui-store';
import type { Agent, Run, Snapshot } from '../../lib/types';
import { Avatar } from '../views';
import { openImage, openPage } from './viewer';
import '../../styles/island.css';

// The island: a pill at the top of the page that grows into a card when an agent needs you (a question, an OK, a review) or while agents work.
type Picture = { url?: string; title?: string; type?: string; page?: boolean };
type Ask = Interaction & { request?: { pictures?: Picture[] } };
type Step = { id: string; name: string; owner?: string };
type Progress = { taskId?: string; agentId?: string; runId?: string; title?: string; number?: string | number; stepId?: string; round?: number; changedAt?: string; activity?: { verb?: string; at?: string }; playbook?: { steps?: Step[] } };
type Snap = Snapshot & { progress?: Progress[] };
export type IslandVoice = { on: boolean; talking: boolean; onPress: () => void };
export type IslandProps = {
  // Reading replies aloud for the chat on screen; leave out where there is no chat.
  voice?: IslandVoice;
  // Where "Open" in an ask goes. Default: the Needs you page.
  onOpenAsk?: (id: string) => void;
  // Where "Open chat" goes. Default: the agent's own chat, else its run.
  onOpenChat?: (agentId: string, runId: string) => void;
  // Where "All work" goes. Default: the tasks page.
  onOpenWork?: () => void;
};

const SHOWN = 3, PRESS_MS = 450;
const plain = (text: unknown) => String(text || '').replace(/mcp__[a-z0-9_]+?__/gi, '').replace(/\s+/g, ' ').trim();
const go = (hash: string) => { location.hash = hash; };
const kindOf = (item: Ask) => {
  if (item.kind === 'review') return 'review';
  const properties = Object.keys(item.request?.requestedSchema?.properties || {});
  return item.kind === 'approval' && !properties.length && !item.request?.questions?.length ? 'approval' : 'other';
};
const sideOf = (title: string) => /\bbefore\b/i.test(title) ? t('Before') : /\bafter\b/i.test(title) ? t('After') : '';
const minutes = (entry: Progress) => entry.activity?.at ? Math.max(0, Math.round((Date.now() - Date.parse(entry.activity.at)) / 60000)) : 0;
const safeUrl = (url: string) => /^(https?:\/\/|\/(?!\/))/i.test(url);
const imageOf = (picture: Picture) => Boolean(picture.url) && String(picture.type || '').startsWith('image/');

const Speaker = () => <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></svg>;
const Chevron = ({ dir }: { dir: -1 | 1 }) => <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d={dir < 0 ? 'M10 4 6 8l4 4' : 'M6 4l4 4-4 4'} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const Check = () => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path className="isl-tick" d="M5 12.5l4.5 4.5L19 7.5" /></svg>;

function Voice({ voice }: { voice?: IslandVoice }) {
  if (!voice?.on) return null;
  return <button type="button" className={`isl-voice${voice.talking ? ' talking' : ''}`} onClick={event => { event.stopPropagation(); voice.onPress(); }} title={voice.talking ? t('Stop reading aloud') : t('Replies are read aloud. Press to turn it off')} aria-label={voice.talking ? t('Stop reading aloud') : t('Turn off reading replies aloud')}><Speaker /><span className="isl-wave" aria-hidden="true"><i /><i /><i /></span></button>;
}

// The steps of a playbook for one task; the current one is centered inside the row, never the page.
function Track({ entry }: { entry: Progress }) {
  const steps = entry.playbook?.steps || [], index = entry.stepId ? steps.findIndex(step => step.id === entry.stepId) : -1, known = index >= 0;
  const row = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const box = row.current, cur = box?.querySelector<HTMLElement>('.current'); if (!box || !cur || box.scrollWidth <= box.clientWidth + 1) return;
    box.scrollLeft += (cur.getBoundingClientRect().left - box.getBoundingClientRect().left) - (box.clientWidth - cur.offsetWidth) / 2;
  }, [entry.stepId, steps.length]);
  const owner = (name?: string) => { const key = String(name || '').toLowerCase(); return key === 'you' ? t('You') : key === 'agent' ? t('Agent') : key === 'reviewer' ? t('Reviewer') : String(name || ''); };
  return (
    <div className={`pbt${known ? '' : ' unknown'}`} role="group" aria-label={t('Task progress')}>
      {known ? null : <span className="pbt-working">{t('Working')}</span>}
      <ol className="pbt-steps" ref={row}>
        {known ? steps.map((step, at) => {
          const phase = at < index ? 'done' : at === index ? 'current' : 'todo';
          return <li key={step.id} className={`pbt-step ${phase}`} aria-current={phase === 'current' ? 'step' : undefined}><span className="pbt-dot" aria-hidden="true" /><span className="pbt-name">{stepText(step.name)}</span>
            {phase === 'current' && Number(entry.round) > 1 ? <span className="pbt-round">{t`Round ${Number(entry.round)}`}</span> : null}
            {phase === 'current' && step.owner ? <span className="pbt-owner" title={owner(step.owner)}>{owner(step.owner).slice(0, 1).toUpperCase()}</span> : null}</li>;
        }) : null}
      </ol>
    </div>
  );
}

// The picture thumbnails and files a review brings; a picture that is gone shows as "Not on this computer yet".
function Shots({ item }: { item: Ask }) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  if (kindOf(item) !== 'review') return null;
  const pictures = (item.request?.pictures || []).filter(picture => picture?.url);
  if (!pictures.length) return null;
  const images = pictures.filter(imageOf), others = pictures.filter(picture => !imageOf(picture));
  const list = images.map(picture => ({ src: picture.url!, alt: picture.title || '' }));
  const room = images.length > SHOWN ? SHOWN - 1 : SHOWN;
  return (
    <>
      {images.length ? (
        <div className="isl-shots">
          {images.slice(0, room).map(picture => {
            const side = sideOf(picture.title || ''), name = picture.title || t('Picture');
            return gone.has(picture.url!)
              ? <span key={picture.url} className="isl-shot isl-gone" role="img" aria-label={name}>{t('Not on this computer yet')}</span>
              : <button key={picture.url} type="button" className="isl-shot" title={name} aria-label={`${t('Open picture')}: ${name}`} onClick={() => openImage(picture.url!, list)}>
                <img src={picture.url} alt={name} loading="lazy" draggable={false} onError={() => setGone(current => new Set(current).add(picture.url!))} />{side ? <span className="isl-side">{side}</span> : null}</button>;
          })}
          {images.length > room ? <button type="button" className="isl-shot isl-more" aria-label={t`${images.length - room} more pictures`} onClick={() => openImage(images[room].url!, list)}>+{images.length - room}</button> : null}
        </div>
      ) : null}
      {others.length ? <div className="isl-files">{others.slice(0, 2).map(picture => <button key={picture.url} type="button" className="isl-file" onClick={() => { if (!picture.url || !safeUrl(picture.url)) return; if (picture.page) openPage(picture.url, picture.title || undefined); else window.open(picture.url, '_blank', 'noopener'); }}>{picture.title || t('Open')}</button>)}</div> : null}
    </>
  );
}

const hashForChat = (agent: Agent | undefined, runId: string) => agent?.kind === 'main' || agent?.id === 'main' ? '#/chat' : runId ? `#/chat/${encodeURIComponent(runId)}` : agent?.runId ? `#/chat/${encodeURIComponent(agent.runId)}` : '#/agents';

export function Island({ voice, onOpenAsk, onOpenChat, onOpenWork }: IslandProps) {
  const { data } = useSnapshot();
  const snap = (data || {}) as Snap, say = useUi(state => state.say);
  const agents: Agent[] = snap.specialists || [], runs: Run[] = snap.runs || [];
  const main = snap.mainAgent || agents.find(agent => agent.id === 'main');
  const asks = useMemo(() => ((snap.interactions || []) as Ask[]).filter(item => item.state === 'pending').sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt))), [snap.interactions]);
  const prog = snap.progress || [];
  const [open, setOpen] = useState(false), [index, setIndex] = useState(0), [change, setChange] = useState(''), [done, setDone] = useState(false), [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({}), [, tick] = useState(0), [size, setSize] = useState<{ w: number; h: number } | null>(null), [phone, setPhone] = useState('');
  const flags = useRef({ hover: false, userOpen: false, folded: false, held: false }), seen = useRef<Set<string> | null>(null), press = useRef(0), from = useRef({ x: 0, y: 0 });
  const dock = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);

  const ids = asks.map(item => item.id).join('|');
  const working = prog.length > 0 && asks.length === 0;
  const show = done || asks.length > 0 || prog.length > 0 || Boolean(voice?.on);
  const cardOpen = open && (asks.length > 0 || prog.length > 0) && !done;
  const item = asks[Math.min(index, Math.max(0, asks.length - 1))];

  // A new ask opens the island by itself; asks seen before stay folded.
  useEffect(() => {
    const now = asks.map(entry => entry.id);
    if (seen.current) { const fresh = now.findIndex(id => !seen.current!.has(id)); if (fresh >= 0) { flags.current.folded = false; flags.current.userOpen = false; setOpen(true); setIndex(fresh); } }
    seen.current = new Set([...(seen.current || []), ...now]);
    if (!now.length) { setChange(''); if (!flags.current.userOpen) setOpen(false); }
    if (!now.length && !prog.length) setOpen(false);
  }, [ids, prog.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setIndex(current => Math.min(current, Math.max(0, asks.length - 1))); }, [asks.length]);
  // Work lines say how long ago they last moved, so a minute passes in the text.
  useEffect(() => { if (!prog.some(entry => entry.activity?.at)) return; const timer = setInterval(() => tick(count => count + 1), 30_000); return () => clearInterval(timer); }, [prog]);

  // The card hugs its content and animates between sizes.
  useLayoutEffect(() => {
    const node = inner.current; if (!node) return;
    const measure = () => setSize({ w: Math.ceil(node.offsetWidth), h: Math.ceil(node.offsetHeight) });
    measure(); const watch = new ResizeObserver(measure); watch.observe(node); return () => watch.disconnect();
  }, [show, cardOpen]);

  // On an iPhone with a Dynamic Island the pill grows out of the camera shape; on other notched phones it sits below the notch.
  useEffect(() => {
    const read = () => {
      const node = dock.current; if (!node) return;
      const top = parseFloat(getComputedStyle(node).paddingTop) || 0;
      const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
      const camera = standalone && /iPhone/.test(navigator.userAgent) && matchMedia('(orientation: portrait)').matches && top >= 55;
      setPhone(camera ? 'camera' : top >= 44 ? 'notch' : '');
    };
    read(); addEventListener('resize', read); addEventListener('orientationchange', read);
    return () => { removeEventListener('resize', read); removeEventListener('orientationchange', read); };
  }, [show]);

  const fold = useCallback(() => { flags.current = { ...flags.current, hover: false, folded: true, userOpen: false }; setOpen(false); }, []);
  const expand = useCallback(() => { if (!asks.length && !prog.length) return; flags.current = { ...flags.current, hover: false, folded: false, userOpen: true }; setOpen(true); }, [asks.length, prog.length]);

  // Esc folds (the picture lightbox takes its own Esc first); a press outside, or a click into a frame, folds too.
  useEffect(() => {
    if (!cardOpen) return;
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('dialog.iv[open]')) fold(); };
    const outside = (event: PointerEvent) => { const target = event.target as Element; if (!dock.current?.contains(target) && !target.closest?.('dialog.iv, .pv, .fw')) fold(); };
    const blur = () => setTimeout(() => { if (document.activeElement?.tagName === 'IFRAME') fold(); });
    document.addEventListener('keydown', key); document.addEventListener('pointerdown', outside, true); addEventListener('blur', blur);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', outside, true); removeEventListener('blur', blur); };
  }, [cardOpen, fold]);

  const openAsk = (id: string) => { fold(); if (onOpenAsk) onOpenAsk(id); else go('#/inbox'); };
  const send = async (decision: 'accept' | 'decline', content: Record<string, unknown> = {}) => {
    if (!item || busy) return;
    setBusy(true);
    try {
      await api(`/interactions/${encodeURIComponent(item.id)}/answer`, { method: 'POST', data: { action: decision, content } });
      say(decision === 'accept' ? t('Sent to the agent.') : t('Declined.'));
      setDrafts(current => { const next = { ...current }; delete next[item.id]; return next; }); setChange(''); setOpen(false); flags.current.hover = false; setDone(true);
      setTimeout(() => setDone(false), 1200);
      void queryClient.invalidateQueries({ queryKey: ['state'] });
    } catch (error) { say((error as Error).message, true); }
    finally { setBusy(false); }
  };

  const whoAsk = (entry: Ask) => {
    const run = runs.find(candidate => candidate.id === entry.runId);
    if (run?.role === 'coordinator' && run.main) return { name: t('Rex Agent'), agent: main };
    const agent = agents.find(candidate => candidate.id === (run?.roomAgent || run?.specialistId));
    return { name: agent?.name || run?.title || t('Agent'), agent };
  };
  const whoProg = (entry: Progress) => { const agent = entry.agentId === 'main' ? main : agents.find(candidate => candidate.id === entry.agentId); return { name: entry.agentId === 'main' ? t('Rex Agent') : agent?.name || t('Agent'), agent }; };
  const face = (who: { name: string; agent?: Agent }) => <Avatar agent={who.agent || { name: who.name }} size="sm" />;
  const openChat = (entry: Progress) => { fold(); if (onOpenChat) onOpenChat(entry.agentId || '', entry.runId || ''); else go(hashForChat(entry.agentId === 'main' ? main : agents.find(agent => agent.id === entry.agentId), entry.runId || '')); };

  if (!show) return null;

  let content: React.ReactNode;
  if (done) content = <div className="isl-done" role="status"><Check /><span>{t('Sent')}</span></div>;
  else if (!asks.length) {
    if (prog.length && cardOpen) {
      content = (
        <div className="isl-body isl-prog">
          {prog.map(entry => {
            const who = whoProg(entry), act = entry.activity?.verb ? (minutes(entry) >= 1 ? `${t(entry.activity.verb)} · ${t`${minutes(entry)}m`}` : t(entry.activity.verb)) : '';
            const title = entry.title ? (entry.number ? `#${entry.number} ${entry.title}` : entry.title) : t('Untitled');
            return <div key={`${entry.taskId}:${entry.agentId}`} className="isl-prog-row"><div className="isl-prog-top">{face(who)}<span className="isl-prog-title" title={entry.title || ''}>{title}</span><button type="button" className="isl-btn" onClick={() => openChat(entry)}>{t('Open chat')}</button></div><div className="isl-prog-full"><Track entry={entry} /></div>{act ? <span className="isl-prog-act">{act}</span> : null}</div>;
          })}
          {voice?.on ? <div className="isl-prog-voice"><Voice voice={voice} /></div> : null}
          <button type="button" className="isl-btn isl-prog-all" onClick={() => { fold(); if (onOpenWork) onOpenWork(); else go('#/tasks'); }}>{t('All work')}</button>
        </div>
      );
    } else if (prog.length) {
      const entry = prog[0], who = whoProg(entry);
      content = <div className="isl-pill isl-prog-pill">{face(who)}<div className="isl-prog-mini"><Track entry={entry} /></div>{prog.length > 1 ? <span className="isl-count" aria-label={t`${prog.length - 1} more`}>+{prog.length - 1}</span> : null}<Voice voice={voice} /></div>;
    } else content = <div className="isl-pill only-voice"><Voice voice={voice} /><span className="isl-label">{t('Reading replies aloud')}</span></div>;
  } else {
    const at = Math.min(index, asks.length - 1), who = whoAsk(item), many = asks.length > 1, kind = kindOf(item);
    const step = (by: number) => { setIndex(Math.max(0, Math.min(asks.length - 1, at + by))); setChange(''); flags.current.hover = false; };
    const openBtn = <button type="button" className="isl-btn" onClick={() => openAsk(item.id)}>{t('Open')}</button>;
    const actions = kind === 'approval'
      ? <div className="isl-act"><button type="button" className="isl-btn" disabled={busy} onClick={() => void send('decline')}>{t('Deny')}</button>{openBtn}<button type="button" className="isl-btn primary" disabled={busy} onClick={() => void send('accept')}>{t('Approve')}</button></div>
      : kind === 'review'
        ? (change === item.id
          ? <form className="isl-act col" onSubmit={event => { event.preventDefault(); const text = (drafts[item.id] || '').trim(); if (!text) { (event.currentTarget.elements.namedItem('change') as HTMLTextAreaElement)?.focus(); return; } void send('accept', { change: text }); }}>
            <textarea className="isl-text" name="change" rows={2} autoFocus value={drafts[item.id] || ''} placeholder={t('What to change')} aria-label={t('What to change')} onChange={event => setDrafts(current => ({ ...current, [item.id]: event.target.value }))} />
            <div className="isl-row"><button type="button" className="isl-btn" onClick={() => { setDrafts(current => { const next = { ...current }; delete next[item.id]; return next; }); setChange(''); }}>{t('Cancel')}</button><button type="submit" className="isl-btn primary" disabled={busy}>{t('Send')}</button></div></form>
          : <div className="isl-act"><button type="button" className="isl-btn" onClick={() => { setChange(item.id); flags.current.hover = false; }}>{t('Change')}</button>{openBtn}<button type="button" className="isl-btn primary" disabled={busy} onClick={() => void send('accept')}>{t('Approve')}</button></div>)
        : <div className="isl-act">{openBtn}</div>;
    const stepper = many ? <span className="isl-step"><button type="button" className="isl-nav" aria-label={t('Previous')} disabled={at === 0} onClick={() => step(-1)}><Chevron dir={-1} /></button><span>{t`${at + 1} of ${asks.length}`}</span><button type="button" className="isl-nav" aria-label={t('Next')} disabled={at >= asks.length - 1} onClick={() => step(1)}><Chevron dir={1} /></button></span> : null;
    content = cardOpen
      ? <div className="isl-body"><div className="isl-head">{face(who)}<b className="isl-name">{who.name}</b>{stepper}<Voice voice={voice} /></div><p className="isl-q">{plain(item.title)}</p><Shots key={item.id} item={item} />{actions}</div>
      : <div className="isl-pill">{face(who)}<span className="isl-label"><b>{who.name}</b> {t('needs you')}</span>{many ? <span className="isl-count">{asks.length}</span> : <span className="isl-count isl-one" aria-hidden="true">1</span>}<Voice voice={voice} /></div>;
  }

  const cls = `island${cardOpen ? ' open' : ''}${working && !done ? ' progress' : ''}${asks.length && !done ? ' asking' : ''}`;
  return (
    <div ref={dock} className={`island-dock${phone ? ` isl-${phone}` : ''}`}
      onPointerDown={event => { clearTimeout(press.current); flags.current.held = false; from.current = { x: event.clientX, y: event.clientY }; if (!cardOpen) press.current = window.setTimeout(() => { flags.current.held = true; expand(); }, PRESS_MS); }}
      onPointerMove={event => { if (press.current && Math.hypot(event.clientX - from.current.x, event.clientY - from.current.y) > 10) { clearTimeout(press.current); press.current = 0; } }}
      onPointerUp={() => { clearTimeout(press.current); press.current = 0; }} onPointerCancel={() => { clearTimeout(press.current); press.current = 0; }} onPointerLeave={() => { clearTimeout(press.current); press.current = 0; }}
      onContextMenu={event => { if (!(event.target as Element).closest('textarea') && matchMedia('(pointer: coarse)').matches) event.preventDefault(); }}
      onClickCapture={event => { if (flags.current.held) { flags.current.held = false; event.stopPropagation(); event.preventDefault(); } }}>
      <div className={cls} role="region" aria-label={t('Needs you')} aria-live="polite" style={size ? { width: size.w, height: size.h } : undefined}
        onMouseEnter={() => { if (!cardOpen && !flags.current.folded && (asks.length || prog.length) && matchMedia('(hover: hover)').matches) { flags.current.hover = true; setOpen(true); } }}
        onMouseLeave={() => { if (flags.current.hover && !inner.current?.contains(document.activeElement)) { flags.current.hover = false; setOpen(false); } }}
        onClick={event => {
          if (!cardOpen && (asks.length || prog.length)) { expand(); return; }
          // A tap on the card's own text opens the ask in Needs you.
          if (cardOpen && !done && asks.length && item && !(event.target as Element).closest('button,a,input,textarea,select,label')) openAsk(item.id);
          else flags.current.hover = false;
        }}>
        <div ref={inner} className="isl-inner">{content}</div>
      </div>
    </div>
  );
}

// The "N working" pill for the top bar: shows how many agents work now and lists them in a small menu.
export function WorkingMenu({ onOpen }: { onOpen?: (hash: string) => void }) {
  const { data } = useSnapshot();
  const snap = (data || {}) as Snap, agents = snap.specialists || [];
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => {
    const list: { key: string; name: string; agent?: Agent; line: string; hash: string }[] = [];
    const main = (snap.runs || []).find(run => run.role === 'coordinator' && run.main && ['starting', 'running', 'queued', 'verifying'].includes(run.state));
    if (main) list.push({ key: 'main', name: t('Rex Agent'), agent: snap.mainAgent || agents.find(agent => agent.id === 'main'), line: plain(main.title) || t('Working'), hash: '#/chat' });
    for (const agent of agents) {
      if (agent.id === 'main' || !['busy', 'replying'].includes(agent.status?.state || '')) continue;
      const label = agent.status?.label === 'Replying in a room…' ? t('Replying in a room') : agent.status?.label === 'Replying…' ? t('Replying in its chat') : agent.status?.label || '';
      list.push({ key: agent.id, name: agent.name, agent, line: label, hash: hashForChat(agent, agent.runId || '') });
    }
    return list;
  }, [snap.runs, snap.mainAgent, agents]);
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('keydown', key); document.addEventListener('pointerdown', outside, true);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', outside, true); };
  }, [open]);
  if (!rows.length) return null;
  const pick = (hash: string) => { setOpen(false); if (onOpen) onOpen(hash); else go(hash); };
  return (
    <div className="wk" ref={box}>
      <button type="button" className="wk-pill" aria-haspopup="menu" aria-expanded={open} title={t('Agents working right now')} onClick={() => setOpen(!open)}><i aria-hidden="true" /><span>{t`${rows.length} working`}</span></button>
      {open ? (
        <div className="wk-pop" role="menu" aria-label={t('Agents working right now')}>
          <div className="wk-title">{t('Working now')}</div>
          {rows.map(row => <button key={row.key} type="button" className="wk-row" role="menuitem" onClick={() => pick(row.hash)}><Avatar agent={row.agent || { name: row.name }} size="sm" /><span className="wk-text"><b>{row.name}</b><span>{row.line}</span></span></button>)}
          <button type="button" className="wk-row wk-all" role="menuitem" onClick={() => pick('#/tasks')}>{t('See all tasks')}</button>
        </div>
      ) : null}
    </div>
  );
}
