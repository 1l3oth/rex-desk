import { t } from './i18n.js';

// The playbook track: where a task stands in its project's playbook. Built once here and reused in the Playbook page, and
// later in the island, the chat header and the task card, so the look is the same everywhere. It shows step names in full
// (never ids or status keys), a dot per step (done, current, to do), a "round 2" mark when a step is entered again, and the
// owner of the current step. When Rex Desk cannot tell which step a task is on, it says "Working" and highlights nothing: a
// beginner never sees a step marked done that was not. Only a step change animates one dot; reduced motion is respected.

const ownerName = owner => {
  const key = String(owner || '').toLowerCase();
  if (key === 'you') return t`You`;
  if (key === 'agent') return t`Agent`;
  if (key === 'reviewer') return t`Reviewer`;
  return String(owner || '');
};
// A quiet monochrome initial, not a decorative avatar: the person is marked apart from an agent or role.
function ownerAvatar(owner, esc) {
  const name = ownerName(owner), initial = name.trim().slice(0, 1).toUpperCase() || '?';
  const you = String(owner || '').toLowerCase() === 'you';
  return `<span class="pbt-av${you ? ' you' : ''}" title="${esc(name)}" aria-label="${esc(name)}">${esc(initial)}</span>`;
}

// playbook: { steps:[{id,name,owner,doneWhen}] }. state: { stepId, round, activity } for the task shown (all optional).
export function renderTrack(playbook, state = {}, esc = value => value) {
  const steps = (playbook && playbook.steps) || [];
  const index = state.stepId ? steps.findIndex(step => step.id === state.stepId) : -1;
  const known = index >= 0;
  const row = steps.map((step, i) => {
    const phase = !known ? 'todo' : i < index ? 'done' : i === index ? 'current' : 'todo';
    const round = i === index && Number(state.round) > 1 ? `<span class="pbt-round">${esc(t`Round ${Number(state.round)}`)}</span>` : '';
    const owner = i === index ? ownerAvatar(step.owner, esc) : '';
    return `<li class="pbt-step ${phase}"${phase === 'current' ? ' aria-current="step"' : ''}><span class="pbt-dot" aria-hidden="true"></span><span class="pbt-name">${esc(step.name)}</span>${round}${owner}</li>`;
  }).join('');
  // On a task, an unknown step reads as "Working" with no highlight. As a plain track overview (the Playbook page header),
  // definition mode shows the step names with nothing highlighted and no "Working" label.
  const working = known || state.definition ? '' : `<span class="pbt-working">${esc(t`Working`)}${state.activity ? ` · ${esc(state.activity)}` : ''}</span>`;
  return `<div class="pbt${known ? '' : ' unknown'}" role="group" aria-label="${esc(t`Task progress`)}" data-current="${known ? index : ''}">${working}<ol class="pbt-steps">${row}</ol></div>`;
}

// Center the current step on a narrow pane, after a render. Called from chat.js afterRender.
export function centerTrack(root = document) {
  for (const track of root.querySelectorAll('.pbt .pbt-step.current')) {
    const steps = track.closest('.pbt-steps');
    if (steps && steps.scrollWidth > steps.clientWidth) track.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
}

const KEY = 'rex-playbook-seen';
const seenHint = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };

// The live tasks sitting on one step of a project, newest first. From the snapshot, so no extra request.
const tasksOnStep = (ctx, slug, stepId) => (ctx.ui.snap.tasks || [])
  .filter(task => task.projectSlug === slug && task.status !== 'done' && task.step === stepId)
  .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

// The Playbook page for one project: the track as a row of step cards (name, owner, one "done when" line), the live tasks on
// each step as chips, the rules folded below, and a plain inline editor. No UI clutter: compact cards, no gradients or badges.
export function playbookView(ctx, slug, playbook, rulesHtml = '') {
  const esc = ctx.esc, ui = ctx.ui, editing = ui.pbEdit === slug;
  const steps = (playbook && playbook.steps) || [];
  const hint = seenHint() ? '' : `<p class="pbp-hint">${esc(t`This is your project's playbook. Each dot is a step.`)} <button type="button" class="pbp-hint-x" data-pb-act="hint-ok" aria-label="${t`Dismiss`}">${t`Got it`}</button></p>`;
  const track = `<div class="pbp-track">${renderTrack(playbook, { definition: true }, esc)}</div>`;
  if (editing) return `<div class="page pbp">${editor(ctx, slug, ui.pbDraft || steps)}</div>`;
  const card = step => {
    const chips = tasksOnStep(ctx, slug, step.id);
    const chipHtml = chips.length
      ? `<ul class="pbp-chips">${chips.map(task => `<li><button type="button" class="pbp-chip" data-open="task" data-id="${esc(task.id)}" title="${esc(task.title || '')}">${esc(task.taskNumber ? `#${task.taskNumber} ` : '')}${esc(task.title || t`Untitled`)}${Number(task.stepRound) > 1 ? ` · ${esc(t`Round ${Number(task.stepRound)}`)}` : ''}</button></li>`).join('')}</ul>`
      : `<p class="pbp-none">${esc(t`No tasks on this step.`)}</p>`;
    return `<li class="pbp-card"><div class="pbp-card-head"><span class="pbt-dot" aria-hidden="true"></span><span class="pbp-card-name">${esc(step.name)}</span><span class="pbp-card-owner">${esc(ownerName(step.owner))}</span></div>${step.doneWhen ? `<p class="pbp-done">${esc(t`Done when`)}: ${esc(step.doneWhen)}</p>` : ''}${chipHtml}</li>`;
  };
  return `<div class="page pbp">
    ${hint}
    ${track}
    <ol class="pbp-cards">${steps.map(card).join('')}</ol>
    <div class="pbp-foot"><button type="button" class="btn small" data-pb-act="edit">${t`Edit steps`}</button>${playbook && playbook.source === 'default' ? `<span class="pbp-src">${esc(t`Default track; no steps saved yet.`)}</span>` : ''}</div>
    ${rulesHtml ? `<details class="pbp-rules"><summary>${t`Work rules`}</summary><div class="md">${rulesHtml}</div></details>` : ''}
  </div>`;
}

// The plain inline editor: one row per step (name, owner, done when), reorder with up and down, remove, add a step. Save sends
// the whole list to PUT /api/playbook; the hidden signal of each step is kept, so editing text never changes how it is tracked.
function editor(ctx, slug, draft) {
  const esc = ctx.esc;
  const row = (step, i) => `<li class="pbe-row" data-i="${i}">
    <div class="pbe-fields">
      <input class="pbe-name" data-pb-field="name" data-i="${i}" value="${esc(step.name || '')}" placeholder="${t`Step name`}" maxlength="60" aria-label="${t`Step name`}">
      <input class="pbe-owner" data-pb-field="owner" data-i="${i}" value="${esc(step.owner || 'agent')}" placeholder="${t`Owner`}" maxlength="60" list="pbe-owners" aria-label="${t`Owner`}">
      <input class="pbe-done" data-pb-field="doneWhen" data-i="${i}" value="${esc(step.doneWhen || '')}" placeholder="${t`Done when`}" maxlength="120" aria-label="${t`Done when`}">
    </div>
    <div class="pbe-ops">
      <button type="button" class="pbe-op" data-pb-act="up" data-i="${i}" title="${t`Move up`}" aria-label="${t`Move up`}">↑</button>
      <button type="button" class="pbe-op" data-pb-act="down" data-i="${i}" title="${t`Move down`}" aria-label="${t`Move down`}">↓</button>
      <button type="button" class="pbe-op" data-pb-act="remove" data-i="${i}" title="${t`Remove`}" aria-label="${t`Remove`}">✕</button>
    </div>
  </li>`;
  const agents = (ctx.ui.snap.specialists || []).filter(agent => agent.id !== 'main').map(agent => `<option value="${esc(agent.name)}">`).join('');
  return `<form class="pbe" data-pb-form data-slug="${esc(slug)}">
    <datalist id="pbe-owners"><option value="you"><option value="agent"><option value="reviewer">${agents}</datalist>
    <ol class="pbe-list">${draft.map(row).join('')}</ol>
    <div class="pbe-foot">
      <button type="button" class="btn small" data-pb-act="add">${t`Add step`}</button>
      <span class="pbe-count">${draft.length} ${draft.length === 1 ? t`step` : t`steps`}</span>
      <span class="pbe-spacer"></span>
      <button type="button" class="btn small" data-pb-act="cancel">${t`Cancel`}</button>
      <button type="submit" class="btn primary small">${t`Save`}</button>
    </div>
  </form>`;
}

// Read the editor's current field values back into the draft, so a redraw (reorder, add, remove) keeps what was typed.
function readDraft(ctx) {
  const list = document.querySelector('.pbe-list'); if (!list) return ctx.ui.pbDraft || [];
  return [...list.querySelectorAll('.pbe-row')].map((rowEl, i) => {
    const base = (ctx.ui.pbDraft || [])[Number(rowEl.dataset.i)] || {};
    const value = name => rowEl.querySelector(`[data-pb-field="${name}"]`)?.value ?? '';
    return { ...base, name: value('name'), owner: value('owner') || 'agent', doneWhen: value('doneWhen') };
  });
}

export function wirePlaybook(ctx) {
  document.addEventListener('click', event => {
    const tab = event.target.closest?.('[data-project-tab]');
    if (tab) { event.preventDefault(); const next = tab.dataset.projectTab === 'memory' ? 'memory' : 'playbook'; if (ctx.ui.projectTab !== next) { ctx.ui.projectTab = next; ctx.render(); } return; }
    const act = event.target.closest?.('[data-pb-act]'); if (!act) return;
    const kind = act.dataset.pbAct, ui = ctx.ui, slug = ui.view?.id || '';
    if (kind === 'hint-ok') { try { localStorage.setItem(KEY, '1'); } catch { /* storage blocked */ } ctx.render(); return; }
    if (kind === 'edit') { ui.pbEdit = slug; ui.pbDraft = ((ui.playbook && ui.playbook.steps) || []).map(step => ({ ...step })); ctx.render(); return; }
    if (kind === 'cancel') { ui.pbEdit = ''; ui.pbDraft = null; ctx.render(); return; }
    event.preventDefault();
    const draft = readDraft(ctx), i = Number(act.dataset.i);
    if (kind === 'up' && i > 0) { [draft[i - 1], draft[i]] = [draft[i], draft[i - 1]]; }
    else if (kind === 'down' && i < draft.length - 1) { [draft[i + 1], draft[i]] = [draft[i], draft[i + 1]]; }
    else if (kind === 'remove') { draft.splice(i, 1); }
    else if (kind === 'add') { draft.push({ name: '', owner: 'agent', doneWhen: '', signal: 'owner' }); }
    else return;
    ui.pbDraft = draft; ctx.render();
  });
  document.addEventListener('submit', async event => {
    const form = event.target.closest?.('[data-pb-form]'); if (!form) return;
    event.preventDefault();
    const slug = form.dataset.slug, steps = readDraft(ctx).filter(step => step.name.trim());
    try {
      const saved = await ctx.api('/playbook', { method: 'PUT', data: { project: slug, steps } });
      ctx.ui.playbook = saved; ctx.ui.pbEdit = ''; ctx.ui.pbDraft = null; ctx.render();
      ctx.toast(t`Playbook saved.`);
    } catch (error) { ctx.toast(error.message, true); }
  });
}
