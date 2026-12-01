import { t } from './i18n.js';
// Shadow Clone screens (L199, mockup v4): an agent with clones shows its name and one row of small pictures (the agent first,
// then each clone) with a spinning ring while working, a click opens that chat; the Shadow Clone switch on a playbook, with a
// one-time guide; and a strip on top of a clone's chat. The engine is src/shadow-clone.js.

export const clonesOf = (snap, agentId) => (snap?.specialists || []).filter(item => item.shadowOf === agentId);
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

// The sidebar row of an agent that has clones.
export function cloneRowHtml(ctx, agent, clones) {
  const { esc, ui } = ctx, open = ui.view?.type === 'specialist' || ui.view?.type === 'run' ? ui.view.id : '';
  const mini = (item, label) => `<button type="button" class="mini${working(item) ? ' on' : ''}${open && (open === item.id || open === item.runId) ? ' sel' : ''}" data-open="specialist" data-id="${esc(item.id)}" title="${esc(label)}" aria-label="${esc(label)}">${ctx.avatar({ name: item.name, agent: item, size: 'xs' })}</button>`;
  const cloneLabel = item => { const task = taskOf(ui.snap, item.shadowTask); return task ? t`${item.name}, clone on #${task.taskNumber}` : t`${item.name}, clone`; };
  return `<div class="cl-host"><span class="cl-name">${esc(agent.name)}</span><div class="crow">${mini(agent, t`${agent.name} itself`)}${clones.map(item => mini(item, cloneLabel(item))).join('')}</div></div>`;
}

// The Shadow Clone switch on a project's playbook. Only a code project's bug fix or plan or feature playbook can have it.
export function shadowSwitchHtml(ctx, slug, playbook) {
  const { esc, ui } = ctx;
  if (!ui.snap?.shadow?.available || !playbook) return '';
  const code = ['bug', 'feature', 'task'].includes(playbook.kind) && (ui.playbooksList || []).some(item => item.slug === slug && item.kind === 'bug');
  const on = Boolean(playbook.shadowClone);
  return `<div class="sc-switch${code ? '' : ' off'}"><div class="sc-text"><b>${t`Shadow Clone`}</b><span>${code ? t`Every agent on this playbook clones itself, one clone per task that can start, all at the same time.` : t`Needs a code project.`}</span></div>
    <button type="button" class="sw${on ? ' on' : ''}" role="switch" aria-checked="${on}" aria-label="${t`Shadow Clone`}" data-shadow-switch="${esc(slug)}" data-kind="${esc(playbook.kind || 'task')}" ${code ? '' : 'disabled'}></button></div>`;
}

// The strip on top of a clone's chat: whose clone, which task, and handing the task back to the agent.
export function cloneStripHtml(ctx, run) {
  const { esc, ui } = ctx, me = (ui.snap?.specialists || []).find(item => item.id === run?.specialistId);
  if (!me?.shadowOf) return '';
  const parent = (ui.snap.specialists || []).find(item => item.id === me.shadowOf), task = taskOf(ui.snap, me.shadowTask);
  const kind = task?.playbook === 'bug' ? t('Bug fix') : task?.playbook === 'feature' ? t('Plan or feature') : t('Everyday task');
  const what = task ? `<a href="#" data-open="task" data-id="${esc(task.id)}">#${esc(task.taskNumber)} ${esc(task.title)}</a> · ${esc(kind)}` : esc(t`No task: it goes away soon.`);
  const back = task && parent ? `<button type="button" class="btn small" data-shadow-handback="${esc(task.id)}" data-to="${esc(parent.id)}">${esc(t`Hand back to ${parent.name}`)}</button>` : '';
  return `<div class="sc-strip"><span class="sc-who">${esc(t`Clone of ${parent?.name || me.name}`)}</span><span class="sc-what">${what}</span>${back}</div>`;
}

// The one-time guide, as a sheet over the page. Turning Shadow Clone on is only possible through it the first time.
function openGuide(ctx, yes) {
  document.querySelector('.sc-guide-back')?.remove();
  const back = document.createElement('div'); back.className = 'dialog-back sc-guide-back';
  back.innerHTML = `<div class="dialog sc-guide" role="dialog" aria-modal="true" aria-label="${t`Before you turn on Shadow Clone`}"><b class="sc-guide-h">${t`Before you turn on Shadow Clone`}</b><ol>
    <li>${t`Every agent on this playbook clones itself, one clone per task that can start, all at the same time. Each clone works in its own folder.`}</li>
    <li>${t`Clones share the agent's own memory. A lesson one learns from a review reaches all of them at once.`}</li>
    <li>${t`Each clone works the steps of this playbook, one at a time.`}</li>
    <li>${t`When its task is done, the clone and its chat are gone for good. Only the agent stays, with everything learned.`}</li>
    <li>${t`Work that was never pushed is kept: its folder stays, and the agent's chat says where.`}</li></ol>
    <div class="row sc-guide-foot"><button type="button" class="btn" data-guide="no">${t`Not now`}</button><button type="button" class="btn primary" data-guide="yes">${t`I understand, turn it on`}</button></div></div>`;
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
    const handback = event.target.closest?.('[data-shadow-handback]');
    if (handback) {
      event.preventDefault();
      try { await ctx.api('/shadow/handover', { method: 'POST', data: { taskId: handback.dataset.shadowHandback, to: handback.dataset.to } }); ctx.toast(t`Handed back.`); await ctx.refresh?.(); }
      catch (error) { ctx.toast(error.message, true); }
    }
  });
}
