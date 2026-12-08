// @ts-nocheck
/* eslint-disable */
// Three parts of a chat from the classic page (public/chat.js appControl, splitCard; public/chat-agents.js chatTakers, moveRunDialog):
// Continue in Claude app, Move to chat for a run no agent owns, and the card that asks which of two computers' chats to keep.
import { esc } from '../../../public/html.js';
import { t } from '../lib/i18n';
import { live } from './live';

const ui = live.ui;
const APP_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/></svg>';
export function appControl(run, live) {
  if (run.inApp) {
    if (run.inApp.error) return `<button class="btn small" data-action="app-off" title="${esc(run.inApp.error)}">${t`Could not open in Claude app. Close`}</button> `;
    const open = run.inApp.url ? `<a class="btn small app-link" href="${esc(run.inApp.url)}" target="_blank" rel="noopener">${APP_ICON}${t('Open in Claude app')}</a>`
      : `<span class="btn small app-link" aria-busy="true">${APP_ICON}${t('Connecting…')}</span>`;
    return `${open} <button class="btn small" data-action="app-off" title="${t`Close it in the Claude app. The chat carries on here.`}">${t`Close in app`}</button> `;
  }
  // A chat on a model on this computer runs outside Claude, so the Claude app cannot carry it on.
  if ((run.provider || 'claude') !== 'claude' || String(run.model || '').startsWith('local:') || run.remote || run.cloudCopy || live || run.state === 'waiting') return '';
  return `<button class="btn small app-link" data-action="app-on" title="${t`Keep this chat open so you can chat with it from claude.ai/code or the Claude app on your phone`}">${APP_ICON}${t('Continue in Claude app')}</button> `;
}
export function splitCard(run) {
  const split = (ui.snap.chatSplits || []).find(item => item.runId === run.id); if (!split) return '';
  const when = value => value ? new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const side = item => `<div class="split-side"><b>${esc(item.name)}${item.here ? ` <span class="muted">${t('(this computer)')}</span>` : ''}</b>
    <span class="muted">${item.messages === 1 ? t`1 message` : t`${item.messages} messages`}${item.lastAt ? ` · ${t`last ${when(item.lastAt)}`}` : ''}</span>
    ${item.lastText ? `<q>${esc(item.lastText)}</q>` : ''}<button class="btn small primary" data-action="chat-pick" data-agent-id="${esc(split.agentId)}" data-node="${esc(item.node)}">${t`Keep this chat`}</button></div>`;
  return `<section class="split-card" role="alert"><h3>${t('This agent has two different chats')}</h3><p class="muted">${t('Your computers each kept their own chat with this agent. Pick the one to keep: every computer then shows that chat, and the other one is put away (not deleted).')}</p>
    <div class="split-sides">${split.sides.map(side).join('')}</div>${split.sides.length < 2 ? `<p class="muted small">${t('Waiting for the other computer to add its side. It has to be on.')}</p>` : ''}</section>`;
}
export const chatTakers = (ctx, run) => {
  const agents = (ctx.ui.snap.specialists || []).filter(agent => !agent.remote), owner = agents.find(agent => agent.id === run?.specialistId);
  if (!run || run.roomAgent || run.roomOf || agents.some(agent => agent.runId === run.id)) return [];
  return agents.filter(agent => owner ? agent.projectSlug === owner.projectSlug : Boolean(run.repositoryId) && agent.repositoryId === run.repositoryId).sort((left, right) => (right.id === owner?.id) - (left.id === owner?.id));
};
export function moveRunDialog(ctx, run) {
  const { esc, api, toast, refresh, open } = ctx, takers = chatTakers(ctx, run); if (!takers.length) return toast(t('No agent on this project can take this run.'), true);
  const back = document.createElement('div'); back.className = 'dialog-back';
  back.innerHTML = `<form class="dialog"><h2>${t`Move to a personal chat`}</h2><p class="muted small">${t`The agent you pick gets this run as its chat: click it in the sidebar to see this work and keep talking. Its current chat stays under Earlier chats.`}</p><label>${t`Agent`}<select name="agent">${takers.map(agent => `<option value="${esc(agent.id)}">${esc(agent.name)}</option>`).join('')}</select></label><div class="row"><button class="btn primary">${t`Move`}</button><button class="btn" type="button" data-close>${t`Cancel`}</button></div></form>`;
  document.body.append(back);
  back.addEventListener('click', event => { if (event.target === back || event.target.dataset.close !== undefined) back.remove(); });
  back.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault(); const agentId = new FormData(event.target).get('agent');
    try { const agent = await api(`/specialists/${agentId}/take-run`, { method: 'POST', data: { runId: run.id } }); back.remove(); await refresh({ full: true }); toast(t`This run is now ${agent.name}'s chat.`); open('run', run.id); } catch (error) { toast(error.message, true); }
  });
}

// Their buttons.
let wired = false;
export function wireChatExtras() {
  if (wired) return; wired = true;
  document.addEventListener('click', async event => {
    const target = event.target.closest?.('[data-action="app-on"],[data-action="app-off"],[data-action="move-to-chat"],[data-action="chat-pick"]'); if (!target) return;
    const action = target.dataset.action, run = (ui.snap.runs || []).find(item => item.id === (target.dataset.run || ui.view.id)) || (ui.view.type === 'main' ? (ui.snap.runs || []).find(item => item.main) : null);
    try {
      if (action === 'move-to-chat') { if (run) moveRunDialog(live, run); return; }
      if (action === 'chat-pick') { await live.api(`/specialists/${target.dataset.agentId}/chat-pick`, { method: 'POST', data: { node: target.dataset.node } }); live.toast(t('Kept. Every computer now shows this chat.')); await live.refresh(); return; }
      if (!run) return;
      await live.api(`/runs/${run.id}/app`, { method: 'POST', data: { on: action === 'app-on' } });
      live.toast(action === 'app-on' ? t('Opening this chat in the Claude app. Its link shows here in a few seconds.') : t('Closed in the Claude app. The chat carries on here.'));
      await live.refresh();
    } catch (error) { live.toast(error.message, true); }
  });
}
