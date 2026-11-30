import { t } from './i18n.js';
import { flip, press } from './pin-motion.js';
import { sortIntoGroups, groupHeadHtml, groupEmptyHtml, newGroupHtml } from './chat-groups.js';
// The sidebar's lists of agents and group chats: the person's own order and pins (dragged, or Alt+Up/Down), saved with their
// workspace so every computer shows the same. Agents are grouped: pinned, then one team per project on this computer, then other
// computers (dimmed, and the group folds away). A filter box finds an agent by name or project.
const PIN = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/></svg>';
const here = agent => agent.status?.state !== 'offline' && !agent.remote;

// The person's order: pinned ones in pin order, then the rest in their dragged order, then anything new by name.
function arrange(items, saved = {}) {
  const pins = (saved.pins || []).filter(id => items.some(item => item.id === id));
  const rank = new Map((saved.order || []).map((id, index) => [id, index]));
  const byOrder = (left, right) => (rank.has(left.id) ? rank.get(left.id) : 1e6) - (rank.has(right.id) ? rank.get(right.id) : 1e6) || String(left.name).localeCompare(String(right.name));
  return { pinned: pins.map(id => items.find(item => item.id === id)), rest: items.filter(item => !pins.includes(item.id)).sort(byOrder), pins };
}

const rowHtml = (ctx, kind, item, inner, pinned, search = '', state = '') => {
  const { esc } = ctx;
  return `<div class="drag-row${pinned ? ' pinned' : ''}" draggable="true" data-drag-kind="${kind}" data-drag-id="${esc(item.id)}" data-search="${esc(search.toLowerCase())}"${kind === 'agents' ? ` data-state="${state}"` : ''}>${inner}`
    + `<button type="button" class="pin-btn${pinned ? ' on' : ''}" data-action="pin-toggle" data-kind="${kind}" data-id="${esc(item.id)}" title="${pinned ? t('Unpin') : t('Pin to the top')}" aria-label="${pinned ? t`Unpin ${esc(item.name)}` : t`Pin ${esc(item.name)} to the top`}" aria-pressed="${pinned}">${PIN}</button></div>`;
};
// While a search or state filter is on, folded teams open so a match inside one shows; the saved fold is not changed, so
// clearing the filter brings each team back as it was (0.0.135 review).
export const filtering = ui => Boolean(ui?.agentFilter || ui?.agentState);
const folded = (ctx, key) => !(key.startsWith('team-') || key.startsWith('group-') || key === 'agents-away') || !filtering(ctx.ui) ? Boolean(ctx.isCollapsed?.(key)) : false;
const subhead = (ctx, key, title, count, foldable) => {
  const shut = foldable && folded(ctx, key);
  return `<button type="button" class="sub-sec${shut ? ' shut' : ''}" ${foldable ? `data-action="sec-toggle" data-sec="${key}" aria-expanded="${!shut}"` : 'tabindex="-1"'} data-drop-pin="${key === 'pinned-agents' || key === 'pinned-rooms' ? 'yes' : ''}">${foldable ? '<span class="chev" aria-hidden="true">▾</span>' : ''}${title}<span class="cnt">${count}</span></button>`;
};

// The agents of one project work as its team ("Team Orbit"); agents with no code project come last, as Other agents.
export const teamName = slug => String(slug || '').split(/[-_\s]+/).filter(Boolean).map(word => word.length <= 3 && word === word.toUpperCase() ? word : word[0].toUpperCase() + word.slice(1)).join(' ');
const teams = list => {
  const groups = new Map();
  for (const agent of list) { const slug = agent.projectSlug || ''; if (!groups.has(slug)) groups.set(slug, []); groups.get(slug).push(agent); }
  return [...groups].sort(([left], [right]) => (left === '') - (right === '') || teamName(left).localeCompare(teamName(right)));
};
// The status chips (L122): Working, Needs you, Stopped, each with how many are in it. One is on at a time; pressing it
// again shows every agent. A state no agent is in is dimmed and cannot be picked.
export function stateChipsHtml(ctx, states) {
  const on = ctx.ui.agentState || '', count = state => states.filter(item => item === state).length;
  const chip = (state, label) => `<button type="button" class="state-chip${on === state ? ' on' : ''}" data-rail-state="${state}" aria-pressed="${on === state}"${count(state) || on === state ? '' : ' disabled'}>${label}<span>${count(state)}</span></button>`;
  return `<div class="rail-states" role="group" aria-label="${t`Show agents`}">${chip('working', t('Working'))}${chip('waiting', t('Needs you'))}${chip('stopped', t('Stopped'))}</div>`;
}
// Search and the status filter are rarely used, so they sit as two small icons in the Agents header and open on a click; the
// list of agents keeps the room. One that is in use (text typed, a state on) stays open and its icon shows it is on.
const SEARCH_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>';
const FILTER_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>';
export const searchOpen = ui => Boolean(ui.agentSearchOpen || ui.agentFilter);
export const statesOpen = ui => Boolean(ui.agentStatesOpen || ui.agentState);
export function agentToolsHtml(ctx, agents) {
  const { ui } = ctx; if (agents.length < 2 && !ui.agentFilter && !ui.agentState) return '';
  const tool = (name, icon, label, open, on) => `<button type="button" class="sec-tool${open ? ' open' : ''}${on ? ' on' : ''}" data-rail-tool="${name}" title="${label}" aria-label="${label}" aria-expanded="${open}">${icon}</button>`;
  return tool('search', SEARCH_ICON, t('Filter agents or projects'), searchOpen(ui), Boolean(ui.agentFilter)) + tool('states', FILTER_ICON, t('Show agents'), statesOpen(ui), Boolean(ui.agentState));
}
export function agentListHtml(ctx, agents, inner, stateOf = () => '') {
  // The person's groups come first after Pinned, each folding on its own; the agents in no group follow as before.
  const { ui, esc } = ctx, saved = ui.snap.sidebar?.agents || {}, { pinned, rest: unpinned } = arrange(agents, saved), { groups, rest } = sortIntoGroups(ui, unpinned);
  const search = agent => `${agent.name} ${agent.projectSlug || ''}`;
  const rows = (list, isPinned) => list.map(agent => rowHtml(ctx, 'agents', agent, inner(agent), isPinned, search(agent), stateOf(agent))).join('');
  const local = rest.filter(here), away = rest.filter(agent => !here(agent));
  // An active filter always shows, at any list size, so it can be seen and cleared (L122).
  const box = searchOpen(ui) ? `<label class="rail-filter">${SEARCH_ICON}<input type="search" data-rail-filter="agents" value="${esc(ui.agentFilter || '')}" placeholder="${t`Filter agents or projects`}" aria-label="${t`Filter agents or projects`}"></label>` : '';
  const filter = box + (statesOpen(ui) ? stateChipsHtml(ctx, agents.map(stateOf)) : '');
  const grouped = groups.map(group => { const key = `group-${group.id}`, shut = folded(ctx, key); return `${groupHeadHtml(key, group, group.list.length, shut)}${shut ? '' : group.list.length ? `<div class="drag-list" data-list="agents">${rows(group.list, false)}</div>` : groupEmptyHtml()}`; }).join('');
  return newGroupHtml(ui) + filter
    + (pinned.length ? `${subhead(ctx, 'pinned-agents', t('Pinned'), pinned.length, false)}<div class="drag-list" data-list="agents" data-pins="yes">${rows(pinned, true)}</div>` : '')
    + grouped
    + teams(local).map(([slug, list]) => { const key = `team-${slug || 'none'}`; return `${subhead(ctx, key, slug ? t`Team ${teamName(slug)}` : t('Other agents'), list.length, true)}${folded(ctx, key) ? '' : `<div class="drag-list" data-list="agents">${rows(list, false)}</div>`}`; }).join('')
    + (filter ? `<p class="rail-empty rail-none" hidden>${t`No agents match.`} <button type="button" class="rail-clear" data-rail-clear>${t`Clear`}</button></p>` : '')
    + (away.length ? `${subhead(ctx, 'agents-away', t('On other computers'), away.length, true)}${folded(ctx, 'agents-away') ? '' : `<div class="drag-list away" data-list="agents">${rows(away, false)}</div>`}` : '');
}

export function roomListHtml(ctx, rooms, inner) {
  const { ui } = ctx, { pinned, rest } = arrange(rooms, ui.snap.sidebar?.rooms || {});
  const rows = (list, isPinned) => list.map(room => rowHtml(ctx, 'rooms', room, inner(room), isPinned, room.name)).join('');
  // Open meetings first; ended ones fold away under Ended, still there to open again.
  const open = rest.filter(room => !room.endedAt), ended = rest.filter(room => room.endedAt);
  return (pinned.length ? `${subhead(ctx, 'pinned-rooms', t('Pinned'), pinned.length, false)}<div class="drag-list" data-list="rooms" data-pins="yes">${rows(pinned, true)}</div>` : '')
    + `<div class="drag-list" data-list="rooms">${rows(open, false)}</div>`
    + (ended.length ? `${subhead(ctx, 'rooms-ended', t('Ended'), ended.length, true)}${ctx.isCollapsed?.('rooms-ended') ? '' : `<div class="drag-list ended" data-list="rooms">${rows(ended, false)}</div>`}` : '');
}

// Hides the rows the filter does not match, without drawing the sidebar again (the cursor stays in the box).
export function applyFilter(root, text, state = '') {
  const words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
  for (const row of root.querySelectorAll('.drag-row[data-drag-kind="agents"]')) row.hidden = (words.length > 0 && !words.every(word => row.dataset.search.includes(word))) || Boolean(state && row.dataset.state !== state);
  // A team with nothing left to show hides its heading too, so a filtered list has no empty groups.
  for (const list of root.querySelectorAll('.drag-list[data-list="agents"]')) { const head = list.previousElementSibling; if (head?.matches('.sub-sec, .group-head')) head.hidden = ![...list.children].some(row => !row.hidden); }
  const none = root.querySelector?.('.rail-none'); if (none) none.hidden = [...root.querySelectorAll('.drag-row[data-drag-kind="agents"]')].some(row => !row.hidden);
}

// Saving: the order of every row of that kind as it shows now, and the pins.
async function save(ctx, kind, order, pins) {
  const { ui, api, renderAll, toast } = ctx;
  // The rows glide from where they were to where they go (into or out of Pinned), and the others close the gap.
  const key = element => element.matches('.drag-row') ? `${element.dataset.dragKind}:${element.dataset.dragId}` : element.dataset.sec ? `sec:${element.dataset.sec}` : '';
  flip(`.drag-row[data-drag-kind="${kind}"], .sub-sec[data-sec], .sub-sec[data-drop-pin="yes"]`, element => key(element) || (element.matches('.sub-sec') ? `head:${element.textContent.trim()}` : ''), () => { ui.snap.sidebar = { ...(ui.snap.sidebar || {}), [kind]: { order, pins } }; renderAll(); });
  if (pressed) { press(document.querySelector(`.drag-row[data-drag-kind="${pressed.kind}"][data-drag-id="${CSS.escape(pressed.id)}"] .pin-btn`)); pressed = null; }
  try { ui.snap.sidebar = await api('/sidebar', { method: 'POST', data: { kind, order, pins } }); }
  catch (error) { toast(error.message, true); }
}
const currentOrder = kind => [...document.querySelectorAll(`.drag-row[data-drag-kind="${kind}"]`)].map(row => row.dataset.dragId);
const currentPins = (ctx, kind) => [...(ctx.ui.snap.sidebar?.[kind]?.pins || [])];

let pressed = null;
export function togglePin(ctx, kind, id) {
  pressed = { kind, id };
  const pins = currentPins(ctx, kind), order = currentOrder(kind);
  void save(ctx, kind, order, pins.includes(id) ? pins.filter(item => item !== id) : [...pins, id]);
}

// Moving a row: before or after another row, into or out of the pinned list.
function move(ctx, kind, id, targetId, after, intoPins) {
  let order = currentOrder(kind).filter(item => item !== id), pins = currentPins(ctx, kind).filter(item => item !== id);
  const at = targetId ? order.indexOf(targetId) + (after ? 1 : 0) : order.length;
  order.splice(Math.max(0, at), 0, id);
  if (intoPins) { const pinAt = targetId && pins.includes(targetId) ? pins.indexOf(targetId) + (after ? 1 : 0) : pins.length; pins.splice(pinAt, 0, id); }
  void save(ctx, kind, order, pins);
}

export function initSidebarDrag(ctx) {
  if (initSidebarDrag.done) return; initSidebarDrag.done = true;
  let dragging = null;
  const clear = () => document.querySelectorAll('.drop-before,.drop-after,.drop-pin').forEach(element => element.classList.remove('drop-before', 'drop-after', 'drop-pin'));
  document.addEventListener('dragstart', event => {
    const row = event.target.closest?.('.drag-row'); if (!row) return;
    dragging = { kind: row.dataset.dragKind, id: row.dataset.dragId };
    event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', dragging.id);
    requestAnimationFrame(() => row.classList.add('dragging'));
  });
  document.addEventListener('dragend', event => { event.target.closest?.('.drag-row')?.classList.remove('dragging'); clear(); dragging = null; });
  document.addEventListener('dragover', event => {
    if (!dragging) return;
    const row = event.target.closest?.('.drag-row'), pinHead = event.target.closest?.('[data-drop-pin="yes"]'), list = event.target.closest?.('.drag-list');
    const same = element => element && (element.dataset.dragKind || element.dataset.list || element.closest('.sec')?.querySelector('.drag-list')?.dataset.list) === dragging.kind;
    if (pinHead && same(pinHead.nextElementSibling)) { event.preventDefault(); clear(); pinHead.classList.add('drop-pin'); return; }
    if (row && row.dataset.dragKind === dragging.kind && row.dataset.dragId !== dragging.id) {
      event.preventDefault(); clear();
      const box = row.getBoundingClientRect(); row.classList.add(event.clientY > box.top + box.height / 2 ? 'drop-after' : 'drop-before');
    } else if (list && list.dataset.list === dragging.kind) event.preventDefault();
  });
  document.addEventListener('drop', event => {
    if (!dragging) return;
    const row = event.target.closest?.('.drag-row'), pinHead = event.target.closest?.('[data-drop-pin="yes"]');
    event.preventDefault();
    if (pinHead) move(ctx, dragging.kind, dragging.id, '', true, true);
    else if (row && row.dataset.dragKind === dragging.kind && row.dataset.dragId !== dragging.id) {
      const after = row.classList.contains('drop-after'), intoPins = Boolean(row.closest('[data-pins="yes"]'));
      move(ctx, dragging.kind, dragging.id, row.dataset.dragId, after, intoPins);
    }
    clear(); dragging = null;
  });
  // Alt+Up / Alt+Down moves the row that has focus, for the keyboard.
  document.addEventListener('keydown', event => {
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const row = document.activeElement?.closest?.('.drag-row'); if (!row) return;
    event.preventDefault();
    const rows = [...document.querySelectorAll(`.drag-row[data-drag-kind="${row.dataset.dragKind}"]`)], index = rows.indexOf(row), target = rows[index + (event.key === 'ArrowUp' ? -1 : 1)];
    if (!target) return;
    const id = row.dataset.dragId;
    move(ctx, row.dataset.dragKind, id, target.dataset.dragId, event.key === 'ArrowDown', Boolean(target.closest('[data-pins="yes"]')));
    requestAnimationFrame(() => document.querySelector(`.drag-row[data-drag-id="${CSS.escape(id)}"] .item`)?.focus());
  });
  document.addEventListener('focusin', event => { ctx.ui.filterFocused = Boolean(event.target.closest?.('[data-rail-filter]')); });
  document.addEventListener('input', event => {
    const box = event.target.closest?.('[data-rail-filter]'); if (!box) return;
    // Typing the first letter or clearing the last one draws the list again, so folded teams open while searching and fold back
    // after; the box keeps the cursor (filterFocused).
    const was = filtering(ctx.ui); ctx.ui.agentFilter = box.value;
    if (was !== filtering(ctx.ui)) { ctx.ui.filterFocused = true; ctx.renderAll(); } else applyFilter(document, box.value, ctx.ui.agentState);
  });
  // The search and filter icons in the Agents header open and close their row; an open search box takes the cursor, and
  // closing one that is in use clears it, so nothing stays filtered out of sight.
  document.addEventListener('click', event => {
    const tool = event.target.closest?.('[data-rail-tool]'); if (!tool) return;
    const ui = ctx.ui;
    const search = tool.dataset.railTool === 'search', open = search ? !searchOpen(ui) : !statesOpen(ui);
    if (search) { ui.agentSearchOpen = open; if (!open) ui.agentFilter = ''; }
    else { ui.agentStatesOpen = open; if (!open) ui.agentState = ''; }
    ctx.renderAll();
    if (search && open) document.querySelector('[data-rail-filter="agents"]')?.focus();
  });
  // Escape in an empty search box closes it again.
  document.addEventListener('keydown', event => {
    const box = event.target.closest?.('[data-rail-filter="agents"]'); if (!box || event.key !== 'Escape' || box.value) return;
    ctx.ui.agentSearchOpen = false; ctx.ui.filterFocused = false; ctx.renderAll();
    document.querySelector('[data-rail-tool="search"]')?.focus();
  });
  // A status chip: one at a time; the one that is on turns it off again.
  document.addEventListener('click', event => {
    const chip = event.target.closest?.('[data-rail-state]'); if (!chip) return;
    const state = chip.dataset.railState; ctx.ui.agentState = ctx.ui.agentState === state ? '' : state;
    ctx.renderAll();
  });
  // Clear under an empty result: every agent shows again, the name filter and the status chip both off.
  document.addEventListener('click', event => {
    if (!event.target.closest?.('[data-rail-clear]')) return;
    ctx.ui.agentFilter = ''; ctx.ui.agentState = ''; ctx.ui.chatFilter = '';
    ctx.renderAll();
  });
}
