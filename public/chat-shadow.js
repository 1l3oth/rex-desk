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

// The sidebar: the agent's own row as always (its picture turns while it works), and under it, joined to its picture by a
// line like a tree, one row of small pictures, one per clone, each turning while that clone works; a click opens its chat.
export function cloneTreeHtml(ctx, clones, agentRow) {
  if (!clones.length) return agentRow;
  const { esc, ui } = ctx, open = ui.view?.type === 'specialist' || ui.view?.type === 'run' ? ui.view.id : '';
  const label = item => { const task = taskOf(ui.snap, item.shadowTask); return task ? t`${item.name}, clone on #${task.taskNumber}` : t`${item.name}, clone`; };
  const mini = item => `<button type="button" class="mini${working(item) ? ' on' : ''}${open && (open === item.id || open === item.runId) ? ' sel' : ''}" data-open="specialist" data-id="${esc(item.id)}" title="${esc(label(item))}" aria-label="${esc(label(item))}">${ctx.avatar({ name: item.name, agent: item, size: 'xs' })}</button>`;
  return `<div class="cl-tree">${agentRow}<div class="cl-branch" role="group" aria-label="${esc(t`Clones`)}">${clones.map(mini).join('')}</div></div>`;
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

// The guide shows by itself, once, the first time an agent has tasks that would clone (Shadow Clone is on by default). Until
// the person presses "I understand" nothing clones; "Not now" asks again next time Rex Desk opens.
let guideAsked = false;
export function shadowGuideCheck(ctx) {
  const shadow = ctx.ui.snap?.shadow;
  if (guideAsked || !shadow?.available || shadow.guideRead || !(shadow.wouldClone > 0) || document.querySelector('.sc-guide-back, .dialog-back')) return;
  guideAsked = true;
  openGuide(ctx, async () => { try { await ctx.api('/shadow/guide', { method: 'POST', data: {} }); await ctx.refresh?.(); ctx.render(); } catch (error) { ctx.toast(error.message, true); } }, { first: true });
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
    const handback = event.target.closest?.('[data-shadow-handback]');
    if (handback) {
      event.preventDefault();
      try { await ctx.api('/shadow/handover', { method: 'POST', data: { taskId: handback.dataset.shadowHandback, to: handback.dataset.to } }); ctx.toast(t`Handed back.`); await ctx.refresh?.(); }
      catch (error) { ctx.toast(error.message, true); }
    }
  });
}
