import { t } from '../../../public/i18n.js';
import { pickAgentsDialog } from './pick-agents.ts';
import { askConfirm } from '../../../public/confirm.js';
import { esc } from '../../../public/html.js';
export const FOLDER = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const MORE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
export const WHAT = () => t('A group is a folder in your agent list. Put any agents in it; it is not a chat.');

export const groupsOf = (ui: any) => (ui?.snap?.sidebar?.groups || []).filter((group: any) => group && group.id && group.name);
export const groupOfAgent = (ui: any, id: any) => groupsOf(ui).find((group: any) => (group.agents || []).includes(id)) || null;
export function sortIntoGroups(ui: any, agents: any) {
  const known = new Map(agents.map((agent: any) => [agent.id, agent])), placed = new Set();
  const groups = groupsOf(ui).map((group: any) => ({ ...group, list: (group.agents || []).filter((id: any) => known.has(id) && !placed.has(id) && placed.add(id)).map((id: any) => known.get(id)) }));
  return { groups, rest: agents.filter((agent: any) => !placed.has(agent.id)) };
}
export function groupHeadHtml(key: any, group: any, count: any, shut: any, foldable = true) {
  return `<div class="group-head"><button type="button" class="sub-sec group-sec${shut ? ' shut' : ''}" ${foldable ? `data-action="sec-toggle" data-sec="${esc(key)}" aria-expanded="${!shut}"` : 'tabindex="-1"'}>${foldable ? '<span class="chev" aria-hidden="true">▾</span>' : ''}<span class="group-icon">${FOLDER}</span><span class="group-name">${esc(group.name)}</span><span class="cnt">${count}</span></button>`
    + `<button type="button" class="group-more" data-action="group-menu" data-group="${esc(group.id)}" title="${t`Group options`}" aria-label="${t`Options for the group ${esc(group.name)}`}">${MORE}</button></div>`;
}
export const groupEmptyHtml = () => `<p class="rail-empty group-empty">${t`No agents in this group yet. Use Move to group in an agent's menu, or Edit group.`}</p>`;
export const newGroupHtml = (ui: any) => `<div class="group-new-row"><button type="button" class="group-new" data-action="group-new">${FOLDER}<span>${t`New group`}</span></button>${groupsOf(ui).length ? '' : `<p class="group-what">${WHAT()}</p>`}</div>`;

async function save(ctx: any, groups: any) {
  const { ui, api, renderAll, toast } = ctx;
  ui.snap.sidebar = { ...(ui.snap.sidebar || {}), groups }; renderAll();
  try { ui.snap.sidebar = await api('/sidebar/groups', { method: 'POST', data: { groups } }); renderAll(); return true; }
  catch (error) { toast((error as any).message, true); return false; }
}
const newId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const others = (ui: any, id: any) => groupsOf(ui).map((group: any) => ({ ...group, agents: (group.agents || []).filter((item: any) => item !== id) }));
export function moveToGroup(ctx: any, agentId: any, groupId: any) {
  const groups = others(ctx.ui, agentId).map((group: any) => group.id === groupId ? { ...group, agents: [...group.agents, agentId] } : group);
  return save(ctx, groups);
}

export function groupDialog(ctx: any, group = null, { withAgent = '' } = {}) {
  const { ui, avatar, toast } = ctx, agents = (ui.snap.specialists || []).filter((agent: any) => agent.kind !== 'main');
  pickAgentsDialog({ key: 'gd', className: 'group-dialog', esc, people: agents, picked: group ? (group as any).agents || [] : withAgent ? [withAgent] : [],
    title: group ? t('Edit group') : t('New group'), intro: WHAT(), name: { value: (group as any)?.name || '', placeholder: t`Marketing`, maxlength: 60 },
    avatar: (agent: any) => avatar({ name: agent.name, agent, size: 'sm' }),
    sub: (agent: any) => { const inGroup = groupOfAgent(ui, agent.id), elsewhere = inGroup && inGroup.id !== (group as any)?.id ? t`In ${inGroup.name}` : ''; return [agent.projectSlug, elsewhere].filter(Boolean).join(' · '); },
    countText: (size: any) => size === 1 ? t('1 agent') : t`${size} agents`, goText: group ? t('Save') : t('Create group'),
    submit: async ({ name: typed, members, picked, close }: any) => {
      const name = typed.trim(); if (!name) return;
      const id = (group as any)?.id || newId();
      const rest = groupsOf(ui).filter((item: any) => item.id !== id).map((item: any) => ({ ...item, agents: (item.agents || []).filter((agent: any) => !picked.has(agent)) }));
      const next = group ? groupsOf(ui).map((item: any) => item.id === id ? { id, name, agents: members } : rest.find((other: any) => other.id === item.id)) : [...rest, { id, name, agents: members }];
      if (await save(ctx, next)) { close(); toast(group ? t('Group saved.') : t`Made the group ${name}.`); }
    } });
}

function menu(items: any, at: any, label: any) {
  document.querySelector('.dialog-back.m-more-sheet')?.remove();
  const back = document.createElement('div'), pop = !matchMedia('(max-width:760px)').matches;
  back.className = `dialog-back m-more-sheet head-menu group-menu${pop ? ' head-menu-pop' : ''}`;
  back.innerHTML = `<div class="dialog m-sheet" role="menu" aria-label="${esc(label)}"><p class="group-menu-title">${esc(label)}</p>${items.map((item: any, index: any) => item.line ? '<hr class="group-menu-line">' : `<button type="button" class="m-sheet-item${item.on ? ' on' : ''}${item.danger ? ' danger' : ''}" role="menuitem" data-menu-item="${index}">${item.icon || ''}<span class="m-sheet-text"><span>${esc(item.label)}</span>${item.hint ? `<small>${esc(item.hint)}</small>` : ''}</span>${item.on ? '<span class="group-tick" aria-hidden="true">✓</span>' : ''}</button>`).join('')}<button type="button" class="btn m-sheet-close">${t`Close`}</button></div>`;
  document.body.append(back);
  if (pop) { const box = back.firstElementChild, height = (box as any).offsetHeight; (box as any).style.left = `${Math.max(8, Math.min(at.x, innerWidth - 308))}px`; (box as any).style.top = `${Math.max(8, Math.min(at.y, innerHeight - height - 8))}px`; }
  back.addEventListener('click', event => {
    const button = (event.target as any).closest('[data-menu-item]');
    if (event.target === back || (event.target as any).closest('.m-sheet-close') || button) back.remove();
    if (button) items[Number(button.dataset.menuItem)].run();
  });
  back.addEventListener('keydown', event => { if (event.key === 'Escape') back.remove(); });
  (back.querySelector('[data-menu-item]') as any)?.focus();
}

export function agentMenu(ctx: any, agentId: any, at: any) {
  const { ui } = ctx, agent = (ui.snap.specialists || []).find((item: any) => item.id === agentId); if (!agent) return;
  const current = groupOfAgent(ui, agentId), items = groupsOf(ui).map((group: any) => ({ label: group.name, icon: `<span class="av sm icon">${FOLDER}</span>`, on: current?.id === group.id, run: () => current?.id === group.id ? null : moveToGroup(ctx, agentId, group.id) }));
  menu([...items, ...(items.length ? [{ line: true }] : []),
    { label: t('New group…'), icon: `<span class="av sm icon">${FOLDER}</span>`, run: () => groupDialog(ctx, null, { withAgent: agentId }) },
    ...(current ? [{ label: t`Take out of ${current.name}`, run: () => moveToGroup(ctx, agentId, '') }] : [])], at, t`Move ${agent.name} to group`);
}

export function groupMenu(ctx: any, groupId: any, at: any) {
  const { ui, api, refresh, open, toast } = ctx, group = groupsOf(ui).find((item: any) => item.id === groupId); if (!group) return;
  const agents = (group.agents || []).filter((id: any) => (ui.snap.specialists || []).some((agent: any) => agent.id === id));
  menu([
    { label: t('Start a meeting room with this group'), hint: agents.length ? (agents.length === 1 ? t('1 agent joins a new group chat.') : t`${agents.length} agents join a new group chat.`) : t('Add agents to the group first.'), run: async () => {
      if (!agents.length) { toast(t('Add agents to the group first.'), true); return; }
      try { const room = await api('/rooms', { method: 'POST', data: { name: group.name, members: agents } }); await refresh(); open('room', room.id); } catch (error) { toast((error as any).message, true); }
    } },
    { label: t('Edit group'), hint: t('Rename it, or pick its agents.'), run: () => groupDialog(ctx, group) },
    { line: true },
    { label: t('Delete group'), danger: true, run: async () => {
      if (!await askConfirm(`${t`Delete the group ${group.name}?`}\n\n${t('Its agents stay. They go back to the agent list.')}`,{ ok: t('Delete group'), danger: true })) return;
      await save(ctx, groupsOf(ui).filter((item: any) => item.id !== groupId));
    } },
  ], at, t`Group ${group.name}`);
}

export function deleteRoomQuestion(info: any) {
  const busy = info.live ? t('An agent is answering in it right now; it stops.') : info.inUse ? t('It was used in the last day.') : '';
  return [t`Delete the group chat ${info.name}?`, [info.messages === 1 ? t('Its 1 message goes for good, on all your devices. The agents in it stay.') : t`Its ${info.messages} messages go for good, on all your devices. The agents in it stay.`, busy].filter(Boolean).join(' ')].join('\n\n');
}
export async function deleteRoom(ctx: any, roomId: any) {
  const { ui, api, refresh, open, toast } = ctx;
  let info; try { info = await api(`/rooms/${encodeURIComponent(roomId)}/delete-info`); } catch (error) { toast((error as any).message, true); return false; }
  if (!await askConfirm(deleteRoomQuestion(info), { ok: t('Delete group chat'), danger: true })) return false;
  try { await api(`/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' }); } catch (error) { toast((error as any).message, true); return false; }
  if (ui.view?.type === 'room' && ui.view.id === roomId) open('main'); else await refresh();
  toast(t`Deleted ${info.name}.`);
  return true;
}
export function roomMenu(ctx: any, roomId: any, at: any) {
  const room = (ctx.ui.snap.rooms || []).find((item: any) => item.id === roomId); if (!room) return;
  menu([{ label: t('Delete group chat'), hint: t('Its messages go for good, on all your devices.'), danger: true, run: () => deleteRoom(ctx, roomId) }], at, room.name);
}

export function initGroups(ctx: any) {
  if ((initGroups as any).done) return; (initGroups as any).done = true;
  const agentRow = (target: any) => { const row = target.closest?.('.drag-row[data-drag-kind="agents"], .m-row[data-open="specialist"]'); return row ? row.dataset.dragId || row.dataset.id : ''; };
  const roomRow = (target: any) => { const row = target.closest?.('.drag-row[data-drag-kind="rooms"], .m-row[data-open="room"]'); return row ? row.dataset.dragId || row.dataset.id : ''; };
  const menuFor = (target: any, at: any) => { const agent = agentRow(target); if (agent) { agentMenu(ctx, agent, at); return true; } const room = roomRow(target); if (room) { roomMenu(ctx, room, at); return true; } return false; };
  document.addEventListener('contextmenu', event => { if (!agentRow(event.target) && !roomRow(event.target)) return; event.preventDefault(); menuFor(event.target, { x: event.clientX, y: event.clientY }); });
  let hold: any = null, held = false;
  document.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse') return; const target = event.target; if (!agentRow(target) && !roomRow(target)) return;
    const at = { x: event.clientX, y: event.clientY }; held = false;
    hold = setTimeout(() => { held = true; hold = null; navigator.vibrate?.(10); menuFor(target, at); }, 520);
  });
  const cancel: any = () => { if (hold) { clearTimeout(hold); hold = null; } };
  document.addEventListener('pointerup', cancel); document.addEventListener('pointercancel', cancel);
  document.addEventListener('pointermove', event => { if (hold && (Math.abs(event.movementX) > 6 || Math.abs(event.movementY) > 6)) cancel(); });
  // The tap that ended a long press does not also open the chat.
  document.addEventListener('click', event => { if (held && (agentRow(event.target) || roomRow(event.target))) { held = false; event.preventDefault(); event.stopPropagation(); } }, true);
  document.addEventListener('click', event => {
    const more = (event.target as any).closest?.('[data-action="group-menu"]'), add = (event.target as any).closest?.('[data-action="group-new"]');
    if (!more && !add) return; event.preventDefault(); event.stopPropagation();
    if (add) { document.querySelector('.dialog-back.m-more-sheet')?.remove(); groupDialog(ctx); return; }
    const box = more.getBoundingClientRect(); groupMenu(ctx, more.dataset.group, { x: box.left, y: box.bottom + 4 });
  }, true);
}
