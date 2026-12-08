import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { t, language } from '../lib/i18n';
import { agentLink } from '../lib/links';
import { useSnapshot } from '../lib/query';
import type { Agent, RoomMessage } from '../lib/types';
import { Avatar } from './views';
import '../styles/chatlist.css';

// The chat list beside the page, like a messenger: every agent and group chat with its picture, live dot,
// last line, time and unread count, newest first. The main agent stays pinned on top.
const presence = (state?: string) => ({ replying: 'busy', busy: 'busy', waiting: 'waiting', offline: 'off' } as Record<string, string>)[state || ''] || '';
const ago = (at?: string) => {
  const time = Date.parse(at || ''); if (!time) return '';
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return t('now');
  if (minutes < 60) return t`${minutes} min`;
  if (minutes < 1440) return t`${Math.round(minutes / 60)} h`;
  return new Date(time).toLocaleDateString(language() === 'km' ? 'km-KH' : 'en', { month: 'short', day: 'numeric' });
};
const oneLine = (text?: string) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 90);

type Row = { needs?: boolean; key: string; at: string; name: string; sub: string; typing: boolean; unread: number; agent: Pick<Agent, 'name' | 'avatar'> & { id?: string }; dot: string; link?: ReturnType<typeof agentLink>; href?: string; runId?: string; copies: number };

export function ChatList({ page = false }: { page?: boolean }) {
  const { data: snap } = useSnapshot();
  const path = useRouterState({ select: state => state.location.pathname });
  const [filter, setFilter] = useState('');
  const { main, rows } = useMemo(() => {
    const unread = (key: string) => snap?.notices?.byKey?.[key] || 0;
    const runs = new Map((snap?.runs || []).map(run => [run.id, run]));
    const all = snap?.specialists || [];
    const mainAgent = all.find(agent => agent.kind === 'main');
    const mainRun = (snap?.runs || []).find(run => run.main);
    const main: Row = {
      key: 'main', at: mainRun?.updatedAt || '', name: mainAgent?.name || t('Rex Agent'), sub: mainAgent?.status?.label ? t(mainAgent.status.label) : t('Your helper for everything'),
      typing: ['replying', 'busy'].includes(mainAgent?.status?.state || ''), needs: mainAgent?.status?.state === 'waiting', unread: unread('main:'), agent: mainAgent || { name: t('Rex Agent') }, dot: presence(mainAgent?.status?.state), link: { to: '/chat' as const }, runId: mainRun?.id, copies: 0,
    };
    const rows: Row[] = all.filter(agent => agent.kind !== 'main' && !agent.shadowOf).map(agent => {
      const run = agent.runId ? runs.get(agent.runId) : undefined, state = agent.status?.state || '';
      return {
        key: `a:${agent.id}`, at: run?.updatedAt || agent.updatedAt || '', name: agent.name,
        sub: state === 'replying' ? t('Typing…') : [agent.status?.label ? t(agent.status.label) : t('Idle'), agent.projectSlug].filter(Boolean).join(' · '),
        typing: state === 'replying', needs: state === 'waiting', unread: agent.runId ? unread(`run:${agent.runId}`) : 0, agent, dot: presence(state), link: agentLink(agent), runId: agent.runId,
        copies: all.filter(clone => clone.shadowOf === agent.id).length,
      };
    });
    const last = new Map<string, RoomMessage>();
    for (const message of snap?.messages || []) if (message.from?.type !== 'system') last.set(message.roomId, message);
    for (const room of snap?.rooms || []) {
      const said = last.get(room.id), working = room.members.some(member => member.state === 'replying' || member.state === 'busy');
      const who = said ? (said.from?.type === 'human' ? t('You') : said.from?.name || all.find(agent => agent.id === said.from?.id)?.name || t('Agent')) : '';
      rows.push({
        key: `r:${room.id}`, at: said?.at || room.createdAt || '', name: room.name,
        sub: working ? t('Someone is typing…') : said ? `${who}: ${oneLine(said.text)}` : room.endedAt ? t('Ended') : room.members.length === 1 ? t('1 agent') : t`${room.members.length} agents`,
        typing: working, unread: unread(`room:${room.id}`), agent: { id: room.id, name: room.name }, dot: working ? 'busy' : '', href: `/?classic=1#/room/${encodeURIComponent(room.id)}`, copies: 0,
      });
    }
    rows.sort((left, right) => right.at.localeCompare(left.at));
    return { main, rows };
  }, [snap]);

  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length ? [main, ...rows].filter(row => words.every(word => `${row.name} ${row.sub}`.toLowerCase().includes(word))) : rows;
  const current = /^\/chat\/(.+)$/.exec(path)?.[1] || (path === '/chat' ? 'main' : '');
  const isOn = (row: Row) => row.key === 'main' ? current === 'main' : Boolean(row.runId && row.runId === current);

  return (
    <aside className={`chats${page ? ' chats-page' : ''}`} aria-label={t('Chats')}>
      <div className="chats-head">
        <h2>{t('Chats')}</h2>
        <NewMenu />
      </div>
      <div className="chats-find">
      <label className="chats-search">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
        <input type="search" value={filter} onChange={event => setFilter(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setFilter(''); }} placeholder={t('Search chats')} aria-label={t('Search chats')} />
      </label>
      {page ? <NewMenu /> : null}
      </div>
      <div className="chats-list">
        {words.length ? null : <ChatRow row={main} on={isOn(main)} pinned />}
        {shown.map(row => <ChatRow key={row.key} row={row} on={isOn(row)} />)}
        {words.length && !shown.length ? <p className="chats-none">{t('No chat matches.')} <button type="button" className="link-btn" onClick={() => setFilter('')}>{t('Clear')}</button></p> : null}
      </div>
    </aside>
  );
}

// The + menu: everything you can start from the chat list, and the full agent and group chat pages.
function NewMenu() {
  const [open, setOpen] = useState(false);
  const go = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const pick = (section: string) => { setOpen(false); void go({ to: '/$section', params: { section } }); };
  return (
    <div className="new-menu" ref={box}>
      <button type="button" className="btn quiet icon" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={t('New agent or group chat')} aria-label={t('New agent or group chat')}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h8M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
      </button>
      {open ? (
        <div className="new-pop" role="menu">
          <button type="button" role="menuitem" onClick={() => pick('agents')}><b>{t('New agent')}</b><small>{t('A helper with its own job and folder')}</small></button>
          <button type="button" role="menuitem" onClick={() => pick('rooms')}><b>{t('New group chat')}</b><small>{t('Several agents talk it through with you')}</small></button>
          <hr />
          <button type="button" role="menuitem" onClick={() => pick('agents')}>{t('Manage agents')}</button>
          <button type="button" role="menuitem" onClick={() => pick('rooms')}>{t('All group chats')}</button>
        </div>
      ) : null}
    </div>
  );
}

function ChatRow({ row, on, pinned = false }: { row: Row; on: boolean; pinned?: boolean }) {
  const inner = (
    <>
      <Avatar agent={row.agent} state={row.dot} />
      <span className="chat-row-text">
        <span className="chat-row-top"><b>{row.name}</b>{row.href ? <span className="classic-mark" aria-hidden="true">↗</span> : null}{pinned ? <span className="pin-mark" title={t('Pinned')} aria-label={t('Pinned')}><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6 3 3H7l3-3z" /><path d="M12 13v7" /></svg></span> : null}<time>{ago(row.at)}</time></span>
        <span className="chat-row-sub"><span className={row.typing ? 'typing' : ''}>{row.sub}</span>{row.copies ? <span className="copies" title={t('Copies working on their own tasks')}>{row.copies === 1 ? t('1 copy working') : t`${row.copies} copies working`}</span> : null}{row.unread ? <span className="unread">{row.unread > 99 ? '99+' : row.unread}</span> : null}</span>
      </span>
    </>
  );
  const cls = `chat-row${pinned ? ' pinned' : ''}${on ? ' on' : ''}${row.unread ? ' has-unread' : ''}${row.needs ? ' needs' : ''}`;
  return row.href
    ? <a className={cls} href={row.href} title={t('Opens in the classic look')}>{inner}</a>
    : <Link className={cls} {...row.link!} aria-current={on ? 'page' : undefined}>{inner}</Link>;
}
