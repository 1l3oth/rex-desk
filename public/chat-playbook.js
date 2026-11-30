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
// The editor shows a role in words; typing those words (or the plain role word) saves the role again, never the shown text.
const ownerKey = value => {
  const text = String(value || '').trim(), low = text.toLowerCase();
  for (const role of ['you', 'agent', 'reviewer']) if (low === role || text === ownerName(role)) return role;
  return text || 'agent';
};

// The default tracks (src/memory.js PLAYBOOK_TRACKS) are saved in English. Shown, an unchanged default name or "done when"
// line is in the person's language; anything the person typed stays exactly as typed.
const defaultText = () => ({
  'Plan': t`Plan`, 'Do': t`Do`, 'Check': t`Check`, 'Your OK': t`Your OK`, 'Done': t`Done`, 'Find cause': t`Find cause`,
  'Build': t`Build`, 'Review': t`Review`, 'Ship': t`Ship`, 'Draft': t`Draft`, 'Deliver': t`Deliver`,
  'the plan is agreed': t`the plan is agreed`, 'the work is done': t`the work is done`, 'the work is checked': t`the work is checked`,
  'you approve': t`you approve`, 'the task is finished': t`the task is finished`, 'the cause is found': t`the cause is found`,
  'the tests pass': t`the tests pass`, 'the reviewer approves': t`the reviewer approves`,
  'the change is pushed or the pull request is open': t`the change is pushed or the pull request is open`,
  'the draft is ready': t`the draft is ready`, 'delivered to you': t`delivered to you`,
});
export const stepText = text => { const value = String(text || ''); return Object.hasOwn(defaultText(), value) ? defaultText()[value] : value; };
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
  // A known step marks exactly one current step (filled accent dot, bold name) and checks the steps behind it. When the step is
  // truly unknown, no dots are drawn at all (an empty row of dots reads as "nowhere"); only a plain "Working" shows. Definition
  // mode (the Playbook page header) still lists every step as a quiet overview with nothing highlighted.
  const draw = known || state.definition;
  const row = draw ? steps.map((step, i) => {
    const phase = !known ? 'todo' : i < index ? 'done' : i === index ? 'current' : 'todo';
    const round = i === index && Number(state.round) > 1 ? `<span class="pbt-round">${esc(t`Round ${Number(state.round)}`)}</span>` : '';
    const owner = i === index ? ownerAvatar(step.owner, esc) : '';
    const check = phase === 'done' ? ' data-done="1"' : '';
    return `<li class="pbt-step ${phase}"${phase === 'current' ? ' aria-current="step"' : ''}${check}><span class="pbt-dot" aria-hidden="true"></span><span class="pbt-name">${esc(stepText(step.name))}</span>${round}${owner}</li>`;
  }).join('') : '';
  const working = draw ? '' : `<span class="pbt-working">${esc(t`Working`)}${state.activity ? ` · ${esc(state.activity)}` : ''}</span>`;
  return `<div class="pbt${known ? '' : ' unknown'}" role="group" aria-label="${esc(t`Task progress`)}" data-current="${known ? index : ''}">${working}<ol class="pbt-steps">${row}</ol></div>`;
}

// The events of one task, from the team handoffs linked to it (desk_team_task with a taskId), oldest first. Plain sentences, no ids.
// teamTasks come from the snapshot with deskTaskId, createdAt, startedAt, endedAt, state and the usage-limit marks.
export function timelineEvents(task, teamTasks = [], nowMs = Date.now()) {
  const out = [];
  for (const item of (teamTasks || []).filter(entry => entry.deskTaskId && entry.deskTaskId === task.id)) {
    const who = item.workerName || t`An agent`, from = item.managerName ? ` ${t`by`} ${item.managerName}` : '';
    out.push({ at: item.createdAt, text: `${t`Handed to`} ${who}${from}` });
    if (item.startedAt) out.push({ at: item.startedAt, text: `${who} ${t`started`}` });
    if (item.limitAt) out.push({ at: item.limitAt, text: `${who} ${t`stopped on a usage limit`}` });
    if (item.limitResumeAt && Date.parse(item.limitResumeAt) <= nowMs && item.state === 'working') out.push({ at: item.limitResumeAt, text: `${who} ${t`carried on after the limit`}` });
    if (item.endedAt) {
      const word = { done: t`reported done`, failed: t`failed`, canceled: t`was stopped`, stalled: t`stalled`, 'needs-manager': t`has a question` }[item.state];
      if (word) out.push({ at: item.endedAt, text: `${who} ${word}` });
    }
  }
  return out.filter(event => event.at).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}
const clock = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };

// The task timeline on a task's own page: it always shows. The one track the island and Playbook page use (the project's saved
// steps, or the default track when none are saved), where this task stands, and below it what happened and when. A task with no
// events yet shows one quiet line, never nothing. "Edit steps" opens that project's Playbook page.
// ctx.ui.taskPlaybook is the project's playbook loaded when the task page opens; task carries step and stepRound.
export function taskTrack(ctx, task) {
  const esc = ctx.esc, book = ctx.ui.taskPlaybook, slug = String(task.projectSlug || '');
  const fits = book && String(book.slug || '').toLowerCase() === slug.toLowerCase().replace(/[^a-z0-9._-]/g, '') && (book.steps || []).length;
  let track = '', caption = '';
  if (fits) {
    const translate = book.source ? book.source === 'default' : true;
    const tr = value => translate ? stepText(value) : String(value || '');
    const steps = book.steps, done = task.status === 'done';
    const index = !done && task.step ? steps.findIndex(step => step.id === task.step) : -1;
    // The same step cards as the Playbook page: name, owner, one "done when" line. The task's own step is marked as current and
    // the steps behind it as done, so the page reads the same as the Playbook page with this task's place on it.
    const card = (step, i) => {
      const phase = done ? 'done' : index < 0 ? '' : i < index ? 'done' : i === index ? 'current' : '';
      const round = i === index && Number(task.stepRound) > 1 ? `<span class="pbp-chip-r">${esc(t`Round ${Number(task.stepRound)}`)}</span>` : '';
      return `<li class="pbp-card tp-card ${phase}"${phase === 'current' ? ' aria-current="step"' : ''}><div class="pbp-card-head"><span class="pbt-dot" aria-hidden="true"></span><span class="pbp-card-name">${esc(tr(step.name))}</span>${round}<span class="pbp-card-owner">${esc(ownerName(step.owner))}</span></div>${step.doneWhen ? `<p class="pbp-done">${esc(t`Done when`)}: ${esc(tr(step.doneWhen))}</p>` : ''}</li>`;
    };
    track = `<ol class="pbp-cards tp-cards">${steps.map(card).join('')}</ol>`;
    if (index < 0) caption = `<p class="tp-track-next tp-track-quiet">${done ? t`This task is finished.` : t`Not on a step yet.`}</p>`;
  }
  const events = timelineEvents(task, ctx.ui.snap?.teamTasks).slice(-8);
  const log = events.length
    ? `<ol class="tp-events">${events.map(event => `<li><span class="tp-ev-text">${esc(event.text)}</span><time>${esc(clock(event.at))}</time></li>`).join('')}</ol>`
    : `<p class="tp-track-next tp-track-quiet tp-events-none">${t`No steps yet. It fills in as agents work on this task.`}</p>`;
  const edit = slug ? `<button type="button" class="btn small tp-edit-steps" data-open="project" data-id="${esc(slug)}" data-project-tab-open="playbook">${t`Edit steps`}</button>` : '';
  return `<section class="tp-sec tp-track"><div class="tp-track-head"><h3>${t`Progress`}</h3>${edit}</div>${track}${caption}${log}</section>`;
}

// The step bar on top of a task page (L127): the same track the island draws (renderTrack), with this task's place on it. A task
// with no step yet shows every step quietly; a finished task shows every step done.
export function taskBar(ctx, task) {
  const book = ctx.ui.taskPlaybook, slug = String(task.projectSlug || '');
  if (!book || String(book.slug || '').toLowerCase() !== slug.toLowerCase().replace(/[^a-z0-9._-]/g, '') || !(book.steps || []).length) return '';
  const steps = book.steps, done = task.status === 'done', stepId = done ? '' : steps.some(step => step.id === task.step) ? task.step : '';
  const state = done ? { stepId: steps.at(-1).id } : stepId ? { stepId, round: task.stepRound } : { definition: true };
  let html = renderTrack(book, state, ctx.esc);
  if (done) html = html.replace('pbt-step current" aria-current="step"', 'pbt-step done" data-done="1"');
  return `<div class="tp-bar">${html}</div>`;
}

// Center the current step on a narrow pane, after a render. Called from chat.js afterRender. Only the step row scrolls, sideways:
// scrollIntoView would also move the page, pulling a person who scrolled down back up on every refresh.
export function centerTrack(root = document) {
  for (const track of root.querySelectorAll('.pbt .pbt-step.current')) {
    const steps = track.closest('.pbt-steps');
    if (!steps || steps.scrollWidth <= steps.clientWidth) continue;
    steps.classList.add('clipped');
    const box = steps.getBoundingClientRect(), cur = track.getBoundingClientRect();
    steps.scrollLeft += (cur.left - box.left) - (steps.clientWidth - cur.width) / 2;
  }
}

const KEY = 'rex-playbook-seen';
const seenHint = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };

// The live tasks sitting on one step of a project, newest first. From the snapshot, so no extra request.
// The prompt the "Set up a team like this" button sends to Rex Agent: he asks which project, then runs the two built-in setup skills.
const USE_PROMPT = t`Set up an AI team and its first playbook for one of my projects, like the example team on the Playbook page. Ask me which project, then use the rex-setup-orchestration and rex-setup-playbook skills to plan the team and its workflow, show me the plan, and create the agents and rules once I say yes.`;
const EXAMPLE_ROLES = () => [t`Manager`, t`QA`, t`Developer`, t`Web developer`, t`Code reviewer`];

const tasksOnStep = (ctx, slug, stepId) => (ctx.ui.snap.tasks || [])
  .filter(task => task.projectSlug === slug && task.status !== 'done' && task.step === stepId)
  .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

// The Playbook page for one project: the track as a row of step cards (name, owner, one "done when" line), the live tasks on
// each step as chips, the rules folded below, and a plain inline editor. No UI clutter: compact cards, no gradients or badges.
export function playbookView(ctx, slug, playbook, rulesHtml = '') {
  const esc = ctx.esc, ui = ctx.ui, editing = ui.pbEdit === slug;
  const steps = (playbook && playbook.steps) || [];
  // A default track is stored in English and shown in the person's language; once the person saves their own steps, every name
  // is shown exactly as they typed it, so a step they named "Review" is never turned into the Khmer word for the default step.
  const translate = (playbook && playbook.source) ? playbook.source === 'default' : true;
  const tr = value => translate ? stepText(value) : String(value || '');
  const hint = seenHint() ? '' : `<p class="pbp-hint">${esc(t`This is your project's playbook. Each dot is a step.`)} <button type="button" class="pbp-hint-x" data-pb-act="hint-ok" aria-label="${t`Dismiss`}">${t`Got it`}</button></p>`;
  if (editing) return `<div class="page pbp">${editor(ctx, slug, ui.pbDraft || steps, translate)}</div>`;
  // The cards already list every step in order, so the page has no separate track row on top.
  const chip = task => {
    const round = Number(task.stepRound) > 1 ? `<span class="pbp-chip-r">${esc(t`Round ${Number(task.stepRound)}`)}</span>` : '';
    return `<li><button type="button" class="pbp-chip" data-open="task" data-id="${esc(task.id)}" title="${esc(task.title || '')}"><span class="pbp-chip-t">${esc(task.taskNumber ? `#${task.taskNumber} ` : '')}${esc(task.title || t`Untitled`)}</span>${round}</button></li>`;
  };
  // An empty step shows nothing (the "No tasks" line on every card was just noise); one quiet line appears only when the whole
  // playbook has no live task yet.
  const anyTasks = steps.some(step => tasksOnStep(ctx, slug, step.id).length);
  const card = step => {
    const chips = tasksOnStep(ctx, slug, step.id);
    const chipHtml = chips.length ? `<ul class="pbp-chips">${chips.map(chip).join('')}</ul>` : '';
    return `<li class="pbp-card"><div class="pbp-card-head"><span class="pbt-dot" aria-hidden="true"></span><span class="pbp-card-name">${esc(tr(step.name))}</span><span class="pbp-card-owner">${esc(ownerName(step.owner))}</span></div>${step.doneWhen ? `<p class="pbp-done">${esc(t`Done when`)}: ${esc(tr(step.doneWhen))}</p>` : ''}${chipHtml}</li>`;
  };
  // The first-time example: one compact line naming a typical team, and a button that asks Rex Agent to set one up.
  const example = !anyTasks ? `<div class="pbp-example"><span class="pbp-example-t">${esc(t`An example team: ${EXAMPLE_ROLES().join(', ')}.`)}</span><button type="button" class="btn small" data-pb-act="use">${t`Set up a team like this`}</button></div>` : '';
  return `<div class="page pbp">
    ${hint}
    <ol class="pbp-cards">${steps.map(card).join('')}</ol>
    ${steps.length && !anyTasks ? `<p class="pbp-none">${esc(t`No tasks are on this playbook yet.`)}</p>` : ''}
    ${example}
    <div class="pbp-foot"><button type="button" class="btn small" data-pb-act="edit">${t`Edit steps`}</button>${playbook && playbook.source === 'default' ? `<span class="pbp-src">${esc(t`Default track; no steps saved yet.`)}</span>` : ''}</div>
    ${rulesHtml ? `<details class="pbp-rules"><summary>${t`Work rules`}</summary><div class="md">${rulesHtml}</div></details>` : ''}
  </div>`;
}

// The plain inline editor: one row per step (name, owner, done when), reorder with up and down, remove, add a step. Save sends
// the whole list to PUT /api/playbook; the hidden signal of each step is kept, so editing text never changes how it is tracked.
function editor(ctx, slug, draft, translate = true) {
  const esc = ctx.esc, tr = value => translate ? stepText(value) : String(value || '');
  const row = (step, i) => `<li class="pbe-row" data-i="${i}">
    <div class="pbe-fields">
      <input class="pbe-name" data-pb-field="name" data-i="${i}" value="${esc(tr(step.name))}" placeholder="${t`Step name`}" maxlength="60" aria-label="${t`Step name`}">
      <input class="pbe-owner" data-pb-field="owner" data-i="${i}" value="${esc(ownerName(step.owner || 'agent'))}" placeholder="${t`Owner`}" maxlength="60" list="pbe-owners" aria-label="${t`Owner`}">
      <input class="pbe-done" data-pb-field="doneWhen" data-i="${i}" value="${esc(tr(step.doneWhen))}" placeholder="${t`Done when`}" maxlength="120" aria-label="${t`Done when`}">
    </div>
    <div class="pbe-ops">
      <button type="button" class="pbe-op" data-pb-act="up" data-i="${i}" title="${t`Move up`}" aria-label="${t`Move up`}">↑</button>
      <button type="button" class="pbe-op" data-pb-act="down" data-i="${i}" title="${t`Move down`}" aria-label="${t`Move down`}">↓</button>
      <button type="button" class="pbe-op" data-pb-act="remove" data-i="${i}" title="${t`Remove`}" aria-label="${t`Remove`}">✕</button>
    </div>
  </li>`;
  const agents = (ctx.ui.snap.specialists || []).filter(agent => agent.id !== 'main').map(agent => `<option value="${esc(agent.name)}">`).join('');
  return `<form class="pbe" data-pb-form data-slug="${esc(slug)}">
    <datalist id="pbe-owners">${['you', 'agent', 'reviewer'].map(role => `<option value="${esc(ownerName(role))}">`).join('')}${agents}</datalist>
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
    // A default name or line left as shown keeps its saved English, so it stays translatable; typed text is saved as typed.
    const kept = (name, saved) => { const typed = value(name); return saved && typed === stepText(saved) ? saved : typed; };
    return { ...base, name: kept('name', base.name), owner: ownerKey(value('owner')), doneWhen: kept('doneWhen', base.doneWhen) };
  });
}

export function wirePlaybook(ctx) {
  document.addEventListener('click', event => {
    const tab = event.target.closest?.('[data-project-tab]');
    if (tab) { event.preventDefault(); const next = tab.dataset.projectTab === 'memory' ? 'memory' : 'playbook'; if (ctx.ui.projectTab !== next) { ctx.ui.projectTab = next; ctx.render(); } return; }
    const act = event.target.closest?.('[data-pb-act]'); if (!act) return;
    const kind = act.dataset.pbAct, ui = ctx.ui, slug = ui.view?.id || '';
    if (kind === 'hint-ok') { try { localStorage.setItem(KEY, '1'); } catch { /* storage blocked */ } ctx.render(); return; }
    if (kind === 'use') { ctx.askMain(USE_PROMPT).catch(error => ctx.toast(error.message, true)); return; }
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
