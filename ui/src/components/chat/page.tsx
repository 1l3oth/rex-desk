import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from '@tanstack/react-router';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { FINISHED, FIRST_PAGE, WORKING, answeredItems, attachmentText, mainRun, personalAgent, provider, spokenText, transcript, type ChatEvent, type Step } from '../../lib/chat';
import { messagesQuery, onPartial, useSnapshot, type LivePart } from '../../lib/query';
import { markdown } from '../../lib/rich';
import type { Run, Snapshot } from '../../lib/types';
import { useUi } from '../../lib/ui-store';
import { Avatar, ErrorView } from '../views';
import { Composer, type Command } from './composer';
import { DecisionCard } from './decision';
import { Island } from './island';
import { AgentId, Bubble, PinChat, RowView, toRows } from './items';
import { useChatOptions, type OptionRun } from './options';
import { PinFloat, pinChatKey } from './pins';
import { SetupChecklist, showSetup } from './setup';
import { SidePanel, savedTab, type SideTab } from './side';
import { Viewer } from './viewer';
import { ReadAloudButton, VoiceMode, VoiceModeButton, openVoiceSettings, useReadAloud, useSpeakLive, useVoiceMode } from './voice';
import { MoreMenu } from '../menu';
import { useRail } from '../../lib/rail';

const SIDE_KEY = 'rex-chat-side';
import '../../styles/chat.css';

type Outgoing = { text: string; at: string; sent: boolean };
type Confirm = { text: string; ok: string; run: () => Promise<void> } | null;

const words = (text: string) => spokenText(String(text || '').split(/\n*Attached files \(read them from these paths\):/)[0]).text.replace(/\s+/g, ' ').trim().slice(0, 200);
const outboxes = new Map<string, Outgoing[]>();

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
  const [side, setSide] = useState(() => { try { return localStorage.getItem(SIDE_KEY) !== 'off' && !matchMedia('(max-width: 1099px)').matches; } catch { return true; } });
  const [sideTab, setSideTab] = useState<SideTab>(savedTab);
  // Like the classic: Ctrl+B hides the list on the left, Ctrl+. the side panel on the right.
  const [rail, toggleRail] = useRail();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() === 'b') { event.preventDefault(); toggleRail(); }
      else if (event.key === '.') { event.preventDefault(); setSide(on => { try { localStorage.setItem(SIDE_KEY, on ? 'off' : 'on'); } catch { /* storage blocked */ } return !on; }); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [toggleRail]);
  const toggleSide = (on: boolean) => { setSide(on); try { localStorage.setItem(SIDE_KEY, on ? 'on' : 'off'); } catch { /* storage blocked */ } };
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
  const loadOlder = async (step: number) => { const before = events.length; setLimit(current => Math.max(current, step)); const result = await client.fetchQuery(messagesQuery(run.id, step)); return Array.isArray(result) && result.length > before; };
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
    { name: 'voice', hint: t('Voice engine and language'), run: () => openVoiceSettings() },
    { name: 'sync', hint: t('Get the newest tasks from your task app'), run: async () => { say(t('Syncing issues…')); await api('/sync', { method: 'POST', data: {} }); say(t('Issues synced.')); await refresh(); } },
  ];

  // The feed: only the messages on screen are drawn (TanStack Virtual), and it follows the newest while you are at the end.
  const scroller = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null), stick = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const list = useRef<HTMLDivElement>(null), [margin, setMargin] = useState(0);
  // The list starts below "Load earlier", so the visible range counts from there.
  useLayoutEffect(() => { const top = list.current?.offsetTop || 0; if (top !== margin) setMargin(top); });
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => 88, overscan: 8, scrollMargin: margin, getItemKey: index => rows[index].key });
  useLayoutEffect(() => {
    const box = scroller.current, inner = content.current; if (!box || !inner) return;
    const follow = () => { if (stick.current) box.scrollTop = box.scrollHeight; };
    follow();
    const watch = new ResizeObserver(follow); watch.observe(inner);
    return () => watch.disconnect();
  }, []);
  const onScroll = () => { const box = scroller.current!; const end = box.scrollHeight - box.scrollTop - box.clientHeight < 80; stick.current = end; if (end !== atEnd) setAtEnd(end); };
  const toEnd = () => { stick.current = true; setAtEnd(true); const box = scroller.current; if (box) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' }); };

  const where = agent?.device || t('the other computer');
  const placeholder = working ? t`Message ${name}…` : t`Message ${name}. It picks up where it left off…`;
  const loading = !messages.data && messages.isPending;
  // The agent's name and buttons sit in the window's title bar, one row like a desktop chat app.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setSlot(document.getElementById('top-slot')); }, []);
  const head = (
      <header className="chat-head">
        <Link to="/chats" className="btn quiet icon phone-only chat-back" aria-label={t('All chats')} title={t('All chats')}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg></Link>
        <button type="button" className="pane-toggle desk-only" aria-pressed={rail} onClick={toggleRail} aria-label={t('Show or hide the list')} title={t('Show or hide the list (Ctrl+B)')}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><rect className="fill" x="3" y="4" width="6.5" height="16" rx="3" fill="currentColor" stroke="none" opacity=".55" /><path d="M9.5 4v16" /></svg></button>
        <div className="chat-title">
          <h2>{agent?.name || run.title || name}</h2>
          {agent ? null : <span className="meta muted">{provider(run.provider)}</span>}
        </div>
        <div className="chat-actions">
          <ReadAloudButton on={reads.on} onClick={reads.toggle} />
          <VoiceModeButton on={voiceMode.on} onClick={() => voiceMode.toggle()} />
          <MoreMenu label={t('More')} items={[
            ...(!run.external && !run.inApp ? [{ label: t('Hand off to a new chat'), hint: t('The agent starts fresh and reads a summary of this chat.'), run: handoff }] : []),
            { label: t('Voice engine and language'), run: () => openVoiceSettings() },
          ]} />
          {agent ? <button type="button" className="icon-btn head-add" onClick={() => void go({ to: '/$section', params: { section: 'rooms' } })} title={t('Add agents: start a meeting with this agent and others')} aria-label={t('Add agents')}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M19 8v6M22 11h-6" /></svg></button> : null}
          {live || run.state === 'waiting' ? <button type="button" className="btn small danger head-stop" onClick={() => void stop()}>{t('Stop')}</button>
            : !FINISHED.includes(run.state) && !agent ? <button type="button" className="btn small danger head-stop" onClick={() => void stop()} title={t('This run is not working. Close it so the task can get a new run.')}>{t('Close run')}</button> : null}
        </div>
        <button type="button" className="pane-toggle" aria-pressed={side} onClick={() => toggleSide(!side)} aria-label={t('Show or hide the side panel')} title={t('Show or hide the side panel (Ctrl+.)')}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><rect className="fill" x="14.5" y="4" width="6.5" height="16" rx="3" fill="currentColor" stroke="none" opacity=".55" /><path d="M14.5 4v16" /></svg></button>
      </header>
  );

  return (
    <div className={`chat${side ? ' with-side' : ''}${slot ? ' head-up' : ''}`}>
      {slot ? createPortal(head, slot) : head}

      <div className="chat-top">
        {run.main ? <SetupChecklist onAsk={text => void send(text, [])} onSettings={() => void go({ to: '/$section', params: { section: 'settings' } })} onAction={action => void go(action === 'new-room' ? { to: '/$section', params: { section: 'rooms' } } : { to: '/$section', params: { section: 'settings' } })} /> : null}
      </div>

      <PinChat.Provider value={pinChat}><AgentId.Provider value={agent?.id}>
      <div className="feed" ref={scroller} onScroll={onScroll} aria-busy={loading}>
        <div className="feed-inner" ref={content}>
          {events.length >= limit ? <div className="earlier"><button type="button" className="btn small quiet" onClick={() => setLimit(limit + 200)} disabled={messages.isFetching}>{messages.isFetching ? t('Loading…') : t('Load earlier messages')}</button></div> : null}
          {loading ? <FeedSkeleton /> : messages.isError && !events.length ? <ErrorView error={messages.error} reset={() => void messages.refetch()} />
            : !rows.length && !waiting.length ? <div className="chat-empty"><h3>{agent?.name || name}</h3><p className="muted">{t('Nothing recorded yet.')}</p></div> : null}
          {rows.length ? (
            <div className="feed-list" ref={list} style={{ height: virtual.getTotalSize() }}>
              {virtual.getVirtualItems().map(slot => (
                <div key={slot.key} data-index={slot.index} ref={virtual.measureElement} className="feed-row" style={{ transform: `translateY(${slot.start - margin}px)` }}>
                  <RowView row={rows[slot.index]} agentName={name} agentAvatar={agent?.avatar} live={live} onUnsend={sequence => void unsend(sequence)} onShowEarlier={() => setShowEarlier(true)} />
                </div>
              ))}
            </div>
          ) : null}
          {hasEarlier && !rows.some(row => row.kind === 'item' && row.item.role === 'cleared') ? <div className="earlier"><button type="button" className="btn small quiet" onClick={() => setShowEarlier(true)}>{t('Show earlier messages')}</button></div> : null}
          {waiting.map(item => {
            const old = Date.now() - Date.parse(item.at) > 20000, local = !run.remote, off = agent?.status?.state === 'offline';
            const state = local ? (old ? t('Not picked up yet. Kept here; send again if needed.') : t('Starting the agent…'))
              : !item.sent ? t('Sending…') : off ? t`Waiting for ${where} to turn on` : t`Sending to ${where}…`;
            return <div key={item.at} className="msg mine sending"><div className="bubble"><div className="md" dangerouslySetInnerHTML={{ __html: markdown(words(item.text)) }} /><div className="send-state">{local && old ? null : <span className="spin" aria-hidden="true" />}{state}</div></div></div>;
          })}
          {pending.map(item => <DecisionCard key={item.id} item={item} runTitle={agent?.name || name} onDone={() => void refresh()} />)}
          {liveText ? <Bubble name={name} avatar={agent?.avatar} html={markdown(liveText)}><span className="caret" aria-hidden="true" /></Bubble>
            : live && !loading && !messages.isError ? <div className="msg" aria-live="polite" aria-label={t`${name} is typing`}><Avatar agent={{ id: agent?.id, name, avatar: agent?.avatar }} /><div className="bubble typing"><span className="dots"><i /><i /><i /></span>{run.state === 'starting' ? <span className="muted">{t('Preparing…')}</span> : null}</div></div> : null}
        </div>
      </div>
      </AgentId.Provider></PinChat.Provider>
      {atEnd ? null : <button type="button" className="to-end btn" onClick={toEnd} aria-label={t('Go to the newest messages')}>{t('Newest')}</button>}

      <Composer chatKey={run.id} placeholder={placeholder} working={live} commands={commands} onSend={(text, files) => send(text, files)} onStop={() => void stop()} options={options} run={run as OptionRun} />
      {side ? <SidePanel tab={sideTab} setTab={setSideTab} close={() => toggleSide(false)} agent={agent} run={run} name={name} events={events} shells={shells} pinChat={pinChat} loadOlder={loadOlder} /> : null}
      {voiceMode.on ? <VoiceMode chatKey={run.id} runId={run.id} agentWriting={live} onSend={async text => { await send(text, [], true); }} onExit={() => voiceMode.toggle(true)} /> : null}
      <PinFloat chat={pinChat} />
      <Island voice={{ on: reads.on, talking: false, onPress: reads.toggle }} />
      <Viewer />
      {confirm ? <ConfirmDialog confirm={confirm} close={() => setConfirm(null)} /> : null}
    </div>
  );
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
  const main = snap.specialists?.find(item => item.kind === 'main');
  const name = main?.name || t('Rex Agent');
  const options = useChatOptions('main', null);
  const say = useUi(state => state.say);
  const start = async (text: string, files: string[]) => {
    if (options.localNeedsSetup) { say(t('Open Settings, Local AI, and press Set up: it installs Ollama and a starter model.'), true); return false; }
    await api('/main', { method: 'POST', data: { prompt: `${text || t('See the attached files.')}${attachmentText(files)}`, ...options.payload() } });
    options.sent();
    await client.invalidateQueries({ queryKey: ['state'] });
    return true;
  };
  return (
    <div className="chat">
      <div className="feed"><div className="feed-inner"><div className="chat-empty"><h3>{t`Say hello to ${name}`}</h3><p className="muted">{t('It plans your day, answers questions and hands work to your other agents.')}</p></div></div></div>
      <Composer chatKey="main" placeholder={t`Message ${name}…`} working={false} commands={[]} onSend={start} onStop={() => {}} options={options} />
      <Viewer />
    </div>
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

function FeedSkeleton() {
  return (
    <div className="feed-skel" aria-label={t('Loading the conversation…')}>
      {[62, 38, 74, 46].map((width, index) => <div key={index} className={`skel skel-bubble${index % 2 ? ' mine' : ''}`} style={{ width: `${width}%` }} />)}
    </div>
  );
}

export function ChatSkeleton() {
  return <div className="chat"><div className="chat-head"><div className="skel skel-line" style={{ width: 180 }} /></div><div className="feed"><div className="feed-inner"><FeedSkeleton /></div></div></div>;
}
