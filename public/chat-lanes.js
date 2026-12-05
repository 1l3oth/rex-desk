import { t, locale } from './i18n.js';
import { cloneTagHtml } from './chat-shadow.js';
// The Lanes and Tree views of the Tasks page (L127), and the pieces list on a task page.
// Lanes: each agent's line in the order agents read it (snap.lanes, from the server): Now, Next, Later. The person orders it like a
// manager: Do now, Do next, drag inside a line, drag to another agent's line. Tree: every task with its pieces (subtasks) under it.
const STATUS_TONE = { in_progress: 'working', in_review: 'warn', blocked: 'bad', done: 'good' };
const STATUS_WORD = () => ({ in_progress: t('In progress'), in_review: t('In review'), todo: t('To do'), blocked: t('Blocked'), backlog: t('Backlog'), done: t('Done') });
const VIEWS = ['list', 'lanes', 'tree'];
const KEY = 'rex-tasks-view';
export const tasksView = ui => { if (VIEWS.includes(ui.taskView)) return ui.taskView; try { const saved = localStorage.getItem(KEY); return VIEWS.includes(saved) ? saved : 'list'; } catch { return 'list'; } };
const saveView = view => { try { localStorage.setItem(KEY, view); } catch { /* private window */ } };

// The List / Lanes / Tree switch at the top of the page.
export function viewSwitch(ctx) {
  const view = tasksView(ctx.ui), labels = { list: t('List'), lanes: t('Lanes'), tree: t('Tree') };
  return `<div class="tv-switch" role="tablist" aria-label="${t`How to show tasks`}">${VIEWS.map(id => `<button type="button" role="tab" aria-selected="${view === id}" class="${view === id ? 'on' : ''}" data-action="tasks-view" data-view="${id}">${labels[id]}</button>`).join('')}</div>`;
}

const agentsById = ui => new Map([[ 'main', ui.snap.mainAgent || { id: 'main', name: 'Rex Agent', kind: 'main' } ], ...(ui.snap.specialists || []).map(agent => [agent.id, agent])]);
const face = (ctx, agent) => agent ? `<span class="tv-face" title="${ctx.esc(agent.name)}">${ctx.avatar(agent.kind === 'main' ? { name: 'Rex Agent', size: 'xs' } : { name: agent.name, agent, size: 'xs' })}</span>` : '<span class="tv-face none"></span>';
// An agent that ended its turn on a CI run or a background job it is waiting for (L432): the card says so until it is woken.
const waitWord = task => (task.waitingOn?.kind === 'ci' ? t('Waiting on CI') : t('Waiting on a background job'));
const status = (ctx, task) => (task.waitingOn && task.status !== 'done'
  ? `<span class="tv-stat working" title="${ctx.esc(task.waitingOn.label || '')}">${ctx.esc(waitWord(task))}</span>`
  : `<span class="tv-stat ${STATUS_TONE[task.status] || ''}">${ctx.esc(task.statusName || STATUS_WORD()[task.status] || task.status || '')}</span>`);
const piecesOf = (all, task) => all.filter(item => item.parentTaskId === task.id).sort((a, b) => (Number(String(a.taskNumber).replace(/^L/, '')) || 0) - (Number(String(b.taskNumber).replace(/^L/, '')) || 0));
const doneCount = list => list.filter(item => item.status === 'done').length;
// The playbook step dots of one task (snap.taskSteps: [steps, current index, done]), the same steps the island and task page draw.
export function stepDots(ctx, task) {
  const info = ctx.ui.snap.taskSteps?.[task.id]; if (!info) return '<span class="tv-steps none"></span>';
  const [total, index, done] = info, label = done ? t('Done') : index >= 0 ? t`Step ${index + 1} of ${total}` : t('Not on a step yet.');
  const dot = i => `<i class="${done || i < index ? 'done' : i === index ? 'current' : ''}"></i>`;
  return `<span class="tv-steps" role="img" aria-label="${ctx.esc(label)}" title="${ctx.esc(label)}">${Array.from({ length: total }, (_, i) => dot(i)).join('')}</span>`;
}

// The status chips over Lanes and Tree, plus Show done and Backlog (n).
const CHIPS = () => [['', t('All')], ['in_progress', t('In progress')], ['todo', t('To do')], ['in_review', t('In review')], ['blocked', t('Blocked')]];
export function chipsHtml(ctx, local) {
  const { ui } = ctx, pick = ui.tvStatus || '', backlog = local.filter(task => task.status === 'backlog').length;
  const chip = (value, label) => `<button type="button" class="tv-chip${pick === value ? ' on' : ''}" data-action="tv-status" data-status="${value}" aria-pressed="${pick === value}">${label}</button>`;
  const toggle = (key, label) => `<button type="button" class="tv-chip${ui[key] ? ' on' : ''}" data-action="tv-toggle" data-key="${key}" aria-pressed="${Boolean(ui[key])}">${label}</button>`;
  return `<div class="tv-chips">${CHIPS().map(([value, label]) => chip(value, label)).join('')}<span class="tv-grow"></span>${toggle('tvDone', t('Show done'))}${toggle('tvBacklog', backlog ? t`Backlog (${backlog})` : t('Backlog'))}</div>`;
}
const matches = (ui, task) => !ui.tvStatus || task.status === ui.tvStatus;

// ---------- Lanes ----------
function laneCard(ctx, task, { all, agent, index, lane }) {
  const { esc, ui } = ctx, pieces = piecesOf(all, task), parent = task.parentTaskId && all.find(item => item.id === task.parentTaskId);
  const running = task.status === 'in_progress';
  const nextAt = Math.max(1, (ui.snap.lanes?.[lane] || []).map(id => all.find(item => item.id === id)).findLastIndex(item => item?.status === 'in_progress') + 1);
  const buttons = lane && index > 0 && !running ? `<span class="tv-acts">${index !== nextAt ? `<button type="button" class="btn small" data-action="lane-next" data-id="${esc(task.id)}">${t`Do next`}</button>` : ''}<button type="button" class="btn small" data-action="lane-now" data-id="${esc(task.id)}">${t`Do now`}</button></span>` : '';
  return `<article class="tv-card${running ? ' live' : ''}${matches(ui, task) ? '' : ' dim'}${ui.tvFocus === task.id ? ' focus' : ''}" draggable="true" data-id="${esc(task.id)}" data-lane-task="${esc(task.id)}" data-lane="${esc(lane)}" data-pos="${index + 1}">
    <div class="tv-card-top"><button type="button" class="tv-title" data-open="task" data-id="${esc(task.id)}" title="#${esc(task.taskNumber)}">${esc(task.title)}</button>${task.dueDate ? `<span class="tv-due">${esc(new Date(`${task.dueDate}T00:00`).toLocaleDateString(locale(), { month: 'short', day: 'numeric' }))}</span>` : ''}</div>
    ${parent ? `<p class="tv-part">${t`part of ${esc(parent.title)}`}</p>` : ''}
    <div class="tv-card-mid">${cloneTagHtml(ctx, task) || face(ctx, agent)}${stepDots(ctx, task)}${pieces.length ? `<span class="tv-count">${t`${doneCount(pieces)} of ${pieces.length}`}</span>` : ''}</div>
    ${status(ctx, task)}
    ${pieces.length ? `<button type="button" class="tv-link" data-open="task" data-id="${esc(task.id)}">${pieces.length === 1 ? t('See the 1 piece') : t`See the ${pieces.length} pieces`}</button>` : ''}
    ${buttons}</article>`;
}
export function lanesHtml(ctx, local) {
  const { ui, esc } = ctx, lanes = ui.snap.lanes || {}, agents = agentsById(ui), byId = new Map(local.map(task => [task.id, task]));
  const ids = Object.keys(lanes).filter(id => (lanes[id] || []).some(taskId => byId.has(taskId))).sort((a, b) => (a === 'main' ? -1 : b === 'main' ? 1 : String(agents.get(a)?.name || '').localeCompare(String(agents.get(b)?.name || ''))));
  const row = id => {
    const agent = agents.get(id), list = lanes[id].map(taskId => byId.get(taskId)).filter(Boolean);
    const first = list.find(task => ['todo', 'in_progress'].includes(task.status));
    const line = first?.status === 'in_progress' ? t`on #${first.taskNumber}` : t('takes the first in line');
    return `<section class="tv-lane" data-lane-drop="${esc(id)}"><div class="tv-who">${face(ctx, agent)}<span><b>${esc(agent?.name || t('Unknown agent'))}</b><small>${esc(line)}</small></span></div>
      <div class="tv-strip">${list.map((task, index) => laneCard(ctx, task, { all: local, agent, index, lane: id })).join('')}</div></section>`;
  };
  // Backlog and tasks in nobody's line: shown when Backlog is on. Drag one onto an agent's line to give it a place.
  const loose = local.filter(task => task.status !== 'done' && (task.status === 'backlog' || !task.assignee));
  const looseRow = ui.tvBacklog && loose.length ? `<section class="tv-lane tv-loose"><div class="tv-who"><span class="tv-face none"></span><span><b>${t`Not in a line`}</b><small>${t`Drag one onto an agent's line`}</small></span></div><div class="tv-strip">${loose.map((task, index) => laneCard(ctx, task, { all: local, agent: agents.get(task.assignee), index, lane: '' })).join('')}</div></section>` : '';
  if (!ids.length && !looseRow) return `<div class="empty tv-empty"><h2>${t`No agent has work in its line`}</h2><p>${t`Give a task an agent (on the task, or in List) and it shows here as that agent's line: what it does now, next and later.`}</p></div>`;
  return `<div class="tv-lanes"><div class="tv-lhead" aria-hidden="true"><span>${t`Agent`}</span><span>${t`Now`}</span><span>${t`Next`}</span><span>${t`Later`}</span></div>${ids.map(row).join('')}${looseRow}</div>`;
}

// ---------- Tree ----------
function treeRow(ctx, task, { all, depth, number, folded, agents, current = '', unlink = false, lanes = {} }) {
  const { esc } = ctx, pieces = piecesOf(all, task), open = pieces.length && !folded.has(task.id);
  const fold = pieces.length ? `<button type="button" class="tv-fold" data-action="tv-fold" data-id="${esc(task.id)}" aria-expanded="${Boolean(open)}" aria-label="${open ? t('Fold') : t('Unfold')}"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="${open ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : '<span class="tv-fold"></span>';
  const mark = task.status === 'done' ? '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M4 8.5l2.5 2.5L12 5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '';
  const row = `<div class="tv-row d${Math.min(depth, 3)}${task.status === 'in_progress' ? ' live' : ''}${task.status === 'done' ? ' done' : ''}${task.id === current ? ' here' : ''}" role="treeitem" aria-level="${depth + 1}"${pieces.length ? ` aria-expanded="${Boolean(open)}"` : ''}>${fold}<span class="tv-num">${number}</span><span class="tv-dot ${STATUS_TONE[task.status] || ''}">${mark}</span>${(lanes[task.assignee] || []).includes(task.id) ? `<button type="button" class="tv-name" data-action="tv-jump" data-id="${esc(task.id)}" title="#${esc(task.taskNumber)}">` : `<button type="button" class="tv-name" data-open="task" data-id="${esc(task.id)}" title="#${esc(task.taskNumber)}">`}${esc(task.title)}</button>${face(ctx, agents.get(task.assignee))}${stepDots(ctx, task)}<span class="tv-count">${pieces.length ? t`${doneCount(pieces)} of ${pieces.length}` : ''}</span>${status(ctx, task)}${unlink ? `<button type="button" class="ag-x tv-x" data-action="lt-sub-remove" data-id="${esc(task.id)}" aria-label="${t`Unlink this piece`}" title="${t`Unlink this piece`}"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>` : ''}</div>`;
  return row + (open ? pieces.map((piece, index) => treeRow(ctx, piece, { all, depth: depth + 1, number: index + 1, folded, agents, current, lanes })).join('') : '');
}
export function treeHtml(ctx, local) {
  const { ui } = ctx, agents = agentsById(ui), folded = new Set(ui.tvFolded || []), lanes = ui.snap.lanes || {};
  const ids = new Set(local.map(task => task.id));
  const shownRoot = task => (task.status !== 'done' || ui.tvDone) && (task.status !== 'backlog' || ui.tvBacklog) && matches(ui, task);
  const roots = local.filter(task => !task.parentTaskId || !ids.has(task.parentTaskId)).filter(shownRoot);
  // Roots in line order: agent by agent as in Lanes, then tasks in nobody's line, newest last.
  const place = new Map(); let at = 0;
  for (const id of Object.keys(lanes).sort((a, b) => (a === 'main' ? -1 : b === 'main' ? 1 : String(agents.get(a)?.name || '').localeCompare(String(agents.get(b)?.name || ''))))) for (const taskId of lanes[id]) place.set(taskId, at++);
  roots.sort((a, b) => (place.get(a.id) ?? 1e9) - (place.get(b.id) ?? 1e9) || String(a.createdAt).localeCompare(String(b.createdAt)));
  if (!roots.length) return `<div class="empty tv-empty"><h2>${ui.tvStatus ? t('Nothing matches') : t('No tasks yet')}</h2><p>${ui.tvStatus ? t('Try another status above.') : t('Add a task in List. Pieces of a task (its subtasks) grow under it here.')}</p></div>`;
  return `<p class="tv-hint">${t`Fold a branch with the arrow. Click any task to jump to it in Lanes.`}</p><div class="tv-tree" role="tree">${roots.map((task, index) => treeRow(ctx, task, { all: local, depth: 0, number: index + 1, folded, agents, lanes })).join('')}</div>`;
}

// The pieces list on a task page: its subtasks as tree rows, under the step bar.
export function piecesHtml(ctx, task, local) {
  const pieces = piecesOf(local, task), agents = agentsById(ctx.ui), folded = new Set(ctx.ui.tvFolded || []);
  const head = pieces.length ? t`Pieces of this task (${doneCount(pieces)} of ${pieces.length} done)` : t('Pieces of this task');
  const rows = pieces.map((piece, index) => treeRow(ctx, piece, { all: local, depth: 0, number: index + 1, folded, agents, unlink: true })).join('');
  return `<section class="lt-sec tv-pieces"><h3>${head}</h3>${pieces.length ? `<div class="tv-tree tv-unlink" role="tree">${rows}</div>` : `<p class="muted small">${t`No pieces yet. Split this task into smaller ones below; each gets its own agent and line.`}</p>`}
    <form class="lt-inline" data-lt-sub-add><input name="title" type="text" maxlength="200" placeholder="${t`Add a piece…`}" autocomplete="off" aria-label="${t`Add a piece`}"></form></section>`;
}

// Where a task stands in its agent's line, with Do now, Do next and Move to, on its own page.
export function lineBoxHtml(ctx, task) {
  const { ui, esc } = ctx, lane = ui.snap.lanes?.[task.assignee] || [], index = lane.indexOf(task.id);
  if (!task.assignee || index < 0) return '';
  const agent = agentsById(ui).get(task.assignee), where = index === 0 ? t('Now') : index === 1 ? t('Next') : t`${index + 1} of ${lane.length}`;
  return `<div class="lt-line"><span>${t`In ${esc(agent?.name || '')}'s line`}: <b>${esc(where)}</b></span>${index > 0 && task.status !== 'in_progress' ? `<span class="tv-acts"><button type="button" class="btn small" data-action="lane-next" data-id="${esc(task.id)}">${t`Do next`}</button><button type="button" class="btn small" data-action="lane-now" data-id="${esc(task.id)}">${t`Do now`}</button></span>` : ''}</div>`;
}

// One place that asks the server to reorder: Do now, Do next, a place (drag) or a move to another agent's line.
export async function laneMove(ctx, id, data) {
  try { await ctx.api(`/local-tasks/${encodeURIComponent(id)}/lane`, { method: 'POST', data }); await ctx.refresh({ full: true }); return true; }
  catch (error) { ctx.toast(error.message, true); await ctx.refresh({ full: true }); return false; }
}

export function wireLanes(ctx) {
  const { ui } = ctx;
  document.addEventListener('click', event => {
    const target = event.target.closest?.('[data-action]'); if (!target) return;
    const action = target.dataset.action;
    if (action === 'tasks-view') { event.stopPropagation(); ui.taskView = target.dataset.view; saveView(ui.taskView); ctx.render(); }
    else if (action === 'tv-status') { event.stopPropagation(); ui.tvStatus = target.dataset.status; ctx.render(); }
    else if (action === 'tv-toggle') { event.stopPropagation(); ui[target.dataset.key] = !ui[target.dataset.key]; ctx.render(); }
    else if (action === 'tv-fold') { event.stopPropagation(); const set = new Set(ui.tvFolded || []); if (set.has(target.dataset.id)) set.delete(target.dataset.id); else set.add(target.dataset.id); ui.tvFolded = [...set]; ctx.render(); }
    else if (action === 'tv-jump') {
      event.stopPropagation(); const id = target.dataset.id; ui.taskView = 'lanes'; saveView('lanes'); ui.tvFocus = id; ui.tvStatus = ''; ctx.render();
      requestAnimationFrame(() => { const card = document.querySelector(`.tv-card[data-lane-task="${CSS.escape(id)}"]`); card?.scrollIntoView({ block: 'center', inline: 'center' }); card?.querySelector('.tv-title')?.focus({ preventScroll: true }); });
      setTimeout(() => { if (ui.tvFocus === id) { ui.tvFocus = ''; document.querySelector('.tv-card.focus')?.classList.remove('focus'); } }, 2400);
    }
    else if (action === 'lane-now' || action === 'lane-next') { event.stopPropagation(); void laneMove(ctx, target.dataset.id, { action: action === 'lane-now' ? 'now' : 'next' }); }
  }, true);
  // The card's title is a button: Tab reaches it and Enter opens the task page.
  // The task page's History stays open or closed across refreshes.
  document.addEventListener('toggle', event => { const box = event.target; if (!box?.dataset?.history) return; ui.historyOpen = { ...ui.historyOpen, [box.dataset.history]: box.open }; }, true);
  // Drag a card inside its line to set its place, or onto another agent's line to move it there.
  let dragged = null;
  document.addEventListener('dragstart', event => { const card = event.target.closest?.('[data-lane-task]'); if (!card) return; dragged = card.dataset.laneTask; card.classList.add('dragging'); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', dragged); });
  document.addEventListener('dragend', event => { event.target.closest?.('[data-lane-task]')?.classList.remove('dragging'); document.querySelectorAll('.tv-drop').forEach(item => item.classList.remove('tv-drop')); dragged = null; });
  document.addEventListener('dragover', event => {
    if (!dragged) return; const lane = event.target.closest?.('[data-lane-drop]'); if (!lane) return;
    event.preventDefault(); document.querySelectorAll('.tv-drop').forEach(item => item.classList.remove('tv-drop'));
    (event.target.closest('[data-lane-task]') || lane).classList.add('tv-drop');
  });
  document.addEventListener('drop', event => {
    if (!dragged) return; const lane = event.target.closest?.('[data-lane-drop]'); if (!lane) return;
    event.preventDefault(); const id = dragged, onto = event.target.closest('[data-lane-task]'), to = lane.dataset.laneDrop;
    const task = (ui.snap.tasks || []).find(item => item.id === id); dragged = null;
    const position = onto && onto.dataset.laneTask !== id ? Number(onto.dataset.pos) : null;
    if (task && task.assignee === to && task.status !== 'backlog') { if (position) void laneMove(ctx, id, { action: 'place', position }); }
    else void laneMove(ctx, id, { action: 'move', agent: to, ...(position ? { position } : {}) });
  });
}
