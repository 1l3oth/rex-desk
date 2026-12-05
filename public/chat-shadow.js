import { t } from './i18n.js';
// Shadow Clone screens (L199, mockup v4): an agent with clones shows its name and one row of small pictures (the agent first,
// then each clone) with a spinning ring while working, a click opens that chat; the Shadow Clone switch on a playbook, with a
// one-time guide; and a strip on top of a clone's chat. The engine is src/shadow-clone.js.

export const clonesOf = (snap, agentId) => (snap?.specialists || []).filter(item => item.shadowOf === agentId);
// The /clone entry of the slash menu, only in an agent's own chat (Rex Agent and rooms cannot be cloned). Choosing it puts
// "/clone " in the box for the task numbers, so it never starts clones by itself. Hidden while Shadow Clone is off in Settings.
export function cloneSlash(snap, view, put) {
  if (view?.type !== 'run' || snap?.config?.shadowClone === false) return null;
  const run = (snap?.runs || []).find(item => item.id === view.id);
  if (!run?.specialistId || run.main) return null;
  return { name: 'clone', hint: t('Shadow Clone, one per task: /clone L12 L13, list, stop, kill L12'), run: put };
}
const working = agent => ['busy', 'replying', 'waiting'].includes(agent?.status?.state);
const taskOf = (snap, id) => (snap?.tasks || []).find(task => task.id === id) || null;

// The clone that has a task, if any.
export const cloneOnTask = (snap, taskId) => (snap?.specialists || []).find(item => item.shadowOf && item.shadowTask === taskId) || null;
// On the Tasks page (list rows and lane cards): the clone's picture and "Clone · <step>"; a click opens its chat.
export function cloneTagHtml(ctx, task) {
  const clone = cloneOnTask(ctx.ui.snap, task.id); if (!clone) return '';
  const step = ctx.ui.snap.taskSteps?.[task.id]?.[3] || '', label = step ? t`Clone · ${step}` : t('Clone');
  return `<span class="tk-clone${working(clone) ? ' on' : ''}" role="link" tabindex="0" data-open="specialist" data-id="${ctx.esc(clone.id)}" title="${ctx.esc(t`${clone.name}, clone on #${task.taskNumber}`)}">${ctx.avatar({ name: clone.name, agent: clone, size: 'xs' })}<span>${ctx.esc(label)}</span></span>`;
}

// The sidebar: the agent's own row as always (its picture turns while it works), and under it, joined to its picture by a
// line like a tree, one row of small pictures, one per clone, each turning while that clone works; a click opens its chat.
export function cloneTreeHtml(ctx, clones, agentRow) {
  if (!clones.length) return agentRow;
  const { esc, ui } = ctx, open = ui.view?.type === 'specialist' || ui.view?.type === 'run' ? ui.view.id : '';
  const label = item => { const task = taskOf(ui.snap, item.shadowTask); return task ? t`${item.name}, clone on #${task.taskNumber}` : t`${item.name}, clone`; };
  const mini = item => `<button type="button" class="mini${working(item) ? ' on' : ''}${open && (open === item.id || open === item.runId) ? ' sel' : ''}" data-open="specialist" data-id="${esc(item.id)}" title="${esc(label(item))}" aria-label="${esc(label(item))}">${ctx.avatar({ name: item.name, agent: item, size: 'xs' })}</button>`;
  return `<div class="cl-tree">${agentRow}<div class="cl-branch" role="group" aria-label="${esc(t`Clones`)}">${clones.map(mini).join('')}</div></div>`;
}


// "Stop all clones", on top of the agent list whenever a clone exists.
export function cloneStopAllHtml(ctx) {
  const count = (ctx.ui.snap?.specialists || []).filter(item => item.shadowOf).length; if (!count) return '';
  return `<div class="cl-stopall"><span>${ctx.esc(count === 1 ? t`1 clone` : t`${count} clones`)}</span><button type="button" class="btn small danger" data-shadow-stopall>${t`Stop all clones`}</button></div>`;
}
// On top of an agent's own chat: each of its clones, live (task, step, working or not, last action, changed files), with
// Open and Kill (the agent takes the task over from where the clone was).
const views = new Map();
function loadView(ctx, agentId) {
  const seen = views.get(agentId); if (seen && Date.now() - seen.at < 3000) return seen.data;
  views.set(agentId, { at: Date.now(), data: seen?.data || null });
  ctx.api(`/shadow/view?agent=${encodeURIComponent(agentId)}`).then(data => { const before = JSON.stringify(views.get(agentId)?.data); views.set(agentId, { at: Date.now(), data }); if (JSON.stringify(data) !== before) ctx.render(); }).catch(() => {});
  return seen?.data || null;
}
function clonePanelHtml(ctx, agent) {
  const { esc } = ctx, mine = clonesOf(ctx.ui.snap, agent.id); if (!mine.length) return '';
  const view = loadView(ctx, agent.id), byId = new Map((view?.clones || []).map(item => [item.clone, item]));
  const row = clone => {
    const live = byId.get(clone.id) || {}, task = taskOf(ctx.ui.snap, clone.shadowTask);
    const step = live.step ? `${live.step}${live.stepOf ? ` (${live.stepOf})` : ''}` : '';
    const files = (live.changedFiles || []).length ? t`${live.changedFiles.length} files changed` : '', where = live.on ? t`on ${live.on}` : '';
    return `<li class="sc-row"><span class="sc-av${working(clone) ? ' on' : ''}">${ctx.avatar({ name: clone.name, agent: clone, size: 'xs' })}</span>
      <span class="sc-main"><b>${task ? `#${esc(task.taskNumber)} ${esc(task.title)}` : esc(t('No task'))}</b><small>${[step, working(clone) ? t('Working') : t('Idle'), files, where].filter(Boolean).map(esc).join(' · ')}</small>${live.lastAction ? `<small class="sc-last">${esc(live.lastAction)}</small>` : ''}</span>
      <span class="sc-acts"><button type="button" class="btn small" data-open="specialist" data-id="${esc(clone.id)}">${t`Open`}</button><button type="button" class="btn small danger" data-shadow-kill="${esc(clone.id)}" title="${esc(t`Stop this clone; ${agent.name} takes the task over from here`)}">${t`Kill`}</button></span></li>`;
  };
  return `<div class="sc-panel"><div class="sc-panel-h"><b>${esc(t`Clones of ${agent.name}`)}</b><button type="button" class="btn small danger" data-shadow-stopall="${esc(agent.id)}">${t`Stop all clones`}</button></div><ul>${mine.map(row).join('')}</ul></div>`;
}

// The strip on top of a clone's chat: whose clone, which task, and handing the task back to the agent.
export function cloneStripHtml(ctx, run) {
  const { esc, ui } = ctx, me = (ui.snap?.specialists || []).find(item => item.id === run?.specialistId);
  if (me && !me.shadowOf && !run.roomOf) return clonePanelHtml(ctx, me);
  if (!me?.shadowOf) return '';
  const parent = (ui.snap.specialists || []).find(item => item.id === me.shadowOf), task = taskOf(ui.snap, me.shadowTask);
  const kind = task?.playbook === 'bug' ? t('Bug fix') : task?.playbook === 'feature' ? t('Plan or feature') : t('Everyday task');
  const what = task ? `<a href="#" data-open="task" data-id="${esc(task.id)}">#${esc(task.taskNumber)} ${esc(task.title)}</a> · ${esc(kind)}` : esc(t`No task: it goes away soon.`);
  const back = task && parent ? `<button type="button" class="btn small" data-shadow-handback="${esc(task.id)}" data-to="${esc(parent.id)}">${esc(t`Hand back to ${parent.name}`)}</button>` : '';
  const kill = `<button type="button" class="btn small danger" data-shadow-kill="${esc(me.id)}">${t`Kill clone`}</button>`;
  return `<div class="sc-strip"><span class="sc-who">${esc(t`Clone of ${parent?.name || me.name}`)}</span><span class="sc-what">${what}</span>${back}${kill}</div>`;
}

// The one-time guide, as a sheet over the page.
function openGuide(ctx, yes, { first = false } = {}) {
  document.querySelector('.sc-guide-back')?.remove();
  const back = document.createElement('div'); back.className = 'dialog-back sc-guide-back';
  const head = first ? t('Your agents can now clone themselves') : t('Before you turn on Shadow Clone');
  back.innerHTML = `<div class="dialog sc-guide" role="dialog" aria-modal="true" aria-label="${head}"><b class="sc-guide-h">${head}</b><ol>
    <li>${first ? t`An agent with several tasks makes a clone for each one, and they all work at the same time. Each clone works in its own folder.` : t`Every agent on this playbook clones itself, one clone per task that can start, all at the same time. Each clone works in its own folder.`}</li>
    <li>${t`Clones share the agent's own memory. A lesson one learns from a review reaches all of them at once.`}</li>
    <li>${first ? t`Each clone follows the playbook of its task (bug fix, or plan or feature), one step at a time.` : t`Each clone works the steps of this playbook, one at a time.`}</li>
    <li>${t`When its task is done, the clone and its chat are gone for good. Only the agent stays, with everything learned.`}</li>
    <li>${t`Work that was never pushed is kept: its folder stays, and the agent's chat says where.`}</li>${first ? `<li>${t`You can turn it off for any playbook on the Playbooks page.`}</li>` : ''}</ol>
    <div class="row sc-guide-foot"><button type="button" class="btn" data-guide="no">${t`Not now`}</button><button type="button" class="btn primary" data-guide="yes">${first ? t`I understand` : t`I understand, turn it on`}</button></div></div>`;
  back.addEventListener('click', event => {
    const pick = event.target.closest('[data-guide]'); if (!pick && event.target !== back) return;
    back.remove(); if (pick?.dataset.guide === 'yes') yes();
  });
  document.body.append(back); back.querySelector('[data-guide="yes"]').focus();
}

export function wireShadow(ctx) {
  document.addEventListener('click', async event => {
    const toggle = event.target.closest?.('[data-shadow-switch]');
    if (toggle) {
      event.preventDefault();
      const turnOn = toggle.getAttribute('aria-checked') !== 'true', send = async guideRead => {
        try {
          await ctx.api('/shadow/playbook', { method: 'POST', data: { project: toggle.dataset.shadowSwitch, kind: toggle.dataset.kind, on: turnOn, guideRead } });
          if (ctx.ui.playbook) ctx.ui.playbook = { ...ctx.ui.playbook, shadowClone: turnOn };
          await ctx.refresh?.(); ctx.render();
        } catch (error) { ctx.toast(error.message, true); }
      };
      if (turnOn && !ctx.ui.snap?.shadow?.guideRead) openGuide(ctx, () => send(true)); else await send(false);
      return;
    }
    const kill = event.target.closest?.('[data-shadow-kill]');
    if (kill) {
      event.preventDefault(); kill.disabled = true;
      try { const done = await ctx.api('/shadow/kill', { method: 'POST', data: { clone: kill.dataset.shadowKill } }); ctx.toast(done.queued ? done.message : done.agent ? t`Clone stopped. ${done.agent} takes #${done.task} over.` : t`Clone stopped.`); views.clear(); await ctx.refresh?.(); }
      catch (error) { kill.disabled = false; ctx.toast(error.message, true); }
      return;
    }
    const stopAll = event.target.closest?.('[data-shadow-stopall]');
    if (stopAll) {
      event.preventDefault(); stopAll.disabled = true;
      try { const done = await ctx.api('/shadow/stop-all', { method: 'POST', data: { agent: stopAll.dataset.shadowStopall || '' } }); ctx.toast(done.asked && !done.removed.length ? t`Asked the other computer to stop its clones.` : done.removed.length === 1 ? t`Stopped 1 clone.` : t`Stopped ${done.removed.length} clones.`); views.clear(); await ctx.refresh?.(); }
      catch (error) { stopAll.disabled = false; ctx.toast(error.message, true); }
      return;
    }
    const handback = event.target.closest?.('[data-shadow-handback]');
    if (handback) {
      event.preventDefault();
      try { await ctx.api('/shadow/handover', { method: 'POST', data: { taskId: handback.dataset.shadowHandback, to: handback.dataset.to } }); ctx.toast(t`Handed back.`); await ctx.refresh?.(); }
      catch (error) { ctx.toast(error.message, true); }
    }
  });
}
