import { RexCore } from '../../classic/av';
import { AppControl, MoveToChat, SplitCard } from './extras';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from '@tanstack/react-router';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { FINISHED, FIRST_PAGE, WORKING, answeredItems, attachmentText, mainRun, personalAgent, provider, spokenText, transcript, type ChatEvent, type Step } from '../../lib/chat';
import { messagesQuery, onPartial, useSnapshot, type LivePart } from '../../lib/query';
import { markdown } from '../../lib/rich';
import type { Run, Snapshot } from '../../lib/types';
import { useUi } from '../../lib/ui-store';
import { ErrorView } from '../views';
import { Composer, type Command } from './composer';
import { DecisionCard } from './decision';
import { AgentId, Bubble, PinChat, RowView, toRows } from './items';
import { useChatOptions, type OptionRun } from './options';
import { PinFloat, pinChatKey } from './pins';
import { SetupChecklist, showSetup } from './setup';
import { PhoneCard } from '../webpush';
import { ClassicSide, useSideTab } from '../../classic/side';
import { Terminal } from './activity';
import { CloneStrip } from './clones';
import { cloneSlash } from '../../lib/clones';
import { Viewer } from './viewer';
import { ReadAloudButton, VoiceMode, VoiceModeButton, openVoiceSettings, useReadAloud, useSpeakLive, useVoiceMode } from './voice';
import { Stage } from '../../classic/stage';
import { usePanes } from '../../classic/panes';
import { ChatSkeleton } from '../skeletons';
import { stateLabel } from '../../classic/rail';
import { nav } from '../../classic/open';


type Outgoing = { text: string; at: string; sent: boolean };
type Confirm = { text: string; ok: string; run: () => Promise<void> } | null;

const words = (text: string) => spokenText(String(text || '').split(/\n*Attached files \(read them from these paths\):/)[0]).text.replace(/\s+/g, ' ').trim().slice(0, 200);
const outboxes = new Map<string, Outgoing[]>();
const initialsOf = (name: string) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || '?';

export function ChatPage({ runId }: { runId?: string }) {
  const { data: snap } = useSnapshot();
  const run = runId ? snap?.runs?.find(item => item.id === runId) : mainRun(snap);
  if (!snap) return <ChatSkeleton />;
  if (!run && runId) return <Gone />;
  if (!run) return <Welcome snap={snap} />;
  return <Chat key={run.id} snap={snap} run={run} />;
}

function Chat({ snap, run }: { snap: Snapshot; run: Run }) {
  const client = useQueryClient();
  const say = useUi(state => state.say);
  const [limit, setLimit] = useState(FIRST_PAGE);
  const [showEarlier, setShowEarlier] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const setSideTab = useSideTab(state => state.set);
  const sideOn = usePanes(state => state.side), togglePane = usePanes(state => state.toggle);
  const [outbox, setOutbox] = useState<Outgoing[]>(() => outboxes.get(run.id) || []);
  const messages = useQuery({ ...messagesQuery(run.id, limit), placeholderData: keepPreviousData });
  const agent = personalAgent(snap, run) || (run.main ? snap.specialists?.find(item => item.kind === 'main') : undefined);
  const name = agent?.name || provider(run.provider);
  const live = ['starting', 'running'].includes(run.state) && !run.inApp;
  const working = WORKING.includes(run.state);
  const events = useMemo(() => (Array.isArray(messages.data) ? messages.data : []) as ChatEvent[], [messages.data]);
  const interactions = useMemo(() => (snap.interactions || []).filter(item => item.runId === run.id), [snap.interactions, run.id]);
  const options = useChatOptions(run.id, run as OptionRun);
  const pinChat = agent ? pinChatKey('agent', agent.id) : null;
  const go = useNavigate();

  const { rows, hasEarlier, shells } = useMemo(() => {
    const { items, hasEarlier } = transcript(events, showEarlier);
    const cleared = showEarlier ? '' : events.reduce((latest, event) => event.kind === 'chat-cleared' && !event.keep && String(event.createdAt || '') > latest ? String(event.createdAt) : latest, '');
    const answered = interactions.filter(item => item.state !== 'pending' && (!cleared || String(item.createdAt || '') >= cleared)).flatMap(answeredItems);
    const all = [...items, ...answered].sort((left, right) => String(left.at).localeCompare(String(right.at)));
    return { rows: toRows(all), hasEarlier, shells: items.filter((item): item is Step => item.role === 'tool' && (item.tool === 'Bash' || item.tool === 'PowerShell') && Boolean(item.id)) };
  }, [events, interactions, showEarlier]);
  const pending = interactions.filter(item => item.state === 'pending');
  const replies = useMemo(() => rows.flatMap(row => row.kind === 'item' && row.item.role === 'agent' ? [{ id: row.item.uid || String(row.item.at), text: row.item.text }] : []), [rows]);
  const voiceMode = useVoiceMode(run.id);
  const reads = useReadAloud(run.id, replies, { ready: !(!messages.data && messages.isPending), writing: live });
  useSpeakLive(run.id, run.id);

  // A sent message shows at once with its state, and goes once the saved copy is in the chat.
  // One for one, oldest first: "ok" sent twice waits for two saved copies, not one.
  const waiting = useMemo(() => {
    const used = new Set<number>();
    return outbox.filter(item => {
      const found = events.findIndex((event, index) => !used.has(index) && event.kind === 'human-message' && Date.parse(event.createdAt || '') > Date.parse(item.at) - 300000 && words(event.text || '').includes(words(item.text)));
      if (found < 0) return true;
      used.add(found); return false;
    });
  }, [outbox, events]);
  useEffect(() => { outboxes.set(run.id, waiting); }, [run.id, waiting]);

  // The reply as it is written; it leaves when the saved message lands, or 4 s after it ends.
  const [partial, setPartial] = useState<{ text: string; doneAt: number; eventId: string }>({ text: '', doneAt: 0, eventId: '' });
  useEffect(() => onPartial((data: LivePart) => {
    if (data.tool || data.voiceOnly || data.runId !== run.id) return;
    setPartial(current => data.done ? (current.text ? { text: String(data.text || current.text), doneAt: Date.now(), eventId: String(data.eventId || '') } : current) : { text: String(data.text || ''), doneAt: 0, eventId: '' });
  }), [run.id]);
  const saved = partial.eventId && events.some(event => event.uid === partial.eventId);
  useEffect(() => { if (!partial.doneAt) return; const timer = setTimeout(() => setPartial({ text: '', doneAt: 0, eventId: '' }), 4000); return () => clearTimeout(timer); }, [partial.doneAt]);
  const liveText = partial.text.trim() && !saved ? partial.text : '';

  const refresh = useCallback(() => Promise.all([client.invalidateQueries({ queryKey: ['state'] }), client.invalidateQueries({ queryKey: ['messages', run.id] })]), [client, run.id]);

  async function send(typed: string, files: string[], voice = false) {
    if (options.localNeedsSetup) { say(t('Open Settings, Local AI, and press Set up: it installs Ollama and a starter model.'), true); return false; }
    const text = `${typed || t('See the attached files.')}${attachmentText(files)}`, picked = options.payload();
    const away: Outgoing = { text, at: new Date().toISOString(), sent: false };
    setOutbox(current => [...current, away]);
    try {
      if (voice || WORKING.includes(run.state)) await api(`/runs/${run.id}/say`, { method: 'POST', data: { text, ...picked, ...(voice ? { voice: true } : {}) } });
      else await api(`/runs/${run.id}/resume`, { method: 'POST', data: { prompt: text, ...picked } });
    } catch (error) { setOutbox(current => current.filter(item => item !== away)); throw error; }
    setOutbox(current => current.map(item => item === away ? { ...item, sent: true } : item));
    options.sent();
    void refresh();
    return true;
  }
  const stop = async () => { try { await api(`/runs/${run.id}/stop`, { method: 'POST', data: {} }); await refresh(); } catch (error) { say((error as Error).message, true); } };
  const fresh = (text: string, ok: string, done: string) => setConfirm({ text, ok, run: async () => { await api(`/runs/${run.id}/fresh`, { method: 'POST', data: {} }); say(done); await refresh(); } });
  const handoff = () => fresh(working ? t('Hand off now? The agent stops, and a new chat starts with your next message and reads a summary of this one.') : t('Hand off to a new chat? The agent starts fresh with your next message and reads a summary of this one.'), t('Hand off'), t('Handed off. Your next message starts a fresh chat.'));
  const unsend = async (sequence: number) => {
    try { const result = await api<{ seen?: boolean }>(`/runs/${run.id}/messages/${sequence}`, { method: 'DELETE' }); say(result.seen ? t('Unsent. The agent had already read it.') : t('Unsent before the agent read it.')); await refresh(); }
    catch (error) { say((error as Error).message, true); }
  };
  const commands: Command[] = [
    { name: 'stop', hint: t('Stop the agent'), run: stop },
    { name: 'clear', hint: t('Fresh start: the agent gets a summary of this chat and starts again'), run: () => fresh(t('Clear this conversation? The agent starts fresh with your next message and reads a summary of what was said. The messages stay on screen.'), t('Clear'), t('Cleared. Your next message starts a fresh session.')) },
    ...(agent && agent.kind !== 'main' ? [{ name: 'loop', hint: t('Check its own tasks now and start on one'), run: async () => { await api(`/specialists/${agent.id}/loop`, { method: 'POST', data: {} }); say(t('Checking its tasks now.')); await refresh(); } }] : []),
    ...(run.main ? [{ name: 'setup', hint: t('Show the setup checklist'), run: () => showSetup() }] : []),
    ...[cloneSlash(snap, { type: 'run', id: run.id }, () => {})].filter(item => item !== null),
    { name: 'voice', hint: t('Voice engine and language'), run: () => openVoiceSettings() },
    { name: 'sync', hint: t('Get the newest tasks from your task app'), run: async () => { say(t('Syncing issues…')); await api('/sync', { method: 'POST', data: {} }); say(t('Issues synced.')); await refresh(); } },
  ];

  // The feed: only the messages on screen are drawn (TanStack Virtual), and it follows the newest while you are at the end.
  const scroller = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null), stick = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  useLayoutEffect(() => {
    const box = scroller.current, inner = box?.querySelector<HTMLElement>('#feed-inner'); if (!box || !inner) return;
    const follow = () => { if (stick.current) box.scrollTop = box.scrollHeight; };
    follow();
    const watch = new ResizeObserver(follow); watch.observe(inner);
    return () => watch.disconnect();
  }, []);
  const onScroll = () => { const box = scroller.current!; const end = box.scrollHeight - box.scrollTop - box.clientHeight < 80; stick.current = end; if (end !== atEnd) setAtEnd(end); };
  const toEnd = () => { stick.current = true; setAtEnd(true); const box = scroller.current; if (box) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' }); };

  const where = agent?.device || t('the other computer');
  // As the classic: the box names the AI (Claude Code, Codex...), not the agent.
  const aiName = String((run as { model?: string }).model || '').startsWith('local:') ? t('Local AI') : provider(run.provider);
  const placeholder = working ? t`Message ${aiName}…` : t`Message ${aiName}. It picks up where it left off…`;
  const loading = !messages.data && messages.isPending;
  const head = { title: run.main ? t('Rex Agent') : agent?.name || run.title || name, meta: agent ? '' : `${String(run.model || '').startsWith('local:') ? t('Local AI') : provider(run.provider)}${(run as { branch?: string }).branch ? ` · ${(run as { branch?: string }).branch}` : ''}`,
    chips: run.inApp ? <span className="chip working">{t('In Claude app')}</span> : agent ? (run.stuckStopped && FINISHED.includes(run.state) ? <span className="chip warn">{t('Stopped')}</span> : null) : <span className={`chip ${run.state === 'failed' || run.state === 'interrupted' ? 'bad' : WORKING.includes(run.state) ? 'working' : 'good'}`}>{stateLabel(run)}</span>,
    actions: <>
      {!agent && !run.inApp ? <MoveToChat run={run} /> : null}
      <AppControl run={run} live={Boolean(live)} />
      <ReadAloudButton on={reads.on} onClick={reads.toggle} />
      <VoiceModeButton on={voiceMode.on} onClick={() => voiceMode.toggle()} />
      {run.external || run.inApp ? null : <button type="button" className="btn small head-handoff" onClick={handoff} title={t('The agent starts fresh and reads a summary of this chat.')}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 14h6M12.5 11.5 15 14l-2.5 2.5" /></svg>{t('Hand off')}</button>}
      {!(run.external || run.inApp) || agent ? <HeadMore personal={Boolean(agent)} side={Boolean(agent)} onHandoff={handoff} onAdd={() => void go({ to: '/$section', params: { section: 'rooms' } })} /> : null}
      {agent ? <>
        <button type="button" className="icon-btn head-add" data-action="chat-to-room" onClick={() => void go({ to: '/$section', params: { section: 'rooms' } })} title={t('Add agents: start a meeting with this agent and others')} aria-label={t('Add agents')}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M19 8v6M22 11h-6" /></svg></button>{' '}
        {live || run.state === 'waiting' ? <button type="button" className="btn small danger" onClick={() => void stop()}>{t('Stop')}</button> : null}
      </> : run.inApp ? null : <>
        {shells.length && !sideOn ? <><button type="button" className="btn small" onClick={() => { setSideTab('terminal'); togglePane('side'); }}>{t`Terminal (${shells.length})`}</button>{' '}</> : null}
        {live || run.state === 'waiting' ? <button type="button" className="btn small danger" onClick={() => void stop()}>{t('Stop')}</button>
          : !FINISHED.includes(run.state) ? <button type="button" className="btn small danger" onClick={() => void stop()} title={t('This run is not working. Close it so the task can get a new run.')}>{t('Close run')}</button> : null}
      </>}
    </> };

  const ring = <ContextRing run={run} working={working} />;
  const banner = run.main ? <><SetupChecklist onAsk={text => void send(text, [])} onSettings={() => void go({ to: '/$section', params: { section: 'settings' } })} onAction={action => void go(action === 'new-room' ? { to: '/$section', params: { section: 'rooms' } } : { to: '/$section', params: { section: 'settings' } })} /><PhoneCard /></> : null;
  const typingName = provider(run.provider);

  return (
    <PinChat.Provider value={pinChat}><AgentId.Provider value={agent?.id}>
      <Stage {...head} banner={banner} feedRef={scroller} onScroll={onScroll}
        composer={<Composer chatKey={run.id} placeholder={placeholder} working={live} commands={commands} onSend={(text, files) => send(text, files)} onStop={() => void stop()} options={options} run={run as OptionRun} ring={ring} />}
        side={agent ? <ClassicSide snap={snap} run={run} agent={run.main ? { id: 'main', name: t('Rex Agent'), projectSlug: 'all projects', purpose: t('Knows every project and agent, and helps you decide who does what.'), main: true, status: { label: stateLabel(run) } } : agent} events={events} shells={shells} close={() => togglePane('side')} /> : shells.length ? <Terminal entries={shells} onClose={() => togglePane('side')} /> : null}
        sideClass={agent ? 'info' : ''}
        toEnd={<button type="button" className="to-end" id="to-end" hidden={atEnd} onClick={toEnd} aria-label={t('Go to the newest messages')}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12l7 7 7-7" /></svg><span className="to-end-new">{t('New messages')}</span></button>}>
        <div ref={content} className="feed-flow" aria-busy={loading}>
          <span className="md-in" onClick={event => { const open = (event.target as Element).closest<HTMLElement>('[data-open]'); if (!open) return; event.preventDefault(); const clone = snap.specialists?.find(item => item.id === open.dataset.id); if (open.dataset.open === 'specialist' && clone?.runId) void go({ to: '/chat/$runId', params: { runId: clone.runId } }); else nav.open?.(open.dataset.open || '', open.dataset.id || ''); }}><CloneStrip snap={snap} run={run} /></span>
          {events.length >= limit ? <div className="load-earlier"><button type="button" className="btn small quiet" onClick={() => setLimit(limit + 200)} disabled={messages.isFetching}>{messages.isFetching ? t('Loading…') : t('Load earlier messages')}</button></div> : null}
          {loading ? <div className="empty"><h2>{head.title}</h2><p>{t('Loading the conversation…')}</p></div> : messages.isError && !events.length ? <ErrorView error={messages.error} reset={() => void messages.refetch()} />
            : !rows.length && !waiting.length ? <div className="empty"><h2>{head.title}</h2><p>{t('Nothing recorded yet.')}</p></div> : null}
          {rows.map(row => <RowView key={row.key} row={row} agentName={typingName} live={live} provider={run.provider} onUnsend={sequence => void unsend(sequence)} onShowEarlier={() => setShowEarlier(true)} onTerm={() => { setSideTab('terminal'); if (!sideOn) togglePane('side'); }} onSignIn={() => { location.href = '/?classic=1'; }} />)}
          {hasEarlier && !rows.some(row => row.kind === 'item' && row.item.role === 'cleared') ? <div className="cleared"><span /><button type="button" className="btn small quiet" onClick={() => setShowEarlier(true)}>{t('Show earlier messages')}</button></div> : null}
          {waiting.map(item => {
            const old = Date.now() - Date.parse(item.at) > 20000, local = !run.remote, off = agent?.status?.state === 'offline';
            const state = local ? (old ? t('Not picked up yet. Kept here; send again if needed.') : t('Starting the agent…'))
              : !item.sent ? t('Sending…') : off ? t`Waiting for ${where} to turn on` : Date.now() - Date.parse(item.at) > 45000 ? t`Still on its way to ${where}…` : t`Sending to ${where}…`;
            return <div key={item.at} className={`msg mine sending${local && old ? ' stuck' : ''}`}><div className="bubble"><div className="md" dangerouslySetInnerHTML={{ __html: markdown(words(item.text)) }} /><div className="send-state">{local && old ? null : <span className="spin" aria-hidden="true" />}{state}</div></div></div>;
          })}
          {pending.map(item => <div key={item.id} className="msg qfloat"><div className="avatar">{initialsOf(typingName)}</div><DecisionCard item={item} runTitle={((snap.tasks || []).find(task => task.id === (run as any).taskId) as any)?.titleEn as string || run.title || (run as any).branch || t`Run ${String(run.id).slice(0, 8)}`} onDone={() => void refresh()} /></div>)}
          <SplitCard run={run} />
          {liveText ? <Bubble name={typingName} html={markdown(liveText)} /> : live && !loading && !messages.isError ? <div className="msg" aria-live="polite" aria-label={t`${typingName} is typing`}><div className="avatar">{initialsOf(typingName)}</div><div className="bubble typing"><span className="dots"><i /><i /><i /></span>{run.state === 'starting' ? <span className="cap">{t('Preparing…')}</span> : null}</div></div> : null}
        </div>
      </Stage>
      {voiceMode.on ? <VoiceMode chatKey={run.id} runId={run.id} agentWriting={live} onSend={async text => { await send(text, [], true); }} onExit={() => voiceMode.toggle(true)} /> : null}
      <PinFloat chat={pinChat} />
      <Viewer />
      {confirm ? <ConfirmDialog confirm={confirm} close={() => setConfirm(null)} /> : null}
    </AgentId.Provider></PinChat.Provider>
  );
}

// The classic "..." in the chat head: lists the head buttons the window is too narrow to show.
const HANDOFF_ICON = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 14h6M12.5 11.5 15 14l-2.5 2.5" /></svg>;
function HeadMore({ personal, side, onHandoff, onAdd }: { personal: boolean; side: boolean; onHandoff: () => void; onAdd: () => void }) {
  const [open, setOpen] = useState<{ hand: boolean; add: boolean; app: HTMLElement | null; top: number; right: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const sideOn = usePanes(state => state.side), toggleSide = usePanes(state => state.toggle);
  const show = () => {
    const hidden = (selector: string) => { const found = document.querySelector(`.head-actions ${selector}`); return Boolean(found) && getComputedStyle(found!).display === 'none'; };
    const at = button.current!.getBoundingClientRect();
    const app = document.querySelector<HTMLElement>('.head-actions [data-action="app-on"]');
    setOpen({ hand: hidden('.head-handoff'), add: hidden('[data-action="chat-to-room"]'), app: app && getComputedStyle(app).display === 'none' ? app : null, top: Math.round(at.bottom + 6), right: Math.max(8, Math.round(innerWidth - at.right)) });
  };
  const narrow = typeof matchMedia === 'function' && matchMedia('(max-width:760px)').matches;
  return (
    <>
      <button ref={button} type="button" className="icon-btn head-add head-more" data-personal={personal || undefined} onClick={show} aria-label={t('More')} title={t('More')}><svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg></button>{' '}
      {open ? createPortal(
        <div className={`dialog-back m-more-sheet head-menu${narrow ? '' : ' head-menu-pop'}`} onClick={event => { if (event.target === event.currentTarget) setOpen(null); }}>
          <div className="dialog m-sheet" role="dialog" aria-label={t('More')} ref={node => { if (node && !narrow) { node.style.top = `${open.top}px`; node.style.right = `${open.right}px`; } }}>
            {open.hand ? <button type="button" className="m-sheet-item" onClick={() => { setOpen(null); onHandoff(); }}><span className="av sm icon">{HANDOFF_ICON}</span><span className="m-sheet-text"><span>{t('Hand off to a new chat')}</span><small>{t('The agent starts fresh and reads a summary of this chat.')}</small></span></button> : null}
            {open.app ? <button type="button" className="m-sheet-item" onClick={() => { const app = open.app!; setOpen(null); app.click(); }}><span className="av sm icon"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="14" rx="2" /><path d="M8 21h8M12 18v3" /></svg></span><span>{t('Continue in Claude app')}</span></button> : null}
            {open.add ? <button type="button" className="m-sheet-item" onClick={() => { setOpen(null); onAdd(); }}><span className="av sm icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M19 8v6M22 11h-6" /></svg></span><span className="m-sheet-text"><span>{t('Add agents')}</span><small>{t('Start a meeting with this agent and others.')}</small></span></button> : null}
            {narrow && side && !sideOn ? <button type="button" className="m-sheet-item" data-action="chat-info" onClick={() => { setOpen(null); toggleSide('side'); }}><span className="av sm icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg></span><span>{t('Info')}</span></button> : null}
            <button type="button" className="m-sheet-item" onClick={() => { setOpen(null); openVoiceSettings(); }}><span className="av sm icon"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" /></svg></span><span>{t('Voice engine and language')}</span></button>
            <button type="button" className="btn m-sheet-close" onClick={() => setOpen(null)}>{t('Close')}</button>
          </div>
        </div>, document.body) : null}
    </>
  );
}

// The classic context ring beside the pickers: how full the agent's memory of this chat is.
function ContextRing({ run, working }: { run: Run; working: boolean }) {
  const used = Number((run as { contextUsed?: number }).contextUsed || 0), size = Number((run as { contextWindow?: number }).contextWindow || 200000), share = Math.min(1, used / size), round = 2 * Math.PI * 7;
  const kilo = (value: number) => value >= 1000000 ? `${(value / 1000000).toFixed(1)}M` : value >= 1000 ? `${Math.round(value / 1000)}k` : String(value);
  const title = used ? t`Context: ${kilo(used)} of ${kilo(size)} (${Math.round(share * 100)}%). Click for details.${share > 0.7 ? ' Getting full: /clear starts fresh with a summary.' : ''}` : t('Context: empty. It fills as you talk. Click for details.');
  // Click for details (public/chat-composer.js contextDetailHtml): the window, the last reply and the whole chat.
  const [open, setOpen] = useState(false), panel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const away = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node) && !(event.target as Element).closest?.('.ring.ctx')) setOpen(false); }; document.addEventListener('pointerdown', away); return () => document.removeEventListener('pointerdown', away); }, [open]);
  return <><button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`ring ctx ${share > 0.85 ? 'full' : share > 0.6 ? 'mid' : ''} ${working ? 'busy' : ''}`} title={title} aria-label={title}><svg viewBox="0 0 18 18" width="18" height="18"><circle cx="9" cy="9" r="7" className="ring-bg" /><circle cx="9" cy="9" r="7" className="ring-fill" strokeDasharray={`${(share * round).toFixed(2)} ${round.toFixed(2)}`} transform="rotate(-90 9 9)" /></svg>{used ? <span className="ring-pct">{kilo(used)}</span> : null}</button>{open ? <div className="ctx-panel" id="ctx-panel" ref={panel}><ContextDetail run={run} /></div> : null}</>;
}

function ConfirmDialog({ confirm, close }: { confirm: NonNullable<Confirm>; close: () => void }) {
  const say = useUi(state => state.say);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="confirm" onClose={close}>
      <p>{confirm.text}</p>
      <div className="actions">
        <button type="button" className="btn" onClick={close}>{t('Cancel')}</button>
        <button type="button" className="btn primary" autoFocus onClick={() => { close(); void confirm.run().catch(error => say((error as Error).message, true)); }}>{confirm.ok}</button>
      </div>
    </dialog>
  );
}

// No main chat yet: say what Rex Agent does and let the first message start it.
function Welcome({ snap }: { snap: Snapshot }) {
  const client = useQueryClient();
  const options = useChatOptions('main', null);
  const say = useUi(state => state.say);
  const start = async (text: string, files: string[]) => {
    if (options.localNeedsSetup) { say(t('Open Settings, Local AI, and press Set up: it installs Ollama and a starter model.'), true); return false; }
    await api('/main', { method: 'POST', data: { prompt: `${text || t('See the attached files.')}${attachmentText(files)}`, ...options.payload() } });
    options.sent();
    await client.invalidateQueries({ queryKey: ['state'] });
    return true;
  };
  // The first chat has the same slash menu as any chat, minus what needs a chat to exist.
  const commands: Command[] = [
    { name: 'setup', hint: t('Show the setup checklist'), run: () => showSetup() },
    { name: 'voice', hint: t('Voice engine and language'), run: () => openVoiceSettings() },
    { name: 'sync', hint: t('Get the newest tasks from your task app'), run: async () => { say(t('Syncing issues…')); await api('/sync', { method: 'POST', data: {} }); say(t('Issues synced.')); await client.invalidateQueries({ queryKey: ['state'] }); } },
  ];
  return (
    <>
      <Stage title={t('Rex')} meta={t('Rex Agent')} start composer={<span className="md-in"><Composer chatKey="main" placeholder={t('Message Rex…')} working={false} commands={commands} onSend={start} onStop={() => {}} options={options} /></span>}>
        <div className="welcome"><RexCore size="xl" agents={(snap.specialists || []).filter(agent => agent.kind !== 'main').length} /><h2>{t('Hi, I am Rex')}</h2><p>{t('Tell me what you work on and I set everything up for you. Pick a start, or just type.')}</p>
          <div className="starters">{STARTERS.map(item => <Starter key={item.label} item={item} go={text => void start(text, [])} />)}</div></div>
      </Stage>
      <Viewer />
    </>
  );
}

function Gone() {
  return (
    <div className="notice">
      <h2>{t('That chat is gone')}</h2>
      <p className="muted">{t('It was closed or moved. Your other chats are safe.')}</p>
      <div className="actions"><Link to="/chat" className="btn primary">{t('Open the main chat')}</Link><Link to="/" className="btn">{t('Back to the desk')}</Link></div>
    </div>
  );
}

function ContextDetail({ run }: { run: Run }) {
  const r = run as Run & { contextUsed?: number; contextWindow?: number; lastTokens?: Record<string, number>; tokensTotal?: Record<string, number> };
  const kilo = (value: number) => value >= 1e9 ? `${(value / 1e9).toFixed(2)}B` : value >= 1e6 ? `${(value / 1e6).toFixed(2)}M` : value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value || 0));
  const used = Number(r.contextUsed || 0), size = Number(r.contextWindow || 200000), share = size ? Math.min(1, used / size) : 0;
  const last = r.lastTokens || {}, total = r.tokensTotal || {};
  const row = (label: string, value: string) => <div className="ctxd-row" key={label}><span>{label}</span><b>{value}</b></div>;
  return (
    <div className="ctxd">
      <div className="ctxd-head"><strong>{t('Context in this chat')}</strong><span className="muted">{kilo(used)} / {kilo(size)} · {Math.round(share * 100)}%</span></div>
      <div className="ctxd-bar"><i style={{ width: `${Math.round(share * 100)}%` }} className={share > 0.85 ? 'full' : share > 0.6 ? 'mid' : ''} /></div>
      {share > 0.7 ? <p className="ctxd-warn">{t('Getting full. Type /clear to start fresh with a short summary.')}</p> : null}
      <div className="ctxd-sec">{t('Right now in the window')}</div>
      {row(t("In the agent's mind"), kilo(used))}
      {row(t('Room left'), kilo(Math.max(0, size - used)))}
      <div className="ctxd-sec">{t('Last reply')}</div>
      {row(t('Fresh input (billed)'), kilo(last.input || 0))}
      {row(t('Reused from cache (cheap)'), kilo(last.cacheRead || 0))}
      {row(t('Written to cache'), kilo(last.cacheWrite || 0))}
      {row(t("The agent's output"), kilo(last.output || 0))}
      {last.steps ? row(t('Tool steps'), String(last.steps)) : null}
      <div className="ctxd-sec">{t('This whole chat')}</div>
      {row(t('Total input'), kilo(total.input || 0))}
      {row(t('Total from cache'), kilo(total.cacheRead || 0))}
      {row(t('Total output'), kilo(total.output || 0))}
      <p className="ctxd-foot muted">{t('A per-part split (system, tools, messages) is not shown: the AI engine reports only these totals.')}</p>
    </div>
  );
}

// The first start of the main chat (public/chat.js welcomeStage): Rex and three ways to begin. The messages stay in English: they are prompts for the agent.
const STARTERS = [
  { label: t('Developer'), example: t('Connect my code project and fix a bug'), icon: <><path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" /></>,
    text: 'I am a developer. Help me connect my code project and fix a bug. Ask me where the project is (a folder on this computer or a GitHub link), add it to Rex Desk, set up an agent for it, then let us find and fix the bug together.' },
  { label: t('Media and marketing'), example: t('Video editing, images, social posts, a campaign'), icon: <><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m10 9.5 5 2.5-5 2.5z" /></>,
    text: 'I work in media and marketing: video editing, images, social posts and campaigns. Ask me a few short questions about my work, set up the agents and folders I need here yourself, then help me with my first piece of work.' },
  { label: t('Other work'), example: t('HR, admin, finance or sales: "draft a job post", "organize my week"'), icon: <><rect x="3.5" y="7" width="17" height="12.5" rx="2.5" /><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12.5h17" /></>,
    text: 'My work is outside IT (for example HR, admin, finance or sales). Ask me what I do, set up an agent that helps with it yourself, then help me with a first job, like drafting a job post or organizing my week.' },
];
const Starter = ({ item, go }: { item: { label: string; example: string; icon: React.ReactNode; text: string }; go: (text: string) => void }) => (
  <button type="button" className="starter" onClick={() => go(item.text)}><span className="starter-icon"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{item.icon}</svg></span><span className="starter-text"><b>{item.label}</b><small>{item.example}</small></span><svg className="starter-go" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg></button>
);
