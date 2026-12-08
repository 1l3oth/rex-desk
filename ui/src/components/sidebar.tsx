import { useMemo, useState } from 'react';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { t, language, setLanguage } from '../lib/i18n';
import { agentLink } from '../lib/links';
import { useSnapshot } from '../lib/query';
import type { Agent, RoomMessage } from '../lib/types';
import { useUi } from '../lib/ui-store';
import { api } from '../lib/api';
import { useQueryClient } from '@tanstack/react-query';
import { Icon, Mark, type IconName } from './icons';
import { MoreMenu } from './menu';
import { openSwitch } from './switch';
import { Avatar } from './views';
import '../styles/sidebar.css';

// The sidebar of the classic look, rebuilt quieter: the main agent on top, a few pages, group chats, and the
// agents by team with their live state and unread counts. Less used actions sit in "..." menus.
const presence = (state?: string) => ({ replying: 'busy', busy: 'busy', waiting: 'waiting', offline: 'off' } as Record<string, string>)[state || ''] || '';
const teamName = (slug: string) => slug.split(/[-_\s]+/).filter(Boolean).map(word => word.length <= 3 && word === word.toUpperCase() ? word : word[0].toUpperCase() + word.slice(1)).join(' ');
const FOLD_KEY = 'rex-side-folded';
const readFolded = (): string[] => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) || '[]'); } catch { return []; } };
const PAGES: { to: string; icon: IconName; label: () => string }[] = [
  { to: '/', icon: 'desk', label: () => t('Desk') },
  { to: '/tasks', icon: 'tasks', label: () => t('Tasks') },
  { to: '/market', icon: 'market', label: () => t('Market') },
  { to: '/files', icon: 'files', label: () => t('Files') },
];

export function Sidebar() {
  const { data: snap } = useSnapshot();
  const path = useRouterState({ select: state => state.location.pathname });
  const go = useNavigate();
  const { theme, setTheme, say } = useUi();
  const client = useQueryClient();
  const [folded, setFolded] = useState<string[]>(readFolded);
  const fold = (key: string) => setFolded(current => { const next = current.includes(key) ? current.filter(item => item !== key) : [...current, key]; try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* storage blocked */ } return next; });
  const unread = (key: string) => snap?.notices?.byKey?.[key] || 0;
  const current = /^\/chat\/(.+)$/.exec(path)?.[1] || (path === '/chat' ? 'main' : '');
  const dark = document.documentElement.dataset.theme === 'dark';

  const { main, mainRun, rooms, teams, away } = useMemo(() => {
    const all = snap?.specialists || [];
    const agents = all.filter(agent => agent.kind !== 'main' && !agent.shadowOf);
    const here = agents.filter(agent => agent.status?.state !== 'offline' && !agent.remote), away = agents.filter(agent => !here.includes(agent));
    const groups = new Map<string, Agent[]>();
    for (const agent of here) { const slug = agent.projectSlug || ''; if (!groups.has(slug)) groups.set(slug, []); groups.get(slug)!.push(agent); }
    const teams = [...groups].sort(([left], [right]) => Number(left === '') - Number(right === '') || teamName(left).localeCompare(teamName(right)));
    const last = new Map<string, RoomMessage>();
    for (const message of snap?.messages || []) if (message.from?.type !== 'system') last.set(message.roomId, message);
    const rooms = (snap?.rooms || []).filter(room => !room.endedAt).map(room => ({ room, said: last.get(room.id) }));
    return { main: all.find(agent => agent.kind === 'main'), mainRun: (snap?.runs || []).find(run => run.main), rooms, teams, away };
  }, [snap]);
  const copies = (agent: Agent) => (snap?.specialists || []).filter(clone => clone.shadowOf === agent.id);

  const agentRow = (agent: Agent) => {
    const state = agent.status?.state || '', count = agent.runId ? unread(`run:${agent.runId}`) : 0, kids = copies(agent);
    return (
      <Link key={agent.id} {...agentLink(agent)} className={`sb-row${agent.runId && agent.runId === current ? ' on' : ''}${state === 'waiting' ? ' needs' : ''}`}>
        <Avatar agent={agent} size="sm" state={presence(state)} />
        <span className="sb-text"><b>{agent.name}</b><small>{state === 'replying' ? t('Typing…') : agent.status?.label ? t(agent.status.label) : t('Idle')}{kids.length ? ` · ${kids.length === 1 ? t('1 copy working') : t`${kids.length} copies working`}` : ''}</small></span>
        {count ? <span className="sb-badge">{count > 99 ? '99+' : count}</span> : null}
      </Link>
    );
  };
  const asks = (snap?.interactions || []).filter(item => item.state === 'pending').length;
  const clones = (snap?.specialists || []).filter(agent => agent.shadowOf).length;
  const stopClones = async () => {
    try { const done = await api<{ asked?: boolean; removed: string[] }>('/shadow/stop-all', { method: 'POST', data: { agent: '' } }); say(done.asked && !done.removed.length ? t('Asked the other computer to stop its clones.') : done.removed.length === 1 ? t('Stopped 1 clone.') : t`Stopped ${done.removed.length} clones.`); await client.invalidateQueries({ queryKey: ['state'] }); }
    catch (error) { say((error as Error).message, true); }
  };
  const section = (key: string, title: string, count: number, body: React.ReactNode, add?: { label: string; run: () => void }, more?: React.ReactNode) => (
    <div className="sb-sec" key={key}>
      <div className="sb-sec-head">
        <button type="button" className="sb-sec-btn" aria-expanded={!folded.includes(key)} onClick={() => fold(key)}><span className="sb-chev" aria-hidden="true" />{title}<span className="sb-count">{count}</span></button>
        {more}
        {add ? <button type="button" className="sb-add" onClick={add.run} title={add.label} aria-label={add.label}><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button> : null}
      </div>
      {folded.includes(key) ? null : body}
    </div>
  );
  const place = (page: typeof PAGES[number]) => <Link key={page.to} to={page.to} className="sb-place" activeOptions={{ exact: page.to === '/' }} title={page.label()} aria-label={page.label()}><Icon name={page.icon} /></Link>;
  const toSection = (section: string) => () => void go({ to: '/$section', params: { section } });

  return (
    <aside className="sb" aria-label={t('Rex Desk')}>
      <div className="sb-top">
        <Link to="/" className="sb-brand"><Mark /><span>Rex Desk</span></Link>
        <button type="button" className="sb-icon" onClick={openSwitch} title={t('Search (Ctrl K)')} aria-label={t('Search')}><Icon name="search" /></button>
        <MoreMenu label={t('New')} icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h8M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>}
          items={[{ label: t('New agent'), hint: t('A helper with its own job and folder'), run: toSection('agents') }, { label: t('New group chat'), hint: t('Several agents talk it through with you'), run: toSection('rooms') }]} />
      </div>

      <Link to="/chat" className={`sb-row sb-main${current === 'main' ? ' on' : ''}`}>
        <Avatar agent={main || { name: t('Rex Agent') }} state={presence(main?.status?.state)} />
        <span className="sb-text"><b>{main?.name || t('Rex Agent')}</b><small>{main?.status?.label ? t(main.status.label) : mainRun ? t('Idle') : t('Your helper for everything')}</small></span>
        {unread('main:') ? <span className="sb-badge">{unread('main:')}</span> : null}
      </Link>

      <nav className="sb-places" aria-label={t('Pages')}>
        {PAGES.slice(0, 1).map(place)}
        <a className="sb-place out" href="/?classic=1#/inbox" title={`${t('Needs you')}: ${t('Opens in the classic look')}`} aria-label={t('Needs you')}><Icon name="inbox" />{asks ? <span className="sb-dotcount">{asks > 99 ? '99+' : asks}</span> : null}</a>
        {PAGES.slice(1).map(place)}
        <a className="sb-place out" href="/?classic=1#/person" title={`${t('Knowledge')}: ${t('Opens in the classic look')}`} aria-label={t('Knowledge')}><Icon name="person" /></a>
        <a className="sb-place out" href="/?classic=1#/split" title={`${t('Split view')}: ${t('Opens in the classic look')}`} aria-label={t('Split view')}><Icon name="split" /></a>
      </nav>

      <div className="sb-scroll">
        {section('rooms', t('Group chats'), rooms.length, rooms.length ? rooms.map(({ room, said }) => {
          const working = room.members.some(member => member.state === 'replying' || member.state === 'busy'), count = unread(`room:${room.id}`);
          const who = said ? (said.from?.type === 'human' ? t('You') : said.from?.name || snap?.specialists?.find(agent => agent.id === said.from?.id)?.name || t('Agent')) : '';
          return (
            <a key={room.id} className="sb-row" href={`/?classic=1#/room/${encodeURIComponent(room.id)}`} title={t('Opens in the classic look')}>
              <Avatar agent={{ id: room.id, name: room.name }} size="sm" state={working ? 'busy' : ''} />
              <span className="sb-text"><b>{room.name} <span className="sb-out" aria-hidden="true">↗</span></b><small>{working ? t('Someone is typing…') : said ? `${who}: ${String(said.text || '').replace(/\s+/g, ' ').slice(0, 80)}` : room.members.length === 1 ? t('1 agent') : t`${room.members.length} agents`}</small></span>
              {count ? <span className="sb-badge">{count}</span> : null}
            </a>
          );
        }) : <p className="sb-empty">{t('No group chats yet.')}</p>, { label: t('New group chat'), run: toSection('rooms') })}
        {section('agents', t('Agents'), teams.reduce((sum, [, list]) => sum + list.length, 0), teams.map(([slug, list]) => (
          <div key={slug || 'none'} className="sb-team">
            {teams.length > 1 || slug ? <p className="sb-team-name">{slug ? teamName(slug) : t('Other agents')}</p> : null}
            {list.map(agentRow)}
          </div>
        )), { label: t('New agent'), run: toSection('agents') }, clones ? <span className="sb-more"><MoreMenu label={t('Agent options')} items={[{ label: t('Stop all clones'), hint: clones === 1 ? t('1 clone') : t`${clones} clones`, danger: true, run: () => void stopClones() }, { label: t('Manage agents'), run: toSection('agents') }]} /></span> : null)}
        {away.length ? section('away', t('On other computers'), away.length, away.map(agentRow)) : null}
      </div>

      <div className="sb-foot">
        <Link to="/$section" params={{ section: 'settings' }} className="sb-place" title={t('Settings')} aria-label={t('Settings')}><Icon name="settings" /></Link>
        <span className="sb-grow" />
        <MoreMenu label={t('More')} align="left" items={[
          { label: dark ? t('Light mode') : t('Dark mode'), hint: theme === 'system' ? t('Now following your computer') : undefined, run: () => setTheme(dark ? 'light' : 'dark') },
          { label: language() === 'km' ? 'English' : 'ខ្មែរ', run: () => setLanguage(language() === 'km' ? 'en' : 'km') },
          'line',
          { label: `${t('Classic look')} ↗`, hint: t('Opens in the classic look'), run: () => { location.href = '/?classic=1'; } },
        ]} />
      </div>
    </aside>
  );
}
