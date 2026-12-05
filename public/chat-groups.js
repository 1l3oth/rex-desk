import { t } from './i18n.js';
import { pickAgentsDialog } from './chat-pick-agents.js';
import { askConfirm } from './confirm.js';
import { esc } from './html.js';
// Groups: the person's own folders in the agent list ("Marketing", "Shop", "Study"). Any agent, of any project or none, sits in
// at most one group; a deleted group's agents go back to the list. Saved with the sidebar's order and pins (/sidebar/groups),
// so they follow the same sync. A group is not a chat: its menu can start a meeting room with its agents.
export const FOLDER = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const MORE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
export const WHAT = () => t('A group is a folder in your agent list. Put any agents in it; it is not a chat.');

export const groupsOf = ui => (ui?.snap?.sidebar?.groups || []).filter(group => group && group.id && group.name);
// The group an agent is in, if any.
export const groupOfAgent = (ui, id) => groupsOf(ui).find(group => (group.agents || []).includes(id)) || null;
// The groups with the agents that still exist, in the person's order, and the agents in no group.
export function sortIntoGroups(ui, agents) {
  const known = new Map(agents.map(agent => [agent.id, agent])), placed = new Set();
  const groups = groupsOf(ui).map(group => ({ ...group, list: (group.agents || []).filter(id => known.has(id) && !placed.has(id) && placed.add(id)).map(id => known.get(id)) }));
  return { groups, rest: agents.filter(agent => !placed.has(agent.id)) };
}
// The heading of a group in the list: it folds (remembered on this computer), and its ⋯ opens the group's menu.
export function groupHeadHtml(key, group, count, shut, foldable = true) {
  return `<div class="group-head"><button type="button" class="sub-sec group-sec${shut ? ' shut' : ''}" ${foldable ? `data-action="sec-toggle" data-sec="${esc(key)}" aria-expanded="${!shut}"` : 'tabindex="-1"'}>${foldable ? '<span class="chev" aria-hidden="true">▾</span>' : ''}<span class="group-icon">${FOLDER}</span><span class="group-name">${esc(group.name)}</span><span class="cnt">${count}</span></button>`
    + `<button type="button" class="group-more" data-action="group-menu" data-group="${esc(group.id)}" title="${t`Group options`}" aria-label="${t`Options for the group ${esc(group.name)}`}">${MORE}</button></div>`;
}
export const groupEmptyHtml = () => `<p class="rail-empty group-empty">${t`No agents in this group yet. Use Move to group in an agent's menu, or Edit group.`}</p>`;
// The plain "New group" action at the top of the agent list. With no groups yet, one line says what a group is.
export const newGroupHtml = ui => `<div class="group-new-row"><button type="button" class="group-new" data-action="group-new">${FOLDER}<span>${t`New group`}</span></button>${groupsOf(ui).length ? '' : `<p class="group-what">${WHAT()}</p>`}</div>`;

async function save(ctx, groups) {
  const { ui, api, renderAll, toast } = ctx;
  ui.snap.sidebar = { ...(ui.snap.sidebar || {}), groups }; renderAll();
  try { ui.snap.sidebar = await api('/sidebar/groups', { method: 'POST', data: { groups } }); renderAll(); return true; }
  catch (error) { toast(error.message, true); return false; }
}
const newId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const others = (ui, id) => groupsOf(ui).map(group => ({ ...group, agents: (group.agents || []).filter(item => item !== id) }));
// Moves an agent into a group (out of any other), or out of every group when groupId is empty.
export function moveToGroup(ctx, agentId, groupId) {
  const groups = others(ctx.ui, agentId).map(group => group.id === groupId ? { ...group, agents: [...group.agents, agentId] } : group);
  return save(ctx, groups);
}

// New group, and Edit group: a name and the agents in it. An agent picked here leaves the group it was in.
export function groupDialog(ctx, group = null, { withAgent = '' } = {}) {
  const { ui, avatar, toast } = ctx, agents = (ui.snap.specialists || []).filter(agent => agent.kind !== 'main');
  pickAgentsDialog({ key: 'gd', className: 'group-dialog', esc, people: agents, picked: group ? group.agents || [] : withAgent ? [withAgent] : [],
    title: group ? t('Edit group') : t('New group'), intro: WHAT(), name: { value: group?.name || '', placeholder: t`Marketing`, maxlength: 60 },
    avatar: agent => avatar({ name: agent.name, agent, size: 'sm' }),
    sub: agent => { const inGroup = groupOfAgent(ui, agent.id), elsewhere = inGroup && inGroup.id !== group?.id ? t`In ${inGroup.name}` : ''; return [agent.projectSlug, elsewhere].filter(Boolean).join(' · '); },
    countText: size => size === 1 ? t('1 agent') : t`${size} agents`, goText: group ? t('Save') : t('Create group'),
    submit: async ({ name: typed, members, picked, close }) => {
      const name = typed.trim(); if (!name) return;
      const id = group?.id || newId();
      const rest = groupsOf(ui).filter(item => item.id !== id).map(item => ({ ...item, agents: (item.agents || []).filter(agent => !picked.has(agent)) }));
      const next = group ? groupsOf(ui).map(item => item.id === id ? { id, name, agents: members } : rest.find(other => other.id === item.id)) : [...rest, { id, name, agents: members }];
      if (await save(ctx, next)) { close(); toast(group ? t('Group saved.') : t`Made the group ${name}.`); }
    } });
}

// A small menu: a sheet from the bottom on a phone, a pop-up beside the pointer on a computer (same look as the chat's More).
function menu(items, at, label) {
  document.querySelector('.dialog-back.m-more-sheet')?.remove();
  const back = document.createElement('div'), pop = !matchMedia('(max-width:760px)').matches;
  back.className = `dialog-back m-more-sheet head-menu group-menu${pop ? ' head-menu-pop' : ''}`;
  back.innerHTML = `<div class="dialog m-sheet" role="menu" aria-label="${esc(label)}"><p class="group-menu-title">${esc(label)}</p>${items.map((item, index) => item.line ? '<hr class="group-menu-line">' : `<button type="button" class="m-sheet-item${item.on ? ' on' : ''}${item.danger ? ' danger' : ''}" role="menuitem" data-menu-item="${index}">${item.icon || ''}<span class="m-sheet-text"><span>${esc(item.label)}</span>${item.hint ? `<small>${esc(item.hint)}</small>` : ''}</span>${item.on ? '<span class="group-tick" aria-hidden="true">✓</span>' : ''}</button>`).join('')}<button type="button" class="btn m-sheet-close">${t`Close`}</button></div>`;
  document.body.append(back);
  if (pop) { const box = back.firstElementChild, height = box.offsetHeight; box.style.left = `${Math.max(8, Math.min(at.x, innerWidth - 308))}px`; box.style.top = `${Math.max(8, Math.min(at.y, innerHeight - height - 8))}px`; }
  back.addEventListener('click', event => {
    const button = event.target.closest('[data-menu-item]');
    if (event.target === back || event.target.closest('.m-sheet-close') || button) back.remove();
    if (button) items[Number(button.dataset.menuItem)].run();
  });
  back.addEventListener('keydown', event => { if (event.key === 'Escape') back.remove(); });
  back.querySelector('[data-menu-item]')?.focus();
}

// An agent's menu (right-click on a computer, long press on a phone): Move to group, with every group, a new one, or out again.
export function agentMenu(ctx, agentId, at) {
  const { ui } = ctx, agent = (ui.snap.specialists || []).find(item => item.id === agentId); if (!agent) return;
  const current = groupOfAgent(ui, agentId), items = groupsOf(ui).map(group => ({ label: group.name, icon: `<span class="av sm icon">${FOLDER}</span>`, on: current?.id === group.id, run: () => current?.id === group.id ? null : moveToGroup(ctx, agentId, group.id) }));
  menu([...items, ...(items.length ? [{ line: true }] : []),
    { label: t('New group…'), icon: `<span class="av sm icon">${FOLDER}</span>`, run: () => groupDialog(ctx, null, { withAgent: agentId }) },
    ...(current ? [{ label: t`Take out of ${current.name}`, run: () => moveToGroup(ctx, agentId, '') }] : [])], at, t`Move ${agent.name} to group`);
}

// A group's menu: start a meeting room with its agents, edit it, or delete it (its agents stay).
export function groupMenu(ctx, groupId, at) {
  const { ui, api, refresh, open, toast } = ctx, group = groupsOf(ui).find(item => item.id === groupId); if (!group) return;
  const agents = (group.agents || []).filter(id => (ui.snap.specialists || []).some(agent => agent.id === id));
  menu([
    { label: t('Start a meeting room with this group'), hint: agents.length ? (agents.length === 1 ? t('1 agent joins a new group chat.') : t`${agents.length} agents join a new group chat.`) : t('Add agents to the group first.'), run: async () => {
      if (!agents.length) { toast(t('Add agents to the group first.'), true); return; }
      try { const room = await api('/rooms', { method: 'POST', data: { name: group.name, members: agents } }); await refresh(); open('room', room.id); } catch (error) { toast(error.message, true); }
    } },
    { label: t('Edit group'), hint: t('Rename it, or pick its agents.'), run: () => groupDialog(ctx, group) },
    { line: true },
    { label: t('Delete group'), danger: true, run: async () => {
      if (!await askConfirm(`${t`Delete the group ${group.name}?`}\n\n${t('Its agents stay. They go back to the agent list.')}`,{ ok: t('Delete group'), danger: true })) return;
      await save(ctx, groupsOf(ui).filter(item => item.id !== groupId));
    } },
  ], at, t`Group ${group.name}`);
}

// The words of the delete question, from what the room holds (server: rooms.deleteInfo). A room in use gets a plain warning.
export function deleteRoomQuestion(info) {
  const busy = info.live ? t('An agent is answering in it right now; it stops.') : info.inUse ? t('It was used in the last day.') : '';
  return [t`Delete the group chat ${info.name}?`, [info.messages === 1 ? t('Its 1 message goes for good, on all your devices. The agents in it stay.') : t`Its ${info.messages} messages go for good, on all your devices. The agents in it stay.`, busy].filter(Boolean).join(' ')].join('\n\n');
}
// Deleting a group chat: asks first (naming what goes), then deletes it everywhere; an open one closes to Rex Agent.
export async function deleteRoom(ctx, roomId) {
  const { ui, api, refresh, open, toast } = ctx;
  let info; try { info = await api(`/rooms/${encodeURIComponent(roomId)}/delete-info`); } catch (error) { toast(error.message, true); return false; }
  if (!await askConfirm(deleteRoomQuestion(info), { ok: t('Delete group chat'), danger: true })) return false;
  try { await api(`/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' }); } catch (error) { toast(error.message, true); return false; }
  if (ui.view?.type === 'room' && ui.view.id === roomId) open('main'); else await refresh();
  toast(t`Deleted ${info.name}.`);
  return true;
}
// A group chat's menu (right-click on a computer, long press on a phone).
export function roomMenu(ctx, roomId, at) {
  const room = (ctx.ui.snap.rooms || []).find(item => item.id === roomId); if (!room) return;
  menu([{ label: t('Delete group chat'), hint: t('Its messages go for good, on all your devices.'), danger: true, run: () => deleteRoom(ctx, roomId) }], at, room.name);
}

// Right-click and long press on an agent row open its menu, and on a group chat row the chat's menu; a group's ⋯ opens the
// group menu; New group opens the dialog.
export function initGroups(ctx) {
  if (initGroups.done) return; initGroups.done = true;
  const agentRow = target => { const row = target.closest?.('.drag-row[data-drag-kind="agents"], .m-row[data-open="specialist"]'); return row ? row.dataset.dragId || row.dataset.id : ''; };
  const roomRow = target => { const row = target.closest?.('.drag-row[data-drag-kind="rooms"], .m-row[data-open="room"]'); return row ? row.dataset.dragId || row.dataset.id : ''; };
  const menuFor = (target, at) => { const agent = agentRow(target); if (agent) { agentMenu(ctx, agent, at); return true; } const room = roomRow(target); if (room) { roomMenu(ctx, room, at); return true; } return false; };
  document.addEventListener('contextmenu', event => { if (!agentRow(event.target) && !roomRow(event.target)) return; event.preventDefault(); menuFor(event.target, { x: event.clientX, y: event.clientY }); });
  let hold = null, held = false;
  document.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse') return; const target = event.target; if (!agentRow(target) && !roomRow(target)) return;
    const at = { x: event.clientX, y: event.clientY }; held = false;
    hold = setTimeout(() => { held = true; hold = null; navigator.vibrate?.(10); menuFor(target, at); }, 520);
  });
  const cancel = () => { if (hold) { clearTimeout(hold); hold = null; } };
  document.addEventListener('pointerup', cancel); document.addEventListener('pointercancel', cancel);
  document.addEventListener('pointermove', event => { if (hold && (Math.abs(event.movementX) > 6 || Math.abs(event.movementY) > 6)) cancel(); });
  // The tap that ended a long press does not also open the chat.
  document.addEventListener('click', event => { if (held && (agentRow(event.target) || roomRow(event.target))) { held = false; event.preventDefault(); event.stopPropagation(); } }, true);
  document.addEventListener('click', event => {
    const more = event.target.closest?.('[data-action="group-menu"]'), add = event.target.closest?.('[data-action="group-new"]');
    if (!more && !add) return; event.preventDefault(); event.stopPropagation();
    if (add) { document.querySelector('.dialog-back.m-more-sheet')?.remove(); groupDialog(ctx); return; }
    const box = more.getBoundingClientRect(); groupMenu(ctx, more.dataset.group, { x: box.left, y: box.bottom + 4 });
  }, true);
}
