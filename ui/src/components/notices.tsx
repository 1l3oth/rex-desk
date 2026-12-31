import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { t } from '../lib/i18n';
import { api } from '../lib/api';
import { queryClient, useSnapshot, voiceOnScreen } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { readOtherReply } from '../lib/speak';
import { kindOf, noticeAgent, noticeBody, noticeKey, noticeTitle, playTone, when, who, type Notice } from '../lib/notices';
import type { Agent, Snapshot } from '../lib/types';
import { askConfirm } from '../../../public/confirm.js';
import { Av } from '../classic/av';
import { nav } from '../classic/open';
import { useTaskUi } from '../lib/task-store';
import { live } from '../classic/live';
import { detachedNow } from '../lib/detach';
import { askAgain, markAllRead, markRead, useHere, useNewsNow, type News } from '../features/news/data';
import { NewsRow, NewsTab } from '../features/news/list';
import { openShareById } from '../features/share/data';

// The bell's list of notices, the pop-ups for chats you are not looking at, and reading aloud a reply from another chat.
type Prefs = { dndUntil?: number; quietNow?: boolean; inapp?: boolean; sound?: boolean; tone?: string; volume?: number; preview?: boolean; push?: { topic?: string } };
type Notices = { recent: Notice[]; unread: number; prefs?: Prefs; mutes?: string[]; byKey?: Record<string, number> };
type Snap = Snapshot & { notices?: Notices; rooms?: { id: string; name: string }[] };
type Pop = { id: string; item: Notice; more: number };
const useNotices = create<{ pane: boolean; filter: 'all' | 'unread' | 'news'; picked: string; pops: Pop[] }>(() => ({ pane: false, filter: 'all', picked: '', pops: [] }));
const snap = () => queryClient.getQueryData<Snap>(['state']);
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
const read = (key: string) => api('/notices/read', { method: 'POST', data: { key } }).catch(() => {});
const dropPop = (id: string) => useNotices.setState(state => ({ pops: state.pops.filter(pop => pop.id !== id) }));
export const toggleNotices = () => useNotices.setState(state => ({ pane: !state.pane, pops: state.pane ? state.pops : [] }));
const closePane = () => useNotices.setState({ pane: false });

// A click on a notice, a pop-up or a desktop notification only ever moves to a screen.
async function goTo(type: string, id = '') {
  if (type === 'notices') { useNotices.setState({ pane: true }); await refresh(); return; }
  closePane();
  // A question opens on itself in Needs you, even once it is answered, never just on the first one waiting.
  if (type === 'share') { openShareById(id); return; }
  if (type === 'inbox' && id) { useTaskUi.getState().set({ picked: id, nyOpen: true }); nav.open?.('inbox'); return; }
  nav.open?.(type, id);
}
export async function openFromLink(type: string, encoded = '') {
  if (!/^(task|tasks|work|inbox|main|run|room|notices)$/.test(type)) return;
  let id = ''; try { id = decodeURIComponent(encoded); } catch { return; }
  // Settings would cover the screen asked for.
  document.querySelector('.dialog-back.settings')?.remove();
  useNotices.setState({ pops: [] });
  void read(`${type}:${id}`);
  await goTo(type, id);
}
if (typeof window !== 'undefined') (window as unknown as { __rexOpenLink: (type: string, id: string) => void }).__rexOpenLink = (type, id) => { void openFromLink(type, id); };
const openItem = async (item: Notice) => { await read(item.key); await goTo(item.target.type, item.target.id || ''); };

export const openNote = (id: string) => useNotices.setState({ pane: true, filter: 'news', picked: id });
// One of ours: a banner opens over the app again, a note opens in its own tab.
function openNews(item: News) {
  if (!item.read) void markRead(item.id);
  if (item.banner) { closePane(); useHere.setState({ asked: item.id }); } else openNote(item.id);
}

function Row({ item, agents }: { item: Notice; agents: Agent[] }) {
  const kind = kindOf(item), from = noticeAgent(item, agents);
  return (
    <li className={`nt-row${item.read ? '' : ' unread'}`}><button type="button" className="nt-open" onClick={() => void openItem(item)}>
      <Av name={from.name} agent={from.agent} size="sm" />
      <span className="nt-text"><span className="nt-top"><b>{noticeTitle(item)}</b><span className={`nt-kind ${kind.tone}`}>{kind.label}</span></span>
        {from.project ? <span className="nt-project">{from.project}</span> : null}<small>{noticeBody(item)}</small></span>
      <span className="nt-when">{when(item.at)}{item.read ? null : <i className="nt-dot" />}</span></button></li>
  );
}
/** What the agents said and what Rex Desk itself says, newest first. */
function Lines({ list, news, agents, unread }: { list: Notice[]; news: News[]; agents: Agent[]; unread: boolean }) {
  const lines: { at: number; row: ReactNode }[] = [
    ...list.map(item => ({ at: Date.parse(item.at), row: <Row key={item.id} item={item} agents={agents} /> })),
    ...news.map(item => ({ at: Date.parse(item.sent), row: <NewsRow key={`news-${item.id}`} item={item} open={openNews} /> })),
  ].sort((left, right) => right.at - left.at);
  if (lines.length) return <ul className="nt-list">{lines.map(line => line.row)}</ul>;
  return <div className="nt-empty"><b>{unread ? t('All caught up') : t('Nothing yet')}</b><small>{t`When an agent replies, asks you something or stops, it shows here.`}</small></div>;
}

const GEAR = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></svg>;
function Pane({ data, agents }: { data: Notices; agents: Agent[] }) {
  const filter = useNotices(state => state.filter), picked = useNotices(state => state.picked), news = useNewsNow(), box = useRef<HTMLDivElement>(null), [, setTick] = useState(0);
  const prefs = data.prefs || {}, waiting = data.recent.filter(item => !item.read), list = filter === 'all' ? data.recent : waiting, unread = waiting.length + news.filter(item => !item.read).length, dnd = prefs.dndUntil && prefs.dndUntil > Date.now();
  // Under the window bar's bell, right-aligned; otherwise beside the list, level with the bell row, never past the bottom.
  useLayoutEffect(() => {
    const place = () => {
      const pane = box.current; if (!pane) return;
      const bell = [...document.querySelectorAll('.tile[data-action="nt-panel"]')].find(item => item.getClientRects().length), rect = bell?.getBoundingClientRect(), narrow = window.innerWidth < 640;
      if (rect && bell?.closest('.win-bar') && !narrow) { pane.style.left = `${Math.round(Math.max(8, rect.right - pane.offsetWidth))}px`; pane.style.top = `${Math.round(rect.bottom + 8)}px`; return; }
      pane.style.left = narrow || !rect ? '8px' : `${Math.round(rect.right + 14)}px`;
      pane.style.top = narrow || !rect ? '56px' : `${Math.round(Math.max(8, Math.min(rect.top - 12, window.innerHeight - pane.offsetHeight - 12)))}px`;
    };
    place(); window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  });
  useEffect(() => {
    askAgain(true); box.current?.querySelector<HTMLElement>('.tab.on')?.focus();
    const away = (event: MouseEvent) => { if (!(event.target as Element).closest?.('.nt-pane,[data-action="nt-panel"],.nt-stack')) closePane(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') closePane(); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key);
    const tick = setInterval(() => setTick(value => value + 1), 60000);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); clearInterval(tick); };
  }, []);
  return (
    <div ref={box} data-feature="notices" className="nt-pane" role="dialog" aria-label={t('Notifications')}>
      <div className="nt-pane-head"><h2>{t`Notifications`}</h2>{dnd ? <span className="nt-kind">{t`Do not disturb`}</span> : prefs.quietNow ? <span className="nt-kind">{t`Quiet hours`}</span> : null}<span className="spacer" />
        <button type="button" className="nt-gear" onClick={() => { closePane(); nav.open?.('settings', 'notify'); }} title={t`Notification settings`} aria-label={t`Notification settings`}>{GEAR}</button></div>
      <div className="nt-bar"><div className="pseg">
        <button type="button" className={`tab ${filter === 'all' ? 'on' : ''}`} onClick={() => useNotices.setState({ filter: 'all' })}>{t`All`}</button>
        <button type="button" className={`tab ${filter === 'unread' ? 'on' : ''}`} onClick={() => useNotices.setState({ filter: 'unread' })}>{t('Unread')}{unread ? <span className="tcount">{unread}</span> : null}</button>
        <button type="button" className={`tab ${filter === 'news' ? 'on' : ''}`} onClick={() => useNotices.setState({ filter: 'news', picked: '' })}>{t('Rex Desk')}</button>
      </div><span className="spacer" />{unread ? <button type="button" className="btn small quiet" onClick={() => void Promise.all([api('/notices/read', { method: 'POST', data: { all: true } }), news.length ? markAllRead() : null]).then(refresh, (error: Error) => say(error.message, true))}>{t`Mark all as read`}</button> : null}</div>
      {filter === 'news' ? <NewsTab list={news} picked={picked} open={openNews} /> : <Lines list={list} news={filter === 'all' ? news : news.filter(item => !item.read)} agents={agents} unread={filter === 'unread'} />}
    </div>
  );
}

function PopUp({ pop, data }: { pop: Pop; data: Snap }) {
  const { item, more } = pop, prefs = data.notices?.prefs || {}, kind = kindOf(item), from = noticeAgent(item, data.specialists || []), name = from.name;
  const chat = item.target.type === 'room' ? (data.rooms || []).find(room => room.id === item.target.id)?.name : '';
  const canReply = ['room', 'run', 'main'].includes(item.target.type);
  const [text, setText] = useState(''), timer = useRef(0), card = useRef<HTMLDivElement>(null);
  const arm = () => { clearTimeout(timer.current); timer.current = window.setTimeout(() => dropPop(pop.id), 8000); };
  useEffect(() => { arm(); return () => clearTimeout(timer.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const reply = async (event: React.FormEvent) => {
    event.preventDefault(); const words = text.trim(); if (!words) return;
    try {
      if (item.target.type === 'room') await api(`/rooms/${item.target.id}/messages`, { method: 'POST', data: { text: words } });
      else { const runId = item.target.type === 'main' ? (data.runs || []).find(run => (run as { main?: boolean }).main)?.id : item.target.id; if (runId) await api(`/runs/${runId}/say`, { method: 'POST', data: { text: words } }); }
      await read(item.key); dropPop(pop.id); say(t('Sent.')); await refresh();
    } catch (error) { say((error as Error).message, true); }
  };
  const open = () => { dropPop(pop.id); void openItem(item); };
  return (
    <div ref={card} className={`nt-pop ${kind.tone}`} role="status" onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={() => { if (!card.current?.contains(document.activeElement)) arm(); }} onFocus={() => clearTimeout(timer.current)}>
      <div className="nt-pop-head"><Av name={name} agent={from.agent} size="sm" /><span className="nt-pop-who"><b>{name}</b><small>{t`${[from.project, chat, kind.label].filter(Boolean).join(' · ')} · now`}</small></span>
        <button type="button" className="nt-pop-link" onClick={() => { dropPop(pop.id); void read(item.key).then(refresh); }}>{t`Mark read`}</button><button type="button" className="nt-pop-x" onClick={() => dropPop(pop.id)} aria-label={t`Dismiss`} title={t`Dismiss`}>×</button></div>
      <button type="button" className="nt-pop-body" onClick={open}>{prefs.preview === false ? <em>{t`New message`}</em> : (['phone', 'knock'].includes(item.kind) ? `${noticeTitle(item)}. ${noticeBody(item)}` : noticeBody(item)).replace(/\s+/g, ' ')}{more ? <span className="nt-more">{t`+${more} more`}</span> : null}</button>
      <div className="nt-pop-row">{canReply ? <form className="nt-reply" onSubmit={event => void reply(event)}><input type="text" placeholder={t`Reply…`} aria-label={t`Reply`} maxLength={4000} value={text} onChange={event => setText(event.target.value)} /><button type="submit" className="btn small primary">{t`Send`}</button></form> : null}<button type="button" className="btn small" onClick={open}>{t`Open`}</button></div>
      <i className="nt-life" aria-hidden="true" />
    </div>
  );
}

const embedded = typeof location !== 'undefined' && new URLSearchParams(location.search).has('embed');
// The notice holds only the start of the reply: the whole of it is read, from the chat's own messages.
function readOther(item: Notice) {
  const runId = item.target.type === 'main' ? live.mainRun?.()?.id : item.target.id;
  const text = !runId ? Promise.resolve(item.body) : api<{ kind: string; text?: string; message?: string }[]>(`/runs/${runId}/messages?limit=40`)
    .then(events => { const last = (events || []).filter(event => ['agent-text', 'message'].includes(event.kind)).at(-1); return last?.text || last?.message || item.body; })
    .catch(() => item.body);
  readOtherReply({ name: who(item), text, quiet: () => voiceOnScreen() || Boolean(live.micBusy?.()) });
}
// One home per notice. The island at the top is the home of live agent state: a question waiting for the person shows
// there with its answer buttons, so it never pops up a second time as a card. Replies, stops and group chat messages
// are one-off news with no live home: they pop up.
const inIsland = (item: Notice, data: Snap) => item.kind === 'ask' && item.target.type === 'inbox' && (data.interactions || []).some(ask => ask.id === item.target.id && ask.state === 'pending');
let seen: Set<string> | null = null;
function watch(data: Snap) {
  const recent = data.notices?.recent || [], prefs = data.notices?.prefs || {};
  const key = noticeKey(live.ui.view); const view = window as unknown as { rexView?: string; rexPresence?: () => void };
  if (view.rexView !== key) { view.rexView = key; view.rexPresence?.(); }
  if (!seen) { seen = new Set(recent.map(item => item.id)); return; }
  // A chat in a window of its own is on screen already.
  const looking = detachedNow();
  const unseen = recent.filter(item => !seen!.has(item.id));
  const fresh = unseen.filter(item => item.alert && !item.read && item.key !== key && !looking.has(item.key));
  for (const item of recent) seen.add(item.id);
  // A finished reply from an unopened personal chat is read too; the open chat reads its own.
  if (!embedded) {
    const mutes = data.notices?.mutes || [];
    for (const item of [...unseen].reverse()) if (item.kind === 'reply' && ['run', 'main'].includes(item.target?.type) && item.key !== key && !looking.has(item.key) && !mutes.includes(item.key)) readOther(item);
  }
  // A detached chat window is a page of its own: only the main window pops up, once.
  if (embedded || voiceOnScreen()) return;
  if (!fresh.length || prefs.inapp === false) return;
  // A question still sounds its chime: the island shows it without a sound of its own.
  if (prefs.sound !== false) playTone(prefs.tone, fresh[0].kind, prefs.volume ?? 0.6);
  const cards = fresh.filter(item => !inIsland(item, data));
  if (cards.length) useNotices.setState(state => ({ pops: [{ id: cards[0].id, item: cards[0], more: cards.length - 1 }, ...state.pops.filter(pop => pop.id !== cards[0].id)].slice(0, 3) }));
}

export function NoticesHost() {
  const data = useSnapshot().data as Snap | undefined;
  const { pane, pops } = useNotices();
  useEffect(() => { if (data) watch(data); }, [data]);
  useEffect(() => { document.querySelector('.tile[data-action="nt-panel"]')?.classList.toggle('active', pane); }, [pane]);
  if (!data) return null;
  return <>
    {pane ? <Pane data={data.notices || { recent: [], unread: 0 }} agents={data.specialists || []} /> : null}
    {pops.length ? <div className="nt-stack" aria-live="polite">{pops.map(pop => <PopUp key={pop.id} pop={pop} data={data} />)}</div> : null}
  </>;
}

// The Notifications tab of Settings: mute, do not disturb, the ntfy pushes and the tests.
export async function noticeAction(action: string, data: { key?: string; on?: string; minutes?: string }) {
  const prefs = snap()?.notices?.prefs || {};
  if (action === 'nt-mute') { await api('/notices/mute', { method: 'POST', data: { key: data.key, on: data.on === '1' } }); await refresh(); return; }
  if (action === 'nt-dnd') { await api('/notices/prefs', { method: 'POST', data: { dndMinutes: Number(data.minutes) } }); await refresh(); return; }
  if (action === 'nt-hear') { playTone(prefs.tone, 'reply', prefs.volume ?? 0.6); return; }
  if (action === 'nt-push-test') { try { await api('/notices/push-test', { method: 'POST', data: {} }); say(t('Test push sent. Check your phone.')); } catch (error) { say((error as Error).message, true); } await refresh(); return; }
  if (action === 'nt-copy-topic') { await navigator.clipboard.writeText(prefs.push?.topic || ''); say(t('Topic copied.')); return; }
  if (action === 'nt-new-topic') { if (!await askConfirm(t('Make a new private topic? Your phone stops getting pushes until you subscribe to the new one.'))) return; await api('/notices/prefs', { method: 'POST', data: { push: { newTopic: true } } }); await refresh(); return; }
  if (action === 'nt-test') { await api('/notices/test', { method: 'POST', data: {} }); await refresh(); }
}
