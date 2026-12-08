import { t } from '../../../public/i18n.js';

export const clonesOf = (snap: any, agentId: any) => (snap?.specialists || []).filter((item: any) => item.shadowOf === agentId);
// Only in an agent's own chat (Rex Agent and rooms cannot be cloned); never starts clones by itself.
export function cloneSlash(snap: any, view: any, put: any) {
  if (view?.type !== 'run' || snap?.config?.shadowClone === false) return null;
  const run = (snap?.runs || []).find((item: any) => item.id === view.id);
  if (!run?.specialistId || run.main) return null;
  return { name: 'clone', hint: t('Shadow Clone, one per task: /clone L12 L13, list, stop, kill L12'), run: put };
}
const working = (agent: any) => ['busy', 'replying', 'waiting'].includes(agent?.status?.state);
const taskOf = (snap: any, id: any) => (snap?.tasks || []).find((task: any) => task.id === id) || null;

export const cloneOnTask = (snap: any, taskId: any) => (snap?.specialists || []).find((item: any) => item.shadowOf && item.shadowTask === taskId) || null;
export function cloneTagHtml(ctx: any, task: any) {
  const clone = cloneOnTask(ctx.ui.snap, task.id); if (!clone) return '';
  const step = ctx.ui.snap.taskSteps?.[task.id]?.[3] || '', label = step ? t`Clone · ${step}` : t('Clone');
  return `<span class="tk-clone${working(clone) ? ' on' : ''}" role="link" tabindex="0" data-open="specialist" data-id="${ctx.esc(clone.id)}" title="${ctx.esc(t`${clone.name}, clone on #${task.taskNumber}`)}">${ctx.avatar({ name: clone.name, agent: clone, size: 'xs' })}<span>${ctx.esc(label)}</span></span>`;
}

export function cloneTreeHtml(ctx: any, clones: any, agentRow: any) {
  if (!clones.length) return agentRow;
  const { esc, ui } = ctx, open = ui.view?.type === 'specialist' || ui.view?.type === 'run' ? ui.view.id : '';
  const label = (item: any) => { const task = taskOf(ui.snap, item.shadowTask); return task ? t`${item.name}, clone on #${task.taskNumber}` : t`${item.name}, clone`; };
  const mini = (item: any) => `<button type="button" class="mini${working(item) ? ' on' : ''}${open && (open === item.id || open === item.runId) ? ' sel' : ''}" data-open="specialist" data-id="${esc(item.id)}" title="${esc(label(item))}" aria-label="${esc(label(item))}">${ctx.avatar({ name: item.name, agent: item, size: 'xs' })}</button>`;
  return `<div class="cl-tree">${agentRow}<div class="cl-branch" role="group" aria-label="${esc(t`Clones`)}">${clones.map(mini).join('')}</div></div>`;
}

export function cloneStopAllHtml(ctx: any) {
  const count = (ctx.ui.snap?.specialists || []).filter((item: any) => item.shadowOf).length; if (!count) return '';
  return `<div class="cl-stopall"><span>${ctx.esc(count === 1 ? t`1 clone` : t`${count} clones`)}</span><button type="button" class="btn small danger" data-shadow-stopall>${t`Stop all clones`}</button></div>`;
}
const views = new Map();
function loadView(ctx: any, agentId: any) {
  const seen = views.get(agentId); if (seen && Date.now() - seen.at < 3000) return seen.data;
  views.set(agentId, { at: Date.now(), data: seen?.data || null });
  ctx.api(`/shadow/view?agent=${encodeURIComponent(agentId)}`).then((data: any) => { const before = JSON.stringify(views.get(agentId)?.data); views.set(agentId, { at: Date.now(), data }); if (JSON.stringify(data) !== before) ctx.render(); }).catch(() => {});
  return seen?.data || null;
}
function clonePanelHtml(ctx: any, agent: any) {
  const { esc } = ctx, mine = clonesOf(ctx.ui.snap, agent.id); if (!mine.length) return '';
  const view = loadView(ctx, agent.id), byId = new Map((view?.clones || []).map((item: any) => [item.clone, item]));
  const row = (clone: any) => {
    const live = byId.get(clone.id) || {}, task = taskOf(ctx.ui.snap, clone.shadowTask);
    const step = (live as any).step ? `${(live as any).step}${(live as any).stepOf ? ` (${(live as any).stepOf})` : ''}` : '';
    const files = ((live as any).changedFiles || []).length ? t`${(live as any).changedFiles.length} files changed` : '', where = (live as any).on ? t`on ${(live as any).on}` : '';
    return `<li class="sc-row"><span class="sc-av${working(clone) ? ' on' : ''}">${ctx.avatar({ name: clone.name, agent: clone, size: 'xs' })}</span>
      <span class="sc-main"><b>${task ? `#${esc(task.taskNumber)} ${esc(task.title)}` : esc(t('No task'))}</b><small>${[step, working(clone) ? t('Working') : t('Idle'), files, where].filter(Boolean).map(esc).join(' · ')}</small>${(live as any).lastAction ? `<small class="sc-last">${esc((live as any).lastAction)}</small>` : ''}</span>
      <span class="sc-acts"><button type="button" class="btn small" data-open="specialist" data-id="${esc(clone.id)}">${t`Open`}</button><button type="button" class="btn small danger" data-shadow-kill="${esc(clone.id)}" title="${esc(t`Stop this clone; ${agent.name} takes the task over from here`)}">${t`Kill`}</button></span></li>`;
  };
  return `<div class="sc-panel"><div class="sc-panel-h"><b>${esc(t`Clones of ${agent.name}`)}</b><button type="button" class="btn small danger" data-shadow-stopall="${esc(agent.id)}">${t`Stop all clones`}</button></div><ul>${mine.map(row).join('')}</ul></div>`;
}

export function cloneStripHtml(ctx: any, run: any) {
  const { esc, ui } = ctx, me = (ui.snap?.specialists || []).find((item: any) => item.id === run?.specialistId);
  if (me && !me.shadowOf && !run.roomOf) return clonePanelHtml(ctx, me);
  if (!me?.shadowOf) return '';
  const parent = (ui.snap.specialists || []).find((item: any) => item.id === me.shadowOf), task = taskOf(ui.snap, me.shadowTask);
  const kind = task?.playbook === 'bug' ? t('Bug fix') : task?.playbook === 'feature' ? t('Plan or feature') : t('Everyday task');
  const what = task ? `<a href="#" data-open="task" data-id="${esc(task.id)}">#${esc(task.taskNumber)} ${esc(task.title)}</a> · ${esc(kind)}` : esc(t`No task: it goes away soon.`);
  const back = task && parent ? `<button type="button" class="btn small" data-shadow-handback="${esc(task.id)}" data-to="${esc(parent.id)}">${esc(t`Hand back to ${parent.name}`)}</button>` : '';
  const kill = `<button type="button" class="btn small danger" data-shadow-kill="${esc(me.id)}">${t`Kill clone`}</button>`;
  return `<div class="sc-strip"><span class="sc-who">${esc(t`Clone of ${parent?.name || me.name}`)}</span><span class="sc-what">${what}</span>${back}${kill}</div>`;
}

function openGuide(_ctx: any, yes: any, { first = false } = {}) {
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
    const pick = (event.target as any).closest('[data-guide]'); if (!pick && event.target !== back) return;
    back.remove(); if (pick?.dataset.guide === 'yes') yes();
  });
  document.body.append(back); (back.querySelector('[data-guide="yes"]') as any).focus();
}

export function wireShadow(ctx: any) {
  document.addEventListener('click', async event => {
    const toggle = (event.target as any).closest?.('[data-shadow-switch]');
    if (toggle) {
      event.preventDefault();
      const turnOn = toggle.getAttribute('aria-checked') !== 'true', send = async (guideRead: any) => {
        try {
          await ctx.api('/shadow/playbook', { method: 'POST', data: { project: toggle.dataset.shadowSwitch, kind: toggle.dataset.kind, on: turnOn, guideRead } });
          if (ctx.ui.playbook) ctx.ui.playbook = { ...ctx.ui.playbook, shadowClone: turnOn };
          await ctx.refresh?.(); ctx.render();
        } catch (error) { ctx.toast((error as any).message, true); }
      };
      if (turnOn && !ctx.ui.snap?.shadow?.guideRead) openGuide(ctx, () => send(true)); else await send(false);
      return;
    }
    const kill = (event.target as any).closest?.('[data-shadow-kill]');
    if (kill) {
      event.preventDefault(); kill.disabled = true;
      try { const done = await ctx.api('/shadow/kill', { method: 'POST', data: { clone: kill.dataset.shadowKill } }); ctx.toast(done.queued ? done.message : done.agent ? t`Clone stopped. ${done.agent} takes #${done.task} over.` : t`Clone stopped.`); views.clear(); await ctx.refresh?.(); }
      catch (error) { kill.disabled = false; ctx.toast((error as any).message, true); }
      return;
    }
    const stopAll = (event.target as any).closest?.('[data-shadow-stopall]');
    if (stopAll) {
      event.preventDefault(); stopAll.disabled = true;
      try { const done = await ctx.api('/shadow/stop-all', { method: 'POST', data: { agent: stopAll.dataset.shadowStopall || '' } }); ctx.toast(done.asked && !done.removed.length ? t`Asked the other computer to stop its clones.` : done.removed.length === 1 ? t`Stopped 1 clone.` : t`Stopped ${done.removed.length} clones.`); views.clear(); await ctx.refresh?.(); }
      catch (error) { stopAll.disabled = false; ctx.toast((error as any).message, true); }
      return;
    }
    const handback = (event.target as any).closest?.('[data-shadow-handback]');
    if (handback) {
      event.preventDefault();
      try { await ctx.api('/shadow/handover', { method: 'POST', data: { taskId: handback.dataset.shadowHandback, to: handback.dataset.to } }); ctx.toast(t`Handed back.`); await ctx.refresh?.(); }
      catch (error) { ctx.toast((error as any).message, true); }
    }
  });
}
