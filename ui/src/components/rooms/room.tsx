import { openProfile } from '../../features/agents/store';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { api } from '../../lib/api';
import { hhmm, tokenText, type ChatEvent } from '../../lib/chat';
import { t } from '../../lib/i18n';
import { useFollowEnd } from '../../lib/follow-end';
import { messagesQuery, useSnapshot } from '../../lib/query';
import { joinRoom, joinRoomOlder } from '../../lib/chat-log';
import { useHold, useNear } from '../../lib/older';
import type { Snapshot } from '../../lib/types';
import { useUi } from '../../lib/ui-store';
import { Av, initials } from '../../classic/av';
import { Stage } from '../../classic/stage';
import { ChatHead, ICONS, type MenuGroup } from '../chat/head';
import { badgeOf } from '../../lib/chat-head';
import { AGENT_TONE, nowText } from '../../classic/rail';
import { usePanes } from '../../classic/panes';
import { Picker } from '../picker';
import { ErrorView, Waiting } from '../views';
import { quietError } from '../../lib/api';
import { Composer, type Tag } from '../chat/composer';
import { FloatPop } from '../chat/float-pop';
import { DecisionCard } from '../chat/decision';
import { SpeakButton } from '../chat/voice';
import { CopyButton } from '../chat/copy';
import { Viewer, openFile } from '../chat/viewer';
import { PinFloat } from '../chat/pins';
import { Files } from '../chat/items';
import { MemberLine } from '../chat/work';
import { attachedFiles } from '../../lib/chat';
import { awayDialog, awayUntil, ctx, nameHash, refresh, roomMarkdown, runIdsOf, type AnyMessage, type AnyRoom } from './classic';
import { RoomSkeleton } from '../skeletons';
import { RoomAgents, RoomSide } from './side';

// A group chat (public/chat-rooms.js roomStage) in the same markup and classes, so the classic styles draw it as before.
/* eslint-disable @typescript-eslint/no-explicit-any */
// How many messages of each room come with the desk (src/rooms.js snapshot), and with each older part.
const ROOM_PAGE = 150, NO_EVENTS: ChatEvent[] = [];
type Reply = { id: string; name: string; text: string } | null;
const REPLY_ICON = <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 4L2 8l4 4M2 8h8a4 4 0 0 1 4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const MIC = <svg className="vmic" viewBox="0 0 16 16" width="12" height="12" role="img"><rect x="5.5" y="1.5" width="5" height="8" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
const snippet = (text: string, size = 90) => { const plain = String(text || '').replace(/\s+/g, ' ').trim(); return plain.length > size ? `${plain.slice(0, size)}…` : plain; };
const taskNumber = (task: any) => String(task.taskNumber || task.externalId || '');
const say = (text: string, bad = false) => useUi.getState().say(text, bad);

export function RoomPage({ roomId }: { roomId: string }) {
  const { data: snap, isError, error, refetch } = useSnapshot();
  if (!snap) return isError && !quietError(error) ? <ErrorView error={error} reset={() => void refetch()} /> : <>{isError ? <Waiting error={error} retry={() => void refetch({ cancelRefetch: false })} /> : null}<RoomSkeleton /></>;
  const room = (snap.rooms || []).find(item => item.id === roomId);
  if (!room && (isError || snap.kept)) return <RoomSkeleton />;
  if (!room) return <Stage title={t('Meeting room')}><div className="empty"><h2>{t('That meeting room is gone.')}</h2></div></Stage>;
  return <Room key={room.id} snap={snap} room={room} />;
}


function Room({ snap, room }: { snap: Snapshot; room: AnyRoom }) {
  const go = useNavigate();
  const sideOn = usePanes(state => state.side), togglePane = usePanes(state => state.toggle);
  const [reply, setReply] = useState<Reply>(null);
  const [agentsPop, setAgentsPop] = useState(false), agentsChip = useRef<HTMLButtonElement>(null);
  const [, setTick] = useState(0);
  const chat = `room:${room.id}`;

  const runIds = useMemo(() => runIdsOf(snap, room), [snap, room]);
  const logs = useQueries({ queries: runIds.map(id => ({ ...messagesQuery(id, 400), refetchInterval: 15000 })) });
  const events = useMemo(() => new Map(runIds.map((id, index) => [id, (logs[index]?.data || []) as ChatEvent[]])), [runIds, logs]);
  Object.assign(ctx.ui, { snap, events }); ctx.render = () => setTick(value => value + 1);

  const newest: AnyMessage[] = useMemo(() => [...new Map(((snap.messages || []) as AnyMessage[]).filter(message => message.roomId === room.id).map(message => [message.id, message])).values()].sort((left, right) => left.seq - right.seq), [snap.messages, room.id]);
  // The desk sends the newest messages of a room; the ones before them are read from this computer while scrolling up.
  const kept = useRef<AnyMessage[]>([]), [read, setRead] = useState({ count: 0, first: 0 });
  const messages: AnyMessage[] = useMemo(() => kept.current = joinRoom(kept.current, newest), [newest, read]);
  const byId = useMemo(() => new Map(messages.map(message => [message.id, message])), [messages]);
  const handles: string[] = room.members.map((member: any) => member.handle).filter(Boolean);
  const tasks = useMemo(() => Object.fromEntries(((snap.tasks || []) as any[]).map(task => [taskNumber(task), task.titleEn || task.title])), [snap.tasks]);
  const names = new Map<string, string>(room.members.map((member: any) => [member.id, member.name]));
  const agentOf = (id: string) => (snap.specialists || []).find(item => item.id === id) || null;

  const pick = (message: AnyMessage) => setReply({ id: message.id, name: message.from.label, text: snippet(message.text, 80) });
  const jump = (id: string, block: ScrollLogicalPosition = 'center') => { const row = document.querySelector(`[data-msg="${CSS.escape(id)}"]`); if (!row) return; row.scrollIntoView({ block, behavior: 'smooth' }); row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 1200); };
  const openMember = (member: any) => { if (member.runId) void go({ to: '/chat/$runId', params: { runId: member.runId } }); else { const agent = agentOf(member.id) as any; if (agent?.runId) void go({ to: '/chat/$runId', params: { runId: agent.runId } }); else if (member.id === 'main') void go({ to: '/chat' }); } };

  async function send(text: string, files: string[]) {
    const body = `${text}${files.length ? `\n\nAttached files (read them from these paths):\n${files.map(file => `- ${file}`).join('\n')}` : ''}`;
    if (/^\/assign\b/i.test(text)) { await assign(text); return true; }
    await api(`/rooms/${room.id}/messages`, { method: 'POST', data: { text: body, ...(reply ? { replyTo: reply.id } : {}) } });
    setReply(null); void refresh();
    return true;
  }
  async function assign(command: string) {
    const handle = /@([\p{L}\p{N}_-]+)/u.exec(command)?.[1]?.toLowerCase(), number = /#(\d{2,})/.exec(command)?.[1];
    const member = room.members.find((item: any) => String(item.handle).toLowerCase() === handle || String(item.name).toLowerCase() === handle), task = ((snap.tasks || []) as any[]).find(item => String(item.taskNumber) === number || String(item.externalId) === number);
    if (!member) throw new Error(t('Name an agent in this room: /assign @agent #task'));
    if (!task) throw new Error(t('Name a task by its number: /assign @agent #49760'));
    const given = await api<{ queued?: boolean; message?: string }>(`/specialists/${member.id}/assign`, { method: 'POST', data: { taskId: task.id, roomId: room.id } }); if (given?.queued && given.message) say(given.message);
    say(t`${member.name} is on it.`);
  }
  const onKey = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape' && reply) { event.preventDefault(); setReply(null); return; }
    if (!event.ctrlKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const list = messages.filter(item => item.from.type !== 'system'); if (!list.length) return;
    event.preventDefault();
    const at = reply ? list.findIndex(item => item.id === reply.id) : list.length, from = at < 0 ? list.length : at;
    const next = event.key === 'ArrowUp' ? Math.max(from - 1, 0) : from + 1;
    if (next >= list.length) { setReply(null); return; }
    pick(list[next]); jump(list[next].id, 'nearest');
  };

  const agentsHere = room.members.filter((member: any) => member.id !== 'you').length;
  const mentions: Tag[] = [...(agentsHere > 1 ? [{ name: 'all', hint: t`Everyone in this room (${agentsHere} agents)` }] : []), ...room.members.map((member: any) => ({ name: member.handle, hint: `${member.name} · ${member.project} · ${member.label}` }))].filter(item => item.name);
  const taskTags: Tag[] = ((snap.tasks || []) as any[]).filter(task => task.active && !task.demo).map(task => ({ name: taskNumber(task), hint: task.titleEn || task.title }));

  // The feed follows the newest message while you are at the end.
  const scroller = useRef<HTMLDivElement>(null);
  const { onScroll } = useFollowEnd(scroller, messages.length > 0, undefined, true);
  const olderMark = useRef<HTMLDivElement>(null), hold = useHold(scroller, messages), older = newest.length >= ROOM_PAGE && messages[0].seq !== read.first && !snap.kept;
  const near = useNear(olderMark, older, messages[0], async () => {
    const before = messages[0].seq, rows = await api<AnyMessage[]>(`/rooms/${room.id}/messages?before=${before}&limit=${ROOM_PAGE}`, { timeout: 15_000 });
    if (!Array.isArray(rows)) throw new Error('no list');
    hold(); kept.current = joinRoomOlder(kept.current, rows, before);
    // first: the room's very first line, once it is here.
    setRead(({ count }) => ({ count: count + 1, first: rows.length < ROOM_PAGE ? rows[0]?.seq ?? before : 0 }));
  });

  let previous: AnyMessage = null;
  const quote = (message: AnyMessage) => {
    const parent = message.replyTo && byId.get(message.replyTo); if (!parent) return null;
    const who = parent.from.type === 'human' ? t('You') : parent.from.type === 'telegram' ? `${parent.from.label} (${t('Telegram')})` : parent.from.label;
    return <button type="button" className="rquote" onClick={() => jump(parent.id)} title={t('Show the message this answers')}><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 4L2 8l4 4M2 8h8a4 4 0 0 1 4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg><b>{who}</b> {snippet(parent.text)}</button>;
  };
  const render = (message: AnyMessage) => {
    if (message.from.type === 'system') { previous = null; return <div key={message.id} className="note">{message.text}</div>; }
    const to = message.from.type === 'human' && message.to?.some((id: string) => id !== 'you') ? message.to.filter((id: string) => id !== 'you').map((id: string) => names.get(id)).filter(Boolean) : [];
    const shown = message.from.type === 'human' ? String(message.text).replace(/\s*\(Sent by voice: [^)]*\)\s*$/, '') : message.text;
    const body = <><Files text={shown} part="top" /><span style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: roomMarkdown(attachedFiles(shown).text, { mentions: ['you', ...handles], tasks }) }} /><Files text={shown} part="cards" />
      {to.length ? <div className="to">to {to.join(', ')}</div> : null}{message.tokens ? <div className="tok" title={t('Tokens this reply used')}>{tokenText(message.tokens)}</div> : null}</>;
    const same = previous && previous.from.type === message.from.type && previous.from.id === message.from.id && previous.from.label === message.from.label && Date.parse(message.at) - Date.parse(previous.at) < 5 * 60000; previous = message;
    if (message.from.type === 'human') return (
      <div key={message.id} data-msg={message.id} className="msg mine">
        <div className="avatar">{initials(t('You'))}</div>
        <div className="bubble"><div className="who"><strong>{t('You')}</strong><span>{hhmm(message.at)}{shown !== message.text ? <> <span>{MIC}</span></> : null}</span></div><div className="md">{quote(message)}{body}</div></div>
      </div>
    );
    const agent = message.from.type === 'agent', telegram = message.from.type === 'telegram';
    const face = same ? null : message.from.label === 'Rex Agent' || !agent ? <Av name={message.from.label} size="sm" /> : <Av name={message.from.label} agent={agentOf(message.from.id)} size="sm" />;
    return (
      <div key={message.id} className={`msg rmsg ${same ? 'cont' : ''}`} data-msg={message.id}>
        <div className="ravcol" title={agent && agentOf(message.from.id) ? t`Open ${message.from.label}'s profile` : undefined} onClick={agent && agentOf(message.from.id) ? () => openProfile(message.from.id) : undefined}>{face}</div>
        <div className="bubble">
          <div className="who rwho"><strong className={`nc${nameHash(message.from.label)}`}>{message.from.label}</strong>{telegram ? <span className="rtg-tag">{t('Telegram')}</span> : null}<span>{hhmm(message.at)}</span>
            {agent ? <><SpeakButton text={message.text} /><CopyButton className="rreply" /></> : null}
            <button type="button" className="rreply" onClick={() => { pick(message); document.getElementById('draft')?.focus(); }} title={t`Reply to ${message.from.label}`} aria-label={t`Reply to ${message.from.label}`}>{REPLY_ICON}{t('Reply')}</button>
          </div>
          {quote(message)}<div className="md">{body}</div>
        </div>
      </div>
    );
  };

  const replying = room.members.filter((member: any) => member.writing).map((member: any) => member.name);
  const working = room.members.filter((member: any) => ['replying', 'busy'].includes(member.state) && member.runId);
  const owner = new Map<string, string>(); for (const member of room.members) for (const id of runIdsOf(snap, room, member)) owner.set(id, member.name);
  const asks = (snap.interactions || []).filter(item => item.state === 'pending' && owner.has(String(item.runId)));
  const hostName = room.host === 'you' ? t('you') : room.host ? (room.members.find((member: any) => member.id === room.host)?.name || '') : '';
  const telegram = room.telegramSync ? (room.telegramSyncState?.active === false ? t('Telegram paused') : t`Telegram: ${room.telegramSync.groupTitle || room.telegramSync.groupId}`) : '';
  const meta = [hostName ? t`Called by ${hostName}` : '', room.topic || '', t`${room.members.length} agents`, telegram].filter(Boolean).join(' · ');
  const away = room.away?.on ? [room.away.goal ? t`The agents keep working on ${room.away.goal}` : t('The agents keep working'), room.away.every === 'auto' ? t`next check-in in about ${room.away.nextMinutes || 30} min (auto)` : t`check-in every ${room.away.every} min`, room.away.until ? t`until ${awayUntil(room.away.until)}` : t('until you are back')].join(' · ') : '';
  const free = [{ id: 'main', name: t('Rex Agent'), projectSlug: 'all projects', status: { label: t('Knows every project') } }, ...(snap.specialists || []) as any[]].filter(agent => !room.members.some((member: any) => member.id === agent.id));
  const addMember = async (agentId: string) => { try { await api(`/rooms/${room.id}/members`, { method: 'POST', data: { agentId } }); await refresh(); } catch (error) { say((error as Error).message, true); } };
  const removeMember = async (id: string) => { try { await api(`/rooms/${room.id}/members/${id}`, { method: 'DELETE' }); await refresh(); } catch (error) { say((error as Error).message, true); } };
  const end = async () => { try { await api(`/rooms/${room.id}/end`, { method: 'POST', data: {} }); say(t('Meeting ended. The room stays.')); await refresh(); } catch (error) { say((error as Error).message, true); } };
  const stopAway = async () => { try { await api(`/rooms/${room.id}/away`, { method: 'PUT', data: { on: false } }); await refresh(); } catch (error) { say((error as Error).message, true); } };
  const stopRun = async (runId: string) => { try { await api(`/runs/${runId}/stop`, { method: 'POST', data: {} }); say(t('Stopped.')); await refresh(); } catch (error) { say((error as Error).message, true); } };

  useEffect(() => {
    if (!agentsPop) return;
    const away = (event: PointerEvent) => { if (!(event.target as Element).closest?.('.agents-pop-host, .float-pop, .pop')) setAgentsPop(false); };
    document.addEventListener('pointerdown', away); return () => document.removeEventListener('pointerdown', away);
  }, [agentsPop]);

  const lead = working.map((member: any) => (snap.runs || []).find((run: { id: string }) => run.id === member.runId) as { activity?: { verb?: string; tool?: string } } | undefined).find((item?: { activity?: { verb?: string } }) => item?.activity?.verb)?.activity || (working.length ? { verb: 'Thinking' } : null);
  const addSomeone = () => { const pick = document.querySelector<HTMLElement>('#members .members .pick2-btn'); if (pick) pick.click(); else if (!sideOn) togglePane('side'); };
  const menu: MenuGroup[] = [{ title: t('Chat'), items: [
    ...(free.length ? [{ id: 'add', label: t('Add someone'), icon: ICONS.add, run: addSomeone }] : []),
    ...(room.endedAt ? [] : [{ id: 'room-end', label: t('End meeting'), icon: ICONS.end, run: () => void end() }]),
    { id: 'away', label: t('Away mode'), icon: ICONS.away, on: Boolean(room.away?.on), run: () => { if (room.away?.on) void stopAway(); else awayDialog(room); } },
  ] }];
  const head = <ChatHead title={room.name} avatar={<Av name={room.name} size="sm" members={room.members.map((member: any) => member.id)} agents={snap.specialists || []} image={room.image} roomId={room.id} at={room.imageAt} />}
    badge={lead ? badgeOf(lead) : ''} badgeText={lead ? nowText(lead) : ''} sub={replying.length ? (replying.length === 1 ? t`${replying[0]} is replying…` : t`${replying.length} agents are replying…`) : meta}
    working={working.length > 0} onStop={() => { for (const member of working) void stopRun(member.runId); }} stopTitle={t('Stop every agent working in this meeting')} menu={menu} />;
  const members = sideOn ? null : (
    <div className="members">
      {room.members.map((member: any) => <span key={member.id} className={`chip member ${member.state}`}><button type="button" className="member-open" onClick={() => openMember(member)} title={t`Open ${member.name}`}><span className={`dot ${AGENT_TONE[member.state] || ''}`} /><strong>{member.name}</strong><span className="mlabel">{member.label}</span></button><button type="button" className="btn small x" onClick={() => void removeMember(member.id)} title={t('Remove from the room')}>×</button></span>)}
      {free.length ? <Picker id="room-add-pick" label={t('Add an agent to this meeting')} value="" placeholder={`+ ${t('Add agents')}`} searchable={free.length > 6} items={free.map(agent => ({ value: agent.id, label: agent.name, hint: `${agent.projectSlug} · ${agent.status?.label || t('Idle')}` }))} onChange={value => void addMember(value)} /> : null}
    </div>
  );
  const banner = <>
    {room.endedAt ? <div className="away-banner ended"><span className="dot" /><span><b>{t('Meeting ended')}</b>{room.summary ? ` · ${room.summary}` : ''} · {t('Write here to open it again.')}</span></div> : null}
    {away ? <div className="away-banner"><span className="dot working" /><span><b>{t('Away mode')}</b> · {t`${away}. Write here to end it.`}</span></div> : null}
  </>;
  const top = reply ? <div className="replybar"><span>{t('Replying to')} <b>{reply.name}</b> <span className="muted">{reply.text}</span></span><button type="button" className="ag-x" onClick={() => { setReply(null); document.getElementById('draft')?.focus(); }} aria-label={t('Cancel the reply')} title={t('Cancel the reply')}><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></button></div> : null;
  const foot = <span className="agents-pop-host"><button ref={agentsChip} type="button" className="set-chip agents-btn" data-action="agents" onClick={() => setAgentsPop(!agentsPop)} aria-haspopup="dialog" aria-expanded={agentsPop} title={t("Each agent's AI and model")}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.2" /><path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5" /><path d="M16 4.8a3.2 3.2 0 0 1 0 6.4M18 14.3c1.7.7 2.7 2.3 3 4.7" /></svg><span className="chip-model">{t`${room.members.length} agents`}</span></button>{agentsPop ? <FloatPop anchor={agentsChip} className="set-pop room-agents-pop" id="agents-pop" role="dialog" label={t('Agents')}><RoomAgents snap={snap} room={room} /></FloatPop> : null}</span>;

  return (
    <>
      <Stage feature="room" title={room.name} float head={head} members={members} banner={banner} feedClass="room" feedRef={scroller} onScroll={onScroll} sideClass="info"
        side={sideOn ? <RoomSide key={snap.kept ? 'kept' : 'desk'} snap={snap} room={room} events={events} close={() => togglePane('side')} onOpen={(kind, id) => { if (kind === 'task') location.hash = `#/task?id=${encodeURIComponent(id)}`; else if (kind === 'worktrees') location.hash = '#/worktrees'; else openMember({ id, runId: kind === 'run' ? id : '' }); }} onRemove={id => void removeMember(id)} onAdd={id => void addMember(id)} /> : null}
        composer={<Composer chatKey={chat} placeholder={t('Message, @ to ask one agent, hold Space to talk')} commands={[]} onSend={send} mentions={mentions} tasks={taskTags} top={top} foot={foot} onKey={onKey} />}>
        <div className="feed-flow" onClick={event => { const file = (event.target as Element).closest<HTMLElement>('[data-file-open]'); if (file) { event.preventDefault(); void openFile(file.dataset.fileOpen!); } }}>
          {older ? <div ref={olderMark} className="load-earlier"><span className="muted small">{near.busy ? t('Loading…') : ' '}</span></div> : null}
          {messages.length ? messages.map(render)
            : <div className="empty"><h2>{room.name}</h2><p>{t('Mention an agent with @ to talk to it, and a task with #. Agents answer only when they are mentioned, and each one reads this room before it answers.')}</p></div>}
          {asks.map(item => <div key={item.id} className="msg rmsg"><div className="ravcol"><Av name={owner.get(String(item.runId))!} size="sm" /></div><DecisionCard item={item} runTitle={owner.get(String(item.runId))!} onDone={() => void refresh()} /></div>)}
          {room.members.filter((member: any) => member.writing).map((member: any) => {
            const id = runIdsOf(snap, room, member).at(-1) || '', run = (snap.runs || []).find(item => item.id === id) as { activity?: { verb?: string; tool?: string } } | undefined;
            return <MemberLine key={member.id} runId={id} name={member.name} events={events.get(id) || NO_EVENTS} act={run?.activity} onTerm={() => { if (id) void go({ to: '/chat/$runId', params: { runId: id } }); }} />;
          })}
          {working.length ? <div className="rstop">{working.map((member: any) => <button key={member.runId} type="button" className="btn small danger" onClick={() => void stopRun(member.runId)} title={t`Stop ${member.name} now`}>{t`Stop ${member.name}`}</button>)}<span className="muted small">{t('Or just write: they read new messages between steps.')}</span></div> : null}
        </div>
      </Stage>
      <PinFloat chat={chat} />
      <Viewer />
    </>
  );
}

