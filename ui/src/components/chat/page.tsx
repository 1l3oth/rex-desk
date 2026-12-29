import { stillSending, type Outgoing } from '../../lib/outbox';
import { openProfile } from '../../features/agents/store';
import { Av, RexCore } from '../../classic/av';
import { appItems, moveToChatItem, SplitCard } from './extras';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { FINISHED, WORKING, answeredItems, attachmentText, mainRun, personalAgent, provider, spokenText, transcript, type ChatEvent, type Step } from '../../lib/chat';
import { useFollowEnd } from '../../lib/follow-end';
import { trimmed } from '../../lib/chat-log';
import { useHold, useNear } from '../../lib/older';
import { chatQuery, dropMessage, freshen, loadOlder, loadSteps, olderLeft, onPartial, shortenChat, useSnapshot, type LivePart } from '../../lib/query';
import { useFlag } from '../../lib/flags';
import { markdown } from '../../lib/rich';
import type { Agent, Run, Snapshot } from '../../lib/types';
import { useUi } from '../../lib/ui-store';
import { ErrorView, Waiting } from '../views';
import { quietError } from '../../lib/api';
import { Composer, type Command } from './composer';
import { ContextRing } from './context-ring';
import { DecisionCard } from './decision';
import { AgentId, Bubble, PinChat, RowView, toRows } from './items';
import { useChatOptions, type OptionRun } from './options';
import { PinFloat, pinChatKey } from './pins';
import { SetupChecklist, showSetup } from './setup';
import { FirstJobs, HabitOffer } from '../../features/welcome/starters';
import { AgentHabit } from '../../features/new-agent/habit';
import { showWeek } from '../../features/welcome/week';
import { beginFirstJob } from '../../features/welcome/first-job';
import { PhoneCard } from '../webpush';
import { ClassicSide } from '../../classic/side';
import { useSideTab } from '../../classic/side-tab';
import { WhatItDoes } from '../../classic/side-activity';
import { Terminal } from './activity';
import { CloneStrip, cloneInfo } from './clones';
import { BabysitPill, openBabysit, turnOff, useBabysit } from './babysit';
import { LiveWait } from './live-wait';
import { keepCopy, readCopy } from '../../lib/last-desk';
import { chatPath, placeAhead } from '../../lib/last-chat';
import { cloneSlash } from '../../lib/clones';
import { Viewer } from './viewer';
import { askConfirm } from '../files/confirm';
import { VoiceMode, openVoiceSettings, useReadAloud, useSpeakLive, useVoiceMode } from './voice';
import { Stage } from '../../classic/stage';
import { usePanes } from '../../classic/panes';
import { ChatSkeleton } from '../skeletons';
import { stateLabel, nowText } from '../../classic/rail';
import { ChatHead, ICONS, type MenuGroup } from './head';
import { badgeOf, planOf, taskOf, trailOf, type HeadTask } from '../../lib/chat-head';
import type { Playbook } from '../../lib/playbook';
import { nav } from '../../classic/open';




const words = (text: string) => spokenText(String(text || '').split(/\n*Attached files \(read them from these paths\):/)[0]).text.replace(/\s+/g, ' ').trim().slice(0, 200);
const outboxes = new Map<string, Outgoing[]>();
const initialsOf = (name: string) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || '?';

const inAppOf = (run: Run) => { const app = (run as { inApp?: { url?: string; error?: string } }).inApp; return app && !app.error ? app : null; };

export function ChatPage({ runId }: { runId?: string }) {
  const { data: snap, isError, error, refetch } = useSnapshot();
  const run = runId ? snap?.runs?.find(item => item.id === runId) : mainRun(snap);
  if (!snap) return <>{isError ? <Waiting error={error} retry={() => void refetch({ cancelRefetch: false })} /> : null}<ChatSkeleton /></>;
  // Only a desk that answered can say a chat is gone; while it does not answer, the chat waits under the "Cannot reach" line.
  if (!run && runId) return isError || snap.kept ? <ChatSkeleton /> : <Gone />;
  if (!run) return <Welcome snap={snap} />;
  return <Chat key={run.id} snap={snap} run={run} />;
}

function Chat({ snap, run }: { snap: Snapshot; run: Run }) {
  const client = useQueryClient();
  const say = useUi(state => state.say);
  const [showEarlier, setShowEarlier] = useState(false);
  const setSideTab = useSideTab(state => state.set);
  const sideOn = usePanes(state => state.side), togglePane = usePanes(state => state.toggle);
  const [outbox, setOutbox] = useState<Outgoing[]>(() => outboxes.get(run.id) || []);
  // Local first: open at once from the copy this computer kept of the chat; the server's messages replace it as they come.
  // The copy holds only the newest messages, so a reload that goes back to a place higher up waits for the full list instead.
  const last = useMemo(() => readCopy(run.id), [run.id]), ahead = useMemo(() => placeAhead(chatPath()) > 80, [run.id]);
  const copy = ahead && !snap.kept ? undefined : last;
  const messages = useQuery({ ...chatQuery(run.id), placeholderData: copy });
  useEffect(() => { if (!messages.data || messages.isPlaceholderData) return; const data = messages.data as ChatEvent[], timer = setTimeout(() => keepCopy(run.id, data), 800); return () => clearTimeout(timer); }, [run.id, messages.data, messages.isPlaceholderData]);
  // A read that failed drops its placeholder: the copy stays on screen until the desk answers.
  const held = (messages.data ?? (messages.isError ? last : undefined)) as ChatEvent[] | undefined;
  const agent = personalAgent(snap, run) || (run.main ? snap.mainAgent || snap.specialists?.find(item => item.kind === 'main') || { id: 'main', name: t('Rex Agent'), kind: 'main' } as Agent : undefined);
  const name = agent?.name || provider(run.provider);
  const clone = useMemo(() => cloneInfo(snap, agent), [snap, agent]);
  const sitter = run.main ? 'main' : (agent as { manager?: boolean } | undefined)?.manager && !(run as { roomOf?: string }).roomOf ? agent!.id : '';
  const babysit = useBabysit(sitter);
  const live = ['starting', 'running'].includes(run.state) && !run.inApp;
  const working = WORKING.includes(run.state);
  const events = useMemo(() => Array.isArray(held) ? held : [], [held]);
  const cut = messages.isPlaceholderData || !messages.data || olderLeft(run.id, events);
  const interactions = useMemo(() => (snap.interactions || []).filter(item => item.runId === run.id), [snap.interactions, run.id]);
  const options = useChatOptions(run.id, run as OptionRun);
  const pinChat = agent ? pinChatKey('agent', agent.id) : null;
  const go = useNavigate();

  const { rows, hasEarlier, shells } = useMemo(() => {
    const { items, hasEarlier } = transcript(events, showEarlier);
    const cleared = showEarlier ? '' : events.reduce((latest, event) => event.kind === 'chat-cleared' && !event.keep && String(event.createdAt || '') > latest ? String(event.createdAt) : latest, '');
    // Only the newest page of messages is loaded: a question answered before its first message would sit right above the
    // recent ones and hide the gap, so it waits until scrolling up brings its part of the chat in.
    const since = cut ? events.reduce((oldest, event) => { const at = String(event.createdAt || ''); return at && (!oldest || at < oldest) ? at : oldest; }, '') : '';
    const answered = interactions.filter(item => item.state !== 'pending' && (!cleared || String(item.createdAt || '') >= cleared) && (!since || String(item.answeredAt || item.createdAt || '') >= since)).flatMap(answeredItems);
    const all = [...items, ...answered].sort((left, right) => String(left.at).localeCompare(String(right.at)));
    return { rows: toRows(all), hasEarlier, shells: items.filter((item): item is Step => item.role === 'tool' && (item.tool === 'Bash' || item.tool === 'PowerShell') && Boolean(item.id)) };
  }, [events, interactions, showEarlier, cut]);
  const pending = interactions.filter(item => item.state === 'pending');
  const replies = useMemo(() => rows.flatMap(row => row.kind === 'item' && row.item.role === 'agent' ? [{ id: row.item.uid || String(row.item.at), text: row.item.text }] : []), [rows]);
  const voiceMode = useVoiceMode(run.id);
  const voice = useFlag('voice');
  const reads = useReadAloud(run.id, replies, { ready: !(!held && messages.isPending), writing: live });
  useSpeakLive(run.id, run.id);

  // A sent message shows at once with its state, and goes once the saved copy is in the chat.
  // One for one, oldest first: "ok" sent twice waits for two saved copies, not one.
  const waiting = useMemo(() => stillSending(outbox, events, cut), [outbox, events, cut]);
  useEffect(() => { outboxes.set(run.id, waiting); }, [run.id, waiting]);

  // The reply as it is written; it leaves when the saved message lands, or 4 s after it ends.
  const [partial, setPartial] = useState<{ text: string; doneAt: number; eventId: string }>({ text: '', doneAt: 0, eventId: '' });
  useEffect(() => onPartial((data: LivePart) => {
    if (data.tool || data.voiceOnly || data.runId !== run.id) return;
    setPartial(current => data.done ? (current.text ? { text: String(data.text || current.text), doneAt: Date.now(), eventId: String(data.eventId || '') } : current) : { text: String(data.text || ''), doneAt: 0, eventId: '' });
  }), [run.id]);
  const saved = partial.eventId && events.some(event => event.uid === partial.eventId);
  useEffect(() => { if (!partial.doneAt) return; const timer = setTimeout(() => setPartial({ text: '', doneAt: 0, eventId: '' }), 4000); return () => clearTimeout(timer); }, [partial.doneAt]);
  const savedText = partial.text.trim() && !saved && events.some(event => ['agent-text', 'message'].includes(event.kind) && String(event.text || event.message || '').trim() === partial.text.trim());
  const liveText = partial.text.trim() && !saved && !savedText ? partial.text : '';

  const refresh = useCallback(() => Promise.all([freshen(client, ['state']), freshen(client, ['messages', run.id])]), [client, run.id]);

  async function send(typed: string, files: string[], voice = false) {
    if (options.localNeedsSetup) { say(t('Open Settings, Local AI, and press Set up: it installs Ollama and a starter model.'), true); return false; }
    const text = `${typed || t('See the attached files.')}${attachmentText(files)}`, picked = options.payload();
    const away: Outgoing = { text, at: new Date().toISOString(), sent: false };
    toEnd();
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
  const fresh = async (text: string, ok: string, done: string) => { if (!await askConfirm(text, { ok, danger: false })) return; try { await api(`/runs/${run.id}/fresh`, { method: 'POST', data: {} }); say(done); await refresh(); } catch (error) { say((error as Error).message, true); } };
  const handoff = () => fresh(working ? t('Hand off now? The agent stops, and a new chat starts with your next message and reads a summary of this one.') : t('Hand off to a new chat? The agent starts fresh with your next message and reads a summary of this one.'), t('Hand off'), t('Handed off. Your next message starts a fresh chat.'));
  const unsend = async (sequence: number) => {
    try { const result = await api<{ seen?: boolean }>(`/runs/${run.id}/messages/${sequence}`, { method: 'DELETE' }); dropMessage(run.id, sequence); say(result.seen ? t('Unsent. The agent had already read it.') : t('Unsent before the agent read it.')); await refresh(); }
    catch (error) { say((error as Error).message, true); }
  };
  const commands: Command[] = [
    { name: 'stop', hint: t('Stop the agent'), run: stop },
    { name: 'clear', hint: t('Fresh start: the agent gets a summary of this chat and starts again'), run: () => fresh(`${t('Clear conversation?')}

${t('The agent starts fresh and keeps a summary. Messages stay on screen.')}`, t('Clear'), t('Cleared. Your next message starts a fresh session.')) },
    ...(agent && agent.kind !== 'main' ? [{ name: 'loop', hint: t('Check its own tasks now and start on one'), run: async () => { await api(`/specialists/${agent.id}/loop`, { method: 'POST', data: {} }); say(t('Checking its tasks now.')); await refresh(); } }] : []),
    ...(run.main ? [setupCommand(snap)] : []),
    ...[cloneSlash(snap, { type: 'run', id: run.id }, () => {})].filter(item => item !== null),
    { name: 'voice', hint: t('Voice engine and language'), run: () => openVoiceSettings() },
    { name: 'sync', hint: t('Get the newest tasks from your task app'), run: async () => { say(t('Syncing issues…')); await api('/sync', { method: 'POST', data: {} }); say(t('Issues synced.')); await refresh(); } },
  ];

  // The feed: only the messages on screen are drawn (TanStack Virtual), and it follows the newest while you are at the end.
  const scroller = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const loading = !held && messages.isPending;
  const { onScroll, toEnd } = useFollowEnd(scroller, !loading, setAtEnd, true);
  // Older messages come in while scrolling up, a page at a time from this computer, also while the agent works. What was
  // cleared stays behind "Show earlier messages".
  const olderMark = useRef<HTMLDivElement>(null), hold = useHold(scroller, events);
  const older = Boolean(messages.data) && !messages.isPlaceholderData && cut && (showEarlier || !hasEarlier);
  const near = useNear(olderMark, older, events[0], () => loadOlder(run.id, hold));
  const rowSteps = useCallback((behind: NonNullable<Step['behind']>) => loadSteps(run.id, behind, hold), [run.id, hold]);
  // At the newest message a long day of work does not pile up on the page.
  useEffect(() => { if (atEnd && events.length > 800 && !near.busy) shortenChat(run.id, trimmed); }, [atEnd, events, near.busy, run.id]);

  const where = agent?.device || t('the other computer');
  const placeholder = t('Message, / for commands, hold Space to talk');
  const headTask = useMemo(() => taskOf((snap.tasks || []) as HeadTask[], agent?.id || '', String((run as { taskId?: string }).taskId || clone?.task?.id || '')), [snap.tasks, agent?.id, run, clone]);
  const book = useQuery({ queryKey: ['playbook', headTask?.projectSlug || '', headTask?.playbook || 'task'], queryFn: () => api<Playbook>(`/playbook?project=${encodeURIComponent(headTask?.projectSlug || '')}&kind=${encodeURIComponent(headTask?.playbook || 'task')}`).catch(() => null), enabled: Boolean(headTask), staleTime: 30_000 }).data;
  const activity = (run as { activity?: { verb?: string; tool?: string } }).activity;
  const doing = live ? (activity?.verb ? activity : { verb: 'Thinking' }) : null;
  const trail = useMemo(() => trailOf(rows.flatMap(row => row.kind === 'steps' ? row.steps : []), Boolean(live)), [rows, live]);
  const stopping = Boolean(live || run.state === 'waiting');
  const title = run.main ? t('Rex Agent') : agent?.name || run.title || name;
  const sub = agent ? (run.stuckStopped && FINISHED.includes(run.state) ? t('Stopped') : doing ? nowText(doing) : '')
    : [String(run.model || '').startsWith('local:') ? t('Local AI') : provider(run.provider), (run as { branch?: string }).branch, stateLabel(run)].filter(Boolean).join(' · ');
  const menu: MenuGroup[] = [
    { title: t('Chat'), items: [
      ...(run.external || run.inApp ? [] : [{ id: 'handoff', label: t('Hand off'), icon: ICONS.handoff, run: () => void handoff() }]),
      ...(agent ? [{ id: 'add', label: t('Add someone'), icon: ICONS.add, run: () => void go({ to: '/$section', params: { section: 'rooms' } }) }] : []),
      ...(!agent && !run.inApp ? moveToChatItem(snap, run) : []),
      ...(!agent && shells.length ? [{ id: 'terminal', label: t`Terminal (${shells.length})`, icon: ICONS.terminal, run: () => { setSideTab('terminal'); if (!sideOn) togglePane('side'); } }] : []),
      ...(!agent && !run.inApp && !stopping && !FINISHED.includes(run.state) ? [{ id: 'close-run', label: t('Close run'), icon: ICONS.close, run: () => void stop() }] : []),
    ] },
    { title: t('Claude app'), items: appItems(run, Boolean(live)) },
    ...(clone ? [{ title: t('Clone'), items: [
      ...(clone.task ? [{ id: 'task', label: `#${clone.task.taskNumber} ${clone.task.title}`, icon: ICONS.task, run: () => nav.open?.('task', clone.task!.id) }] : []),
      ...(clone.handBack && clone.parent ? [{ id: 'hand-back', label: t`Hand back to ${clone.parent.name}`, icon: ICONS.handoff, run: () => void clone.handBack!().catch(error => say((error as Error).message, true)) }] : []),
      { id: 'kill-clone', label: t`Kill clone`, icon: ICONS.close, run: () => void (async () => { if (!await askConfirm(clone.parent ? t`Kill this clone? ${clone.parent.name} takes the task over from here.` : t`Kill this clone?`, { ok: t`Kill clone`, danger: true })) return; await clone.kill(); })().catch(error => say((error as Error).message, true)) },
    ] }] : []),
    ...(sitter ? [{ title: t('Babysit'), items: [
      ...(babysit.data?.on ? [
        { id: 'babysit-open', label: t('Open Babysit'), icon: ICONS.babysit, run: () => nav.open?.('babysit') },
        { id: 'babysit-change', label: t('Change who'), icon: ICONS.add, run: () => openBabysit(sitter, run.id, false) },
        { id: 'babysit-off', label: t('Turn off'), icon: ICONS.off, run: () => void turnOff(sitter) },
      ] : [{ id: 'babysit', label: t('Babysit for me'), icon: ICONS.babysit, hint: t('Watch picked agents and unblock them from your rules and lessons'), run: () => openBabysit(sitter, run.id, !babysit.data?.tipSeen) }]),
    ] }] : []),
    ...(voice ? [{ title: t('Voice'), items: [
      { id: 'read-aloud', label: t('Read aloud'), icon: ICONS.speaker, on: reads.on, run: reads.toggle },
      { id: 'voice-mode', label: t('Voice mode'), icon: ICONS.phone, on: voiceMode.on, run: () => voiceMode.toggle() },
      { id: 'voice-settings', label: t('Voice engine and language'), icon: ICONS.wave, run: () => openVoiceSettings() },
    ] }] : []),
  ];
  const face = run.main ? <RexCore size="sm" agents={(snap.specialists || []).filter(item => item.kind !== 'main').length} /> : <Av name={title} agent={agent || null} size="sm" />;
  // A clone's avatar carries a small shadow badge: it is a copy of its agent, working on one task.
  const avatar = clone ? <span className="ch-clone">{face}<span className="ch-shadow" title={clone.parent ? t`Clone of ${clone.parent.name}` : t`Clone`} aria-label={clone.parent ? t`Clone of ${clone.parent.name}` : t`Clone`} /></span> : face;
  const headEl = <ChatHead title={title} avatar={avatar} badge={doing ? badgeOf(doing) : ''} badgeText={doing ? nowText(doing) : ''} sub={sub} plan={planOf(headTask, book)} trail={trail}
    working={stopping} onStop={() => void stop()} onProfile={run.main ? () => openProfile('main') : agent && !agent.remote ? () => openProfile(agent.id) : undefined} menu={menu}
    pill={<>{sitter ? <BabysitPill sitter={sitter} /> : null}{agent && !sideOn ? <WhatItDoes face={face} asks={run.state === 'waiting' || pending.length > 0} /> : null}</>} app={inAppOf(run)} />;
  const ring = <ContextRing run={run} working={working} />;
  const banner = run.main ? <>{snap.welcome ? null : <SetupChecklist onAsk={text => void send(text, [])} onSettings={() => void go({ to: '/$section', params: { section: 'settings' } })} onAction={action => void go(action === 'new-room' ? { to: '/$section', params: { section: 'rooms' } } : { to: '/$section', params: { section: 'settings' } })} />}<PhoneCard /></> : null;
  const typingName = provider(run.provider);
  // Rows are memoized: stable handlers keep a streamed word from redrawing (and re-reading the markdown of) every row.
  const latest = useRef({ unsend, sideOn }); latest.current = { unsend, sideOn };
  const rowUnsend = useCallback((sequence: number) => void latest.current.unsend(sequence), []);
  const rowEarlier = useCallback(() => setShowEarlier(true), []);
  const rowTerm = useCallback(() => { setSideTab('terminal'); if (!latest.current.sideOn) togglePane('side'); }, [setSideTab, togglePane]);
  const rowSignIn = useCallback(() => { location.href = '/?classic=1'; }, []);

  return (
    <PinChat.Provider value={pinChat}><AgentId.Provider value={agent?.id}>
      <Stage feature="chat" title={title} float head={headEl} banner={banner} feedRef={scroller} onScroll={onScroll}
        composer={<Composer chatKey={run.id} placeholder={placeholder} working={live} commands={commands} onSend={(text, files) => send(text, files)} onStop={() => void stop()} options={options} run={run as OptionRun} ring={ring} />}
        side={agent ? <ClassicSide key={snap.kept ? 'kept' : 'desk'} snap={snap} run={run} agent={run.main ? { ...agent, name: agent.name || t('Rex Agent'), main: true, status: { ...agent.status, label: agent.status?.label || stateLabel(run) } } : agent} events={events} shells={shells} task={headTask} plan={planOf(headTask, book)} close={() => { if (usePanes.getState().side) togglePane('side'); }} /> : shells.length ? <Terminal entries={shells} onClose={() => togglePane('side')} /> : null}
        sideClass={agent ? 'info wk' : ''}
        toEnd={<button type="button" className="to-end" id="to-end" hidden={atEnd} onClick={toEnd} aria-label={t('Go to the newest messages')}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12l7 7 7-7" /></svg><span className="to-end-new">{t('New messages')}</span></button>}>
        <div ref={content} className="feed-flow" aria-busy={loading}>
          <span className="md-in" onClick={event => { const open = (event.target as Element).closest<HTMLElement>('[data-open]'); if (!open) return; event.preventDefault(); const clone = snap.specialists?.find(item => item.id === open.dataset.id); if (open.dataset.open === 'specialist' && clone?.runId) void go({ to: '/chat/$runId', params: { runId: clone.runId } }); else nav.open?.(open.dataset.open || '', open.dataset.id || ''); }}><CloneStrip snap={snap} run={run} /></span>
          {older ? <div ref={olderMark} className="load-earlier"><button type="button" className="btn small quiet" onClick={() => void near.run()}>{near.busy ? t('Loading…') : t('Load earlier messages')}</button></div> : null}
          {loading ? <LiveWait plan={planOf(headTask, book)} doing={live && activity?.verb ? nowText(activity) : ''} idle={doing ? nowText(doing) : ''} parentId={clone?.parent?.id} cloneId={clone ? agent?.id : undefined} /> : messages.isError && quietError(messages.error) ? <Waiting error={messages.error} retry={() => void messages.refetch({ cancelRefetch: false })} /> : messages.isError && !events.length ? <ErrorView error={messages.error} reset={() => void messages.refetch()} />
            : !rows.length && !waiting.length && !live && run.state !== 'queued' ? <div className="empty"><h2>{title}</h2><p>{t('Nothing recorded yet.')}</p></div> : null}
          {rows.map(row => <RowView key={row.key} row={row} agentName={typingName} live={live} provider={run.provider} onUnsend={rowUnsend} onSteps={rowSteps} onShowEarlier={rowEarlier} onTerm={rowTerm} onSignIn={rowSignIn} />)}
          {hasEarlier && !rows.some(row => row.kind === 'item' && row.item.role === 'cleared') ? <div className="cleared"><span /><button type="button" className="btn small quiet" onClick={() => setShowEarlier(true)}>{t('Show earlier messages')}</button></div> : null}
          {waiting.map(item => {
            const old = Date.now() - Date.parse(item.at) > 20000, local = !run.remote, off = agent?.status?.state === 'offline';
            const state = local ? (old ? t('Not picked up yet. Kept here; send again if needed.') : t('Starting the agent…'))
              : !item.sent ? t('Sending…') : off ? t`Waiting for ${where} to turn on` : Date.now() - Date.parse(item.at) > 45000 ? t`Still on its way to ${where}…` : t`Sending to ${where}…`;
            // Drawn like every other message of the person (Bubble): same avatar slot and text wrapper, so it lines up with them.
            return <div key={item.at} className={`msg mine sending${local && old ? ' stuck' : ''}`}><div className="avatar" /><div className="bubble"><div className="md"><span className="md-in" dangerouslySetInnerHTML={{ __html: markdown(words(item.text)) }} /></div><div className="send-state">{local && old ? null : <span className="spin" aria-hidden="true" />}{state}</div></div></div>;
          })}
          {pending.map(item => <div key={item.id} className="msg qfloat"><div className="avatar">{initialsOf(typingName)}</div><DecisionCard item={item} runTitle={((snap.tasks || []).find(task => task.id === (run as any).taskId) as any)?.titleEn as string || run.title || (run as any).branch || t`Run ${String(run.id).slice(0, 8)}`} note={item === pending.find(other => other.babysit?.learn) ? t('Your answers here become rules, so I can answer your agents the way you would.') : ''} onDone={() => void refresh()} /></div>)}
          {live || liveText || loading || waiting.length || pending.length ? null : run.main ? <HabitOffer /> : agent ? <AgentHabit agent={agent} events={events} /> : null}
          <SplitCard run={run} />
          {liveText ? <Bubble name={typingName} html={markdown(liveText)} /> : live && !loading && !messages.isError ? <div className="msg" aria-live="polite" aria-label={t`${typingName} is typing`}><div className="avatar">{initialsOf(typingName)}</div><div className="bubble typing"><span className="dots"><i /><i /><i /></span><span className="cap">{run.state === 'starting' ? t('Preparing…') : nowText((run as any).activity?.verb ? (run as any).activity : { verb: 'Thinking' })}</span></div></div>
            : !loading && ((run as any).waitingOn || run.state === 'queued') ? <div className="msg" aria-live="polite"><div className="avatar">{initialsOf(typingName)}</div><div className="bubble typing"><span className="cap">{run.state === 'queued' ? t('Queued') : nowText({ wait: (run as any).waitingOn })}</span></div></div> : null}
        </div>
      </Stage>
      {voice && voiceMode.on ? <VoiceMode chatKey={run.id} runId={run.id} agentWriting={live} onSend={async text => { await send(text, [], true); }} onExit={() => voiceMode.toggle(true)} /> : null}
      <PinFloat chat={pinChat} />
      <Viewer />
    </AgentId.Provider></PinChat.Provider>
  );
}

// /setup: the first week of somebody who was welcomed, else the old checklist.
const setupCommand = (snap: Snapshot): Command => snap.welcome
  ? { name: 'setup', hint: t('Show your first week'), run: () => showWeek() }
  : { name: 'setup', hint: t('Show the setup checklist'), run: () => showSetup() };

// No main chat yet: say what Rex Agent does and let the first message start it.
function Welcome({ snap }: { snap: Snapshot }) {
  const client = useQueryClient();
  const options = useChatOptions('main', null);
  const say = useUi(state => state.say);
  const start = async (text: string, files: string[]) => {
    if (options.localNeedsSetup) { say(t('Open Settings, Local AI, and press Set up: it installs Ollama and a starter model.'), true); return false; }
    const prompt = `${text || t('See the attached files.')}${attachmentText(files)}`;
    // The first thing a new person asks for is their first job.
    if (snap.welcome?.began && !snap.welcome.started && !snap.welcome.list.job) await beginFirstJob({ ...options.payload(), say: prompt });
    else await api('/main', { method: 'POST', data: { prompt, ...options.payload() } });
    options.sent();
    await client.invalidateQueries({ queryKey: ['state'] });
    return true;
  };
  // The first chat has the same slash menu as any chat, minus what needs a chat to exist.
  const commands: Command[] = [
    setupCommand(snap),
    { name: 'voice', hint: t('Voice engine and language'), run: () => openVoiceSettings() },
    { name: 'sync', hint: t('Get the newest tasks from your task app'), run: async () => { say(t('Syncing issues…')); await api('/sync', { method: 'POST', data: {} }); say(t('Issues synced.')); await client.invalidateQueries({ queryKey: ['state'] }); } },
  ];
  return (
    <>
      <Stage feature="chat" title={t('Rex')} meta={t('Rex Agent')} start composer={<span className="md-in"><Composer chatKey="main" placeholder={t('Message, / for commands, hold Space to talk')} working={false} commands={commands} onSend={start} onStop={() => {}} options={options} /></span>}>
        <div className="welcome"><RexCore size="xl" agents={(snap.specialists || []).filter(agent => agent.kind !== 'main').length} /><h2>{t('Hi, I am Rex')}</h2><p>{t('Tell me what you work on and I set everything up for you. Pick a start, or just type.')}</p>
          {snap.welcome ? <FirstJobs go={text => void start(text, [])} picked={options.payload} /> : <div className="starters">{STARTERS.map(item => <Starter key={item.label} item={item} go={text => void start(text, [])} />)}</div>}</div>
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
