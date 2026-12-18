import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { t } from '../lib/i18n';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import type { Agent, Snapshot } from '../lib/types';
import { askConfirm } from '../../../public/confirm.js';
import { Av } from '../classic/av';
import { nav } from '../classic/open';
import { showOverlay } from './overlay';
import { pickAgentsDialog } from './pick-agents';
import { openProfile } from '../features/agents/store';

// Groups: folders in the agent list. A right click (or a long press) on an agent or a group chat opens its menu.
export const FOLDER_ICON = <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>;
export const WHAT = () => t('A group is a folder in your agent list. Put any agents in it; it is not a chat.');
type Group = { id: string; name: string; agents?: string[] };
type Room = { id: string; name: string };
type Snap = Snapshot & { sidebar?: { groups?: Group[] }; rooms?: Room[] };
type At = { x: number; y: number };

const snap = () => queryClient.getQueryData<Snap>(['state']);
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
const agentsOf = () => (snap()?.specialists || []) as Agent[];
export const groupsOf = () => (snap()?.sidebar?.groups || []).filter(group => group && group.id && group.name);
const groupOfAgent = (id: string) => groupsOf().find(group => (group.agents || []).includes(id)) || null;
const setGroups = (groups: Group[]) => queryClient.setQueryData<Snap>(['state'], old => old ? { ...old, sidebar: { ...(old.sidebar || {}), groups } } : old);

async function save(groups: Group[]) {
  setGroups(groups);
  try { const sidebar = await api<{ groups?: Group[] }>('/sidebar/groups', { method: 'POST', data: { groups } }); setGroups(sidebar.groups || groups); return true; }
  catch (error) { say((error as Error).message, true); await refresh(); return false; }
}
const newId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
function moveToGroup(agentId: string, groupId: string) {
  const groups = groupsOf().map(group => ({ ...group, agents: (group.agents || []).filter(item => item !== agentId) }));
  return save(groups.map(group => group.id === groupId ? { ...group, agents: [...group.agents, agentId] } : group));
}

export function groupDialog(group: Group | null = null, { withAgent = '' } = {}) {
  const agents = agentsOf().filter(agent => agent.kind !== 'main');
  pickAgentsDialog({ key: 'gd', className: 'group-dialog', people: agents, picked: group ? group.agents || [] : withAgent ? [withAgent] : [],
    title: group ? t('Edit group') : t('New group'), intro: WHAT(), name: { value: group?.name || '', placeholder: t`Marketing`, maxlength: 60 },
    avatar: agent => <Av name={agent.name} agent={agent} size="sm" />,
    sub: agent => { const inGroup = groupOfAgent(agent.id), elsewhere = inGroup && inGroup.id !== group?.id ? t`In ${inGroup.name}` : ''; return [agent.projectSlug, elsewhere].filter(Boolean).join(' · '); },
    countText: size => size === 1 ? t('1 agent') : t`${size} agents`, goText: group ? t('Save') : t('Create group'),
    submit: async ({ name: typed, members, picked, close }) => {
      const name = typed.trim(); if (!name) return;
      const id = group?.id || newId();
      const rest = groupsOf().filter(item => item.id !== id).map(item => ({ ...item, agents: (item.agents || []).filter(agent => !picked.has(agent)) }));
      const next = group ? groupsOf().map(item => item.id === id ? { id, name, agents: members } : rest.find(other => other.id === item.id)!) : [...rest, { id, name, agents: members }];
      if (await save(next)) { close(); say(group ? t('Group saved.') : t`Made the group ${name}.`); }
    } });
}

// A menu: a sheet from the bottom on a phone, a small pop-up at the pointer on a computer.
export type Item = { line: true } | { head: string } | { label: string; hint?: string; icon?: ReactNode; on?: boolean; danger?: boolean; run: () => unknown };
function Menu({ items, at, label, close }: { items: Item[]; at: At; label: string; close: () => void }) {
  const pop = !matchMedia('(max-width:760px)').matches, box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current; if (!element) return;
    element.querySelector<HTMLElement>('.m-sheet-item')?.focus();
    if (pop) { element.style.left = `${Math.max(8, Math.min(at.x, innerWidth - 308))}px`; element.style.top = `${Math.max(8, Math.min(at.y, innerHeight - element.offsetHeight - 8))}px`; }
  }, [at, pop]);
  return (
    <div className={`dialog-back m-more-sheet head-menu group-menu${pop ? ' head-menu-pop' : ''}`} onClick={event => { if (event.target === event.currentTarget) close(); }} onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      <div ref={box} className="dialog m-sheet" role="menu" aria-label={label}>
        <p className="group-menu-title">{label}</p>
        {items.map((item, index) => 'line' in item ? <hr key={index} className="group-menu-line" /> : 'head' in item ? <p key={index} className="group-menu-title">{item.head}</p>
          : <button key={index} type="button" className={`m-sheet-item${item.on ? ' on' : ''}${item.danger ? ' danger' : ''}`} role="menuitem" onClick={() => { close(); void item.run(); }}>{item.icon}<span className="m-sheet-text"><span>{item.label}</span>{item.hint ? <small>{item.hint}</small> : null}</span>{item.on ? <span className="group-tick" aria-hidden="true">✓</span> : null}</button>)}
        <button type="button" className="btn m-sheet-close" onClick={close}>{t('Close')}</button>
      </div>
    </div>
  );
}
export const menu = (items: Item[], at: At, label: string) => showOverlay(close => <Menu items={items} at={at} label={label} close={close} />);
const folderAv = <span className="av sm icon">{FOLDER_ICON}</span>;

function agentMenu(agentId: string, at: At) {
  const agent = agentsOf().find(item => item.id === agentId); if (!agent) return;
  const current = groupOfAgent(agentId), items: Item[] = groupsOf().map(group => ({ label: group.name, icon: folderAv, on: current?.id === group.id, run: () => current?.id === group.id ? null : moveToGroup(agentId, group.id) }));
  menu([{ label: t('Open profile'), icon: <Av name={agent.name} agent={agent} size="sm" />, run: () => openProfile(agentId) }, { line: true }, { head: t('Move to group') }, ...items, ...(items.length ? [{ line: true } as Item] : []),
    { label: t('New group…'), icon: folderAv, run: () => groupDialog(null, { withAgent: agentId }) },
    ...(current ? [{ label: t`Take out of ${current.name}`, run: () => moveToGroup(agentId, '') }] : [])], at, agent.name);
}

export function groupMenu(groupId: string, at: At, extra: Item[] = []) {
  const group = groupsOf().find(item => item.id === groupId); if (!group) return;
  const agents = (group.agents || []).filter(id => agentsOf().some(agent => agent.id === id));
  menu([
    { label: t('Start a meeting room with this group'), hint: agents.length ? (agents.length === 1 ? t('1 agent joins a new group chat.') : t`${agents.length} agents join a new group chat.`) : t('Add agents to the group first.'), run: async () => {
      if (!agents.length) { say(t('Add agents to the group first.'), true); return; }
      try { const room = await api<{ id: string }>('/rooms', { method: 'POST', data: { name: group.name, members: agents } }); await refresh(); nav.open?.('room', room.id); } catch (error) { say((error as Error).message, true); }
    } },
    { label: t('Edit group'), hint: t('Rename it, or pick its agents.'), run: () => groupDialog(group) },
    { line: true },
    { label: t('Delete group'), danger: true, run: async () => {
      if (!await askConfirm(`${t`Delete the group ${group.name}?`}\n\n${t('Its agents stay. They go back to the agent list.')}`, { ok: t('Delete group'), danger: true })) return;
      await save(groupsOf().filter(item => item.id !== groupId));
    } },
    ...(extra.length ? [{ line: true } as Item, ...extra] : []),
  ], at, t`Group ${group.name}`);
}

type DeleteInfo = { name: string; messages: number; live?: boolean; inUse?: boolean };
export function deleteRoomQuestion(info: DeleteInfo) {
  const busy = info.live ? t('An agent is answering in it right now; it stops.') : info.inUse ? t('It was used in the last day.') : '';
  return [t`Delete the group chat ${info.name}?`, [info.messages === 1 ? t('Its 1 message goes for good, on all your devices. The agents in it stay.') : t`Its ${info.messages} messages go for good, on all your devices. The agents in it stay.`, busy].filter(Boolean).join(' ')].join('\n\n');
}
export async function deleteRoom(roomId: string) {
  let info: DeleteInfo; try { info = await api<DeleteInfo>(`/rooms/${encodeURIComponent(roomId)}/delete-info`); } catch (error) { say((error as Error).message, true); return false; }
  if (!await askConfirm(deleteRoomQuestion(info), { ok: t('Delete group chat'), danger: true })) return false;
  try { await api(`/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' }); } catch (error) { say((error as Error).message, true); return false; }
  if (decodeURIComponent(location.hash).startsWith(`#/room/${roomId}`)) nav.open?.('main'); else await refresh();
  say(t`Deleted ${info.name}.`);
  return true;
}
function roomMenu(roomId: string, at: At) {
  const room = (snap()?.rooms || []).find(item => item.id === roomId); if (!room) return;
  menu([{ label: t('Delete group chat'), hint: t('Its messages go for good, on all your devices.'), danger: true, run: () => deleteRoom(roomId) }], at, room.name);
}

// Right click, a long press on a phone, a group's ... button and New group, wherever they are drawn.
let wired = false;
export function initGroups() {
  if (wired) return; wired = true;
  const rowId = (target: EventTarget | null, kind: string, open: string) => { const row = (target as Element | null)?.closest?.<HTMLElement>(`.drag-row[data-drag-kind="${kind}"], .m-row[data-open="${open}"]`); return row ? row.dataset.dragId || row.dataset.id || '' : ''; };
  const agentRow = (target: EventTarget | null) => rowId(target, 'agents', 'specialist'), roomRow = (target: EventTarget | null) => rowId(target, 'rooms', 'room');
  const menuFor = (target: EventTarget | null, at: At) => { const agent = agentRow(target); if (agent) { agentMenu(agent, at); return; } const room = roomRow(target); if (room) roomMenu(room, at); };
  document.addEventListener('contextmenu', event => { if (!agentRow(event.target) && !roomRow(event.target)) return; event.preventDefault(); menuFor(event.target, { x: event.clientX, y: event.clientY }); });
  let hold = 0, held = false;
  const cancel = () => { if (hold) { clearTimeout(hold); hold = 0; } };
  document.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse') return; const target = event.target; if (!agentRow(target) && !roomRow(target)) return;
    const at = { x: event.clientX, y: event.clientY }; held = false;
    hold = window.setTimeout(() => { held = true; hold = 0; navigator.vibrate?.(10); menuFor(target, at); }, 520);
  });
  document.addEventListener('pointerup', cancel); document.addEventListener('pointercancel', cancel);
  document.addEventListener('pointermove', event => { if (hold && (Math.abs(event.movementX) > 6 || Math.abs(event.movementY) > 6)) cancel(); });
  document.addEventListener('click', event => { if (held && (agentRow(event.target) || roomRow(event.target))) { held = false; event.preventDefault(); event.stopPropagation(); } }, true);
  document.addEventListener('click', event => {
    const target = event.target as Element, more = target.closest?.<HTMLElement>('[data-action="group-menu"]'), add = target.closest?.('[data-action="group-new"]');
    if (!more && !add) return; event.preventDefault(); event.stopPropagation();
    if (add) { document.querySelector('.dialog-back.m-more-sheet')?.remove(); groupDialog(); return; }
    const box = more!.getBoundingClientRect(); groupMenu(more!.dataset.group || '', { x: box.left, y: box.bottom + 4 });
  }, true);
}
