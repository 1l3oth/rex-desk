import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { t, language, setLanguage } from '../lib/i18n';
import { agentLink } from '../lib/links';
import { useSnapshot } from '../lib/query';
import type { Agent, RoomMessage } from '../lib/types';
import { useUi, type Theme } from '../lib/ui-store';
import { Mark } from './icons';
import { openSwitch } from './switch';
import { Avatar } from './views';
import '../styles/sidebar.css';

// The classic sidebar, item for item, drawn quieter:
// top, the bell (what your agents did) and the main agent; then the places you work in (Needs you, Tasks, Knowledge, Split view);
// meeting rooms; agents by team with their clones; at the bottom the tools that set the desk up (Playbooks, Memory, Devices,
// Market, Experimental); last, your account, plan and the app version with the account menu.
const presence = (state?: string) => ({ replying: 'busy', busy: 'busy', waiting: 'waiting', offline: 'off' } as Record<string, string>)[state || ''] || '';
const teamName = (slug: string) => slug.split(/[-_\s]+/).filter(Boolean).map(word => word.length <= 3 && word === word.toUpperCase() ? word : word[0].toUpperCase() + word.slice(1)).join(' ');
const FOLD_KEY = 'rex-side-folded';
const readFolded = (): string[] => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) || '[]'); } catch { return []; } };
const classic = (hash = '') => `/?classic=1${hash}`;

// The classic icons, the same drawings so the places look the same as before.
const GLYPH: Record<string, string> = {
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"/>',
  tasks: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M12 4v16M3 12h9"/>',
  playbooks: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M7 13l3-3 3 2 4-5M8 21h8"/>',
  devices: '<rect x="2" y="4" width="14" height="10" rx="1.5"/><path d="M6 18h6M9 14v4"/><rect x="17" y="8" width="5" height="12" rx="1"/>',
  market: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/>',
  exp: '<path d="M9 3h6M10 3v6.2L4.8 18a2 2 0 0 0 1.8 3h10.8a2 2 0 0 0 1.8-3L14 9.2V3"/><path d="M8.2 14h7.6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
};
const Glyph = ({ name, size = 18 }: { name: string; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: GLYPH[name] }} />;

// A small square button with a tooltip; a classic-look target says so before the click (a small arrow and the tooltip).
function Tool({ to, href, icon, label, count = 0, warn = false, on = false }: { to?: string; href?: string; icon: string; label: string; count?: number; warn?: boolean; on?: boolean }) {
  const inner = <><Glyph name={icon} />{count ? <b className={`sb-count-dot${warn ? ' warn' : ''}`}>{count > 99 ? '99+' : count}</b> : null}</>;
  const tip = count ? `${label}, ${count}` : label;
  if (href) return <a className="sb-tool out" href={href} title={`${tip}. ${t('Opens in the classic look')}`} aria-label={tip}>{inner}</a>;
  return <Link className={`sb-tool${on ? ' on' : ''}`} to="/$section" params={{ section: to! }} title={tip} aria-label={tip}>{inner}</Link>;
}

export function Sidebar() {
  const { data: snap } = useSnapshot();
  const path = useRouterState({ select: state => state.location.pathname });
  const go = useNavigate();
  const client = useQueryClient();
  const say = useUi(state => state.say);
  const [folded, setFolded] = useState<string[]>(readFolded);
  const [filter, setFilter] = useState<string | null>(null);
  const fold = (key: string) => setFolded(current => { const next = current.includes(key) ? current.filter(item => item !== key) : [...current, key]; try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* storage blocked */ } return next; });
  const unread = (key: string) => snap?.notices?.byKey?.[key] || 0;
  const current = /^\/chat\/(.+)$/.exec(path)?.[1] || (path === '/chat' ? 'main' : '');

  const { main, rooms, teams, away, clones } = useMemo(() => {
    const all = snap?.specialists || [];
    const words = String(filter || '').toLowerCase().split(/\s+/).filter(Boolean);
    const agents = all.filter(agent => agent.kind !== 'main' && !agent.shadowOf && words.every(word => `${agent.name} ${agent.projectSlug || ''}`.toLowerCase().includes(word)));
    const here = agents.filter(agent => agent.status?.state !== 'offline' && !agent.remote), away = agents.filter(agent => !here.includes(agent));
    const groups = new Map<string, Agent[]>();
    for (const agent of here) { const slug = agent.projectSlug || ''; if (!groups.has(slug)) groups.set(slug, []); groups.get(slug)!.push(agent); }
    const teams = [...groups].sort(([left], [right]) => Number(left === '') - Number(right === '') || teamName(left).localeCompare(teamName(right)));
    const last = new Map<string, RoomMessage>();
    for (const message of snap?.messages || []) if (message.from?.type !== 'system') last.set(message.roomId, message);
    const rooms = (snap?.rooms || []).map(room => ({ room, said: last.get(room.id) }));
    return { main: all.find(agent => agent.kind === 'main'), rooms, teams, away, clones: all.filter(agent => agent.shadowOf) };
  }, [snap, filter]);
  const asks = (snap?.interactions || []).filter(item => item.state === 'pending').length;
  const busy = (snap?.specialists || []).filter(agent => agent.status?.state === 'busy').length;
  const openTasks = snap?.taskCounts ? (snap.taskCounts.open || 0) + (snap.taskCounts.waiting || 0) : 0;
  const stopClones = async () => {
    try { const done = await api<{ asked?: boolean; removed: string[] }>('/shadow/stop-all', { method: 'POST', data: { agent: '' } }); say(done.asked && !done.removed.length ? t('Asked the other computer to stop its clones.') : done.removed.length === 1 ? t('Stopped 1 clone.') : t`Stopped ${done.removed.length} clones.`); await client.invalidateQueries({ queryKey: ['state'] }); }
    catch (error) { say((error as Error).message, true); }
  };

  const agentRow = (agent: Agent) => {
    const state = agent.status?.state || '', count = agent.runId ? unread(`run:${agent.runId}`) : 0, kids = clones.filter(clone => clone.shadowOf === agent.id);
    return (
      <div key={agent.id} className="sb-agent">
        <Link {...agentLink(agent)} className={`sb-row${agent.runId && agent.runId === current ? ' on' : ''}${state === 'waiting' ? ' needs' : ''}`} title={agent.device ? t`Works on ${agent.device}` : undefined}>
          <Avatar agent={agent} size="sm" state={presence(state)} />
          <span className="sb-text"><b>{agent.name}</b><small>{state === 'replying' ? t('Typing…') : agent.status?.label ? t(agent.status.label) : t('Idle')}</small></span>
          {count ? <span className="sb-badge">{count > 99 ? '99+' : count}</span> : null}
        </Link>
        {kids.length ? <div className="sb-clones">{kids.map(clone => <Link key={clone.id} {...agentLink(clone)} className="sb-clone" title={`${t('A clone working on its own task')}${clone.status?.label ? `: ${t(clone.status.label)}` : ''}`}><Avatar agent={clone} size="sm" state={presence(clone.status?.state)} /></Link>)}</div> : null}
      </div>
    );
  };
  const section = (key: string, title: string, count: number, tools: React.ReactNode, body: React.ReactNode) => (
    <div className="sb-sec" key={key}>
      <div className="sb-sec-head">
        <button type="button" className="sb-sec-btn" aria-expanded={!folded.includes(key)} onClick={() => fold(key)}><span className="sb-chev" aria-hidden="true" />{title}<span className="sb-count">{count}</span></button>
        {tools}
      </div>
      {folded.includes(key) ? null : body}
    </div>
  );
  const add = (label: string, run: () => void) => <button type="button" className="sb-mini" onClick={run} title={label} aria-label={label}><Glyph name="plus" size={15} /></button>;
  const toSection = (section: string) => () => void go({ to: '/$section', params: { section } });

  return (
    <aside className="sb" aria-label={t('Rex Desk')}>
      <div className="sb-top">
        <Link to="/" className="sb-brand" title={t('Desk')}><Mark /><span>Rex Desk</span></Link>
        <button type="button" className="sb-icon" onClick={openSwitch} title={t('Search (Ctrl K)')} aria-label={t('Search')}><Glyph name="search" size={17} /></button>
        <a className="sb-icon out" href={classic()} title={`${t('Notifications: what your agents did')}. ${t('Opens in the classic look')}`} aria-label={t('Notifications')}><Glyph name="bell" size={17} />{snap?.notices?.unread ? <b className="sb-count-dot">{snap.notices.unread > 99 ? '99+' : snap.notices.unread}</b> : null}</a>
      </div>

      <Link to="/chat" className={`sb-row sb-main${current === 'main' ? ' on' : ''}`}>
        <Avatar agent={main || { name: t('Rex Agent') }} state={presence(main?.status?.state)} />
        <span className="sb-text"><b>{main?.name || t('Rex Agent')}</b><small>{main?.status?.label ? t(main.status.label) : t('Not started')}</small></span>
        {unread('main:') ? <span className="sb-badge">{unread('main:')}</span> : null}
      </Link>
      <nav className="sb-places" aria-label={t('Places')}>
        <Tool href={classic('#/inbox')} icon="inbox" label={t('Needs you')} count={asks} warn />
        <Tool to="tasks" icon="tasks" label={busy ? t`Tasks: ${busy} being worked on` : t('Tasks')} count={busy || openTasks} on={path.startsWith('/tasks')} />
        <Tool href={classic('#/person')} icon="person" label={t('Knowledge')} />
        <Tool href={classic('#/split')} icon="split" label={t('Split view')} />
      </nav>

      <div className="sb-scroll">
        {section('rooms', t('Meeting rooms'), rooms.length, add(t('New meeting room'), toSection('rooms')), rooms.length ? rooms.map(({ room, said }) => {
          const working = room.members.some(member => member.state === 'replying' || member.state === 'busy'), count = unread(`room:${room.id}`);
          const who = said ? (said.from?.type === 'human' ? t('You') : said.from?.name || snap?.specialists?.find(agent => agent.id === said.from?.id)?.name || t('Agent')) : '';
          return (
            <a key={room.id} className={`sb-row${room.endedAt ? ' ended' : ''}`} href={classic(`#/room/${encodeURIComponent(room.id)}`)} title={t('Opens in the classic look')}>
              <Avatar agent={{ id: room.id, name: room.name }} size="sm" state={working ? 'busy' : ''} />
              <span className="sb-text"><b>{room.name} <span className="sb-out" aria-hidden="true">↗</span></b><small>{room.endedAt ? t('Ended') : working ? t('Someone is typing…') : said ? `${who}: ${String(said.text || '').replace(/\s+/g, ' ').slice(0, 80)}` : room.members.length === 1 ? t('1 agent') : t`${room.members.length} agents`}</small></span>
              {count ? <span className="sb-badge">{count}</span> : null}
            </a>
          );
        }) : <p className="sb-empty">{t('No meeting rooms yet.')}</p>)}

        {section('agents', t('Agents'), teams.reduce((sum, [, list]) => sum + list.length, 0) + away.length, <>
          <button type="button" className={`sb-mini${filter !== null ? ' on' : ''}`} onClick={() => setFilter(filter === null ? '' : null)} title={t('Filter agents or projects')} aria-label={t('Filter agents or projects')} aria-expanded={filter !== null}><Glyph name="filter" size={15} /></button>
          {add(t('New agent'), toSection('agents'))}
        </>, <>
          {filter !== null ? <label className="sb-filter"><Glyph name="search" size={14} /><input autoFocus type="search" value={filter} onChange={event => setFilter(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setFilter(null); }} placeholder={t('Filter agents or projects')} aria-label={t('Filter agents or projects')} /></label> : null}
          {clones.length ? <div className="sb-clonebar"><span>{clones.length === 1 ? t('1 clone') : t`${clones.length} clones`}</span><button type="button" className="sb-link danger" onClick={() => void stopClones()}>{t('Stop all clones')}</button></div> : null}
          {teams.map(([slug, list]) => {
            const key = `team-${slug || 'none'}`;
            return (
              <div key={key} className="sb-team">
                <button type="button" className="sb-team-name" aria-expanded={!folded.includes(key)} onClick={() => fold(key)}><span className="sb-chev" aria-hidden="true" />{slug ? t`Team ${teamName(slug)}` : t('Other agents')}<span className="sb-count">{list.length}</span></button>
                {folded.includes(key) ? null : list.map(agentRow)}
              </div>
            );
          })}
          {away.length ? (
            <div className="sb-team">
              <button type="button" className="sb-team-name" aria-expanded={!folded.includes('away')} onClick={() => fold('away')}><span className="sb-chev" aria-hidden="true" />{t('On other computers')}<span className="sb-count">{away.length}</span></button>
              {folded.includes('away') ? null : away.map(agentRow)}
            </div>
          ) : null}
          {filter && !teams.length && !away.length ? <p className="sb-empty">{t('No agents match.')}</p> : null}
        </>)}
      </div>

      <div className="sb-tools" role="toolbar" aria-label={t('Tools')}>
        <Tool href={classic('#/playbooks')} icon="playbooks" label={t('Playbooks: the steps each kind of task goes through')} />
        <Tool href={classic('#/monitor')} icon="monitor" label={t('Memory and what uses it')} />
        <Tool href={classic('#/devices')} icon="devices" label={t('Devices: your other computers and phone')} />
        <Tool to="market" icon="market" label={t('Market: skills, commands and MCP servers')} on={path.startsWith('/market')} />
        <Tool href={classic('#/exp')} icon="exp" label={t('Experimental')} />
      </div>
      <Account />
    </aside>
  );
}

// The account row: your picture, name and plan, and the version; the menu holds the account, settings, appearance and about.
function Account() {
  const { data: snap } = useSnapshot();
  const { theme, setTheme } = useUi();
  const go = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const account = snap?.database?.account, who = account?.name || account?.email || snap?.account?.email || '';
  const space = snap?.database?.space, plan = space ? (space.paid ? t('Rex Desk Plus') : t('Free')) : '';
  const name = who || t('Sign in to Rex Desk'), version = snap?.update?.current ? `v${snap.update.current}` : 'dev';
  const fresh = Boolean(snap?.update?.ready || snap?.update?.available);
  const face = (size?: 'sm' | 'md') => account?.image && /^(data:image\/|https:\/\/)/.test(account.image)
    ? <span className={`avatar ${size || 'md'} pic`} aria-hidden="true"><img src={account.image} alt="" /></span>
    : who ? <Avatar agent={{ name: who }} size={size} /> : <span className={`avatar ${size || 'md'} sb-anon`} aria-hidden="true">?</span>;
  const leave = (hash = '') => { setOpen(false); location.href = classic(hash); };
  const page = (section: string) => { setOpen(false); void go({ to: '/$section', params: { section } }); };
  const seg = (value: Theme, label: string) => <button type="button" role="menuitemradio" aria-checked={theme === value} className={theme === value ? 'on' : ''} onClick={() => setTheme(value)}>{label}</button>;
  return (
    <div className="sb-acct" ref={box}>
      <button type="button" className="sb-acct-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={t('Your account and settings')}>
        {face('sm')}<span className="sb-text"><b>{name}</b>{plan ? <small>{plan}</small> : null}</span>{fresh ? <span className="sb-new" title={t('Update ready')} /> : null}
      </button>
      <a className={`sb-ver out${fresh ? ' new' : ''}`} href={classic()} title={`${t('About Rex Desk: version, storage and what it holds')}. ${t('Opens in the classic look')}`}>{version}</a>
      {open ? (
        <div className="sb-acct-menu" role="menu" aria-label={t('Account and settings')}>
          <button type="button" role="menuitem" className="sb-acct-head" onClick={() => leave()}>{face()}<span className="sb-text"><b>{name}</b>{plan ? <small>{plan}</small> : null}</span><span className="sb-out" aria-hidden="true">↗</span></button>
          <hr />
          {space && !space.paid ? <button type="button" role="menuitem" onClick={() => leave()}>{t('Upgrade plan')} <span className="sb-out" aria-hidden="true">↗</span></button> : null}
          <button type="button" role="menuitem" onClick={() => leave('#/person')}>{t('Personalization')} <span className="sb-out" aria-hidden="true">↗</span></button>
          <button type="button" role="menuitem" onClick={() => page('settings')}>{t('AI provider')}</button>
          <button type="button" role="menuitem" onClick={() => page('settings')}>{t('Settings')}</button>
          <hr />
          <div className="sb-seg" role="group" aria-label={t('Appearance')}>{seg('light', t('Light'))}{seg('system', t('System'))}{seg('dark', t('Dark'))}</div>
          <button type="button" role="menuitem" onClick={() => { setLanguage(language() === 'km' ? 'en' : 'km'); setOpen(false); }}>{language() === 'km' ? 'English' : 'ខ្មែរ'}</button>
          <hr />
          <button type="button" role="menuitem" onClick={() => leave()}>{t('About Rex Desk')} <span className="sb-menu-ver">{version}</span></button>
          <button type="button" role="menuitem" onClick={() => leave()}>{t('Classic look')} <span className="sb-out" aria-hidden="true">↗</span></button>
        </div>
      ) : null}
    </div>
  );
}

