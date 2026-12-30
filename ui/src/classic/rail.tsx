/* eslint-disable @typescript-eslint/no-explicit-any */
import { useHeld } from '../lib/held';
import { inboxEntries } from '../lib/inbox';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { t, statusText, waitText } from '../lib/i18n';
import { clonesAtWork, mainAtWork, workingCount } from '../lib/clones';
import { stopAllClones, useStopping } from '../lib/stop-clones';
import { useSnapshot } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { Av, RexCore, WithDot } from './av';
import { CloneLines } from './clone-lines';
import { Profile } from './profile';
import { useClassicOpen } from './open';
import { newRoomDialog } from '../components/rooms/classic';
import { FOLDER, MORE, RAIL, SETTINGS_GEAR, SVG } from './icons';
import { countsOf, desksOf, type Mood } from '../lib/desks';
import { tellMoods } from '../lib/moods';
import { tellDesks } from '../lib/seated';
import { doingText } from '../lib/tool-line';
import { Floor, FreeDesk, type Seat, type Team } from './desks';
import { Meetings } from './meetings';
import { Add, Below, ClonesLine, Dock, Edge, Places, Tabs, type Tab } from './rail-bar';
import { RailItem, type Act } from './rows';
import { openNote, toggleNotices } from '../components/notices';
import { openMoreSheet } from '../components/more-sheet';
import { PhoneListCard } from '../components/webpush';
import { ComputerChip } from '../components/computer-chip';
import { NewsLine } from '../features/news/line';
import { NewsDot } from '../features/news/list';
import { OfferCard } from '../features/offer/side-card';
import { useWeekShows, WeekCard } from '../features/welcome/week';
import { AiMini } from '../components/ai-mini';
import { levelsNow } from '../lib/ai-levels';
import { detach, useDetached } from '../lib/detach';

// The left sidebar. On a computer: Rex Agent, four places, the teams at their desks or the meetings, and the row of tools (desks.tsx,
// meetings.tsx, rail-bar.tsx; styles in public/sidebar.css). On a phone: the chat list like a messenger.
const WORKING = ['starting', 'running', 'queued', 'verifying'];
const FINISHED = ['ready_for_review', 'needs_evidence', 'published', 'failed', 'interrupted', 'stopped', 'finished'];
export const guardStopped = (run: any) => Boolean(run?.stuckStopped) && FINISHED.includes(run?.state);
// The dot beside an agent's status words, from the same status the words come from: Asleep and Offline are gray, never green.
export const AGENT_TONE: Record<string, string> = { busy: 'working', replying: 'working', waiting: 'warn', idle: 'idle', offline: 'off' };
export const agentTone = (agent: any, stopped = false) => stopped ? 'warn' : agent?.status?.watching && agent.status.state === 'idle' ? 'good' : AGENT_TONE[agent?.status?.state] || '';
export const stateTone = (run: any) => guardStopped(run) ? 'warn' : WORKING.includes(run.state) || run.state === 'waiting' ? 'working' : ['ready_for_review', 'needs_evidence', 'published'].includes(run.state) ? 'warn' : ['failed', 'interrupted'].includes(run.state) ? 'bad' : 'good';
// What an agent is doing right now (from the server's liveStatus): a step and its tool, or what it waits on.
export const nowText = (now: any) => now?.wait ? waitText(now.wait) : doingText(now);
export const stateLabel = (run: any) => guardStopped(run) ? t('Stopped') : ({ starting: t('Preparing'), queued: t('Queued'), running: t('Working'), waiting: t('Needs you'), verifying: t('Checking'), ready_for_review: t('Ready for review'), needs_evidence: t('Needs proof'), published: t('PR created'), failed: t('Failed'), interrupted: t('Cut off'), stopped: t('Stopped'), finished: t('Finished'), completed: t('Finished') } as Record<string, string>)[run.state] || String(run.state || '').replaceAll('_', ' ');

const COLLAPSED = 'rex-desk-collapsed';
const readCollapsed = () => { try { return new Set<string>(JSON.parse(localStorage.getItem(COLLAPSED) || '[]')); } catch { return new Set<string>(); } };

const MAIN_MOOD: Record<string, Mood> = { replying: 'working', waiting: 'waiting' };
export function Rail() {
  const { data } = useSnapshot();
  const snap = (data || {}) as any;
  // Filled by the page "Your AIs"; the left bar asks for nothing itself.
  const { data: aiAccounts } = useQuery<any>({ queryKey: ['agents-accounts'], enabled: false });
  const go = useNavigate();
  const client = useQueryClient();
  const say = useUi(state => state.say);
  const path = useRouterState({ select: state => state.location.pathname });
  const pageId = useRouterState({ select: state => String((state.location.search as { id?: string }).id || '') });
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [states, setStates] = useState<{ open: boolean; on: string }>({ open: false, on: '' });
  // On a computer: the filter over the desks, and the tab, which follows the chat that is open.
  const [sift, setSift] = useState<{ open: boolean; mood: '' | Mood }>({ open: false, mood: '' });
  const [tab, setTab] = useState<Tab>(path.startsWith('/room/') ? 'rooms' : 'agents'), [seen, setSeen] = useState(path);
  if (seen !== path) { setSeen(path); if (path.startsWith('/room/')) setTab('rooms'); else if (path.startsWith('/chat/') || path === '/specialist') setTab('agents'); }
  const toggle = (key: string) => setCollapsed(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); try { localStorage.setItem(COLLAPSED, JSON.stringify([...next])); } catch { /* private window */ } return next; });
  const folded = (key: string) => collapsed.has(key) && !states.on;
  const unread = (key: string) => snap.notices?.byKey?.[key] || 0;
  const detached = useDetached();
  const current = /^\/chat\/(.+)$/.exec(path)?.[1] || (path === '/chat' ? 'main' : '');

  const runs: any[] = snap.runs || [];
  const specialists: any[] = snap.specialists || [];
  const main = runs.find(run => run.role === 'coordinator' && run.main && !run.roomAgent && run.computer === snap.computer) || runs.find(run => run.main);
  const agents = useMemo(() => specialists.filter(agent => !agent.shadowOf), [specialists]);
  const stopped = (agent: any) => Boolean(agent?.runId) && guardStopped(runs.find(run => run.id === agent.runId));
  const stateOf = (agent: any) => stopped(agent) ? 'stopped' : ['busy', 'replying'].includes(agent?.status?.state) ? 'working' : agent?.status?.state === 'waiting' ? 'waiting' : '';
  // An agent whose clones work says so, unless it works itself; the Working filter shows it too, so rows, filter and the number at the top agree.
  const cloneWords = (agent: any) => { const count = ['busy', 'replying'].includes(agent.status?.state) ? 0 : clonesAtWork(snap, agent.id); return !count ? '' : count === 1 ? t('1 clone working') : t`${count} clones working`; };
  const clonesHere = (agent: any) => specialists.filter(clone => clone.shadowOf === agent.id);
  // With a state filter on, an agent shows for itself or for a clone in that state, and only those clones show under it.
  const clonesShown = (agent: any) => clonesHere(agent).filter(clone => !states.on || stateOf(clone) === states.on);
  const shownAs = (agent: any) => states.on && clonesShown(agent).length ? states.on : stateOf(agent);
  // At rest itself while a clone works: full colour, no moon, no gray dot.
  const awake = (agent: any) => !stopped(agent) && (agent.status?.state || 'idle') === 'idle' && clonesAtWork(snap, agent.id) > 0;
  // At rest, but other people's agents can reach it: the same word and green dot as on the Outside AIs page.
  const onNet = (id: string, status: any, off = false) => !off && (status?.state || 'idle') === 'idle' && ((snap as any).netOnline || []).includes(id);
  const isOnline = (agent: any) => onNet(agent.id, agent.status, stopped(agent));
  const dotOf = (agent: any) => isOnline(agent) ? 'good' : awake(agent) ? '' : agentTone(agent, stopped(agent));
  const held = useHeld(state => state.hidden);
  const line = useMemo(() => inboxEntries(snap), [snap]), inLine = line.filter(entry => !held.includes(entry.id)).length;
  const busy = agents.filter(agent => agent.status?.state === 'busy').length;
  const tasks = (snap.tasks || []).filter((task: any) => task.active && !task.demo);
  const openTasks = snap.taskCounts ? (snap.taskCounts.open || 0) + (snap.taskCounts.waiting || 0) : tasks.filter((task: any) => task.status !== 'done').length;
  const counts = snap.taskCounts;
  const taskSummary = counts && counts.open + counts.waiting + counts.done ? t`${counts.open} open · ${counts.waiting} waiting · ${counts.done} done` : '';
  const mainLive = (() => {
    const listed = specialists.find(agent => agent.kind === 'main')?.status; if (listed) return listed;
    const own = (snap as any).mainAgent?.status; if (own?.watching && own.state === 'idle') return own;
    if (main && WORKING.includes(main.state)) return { state: 'replying' };
    if (main?.state === 'waiting') return { state: 'waiting' };
    return { state: 'idle' };
  })();

  const mainOnline = onNet('main', mainLive, guardStopped(main));
  const mainDot = mainOnline ? 'good' : !main ? '' : stateTone(main) === 'good' ? agentTone({ status: mainLive }) : stateTone(main);

  // Where a click goes.
  const classicOpen = useClassicOpen();
  const open = (type: string, id = '') => {
    if (type === 'room') return void go({ to: '/room/$roomId', params: { roomId: id } });
    if (type === 'rooms') return void newRoomDialog(snap, roomId => void go({ to: '/room/$roomId', params: { roomId } }));
    if (type === 'specialist') { const agent = specialists.find(item => item.id === id); return agent?.runId ? classicOpen('run', agent.runId) : classicOpen('specialist', id); }
    if (type === 'agents') return classicOpen('agent-new');
    return classicOpen(type, id);
  };
  const savePins = async (kind: 'agents' | 'rooms', id: string) => {
    const saved = snap.sidebar?.[kind] || {}, pins: string[] = saved.pins || [];
    const next = pins.includes(id) ? pins.filter(item => item !== id) : [...pins, id];
    try { await api('/sidebar', { method: 'POST', data: { kind, order: saved.order || [], pins: next } }); await client.invalidateQueries({ queryKey: ['state'] }); }
    catch (error) { say((error as Error).message, true); }
  };
  // The same object all the time, so a desk where nothing changed is not drawn again; it always acts on the newest state.
  const latest = useRef({ open, savePins });
  useLayoutEffect(() => { latest.current = { open, savePins }; });
  const [act] = useState<Act>(() => ({ open: (type, id) => latest.current.open(type, id), front: key => void detach(key), pin: (kind, id) => void latest.current.savePins(kind, id) }));

  const cloneLines = (clones: any[]) => <CloneLines clones={clones} tasks={snap.tasks || []} current={current} stateOf={stateOf} open={id => { document.querySelector('.chat-shell')?.classList.remove('show-rail'); open('specialist', id); }} />;
  // What an agent does, in the words of its row, its label and its face. Which computer it sits at is said only when there is more than one.
  const computers = Boolean(snap.devices?.peers?.length) || agents.some(agent => agent.remote);
  const doingOf = (agent: any) => {
    const where = computers ? agent.device || '' : '', state = agent.status?.state, doing = nowText(agent.status?.now), label = statusText(agent.status?.label);
    const words = stopped(agent) ? [t('Stopped'), cloneWords(agent), where] : ['busy', 'replying'].includes(state) ? [doing || label, agent.remote ? where : ''] : state === 'waiting' ? [label, cloneWords(agent), where] : state === 'offline' ? [t('Offline'), where]
      : [doing || (agent.status?.watching ? label : ''), cloneWords(agent) || (isOnline(agent) ? t('Online') : doing || agent.status?.watching ? '' : t('Asleep')), where];
    return words.filter(Boolean).join(' · ');
  };
  const moodOf = (agent: any): Mood => { const state = stateOf(agent); return state === 'stopped' || state === 'working' || state === 'waiting' ? state : agent.status?.state === 'offline' ? 'away' : (agent.status?.state || 'idle') !== 'idle' || agent.status?.watching || isOnline(agent) || awake(agent) ? 'here' : 'asleep'; };
  const mainMood = MAIN_MOOD[mainLive.state] || 'here';
  // The right side shows the same faces: it hears the moods from here, before the page is drawn.
  useLayoutEffect(() => { tellMoods({ ...Object.fromEntries(specialists.map(agent => [agent.id, moodOf(agent)])), main: mainMood }); });
  const isOpen = (agent: any) => Boolean(agent.runId && agent.runId === current) || (path === '/specialist' && pageId === agent.id);
  const seatOf = (agent: any): Seat => {
    const mood = moodOf(agent), clones = clonesHere(agent).map(clone => ({ id: clone.id, agent: clone, mood: moodOf(clone), task: (snap.tasks || []).find((task: any) => task.id === clone.shadowTask) || clone.shadowTask || null, active: isOpen(clone) }));
    const apart = agent.runId && detached.has(`run:${agent.runId}`) ? `run:${agent.runId}` : '';
    return { id: agent.id, name: agent.name, agent, mood, text: doingOf(agent), dot: dotOf(agent), unread: agent.runId ? unread(`run:${agent.runId}`) : 0, active: isOpen(agent), apart, hidden: false, warm: String(agent.status?.warmUntil || ''), ttl: Number(agent.status?.warmTtl) || 300, clones };
  };
  const seating = useMemo(() => desksOf(agents, snap.sidebar), [agents, snap.sidebar]);
  const everyone = seating.map(desk => ({ ...desk, list: desk.list.map(seatOf) })) as Team[], seats = everyone.flatMap(desk => desk.list), all = countsOf(seats);
  // With the filter on, an agent shows for itself or for a clone in that state, and only those clones show under it.
  const sifted = (seat: Seat): Seat => { const clones = seat.clones.filter(clone => clone.mood === sift.mood); return { ...seat, clones, hidden: seat.mood !== sift.mood && !clones.length }; };
  const teams = sift.mood ? everyone.map(desk => ({ ...desk, list: desk.list.map(sifted) })) : everyone;

  useLayoutEffect(() => { tellDesks(everyone); });
  const clonesCount = specialists.filter(item => item.shadowOf).length;
  const clonesWork = specialists.some(item => item.shadowOf && stateOf(item) === 'working');
  const stopping = useStopping(state => state.left > 0);
  const chip = (state: string, label: string) => { const count = state === 'working' ? workingCount(snap) : agents.flatMap(agent => [agent, ...clonesHere(agent)]).filter(agent => stateOf(agent) === state).length; return <button type="button" className={`state-chip${states.on === state ? ' on' : ''}`} aria-pressed={states.on === state} disabled={!count && states.on !== state} onClick={() => setStates({ ...states, on: states.on === state ? '' : state })}>{label}<span>{count}</span></button>; };
  const groupsCount = (snap.sidebar?.groups || []).length, canGroup = agents.length > 1 || groupsCount > 0;
  const moodChip = (mood: Mood, label: string, count: number) => <button type="button" className={`state-chip${sift.mood === mood ? ' on' : ''}`} aria-pressed={sift.mood === mood} disabled={!count && sift.mood !== mood} onClick={() => setSift({ open: true, mood: sift.mood === mood ? '' : mood })}>{label}<span>{count}</span></button>;
  const asleep = seats.flatMap(seat => [seat, ...seat.clones]).filter(one => one.mood === 'asleep').length;
  const pickTab = (next: Tab) => { setTab(next); document.querySelector('.rail-scroll')?.scrollTo({ top: 0 }); if (next === 'rooms') setSift({ open: false, mood: '' }); };

  const rooms: any[] = snap.rooms || [];

  // The phone list (public/chat.js phoneHead, phoneChats, phoneTabs): the same chats as rows, newest first, with tabs at the bottom.
  const [phoneFind, setPhoneFind] = useState(''), week = useWeekShows();
  const ago = (value: string) => { const minutes = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 60000)); return minutes < 1 ? t('now') : minutes < 60 ? t`${minutes}m` : minutes < 1440 ? t`${Math.round(minutes / 60)}h` : t`${Math.round(minutes / 1440)}d`; };
  let phoneVisible = 0; // rows the phone search and state filter let through, for its No chat matches line
  const phoneRow = (type: string, id: string, avatar: React.ReactNode, name: string, sub: string, at: string, badge: number, state = '') => {
    const words = phoneFind.trim().toLowerCase(), shown = (!words || name.toLowerCase().includes(words)) && (!states.on || state === states.on);
    if (shown) phoneVisible++;
    return <button key={`${type}:${id}`} type="button" className={`m-row${badge ? ' unread' : ''}`} hidden={!shown} data-open={type} data-id={id || ''} data-name={name.toLowerCase()} onClick={() => { document.querySelector('.chat-shell')?.classList.remove('show-rail'); open(type, id); }} data-state={state}>{avatar}<span className="m-text"><span className="m-top"><b>{name}</b>{at ? <time>{ago(at)}</time> : null}</span><span className="m-sub"><span>{sub}</span>{badge ? <span className="m-badge">{badge}</span> : null}</span></span></button>;
  };
  const phoneChats = (() => {
    const last = new Map<string, any>();
    for (const message of snap.messages || []) if (message.from?.type !== 'system') last.set(message.roomId, message);
    const rows: { at: string; node: React.ReactNode }[] = [];
    for (const room of rooms) {
      const said = last.get(room.id), who = said ? (said.from.type === 'human' ? t('You') : said.from.name || (said.from.id === 'main' ? t('Rex Agent') : specialists.find(agent => agent.id === said.from.id)?.name) || t('Agent')) : '';
      const working = room.members.some((member: any) => member.writing);
      rows.push({ at: said?.at || room.createdAt || '', node: phoneRow('room', room.id, <WithDot dot={working ? 'working' : ''}><Av name={room.name} image={room.image} roomId={room.id} members={(room.members || []).map((member: any) => member.id || member)} at={room.imageAt || ''} size="sm" agents={specialists} /></WithDot>, room.name,
        working ? t('Someone is typing…') : said ? `${who}: ${String(said.text || '').replace(/\s+/g, ' ').slice(0, 90)}` : room.members.length === 1 ? t('1 agent') : t`${room.members.length} agents`, said?.at || '', unread(`room:${room.id}`)) });
    }
    // Groups first, like the classic phone list: each group is a folder of its agents, newest first; the other agents follow.
    const byId = new Map(agents.map(agent => [agent.id, agent])), placed = new Set<string>();
    const groups = (snap.sidebar?.groups || []).filter((group: any) => group?.id && group?.name).map((group: any) => ({ ...group, list: (group.agents || []).filter((id: string) => byId.has(id) && !placed.has(id) && placed.add(id)).map((id: string) => byId.get(id)) }));
    const agentRow = (agent: any) => {
      const run = runs.find(item => item.id === agent.runId);
      const node = phoneRow('specialist', agent.id, <WithDot dot={dotOf(agent)}><Av name={agent.name} agent={agent} size="sm" /></WithDot>, agent.name,
            [stopped(agent) ? t('Stopped') : agent.status?.state === 'idle' && cloneWords(agent) ? '' : isOnline(agent) && !agent.status?.watching ? t('Online') : statusText(agent.status?.label) || t('Idle'), cloneWords(agent), agent.projectSlug].filter(Boolean).join(' · '), run?.updatedAt || '', agent.runId ? unread(`run:${agent.runId}`) : 0, shownAs(agent));
      const clones = clonesShown(agent);
      return { at: run?.updatedAt || agent.updatedAt || agent.createdAt || '', node: clones.length && !node.props.hidden ? <div key={`tree:${agent.id}`} className="cl-tree">{node}{cloneLines(clones)}</div> : node };
    };
    for (const agent of agents) if (!placed.has(agent.id)) rows.push(agentRow(agent));
    const newest = (list: any[]) => list.map(agentRow).sort((left, right) => String(right.at).localeCompare(String(left.at))).map(row => row.node);
    const grouped = groups.map((group: any) => { const key = `group-${group.id}`, shut = folded(key); return <div key={key} className="m-group">
      <div className="group-head"><button type="button" className={`sub-sec group-sec${shut ? ' shut' : ''}`} onClick={() => toggle(key)} aria-expanded={!shut}><span className="chev" aria-hidden="true">▾</span><span className="group-icon">{FOLDER}</span><span className="group-name">{group.name}</span><span className="cnt">{group.list.length}</span></button><button type="button" className="group-more" data-action="group-menu" data-group={group.id} title={t('Group options')} aria-label={t`Options for the group ${group.name}`}>{MORE}</button></div>
      {shut ? null : group.list.length ? newest(group.list) : <p className="rail-empty group-empty">{t("No agents in this group yet. Use Move to group in an agent's menu, or Edit group.")}</p>}</div>; });
    rows.sort((left, right) => String(right.at).localeCompare(String(left.at)));
    return <div className="m-chats">
      {phoneRow('main', '', <WithDot dot={mainDot}><RexCore size="sm" agents={specialists.filter(agent => agent.kind !== 'main').length} /></WithDot>, t('Rex Agent'), mainLive.state === 'idle' && (mainLive as any).watching ? statusText((mainLive as any).label) : mainOnline ? t('Online') : main ? stateLabel(main) : t('Your helper for everything'), main?.updatedAt || '', unread('main:'), mainAtWork(snap) ? 'working' : '')}
      {clonesWork ? <div className="cl-stopall"><span>{clonesCount === 1 ? t('1 clone') : t`${clonesCount} clones`}</span><button type="button" className="btn small quiet" onClick={() => void stopAllClones(clonesCount)}>{t('Stop all clones')}</button></div> : null}
      {canGroup ? <div className="group-new-row"><button type="button" className="group-new" data-action="group-new"><span>{FOLDER}</span><span>{t('New group')}</span></button>{groupsCount ? null : <p className="group-what">{t('A group is a folder in your agent list. Put any agents in it; it is not a chat.')}</p>}</div> : null}
      {grouped}{grouped.length && rows.length ? <p className="sub-sec m-rest-head">{t('Other chats')}</p> : null}
      {rows.map(item => item.node)}
      {(phoneFind.trim() || states.on) && !phoneVisible ? <p className="m-none">{t('No chat matches.')} <button type="button" className="rail-clear" onClick={() => { setPhoneFind(''); setStates({ open: false, on: '' }); }}>{t('Clear')}</button></p> : null}
    </div>;
  })();
  const PH = {
    bell: <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></svg>,
    more: <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>,
    search: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>,
  };
  const phoneHead = <div className="m-head"><div className="m-bar"><button type="button" className="m-me" onClick={() => open('person')} aria-label={t('About you')}><span className="av icon">{SVG.person}</span></button><h2>{t('Chats')}</h2><ComputerChip />
    <button type="button" className="m-round" data-action="nt-panel" onClick={toggleNotices} aria-label={t('Notifications')}><span>{PH.bell}</span>{snap.notices?.unread ? <span className="tb-badge">{snap.notices.unread > 99 ? '99+' : snap.notices.unread}</span> : <NewsDot />}</button>
    <button type="button" className="m-round" data-action="m-more" onClick={openMoreSheet} aria-label={t('More')}><span>{PH.more}</span></button></div>
    <NewsLine read={openNote} />
    <label className="m-search"><span>{PH.search}</span><input id="m-search" type="search" placeholder={t('Search')} autoComplete="off" value={phoneFind} onChange={event => setPhoneFind(event.target.value)} /></label>
    {agents.length > 3 || states.on ? <div className="rail-states" role="group" aria-label={t('Show agents')}>{chip('working', t('Working'))}{chip('waiting', t('Needs you'))}{chip('stopped', t('Stopped'))}</div> : null}</div>;
  const ic = (d: ReactNode) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
  const phoneTab = (run: () => void, label: string, icon: ReactNode, on = false, badge = 0) => <button type="button" className={on ? 'on' : ''} onClick={run}><span>{icon}</span>{badge ? <span className="tb-badge">{badge}</span> : null}<span>{label}</span></button>;
  const phoneTabs = <nav data-feature="phone-tabs" className="m-tabs" aria-label={t('Sections')}>
    {phoneTab(() => document.querySelector('.rail-scroll')?.scrollTo({ top: 0, behavior: 'smooth' }), t('Chats'), ic(<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />), true)}
    {phoneTab(() => open('inbox'), t('Needs you'), ic(<><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z" /></>), false, inLine)}
    {phoneTab(() => open('tasks'), t('Tasks'), ic(<><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" /></>))}
    {phoneTab(() => void go({ to: '/$section', params: { section: 'settings' } }), t('Settings'), ic(SETTINGS_GEAR))}
  </nav>;

  return (
    <>
      <div className="rail-head"><span className="brand"><img className="brand-logo" src="/favicon.svg" alt="" width="26" height="26" /><strong>{t('Rex Desk')}</strong></span><span className="spacer" />
        <button type="button" className="rail-bell tile" data-action="nt-panel" onClick={toggleNotices} title={t('Notifications: what your agents did')} aria-label={t('Notifications')}><span>{SVG.bell}</span>{snap.notices?.unread ? <b>{snap.notices.unread > 99 ? '99+' : snap.notices.unread}</b> : <NewsDot />}</button>
      </div>{phoneHead}
      <div className="rail-desk rail-top">
        <RailItem avatar={<WithDot dot={mainDot}><RexCore size="sm" agents={specialists.filter(agent => agent.kind !== 'main').length} /></WithDot>} name={t('Rex Agent')} spot="rex" badge={unread('main:')} active={current === 'main'} apart={detached.has('main:') ? 'main:' : ''} act={act} open={() => open('main')}
          sub={guardStopped(main) ? t('Stopped') : nowText((mainLive as any).now) || (mainLive.state === 'idle' ? ((mainLive as any).watching ? statusText((mainLive as any).label) : mainOnline ? t('Online') : t('Asleep')) : main ? stateLabel(main) : t('Not started'))}
          mood={guardStopped(main) ? 'stopped' : ['busy', 'replying'].includes(mainLive.state) ? 'working' : mainLive.state === 'waiting' ? 'waiting' : (mainLive as any).watching || mainOnline ? 'here' : mainLive.state === 'idle' ? 'asleep' : ''} warm={String((mainLive as any).warmUntil || '')} ttl={Number((mainLive as any).warmTtl) || 300} />
        <Places path={path} act={act} places={[
          { type: 'inbox', icon: RAIL.needs, name: t('Needs you'), count: inLine, warn: true, hint: t('Replies and approvals') },
          { type: 'tasks', icon: RAIL.tasks, name: t('Tasks'), count: busy || openTasks, hint: taskSummary || (busy ? t`${busy} being worked on` : '') },
          { type: 'person', icon: RAIL.know, name: t('Knowledge') },
        ]} />
        <div className="rail-bar">
          <Tabs tab={tab} pick={pickTab} news={{ agents: all.waiting ? 'ask' : seats.some(seat => seat.unread) ? 'new' : '', rooms: rooms.some(room => unread(`room:${room.id}`)) ? 'new' : '' }} />
          {tab === 'agents' && (agents.length > 1 || sift.mood) ? <button type="button" className={`rail-round rail-glass${sift.mood ? ' on' : ''}`} onClick={() => setSift({ open: !sift.open, mood: '' })} title={t('Show agents')} aria-label={t('Show agents')} aria-expanded={sift.open}>{RAIL.filter}</button> : null}
          <Add tab={tab} canGroup={canGroup} explain={!groupsCount} act={act} />
        </div>
        {tab === 'agents' && sift.open ? <div className="rail-states" role="group" aria-label={t('Show agents')}>{moodChip('working', t('Working'), workingCount(snap))}{moodChip('waiting', t('Needs you'), all.waiting)}{moodChip('asleep', t('Asleep'), asleep)}{all.stopped || sift.mood === 'stopped' ? moodChip('stopped', t('Stopped'), all.stopped) : null}</div> : null}
      </div>
      <div className="rail-scroll"><Edge /><PhoneListCard />{phoneChats}
        <div className="rail-desk" id="rail-pane" role="tabpanel" aria-labelledby={`rail-tab-${tab}`} data-on={tab} key={tab}>
          {data && (stopping || clonesWork && tab === 'agents') ? <ClonesLine /> : null}
          {!data ? null : tab === 'rooms' ? <Meetings rooms={rooms} saved={snap.sidebar?.rooms} messages={snap.messages || []} agents={specialists} current={/^\/room\/(.+)$/.exec(path)?.[1] || ''} unread={unread} detached={detached} ago={ago} act={act} /> : <>
            {agents.length || teams.length ? <Floor desks={teams} sifting={Boolean(sift.mood)} above={stopping || clonesWork ? 28 : 0} act={act} /> : <FreeDesk act={act} />}
            {sift.mood && teams.every(desk => desk.list.every(seat => seat.hidden)) ? <p className="rail-empty rail-none">{t('No agents match.')} <button type="button" className="rail-clear" onClick={() => setSift({ open: false, mood: '' })}>{t('Clear')}</button></p> : null}
          </>}
        </div>
      </div><Below tab={tab} /><WeekCard />{phoneTabs}{week ? null : <OfferCard />}
      <div className="rail-desk rail-end"><Dock path={path} act={act} tools={[
        { type: 'ais', name: t('Your AIs'), word: t('AIs'), hint: t('Your AIs: what is left and what was used'), icon: <AiMini levels={levelsNow(snap, aiAccounts)} /> },
        { type: 'playbooks', name: t('Playbooks'), word: t('Playbook'), hint: t('Playbooks: the steps each kind of task goes through'), icon: RAIL.steps },
        { type: 'monitor', name: t('Memory'), word: t('Memory'), hint: t('Memory and what uses it'), icon: RAIL.memory },
        { type: 'devices', name: t('Devices'), word: t('Devices'), hint: snap.devices?.self?.named === false ? t('Name this computer') : t('Devices: your other computers and phone'), icon: RAIL.devices, mark: snap.devices?.self?.named === false },
        { type: 'market', name: t('Market'), word: t('Market'), hint: t('Market: skills, commands and MCP servers'), icon: RAIL.market },
        { type: 'exp', name: t('Labs'), word: t('Labs'), hint: t('Experimental'), icon: RAIL.exp },
      ]} /></div>
      <Profile />
    </>
  );
}
