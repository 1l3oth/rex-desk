/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { t, statusText, waitText } from '../lib/i18n';
import { useSnapshot } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { Av, RexCore, WithDot } from './av';
import { Profile } from './profile';
import { useClassicOpen } from './open';
import { newRoomDialog } from '../components/rooms/classic';
import { EXP_ICON, FOLDER, MORE, PIN, SEARCH_ICON, SETTINGS_GEAR, SVG } from './icons';
import { groupDialog, groupMenu, menu, type Item } from '../components/groups';
import { toggleNotices } from '../components/notices';
import { openMoreSheet } from '../components/more-sheet';
import { PhoneListCard } from '../components/webpush';
import { detach, useDetached } from '../lib/detach';
import { RailToggle, shortcut as keysOf } from './rail-toggle';

// The classic sidebar (public/chat.js renderRail), item for item, as React. Same markup and class names,
// so the classic styles draw it exactly as before.
const WORKING = ['starting', 'running', 'queued', 'verifying'];
const FINISHED = ['ready_for_review', 'needs_evidence', 'published', 'failed', 'interrupted', 'stopped', 'finished'];
export const guardStopped = (run: any) => Boolean(run?.stuckStopped) && FINISHED.includes(run?.state);
// The dot beside an agent's status words, from the same status the words come from: Asleep and Offline are gray, never green.
export const AGENT_TONE: Record<string, string> = { busy: 'working', replying: 'working', waiting: 'warn', idle: 'idle', offline: 'off' };
export const agentTone = (agent: any, stopped = false) => stopped ? 'warn' : AGENT_TONE[agent?.status?.state] || '';
export const stateTone = (run: any) => guardStopped(run) ? 'warn' : WORKING.includes(run.state) || run.state === 'waiting' ? 'working' : ['ready_for_review', 'needs_evidence', 'published'].includes(run.state) ? 'warn' : ['failed', 'interrupted'].includes(run.state) ? 'bad' : 'good';
// What an agent is doing right now (from the server's liveStatus): a step and its tool, or what it waits on.
export const nowText = (now: any) => !now ? '' : now.wait ? waitText(now.wait) : [t(now.verb), now.tool].filter(Boolean).join(' · ');
export const stateLabel = (run: any) => guardStopped(run) ? t('Stopped') : ({ starting: t('Preparing'), queued: t('Queued'), running: t('Working'), waiting: t('Needs you'), verifying: t('Checking'), ready_for_review: t('Ready for review'), needs_evidence: t('Needs proof'), published: t('PR created'), failed: t('Failed'), interrupted: t('Cut off'), stopped: t('Stopped'), finished: t('Finished') } as Record<string, string>)[run.state] || String(run.state || '').replaceAll('_', ' ');
const teamName = (slug: string) => String(slug || '').split(/[-_\s]+/).filter(Boolean).map(word => word.length <= 3 && word === word.toUpperCase() ? word : word[0].toUpperCase() + word.slice(1)).join(' ');
const here = (agent: any) => agent.status?.state !== 'offline' && !agent.remote;

const COLLAPSED = 'rex-desk-collapsed';
const STOP_SQ = <svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2.5" /></svg>;
const DETACHED = <svg className="dt-mark" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="7" width="14" height="14" rx="2.5" /><path d="M10 3h9a2 2 0 0 1 2 2v9" /></svg>;
const readCollapsed = () => { try { return new Set<string>(JSON.parse(localStorage.getItem(COLLAPSED) || '[]')); } catch { return new Set<string>(); } };

function arrange<T extends { id: string; name: string }>(items: T[], saved: { pins?: string[]; order?: string[] } = {}) {
  const pins = (saved.pins || []).filter(id => items.some(item => item.id === id));
  const rank = new Map((saved.order || []).map((id, index) => [id, index]));
  const byOrder = (left: T, right: T) => (rank.get(left.id) ?? 1e6) - (rank.get(right.id) ?? 1e6) || String(left.name).localeCompare(String(right.name));
  return { pinned: pins.map(id => items.find(item => item.id === id)!), rest: items.filter(item => !pins.includes(item.id)).sort(byOrder), pins };
}

export function Rail() {
  const { data } = useSnapshot();
  const snap = (data || {}) as any;
  const go = useNavigate();
  const client = useQueryClient();
  const say = useUi(state => state.say);
  const path = useRouterState({ select: state => state.location.pathname });
  const pageId = useRouterState({ select: state => String((state.location.search as { id?: string }).id || '') });
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [search, setSearch] = useState<{ open: boolean; text: string }>({ open: false, text: '' });
  const [states, setStates] = useState<{ open: boolean; on: string }>({ open: false, on: '' });
  const filtering = Boolean(search.text || states.on);
  const toggle = (key: string) => setCollapsed(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); try { localStorage.setItem(COLLAPSED, JSON.stringify([...next])); } catch { /* private window */ } return next; });
  const folded = (key: string) => !(key.startsWith('team-') || key.startsWith('group-') || key === 'agents-away') || !filtering ? collapsed.has(key) : false;
  const unread = (key: string) => snap.notices?.byKey?.[key] || 0;
  const detached = useDetached();
  const current = /^\/chat\/(.+)$/.exec(path)?.[1] || (path === '/chat' ? 'main' : '');

  const runs: any[] = snap.runs || [];
  const specialists: any[] = snap.specialists || [];
  const main = runs.find(run => run.role === 'coordinator' && run.main && !run.roomAgent && run.computer === snap.computer) || runs.find(run => run.main);
  const agents = useMemo(() => specialists.filter(agent => !agent.shadowOf), [specialists]);
  const stopped = (agent: any) => Boolean(agent?.runId) && guardStopped(runs.find(run => run.id === agent.runId));
  const stateOf = (agent: any) => stopped(agent) ? 'stopped' : ['busy', 'replying'].includes(agent?.status?.state) ? 'working' : agent?.status?.state === 'waiting' ? 'waiting' : '';
  // An agent the search and the state filter let through; a team or group with none of them hides its heading too.
  const shows = (agent: any) => { const words = search.text.toLowerCase().split(/\s+/).filter(Boolean), text = `${agent.name} ${agent.projectSlug || ''}`.toLowerCase(); return words.every(word => text.includes(word)) && (!states.on || stateOf(agent) === states.on); };
  const asks = (snap.interactions || []).filter((item: any) => item.state === 'pending' && !item.heldBy).length + (snap.mcpExpired || []).length;
  const tgUnread = (snap.telegramInbox || []).filter((row: any) => !row.read).length;
  const busy = agents.filter(agent => agent.status?.state === 'busy').length;
  const tasks = (snap.tasks || []).filter((task: any) => task.active && !task.demo);
  const openTasks = snap.taskCounts ? (snap.taskCounts.open || 0) + (snap.taskCounts.waiting || 0) : tasks.filter((task: any) => task.status !== 'done').length;
  const counts = snap.taskCounts;
  const taskSummary = counts && counts.open + counts.waiting + counts.done ? t`${counts.open} open · ${counts.waiting} waiting · ${counts.done} done` : '';
  const mainLive = (() => {
    const listed = specialists.find(agent => agent.kind === 'main')?.status; if (listed) return listed;
    if (main && WORKING.includes(main.state)) return { state: 'replying' };
    if (main?.state === 'waiting') return { state: 'waiting' };
    return { state: 'idle' };
  })();

  const mainDot = !main ? '' : stateTone(main) === 'good' ? agentTone({ status: mainLive }) : stateTone(main);

  // Where a click goes.
  const classicOpen = useClassicOpen();
  const open = (type: string, id = '') => {
    if (type === 'room') return void go({ to: '/room/$roomId', params: { roomId: id } });
    if (type === 'rooms') return void newRoomDialog(snap, roomId => void go({ to: '/room/$roomId', params: { roomId } }));
    if (type === 'specialist') { const agent = specialists.find(item => item.id === id); return agent?.runId ? classicOpen('run', agent.runId) : classicOpen('specialist', id); }
    if (type === 'agents') return classicOpen('agent-new');
    return classicOpen(type, id);
  };
  const tip = (_type: string, text: string) => text;

  const item = (type: string, id: string, { avatar, name, sub = '', badge = 0, title = '', live = null as any, isStopped = false, active = false }: { avatar: React.ReactNode; name: string; sub?: string; badge?: number; title?: string; live?: any; isStopped?: boolean; active?: boolean }) => {
    const key = type === 'main' ? 'main:' : type === 'room' ? `room:${id}` : type === 'specialist' ? `run:${specialists.find(agent => agent.id === id)?.runId || ''}` : '';
    if (key && detached.has(key)) return <button type="button" className="item is-detached" onClick={() => detach(key)} title={t('In its own window. Click to bring it to the front.')}>{avatar}<span className="name">{name}<span className="sub">{t('In its own window')}</span></span>{badge ? <span className="badge ">{badge}</span> : null}{DETACHED}</button>;
    const mood = isStopped ? 'is-stopped' : live ? (['busy', 'replying'].includes(live.state) ? 'is-working' : live.state === 'waiting' ? 'is-waiting' : live.state === 'idle' || !live.state ? 'is-asleep' : '') : '';
    return <button type="button" className={`item ${active ? 'active' : ''} ${mood}`} onClick={() => open(type, id)} data-warm={mood === 'is-asleep' && live?.warmUntil ? live.warmUntil : undefined} data-ttl={mood === 'is-asleep' && live?.warmUntil ? Number(live.warmTtl) || 300 : undefined} title={tip(type, title) || undefined}>{avatar}<span className="name">{name}{sub ? <span className="sub">{sub}</span> : null}</span>{badge ? <span className="badge ">{badge}</span> : null}</button>;
  };
  const place = (type: string, icon: string, name: string, count = 0, warn = false, hint = '', sub = '') => {
    const active = path === `/${type}`;
    const label = [name, sub || hint].filter(Boolean).join(' · ');
    return <button key={type} type="button" className={`place${active ? ' active' : ''}`} onClick={() => open(type)} aria-current={active ? 'page' : undefined} data-tip={count ? `${name} · ${count > 99 ? '99+' : count}` : name} aria-label={count ? `${label}, ${count}` : label}><span className={`av sm icon ${warn && count ? 'warn' : ''}`}>{SVG[icon]}</span>{count ? <b className={warn ? 'warn' : ''}>{count > 99 ? '99+' : count}</b> : null}</button>;
  };
  // One quiet header for every list in the sidebar: name, count, a chevron on hover, and that list's own actions on hover.
  const block = (key: string, title: string, count: number, { acts = null as ReactNode, live = null as ReactNode, icon = null as ReactNode } = {}, body: ReactNode = null) => {
    const shut = folded(key);
    return <div key={key} className={`sec quiet${shut ? ' shut' : ''}`} data-sec={key}><div className="sec-head"><button type="button" className="sec-toggle" onClick={() => toggle(key)} aria-expanded={!shut}>{icon ? <span className="sec-icon">{icon}</span> : null}<span className="sec-name">{title}</span><span className="cnt">{count}</span><span className="chev" aria-hidden="true">▾</span></button>{live}{acts ? <span className="sec-acts">{acts}</span> : null}</div>{shut ? null : <div className="sec-body">{body}</div>}</div>;
  };
  const subhead = (key: string, title: string, count: number, foldable: boolean) => {
    const shut = foldable && folded(key);
    return <button type="button" className={`sub-sec${shut ? ' shut' : ''}`} {...(foldable ? { onClick: () => toggle(key), 'aria-expanded': !shut } : { tabIndex: -1 })}>{foldable ? <span className="chev" aria-hidden="true">▾</span> : null}{title}<span className="cnt">{count}</span></button>;
  };
  const plus = (type: string, label: string) => <button type="button" className="sec-add" onClick={() => open(type)} data-tip={label} aria-label={label}>+</button>;

  const savePins = async (kind: 'agents' | 'rooms', id: string) => {
    const saved = snap.sidebar?.[kind] || {}, pins: string[] = saved.pins || [];
    const next = pins.includes(id) ? pins.filter(item => item !== id) : [...pins, id];
    try { await api('/sidebar', { method: 'POST', data: { kind, order: saved.order || [], pins: next } }); await client.invalidateQueries({ queryKey: ['state'] }); }
    catch (error) { say((error as Error).message, true); }
  };
  const row = (kind: 'agents' | 'rooms', entry: any, inner: React.ReactNode, pinned: boolean, state = '') => {
    const words = search.text.toLowerCase().split(/\s+/).filter(Boolean), text = `${entry.name} ${entry.projectSlug || ''}`.toLowerCase();
    const hidden = kind === 'agents' && ((words.length > 0 && !words.every(word => text.includes(word))) || Boolean(states.on && state !== states.on));
    return (
      <div key={entry.id} className={`drag-row${pinned ? ' pinned' : ''}`} data-drag-kind={kind} data-drag-id={entry.id} hidden={hidden}>
        {inner}
        <button type="button" className={`pin-btn${pinned ? ' on' : ''}`} onClick={() => void savePins(kind, entry.id)} data-tip={pinned ? t('Unpin') : t('Pin to the top')} aria-label={pinned ? t`Unpin ${entry.name}` : t`Pin ${entry.name} to the top`} aria-pressed={pinned}>{PIN}</button>
      </div>
    );
  };

  const agentRow = (agent: any) => {
    const isStopped = stopped(agent), where = agent.device || '', state = agent.status?.state;
    const doing = nowText(agent.status?.now);
    const sub = isStopped ? [t('Stopped'), where].filter(Boolean).join(' · ') : ['busy', 'replying'].includes(state) ? [doing || statusText(agent.status.label), where].filter(Boolean).join(' · ') : state === 'waiting' ? [statusText(agent.status.label), where].filter(Boolean).join(' · ') : state === 'offline' ? t`Offline · ${where}` : [doing || t('Asleep'), where].filter(Boolean).join(' · ');
    const rowItem = item('specialist', agent.id, {
      avatar: <WithDot dot={agentTone(agent, isStopped)}><Av name={agent.name} agent={agent} size="sm" /></WithDot>, name: agent.name, sub,
      live: agent.device && state === 'offline' ? null : agent.status, title: [agent.device && t`Works on ${agent.device}`, agent.projectPath && `${t('Folder')}: ${agent.projectPath}`].filter(Boolean).join(' · '),
      badge: agent.runId ? unread(`run:${agent.runId}`) : 0, isStopped, active: Boolean(agent.runId && agent.runId === current) || (path === '/specialist' && pageId === agent.id),
    });
    const clones = specialists.filter(item => item.shadowOf === agent.id);
    if (!clones.length) return rowItem;
    const label = (clone: any) => { const task = (snap.tasks || []).find((item: any) => item.id === clone.shadowTask); return task ? t`${clone.name}, clone on #${task.taskNumber}` : t`${clone.name}, clone`; };
    const working = (clone: any) => ['busy', 'replying', 'waiting'].includes(clone?.status?.state);
    return <div className="cl-tree">{rowItem}<div className="cl-branch" role="group" aria-label={t('Clones')}>{clones.map(clone => <button key={clone.id} type="button" className={`mini${working(clone) ? ' on' : ''}${clone.runId && clone.runId === current ? ' sel' : ''}`} onClick={() => open('specialist', clone.id)} title={label(clone)} aria-label={label(clone)}><Av name={clone.name} agent={clone} size="xs" /></button>)}</div></div>;
  };

  const agentList = useMemo(() => {
    const saved = snap.sidebar?.agents || {}, { pinned, rest: unpinned } = arrange(agents, saved);
    const groups = (snap.sidebar?.groups || []).filter((group: any) => group?.id && group?.name);
    const known = new Map(unpinned.map(agent => [agent.id, agent])), placed = new Set<string>();
    const grouped = groups.map((group: any) => ({ ...group, list: (group.agents || []).filter((id: string) => known.has(id) && !placed.has(id) && placed.add(id)).map((id: string) => known.get(id)) }));
    const rest = unpinned.filter(agent => !placed.has(agent.id));
    const local = rest.filter(here), away = rest.filter(agent => !here(agent));
    const teams = new Map<string, any[]>();
    for (const agent of local) { const slug = agent.projectSlug || ''; if (!teams.has(slug)) teams.set(slug, []); teams.get(slug)!.push(agent); }
    return { pinned, grouped, away, teams: [...teams].sort(([left], [right]) => Number(left === '') - Number(right === '') || teamName(left).localeCompare(teamName(right))) };
  }, [snap.sidebar, agents]);

  const cloneWorks = (item: any) => Boolean(item.shadowOf) && ['busy', 'replying', 'waiting'].includes(item.status?.state || '');
  const clonesCount = specialists.filter(cloneWorks).length;
  const clonesOf = (members: any[]) => { const ids = new Set(members.map(agent => agent.id)); return specialists.filter(item => cloneWorks(item) && ids.has(item.shadowOf)); };
  const stopClones = async (members: any[] | null = null) => {
    const owners = members ? [...new Set(clonesOf(members).map(clone => String(clone.shadowOf)))] : [''];
    try {
      const all = await Promise.all(owners.map(agent => api<{ asked?: boolean; removed: string[] }>('/shadow/stop-all', { method: 'POST', data: { agent } })));
      const done = { asked: all.some(item => item.asked), removed: all.flatMap(item => item.removed || []) };
      say(done.asked && !done.removed.length ? t('Asked the other computer to stop its clones.') : done.removed.length === 1 ? t('Stopped 1 clone.') : t`Stopped ${done.removed.length} clones.`); await client.invalidateQueries({ queryKey: ['state'] }); }
    catch (error) { say((error as Error).message, true); }
  };
  const list = (rows: any[], pinned = false) => <div className="drag-list" data-list="agents">{rows.map(agent => row('agents', agent, agentRow(agent), pinned, stateOf(agent)))}</div>;
  const anyShown = !filtering || agents.some(agent => { const words = search.text.toLowerCase().split(/\s+/).filter(Boolean), text = `${agent.name} ${agent.projectSlug || ''}`.toLowerCase(); return words.every(word => text.includes(word)) && (!states.on || stateOf(agent) === states.on); });
  const chip = (state: string, label: string) => { const count = agents.filter(agent => stateOf(agent) === state).length; return <button type="button" className={`state-chip${states.on === state ? ' on' : ''}`} aria-pressed={states.on === state} disabled={!count && states.on !== state} onClick={() => setStates({ ...states, on: states.on === state ? '' : state })}>{label}<span>{count}</span></button>; };
  // A team's or group's own actions: New agent, New group, the filters, and stopping the clones its agents run.
  const listItems = (members: any[], slug: string | null, name: string): Item[] => {
    const own = clonesOf(members).length;
    return [
      { label: slug ? t`New agent in ${name}` : t('New agent'), icon: <span className="av sm icon">+</span>, run: () => classicOpen('agent-new', slug || '') },
      { label: t('New group'), icon: <span className="av sm icon">{FOLDER}</span>, run: () => groupDialog() },
      { line: true },
      { label: t('Filter agents or projects'), icon: <span className="av sm icon">{SEARCH_ICON}</span>, run: () => setSearch({ open: true, text: search.text }) },
      { label: t('Show agents'), hint: [t('Working'), t('Needs you'), t('Stopped')].join(' · '), icon: <span className="av sm icon">{SVG.tasks}</span>, run: () => setStates({ ...states, open: true }) },
      ...(own ? [{ line: true } as Item, { label: own === 1 ? t('Stop 1 clone') : t`Stop ${own} clones`, danger: true, run: () => stopClones(members) }] : []),
      ...(clonesCount > own ? [...(own ? [] : [{ line: true } as Item]), { label: t('Stop all clones'), hint: clonesCount === 1 ? t('1 clone') : t`${clonesCount} clones`, danger: true, run: () => stopClones() }] : []),
    ];
  };
  const at = (event: React.MouseEvent<HTMLElement>) => { const box = event.currentTarget.getBoundingClientRect(); return { x: box.left, y: box.bottom + 4 }; };
  const moreBtn = (name: string, items: () => Item[]) => <button type="button" className="sec-tool" onClick={event => menu(items(), at(event), name)} data-tip={t('More')} aria-label={t`More for ${name}`} aria-haspopup="menu">{MORE}</button>;
  const newAgentBtn = (slug: string, name: string) => { const label = slug ? t`New agent in ${name}` : t('New agent'); return <button type="button" className="sec-add" onClick={() => classicOpen('agent-new', slug)} data-tip={label} aria-label={label}>+</button>; };
  const cloneStop = (members: any[], name: string) => { const own = clonesOf(members).length; if (!own) return null; const label = own === 1 ? t`Stop 1 clone in ${name}` : t`Stop ${own} clones in ${name}`; return <button type="button" className="sec-stop" onClick={() => void stopClones(members)} data-tip={label} aria-label={label}>{STOP_SQ}<span>{own}</span></button>; };
  const closeFind = () => { setSearch({ open: false, text: '' }); setStates({ open: false, on: '' }); };

  const rooms: any[] = snap.rooms || [];
  const roomRows = (() => {
    const { pinned, rest } = arrange(rooms, snap.sidebar?.rooms || {});
    const roomItem = (room: any) => item('room', room.id, {
      avatar: <WithDot dot={room.members.some((member: any) => member.writing) ? 'working' : ''}><Av name={room.name} image={room.image} roomId={room.id} members={(room.members || []).map((member: any) => member.id || member)} at={room.imageAt || ''} size="sm" agents={specialists} /></WithDot>,
      active: path === `/room/${room.id}`, name: room.name, sub: room.endedAt ? t('Ended') : room.members.length === 1 ? t`${room.members.length} agent` : t`${room.members.length} agents`, badge: unread(`room:${room.id}`),
    });
    const rows = (entries: any[], isPinned: boolean) => entries.map(room => row('rooms', room, roomItem(room), isPinned));
    const live = rest.filter(room => !room.endedAt), ended = rest.filter(room => room.endedAt);
    return <>
      {pinned.length ? <>{subhead('pinned-rooms', t('Pinned'), pinned.length, false)}<div className="drag-list" data-list="rooms" data-pins="yes">{rows(pinned, true)}</div></> : null}
      <div className="drag-list" data-list="rooms">{rows(live, false)}</div>
      {ended.length ? <>{subhead('rooms-ended', t('Ended'), ended.length, true)}{collapsed.has('rooms-ended') ? null : <div className="drag-list ended" data-list="rooms">{rows(ended, false)}</div>}</> : null}
    </>;
  })();

  // The phone list (public/chat.js phoneHead, phoneChats, phoneTabs): the same chats as rows, newest first, with tabs at the bottom.
  const [phoneFind, setPhoneFind] = useState('');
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
        working ? t('Someone is typing…') : said ? `${who}: ${String(said.text || '').replace(/\s+/g, ' ').slice(0, 90)}` : `${room.members.length} ${room.members.length === 1 ? 'agent' : 'agents'}`, said?.at || '', unread(`room:${room.id}`)) });
    }
    // Groups first, like the classic phone list: each group is a folder of its agents, newest first; the other agents follow.
    const byId = new Map(agents.map(agent => [agent.id, agent])), placed = new Set<string>();
    const groups = (snap.sidebar?.groups || []).filter((group: any) => group?.id && group?.name).map((group: any) => ({ ...group, list: (group.agents || []).filter((id: string) => byId.has(id) && !placed.has(id) && placed.add(id)).map((id: string) => byId.get(id)) }));
    const agentRow = (agent: any) => {
      const run = runs.find(item => item.id === agent.runId);
      const node = phoneRow('specialist', agent.id, <WithDot dot={agentTone(agent, stopped(agent))}><Av name={agent.name} agent={agent} size="sm" /></WithDot>, agent.name,
            [stopped(agent) ? t('Stopped') : statusText(agent.status?.label) || t('Idle'), agent.projectSlug].filter(Boolean).join(' · '), run?.updatedAt || '', agent.runId ? unread(`run:${agent.runId}`) : 0, stateOf(agent));
      const clones = specialists.filter(item => item.shadowOf === agent.id);
      return { at: run?.updatedAt || agent.updatedAt || agent.createdAt || '', node: clones.length ? <div key={`tree:${agent.id}`} className="cl-tree">{node}<div className="cl-branch" role="group" aria-label={t('Clones')}>{clones.map(clone => <button key={clone.id} type="button" className={`mini${['busy', 'replying', 'waiting'].includes(clone?.status?.state) ? ' on' : ''}`} onClick={() => open('specialist', clone.id)} title={t`${clone.name}, clone`} aria-label={t`${clone.name}, clone`}><Av name={clone.name} agent={clone} size="xs" /></button>)}</div></div> : node };
    };
    for (const agent of agents) if (!placed.has(agent.id)) rows.push(agentRow(agent));
    const newest = (list: any[]) => list.map(agentRow).sort((left, right) => String(right.at).localeCompare(String(left.at))).map(row => row.node);
    const grouped = groups.map((group: any) => { const key = `group-${group.id}`, shut = folded(key); return <div key={key} className="m-group">
      <div className="group-head"><button type="button" className={`sub-sec group-sec${shut ? ' shut' : ''}`} onClick={() => toggle(key)} aria-expanded={!shut}><span className="chev" aria-hidden="true">▾</span><span className="group-icon">{FOLDER}</span><span className="group-name">{group.name}</span><span className="cnt">{group.list.length}</span></button><button type="button" className="group-more" data-action="group-menu" data-group={group.id} data-tip={t('Group options')} aria-label={t`Options for the group ${group.name}`}>{MORE}</button></div>
      {shut ? null : group.list.length ? newest(group.list) : <p className="rail-empty group-empty">{t("No agents in this group yet. Use Move to group in an agent's menu, or Edit group.")}</p>}</div>; });
    rows.sort((left, right) => String(right.at).localeCompare(String(left.at)));
    return <div className="m-chats">
      {phoneRow('main', '', <WithDot dot={mainDot}><RexCore size="sm" agents={specialists.filter(agent => agent.kind !== 'main').length} /></WithDot>, t('Rex Agent'), main ? stateLabel(main) : t('Your helper for everything'), main?.updatedAt || '', unread('main:'))}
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
  const phoneHead = <div className="m-head"><div className="m-bar"><button type="button" className="m-me" onClick={() => open('person')} aria-label={t('About you')}><span className="av icon">{SVG.person}</span></button><h2>{t('Chats')}</h2>
    <button type="button" className="m-round" data-action="nt-panel" onClick={toggleNotices} aria-label={t('Notifications')}><span>{PH.bell}</span>{snap.notices?.unread ? <span className="tb-badge">{snap.notices.unread > 99 ? '99+' : snap.notices.unread}</span> : null}</button>
    <button type="button" className="m-round" data-action="m-more" onClick={openMoreSheet} aria-label={t('More')}><span>{PH.more}</span></button></div>
    <label className="m-search"><span>{PH.search}</span><input id="m-search" type="search" placeholder={t('Search')} autoComplete="off" value={phoneFind} onChange={event => setPhoneFind(event.target.value)} /></label>
    {agents.length > 3 || states.on ? <div className="rail-states" role="group" aria-label={t('Show agents')}>{chip('working', t('Working'))}{chip('waiting', t('Needs you'))}{chip('stopped', t('Stopped'))}</div> : null}</div>;
  const ic = (d: ReactNode) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
  const phoneTab = (run: () => void, label: string, icon: ReactNode, on = false, badge = 0) => <button type="button" className={on ? 'on' : ''} onClick={run}><span>{icon}</span>{badge ? <span className="tb-badge">{badge}</span> : null}<span>{label}</span></button>;
  const phoneTabs = <nav data-feature="phone-tabs" className="m-tabs" aria-label={t('Sections')}>
    {phoneTab(() => document.querySelector('.rail-scroll')?.scrollTo({ top: 0, behavior: 'smooth' }), t('Chats'), ic(<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />), true)}
    {phoneTab(() => open('inbox'), t('Needs you'), ic(<><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z" /></>), false, asks + tgUnread)}
    {phoneTab(() => open('tasks'), t('Tasks'), ic(<><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" /></>))}
    {phoneTab(() => void go({ to: '/$section', params: { section: 'settings' } }), t('Settings'), ic(SETTINGS_GEAR))}
  </nav>;

  return (
    <>
      <div className="rail-head"><span className="brand"><img className="brand-logo" src="/favicon.svg" alt="" width="26" height="26" /><strong>{t('Rex Desk')}</strong></span><span className="spacer" />
        <button type="button" className="rail-bell tile" data-action="nt-panel" onClick={toggleNotices} data-tip={t('Notifications')} aria-label={t('Notifications')}><span>{SVG.bell}</span>{snap.notices?.unread ? <b>{snap.notices.unread > 99 ? '99+' : snap.notices.unread}</b> : null}</button>
      </div>{phoneHead}
      <div className="rail-scroll"><PhoneListCard />{phoneChats}
        <div className="sec-body top">
          {item('main', '', { avatar: <WithDot dot={mainDot}><RexCore size="sm" agents={specialists.filter(agent => agent.kind !== 'main').length} /></WithDot>, name: t('Rex Agent'), sub: guardStopped(main) ? t('Stopped') : nowText((mainLive as any).now) || (mainLive.state === 'idle' ? t('Asleep') : main ? stateLabel(main) : t('Not started')), badge: unread('main:'), live: mainLive, isStopped: guardStopped(main), active: current === 'main' })}
          <nav className="places" aria-label={t('Places')}>
            {place('inbox', 'inbox', t('Needs you'), asks + tgUnread, true, t('Replies and approvals waiting for you'), t('Replies and approvals'))}
            {place('tasks', 'tasks', t('Tasks'), busy || openTasks, false, busy ? t`${busy} being worked on` : '', taskSummary)}
            {place('person', 'person', t('Knowledge'), 0)}
            <button type="button" className="place" data-palette-open data-tip={t('Search')} data-keys={keysOf('K')} aria-keyshortcuts="Control+K" aria-label={t('Search')}><span className="av sm icon">{SVG.search}</span></button>
            <span className="places-gap" /><RailToggle />
          </nav>
        </div>
        {search.open || search.text || states.open || states.on ? <div className="rail-find">
          {search.open || search.text ? <label className="rail-filter"><span>{SEARCH_ICON}</span><input type="search" autoFocus value={search.text} onChange={event => setSearch({ open: true, text: event.target.value })} onKeyDown={event => { if (event.key === 'Escape') closeFind(); }} placeholder={t('Filter agents or projects')} aria-label={t('Filter agents or projects')} /></label> : null}
          {states.open || states.on ? <div className="rail-states" role="group" aria-label={t('Show agents')}>{chip('working', t('Working'))}{chip('waiting', t('Needs you'))}{chip('stopped', t('Stopped'))}</div> : null}
          <button type="button" className="sec-tool rail-find-x" onClick={closeFind} data-tip={t('Close the filter')} aria-label={t('Close the filter')}>×</button>
        </div> : null}
        {block('rooms', t('Meeting rooms'), rooms.length, { acts: plus('rooms', t('New meeting room')) }, rooms.length ? roomRows : <p className="rail-empty">{t('No meeting rooms yet.')}</p>)}
        {agents.length ? <>
          {agentList.pinned.length ? block('pinned-agents', t('Pinned'), agentList.pinned.length, { acts: moreBtn(t('Pinned'), () => listItems(agentList.pinned, null, t('Pinned'))), live: cloneStop(agentList.pinned, t('Pinned')) }, list(agentList.pinned, true)) : null}
          {agentList.grouped.map((group: any) => filtering && !group.list.some(shows) ? null : block(`group-${group.id}`, group.name, group.list.length, {
            icon: FOLDER, live: cloneStop(group.list, group.name),
            acts: <button type="button" className="sec-tool" onClick={event => groupMenu(group.id, at(event), listItems(group.list, null, group.name))} data-tip={t('Group options')} aria-label={t`Options for the group ${group.name}`} aria-haspopup="menu">{MORE}</button>,
          }, group.list.length ? list(group.list) : <p className="rail-empty group-empty">{t("No agents in this group yet. Use Move to group in an agent's menu, or Edit group.")}</p>))}
          {agentList.teams.map(([slug, members]) => { if (filtering && !members.some(shows)) return null; const name = slug ? teamName(slug) : t('Other agents'); return block(`team-${slug || 'none'}`, slug ? t`Team ${name}` : name, members.length, { live: cloneStop(members, name), acts: <>{newAgentBtn(slug, name)}{moreBtn(name, () => listItems(members, slug, name))}</> }, list(members)); })}
          {agentList.away.length ? block('agents-away', t('On other computers'), agentList.away.length, { live: cloneStop(agentList.away, t('On other computers')) }, <div className="drag-list away" data-list="agents">{agentList.away.map(agent => row('agents', agent, agentRow(agent), false, stateOf(agent)))}</div>) : null}
          {filtering && !anyShown ? <p className="rail-empty rail-none">{t('No agents match.')} <button type="button" className="rail-clear" onClick={closeFind}>{t('Clear')}</button></p> : null}
        </> : <p className="rail-empty">{t('No agents yet.')} <button type="button" className="rail-clear" onClick={() => open('agents')}>{t('New agent')}</button></p>}
      </div>{phoneTabs}
      <div className="rail-tools" role="toolbar" aria-label={t('Tools')}>
        <button type="button" className="tool" onClick={() => open('playbooks')} data-tip={t('Playbooks')} aria-label={t('Playbooks')}><span className="tool-ic">{SVG.tasks}</span></button>
        <button type="button" className="tool" data-open="market" onClick={() => open('market')} data-tip={t('Market')} aria-label={t('Market')}><span className="tool-ic">{SVG.market}</span></button>
        <span className="tools-line" aria-hidden="true" />
        <button type="button" className={`tool${snap.devices?.self?.named === false ? ' needs-name' : ''}`} onClick={() => open('devices')} data-tip={snap.devices?.self?.named === false ? t('Name this computer') : t('Devices')} aria-label={t('Devices')}><span className="tool-ic">{SVG.devices}</span></button>
        <button type="button" className="tool" onClick={() => open('monitor')} data-tip={t('Memory')} aria-label={t('Memory')}><span className="tool-ic">{SVG.monitor}</span></button>
        <button type="button" className="tool" onClick={() => open('exp')} data-tip={t('Experimental')} aria-label={t('Experimental')}><span className="tool-ic">{EXP_ICON}</span></button>
      </div>
      <Profile />
    </>
  );
}
