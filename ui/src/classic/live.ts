/* eslint-disable @typescript-eslint/no-explicit-any */
// The classic app's shared helpers that are not a page of their own: notifications (the bell's list, pop-ups and sounds)
// and agent groups (New group, a group's menu, Move to group on a right click or long press). They are the classic
// modules, given a ctx that reads the desk from React's cache and opens pages through the React router.
import { syncIsland, wireIsland } from './island';
import { openFile } from '../components/files/window';
import { wireCopy } from '../../../public/chat-copy.js';
import { esc } from '../../../public/html.js';
import { avatarHtml } from '../../../public/chat-rooms.js';
import { noticesAction, watchNotices } from '../../../public/chat-notices.js';
import { initGroups } from '../../../public/chat-groups.js';
import { showUpdateCard, updateLater, updateShow, installUpdate, revealInstaller, updateWhenIdle, watchForUpdates, showSyncNote } from '../../../public/chat-update.js';
import { maybeInstallGuide } from '../../../public/install-guide.js';
import { watchForStar } from '../../../public/chat-star.js';
import '../../../public/chat-palette.js';
import { api } from '../lib/api';
import { hhmm } from '../lib/chat';
import { markdown } from '../lib/rich';
import { queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { nav } from './open';
import { EXP_ICON, FOLDER, SVG } from './icons';
import { t } from '../lib/i18n';

const viewOf = (): { type: string; id: string } => {
  const [path, query = ''] = location.hash.replace(/^#/, '').split('?'), parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  if (!parts.length || parts[0] === 'chat') return parts[1] ? { type: 'run', id: parts[1] } : { type: 'main', id: '' };
  if (parts[0] === 'room') return { type: 'room', id: parts[1] || '' };
  return { type: parts[0], id: new URLSearchParams(query).get('id') || '' };
};
const ui: any = { snap: { ...(queryClient.getQueryData(['state']) || {}) }, events: new Map(), picks: {}, get view() { return viewOf(); } };
export const live: any = {
  ui, esc, hhmm, markdown, initials: (text: string) => (String(text).match(/[\p{L}\p{N}]/gu) || ['?']).slice(0, 2).join('').toUpperCase(), api: (path: string, options?: any) => api(path, options),
  toast: (text: string, bad = false) => useUi.getState().say(text, bad),
  refresh: async () => { await queryClient.refetchQueries({ queryKey: ['state'] }); },
  // A classic module that changed ui.snap itself (a group saved) shows it at once.
  renderAll: () => queryClient.setQueryData(['state'], { ...ui.snap }), render: () => queryClient.setQueryData(['state'], { ...ui.snap }),
  open: (type: string, id = '') => nav.open?.(type, id),
  openSettings: (section = '') => nav.open?.('settings', section),
  avatar: (args: any) => avatarHtml(live, args),
  // What the classic modules read from the old page's ctx (public/chat.js).
  mainRun: () => (ui.snap?.runs || []).find((run: any) => run.role === 'coordinator' && run.main && !run.roomAgent && run.computer === ui.snap?.computer),
  currentRunId: () => { const view = viewOf(); return (view.type === 'main' ? live.mainRun()?.id : view.type === 'run' ? view.id : '') || ''; },
  redraw: () => queryClient.setQueryData(['state'], { ...ui.snap }),
  askMain: async (text: string) => {
    const run = live.mainRun(), working = ['starting', 'running', 'queued', 'waiting', 'verifying'].includes(run?.state);
    if (run) await api(`/runs/${run.id}/${working ? 'say' : 'resume'}`, { method: 'POST', data: working ? { text } : { prompt: text } });
    else await api('/main', { method: 'POST', data: { prompt: text } });
    nav.open?.('main', ''); await queryClient.refetchQueries({ queryKey: ['state'] });
  },
  pending: (runId = '') => (ui.snap?.interactions || []).filter((item: any) => item.state === 'pending' && (!runId || item.runId === runId)),
  runById: (id: string) => (ui.snap?.runs || []).find((run: any) => run.id === id),
  draftKey: () => { const view = viewOf(); return `${view.type}:${view.id || ''}`; },
  openChatFor: (agentId: string) => {
    if (!agentId || agentId === 'main') return nav.open?.('main', '');
    const agent = (ui.snap?.specialists || []).find((item: any) => item.id === agentId); if (!agent) return;
    if (!agent.remote && agent.runId && (ui.snap?.runs || []).some((run: any) => run.id === agent.runId)) return nav.open?.('run', agent.runId);
    return nav.open?.('specialist', agent.id);
  },
  micBusy: () => Boolean(document.querySelector('.composer .mic.on, .voice-stage')),
};

let wired = false;
export function wireLive() {
  if (wired) return; wired = true;
  (window as any).__rexCtx = live; // the desktop app and a tapped phone notice open a chat through window.__rexOpenLink, which reads it
  // After each change of the desk, as the classic page did after each refresh: notices, the update card, the cloud sync note.
  const embed = document.documentElement.classList.contains('embed');
  let first = true;
  const seen = () => {
    const snap: any = queryClient.getQueryData(['state']); if (!snap) return; ui.snap = { ...snap }; // a copy: a classic module that sets ui.snap.sidebar must not change the cached state in place, or the redraw sees no change
    for (const step of [() => watchNotices(live), () => showUpdateCard(snap.update), () => showSyncNote(snap.cloudSync), () => { if (snap.update?.supported) watchForUpdates(live.api); }, () => syncIsland(live)]) { try { step(); } catch (error) { console.error(error); } }
    if (first) { first = false; maybeInstallGuide(); if (!embed) watchForStar(); }
  };
  queryClient.getQueryCache().subscribe(event => { if (event.query.queryKey[0] === 'state' && event.type === 'updated') seen(); });
  seen();
  wireIsland(live); addEventListener('hashchange', () => syncIsland(live));
  initGroups(live);
  wireCopy(live.toast);
  // A file link anywhere (a reply, a task, a card) opens in the file window, as classic wireFiles did.
  document.addEventListener('click', event => {
    const target = (event.target as Element).closest?.<HTMLElement>('[data-file-open]'); if (!target) return;
    event.preventDefault(); event.stopPropagation();
    const view = viewOf();
    void openFile(target.dataset.fileOpen || '', { run: target.dataset.fileRun || (view.type === 'run' ? view.id : ''), room: view.type === 'room' ? view.id : '' });
  }, true);
  void import('./chat-extras').then(module => module.wireChatExtras());
  // AI accounts (the phone menu's AI usage, the profile menu's AI provider, the setup list) open the classic accounts dialog.
  document.addEventListener('click', event => { if (!(event.target as Element).closest?.('[data-action="accounts"]')) return; event.stopPropagation(); void import('./accounts').then(module => module.accountsDialog()); }, true);
  // The phone list's More button: the classic sheet (public/chat.js m-more), item for item.
  const iconAv = (name: string) => `<span class="av sm icon">${SVG[name]}</span>`;
  document.addEventListener('click', event => {
    const target = event.target as Element;
    const sheet = target.closest?.('.dialog-back.m-more-sheet');
    if (sheet) {
      const open = target.closest?.<HTMLElement>('[data-open]'), action = target.closest?.<HTMLElement>('[data-action]')?.dataset.action;
      if (open) live.open(open.dataset.open, open.dataset.id || '');
      else if (action === 'new-room') live.open('room-new');
      else if (action === 'spec-new') live.open('agent-new');
      else if (action === 'sync') { live.toast(t('Syncing issues…')); void api('/sync', { method: 'POST', data: {} }).then(() => { live.toast(t('Issues synced.')); return live.refresh(); }).catch((error: Error) => live.toast(error.message, true)); }
      if (target === sheet || target.closest('.m-sheet-close') || target.closest('.m-sheet-item')) sheet.remove();
      return;
    }
    if (!target.closest?.('[data-action="m-more"]')) return;
    event.stopPropagation();
    const back = document.createElement('div'); back.className = 'dialog-back m-more-sheet';
    const item = (attrs: string, icon: string, label: string) => `<button type="button" class="m-sheet-item" ${attrs}>${icon}<span>${label}</span></button>`;
    back.innerHTML = `<div class="dialog m-sheet" role="dialog" aria-label="${t('More')}">
    ${item('data-action="new-room"', iconAv('main'), t('New meeting room'))}
    ${item('data-action="spec-new"', iconAv('person'), t('New agent'))}
    ${item('data-action="group-new"', `<span class="av sm icon">${FOLDER}</span>`, t('New group'))}
    ${item('data-action="accounts"', iconAv('usage'), t('AI usage'))}
    ${item('data-open="devices" data-id=""', iconAv('devices'), t('Devices'))}
    ${item('data-open="playbooks" data-id=""', iconAv('tasks'), t('Playbooks'))}
    ${item('data-open="monitor" data-id=""', iconAv('monitor'), t('Memory'))}
    ${item('data-open="exp" data-id=""', `<span class="av sm icon">${EXP_ICON}</span>`, t('Experimental'))}
    ${item('data-action="sync"', iconAv('tasks'), t('Sync tasks now'))}
    <button type="button" class="btn m-sheet-close">${t('Close')}</button></div>`;
    document.body.append(back);
  }, true);
  // The update card's buttons.
  document.addEventListener('click', event => {
    const action = (event.target as Element).closest?.<HTMLElement>('[data-action^="update-"]')?.dataset.action; if (!action) return;
    const run = { 'update-install': () => installUpdate(live.api), 'update-reveal': () => revealInstaller(live.api), 'update-later': () => updateLater(), 'update-show': () => updateShow(ui.snap.update), 'update-when-idle': () => updateWhenIdle(live.api), 'update-cancel': () => updateWhenIdle(live.api, false) }[action];
    if (run) void Promise.resolve(run()).catch((error: Error) => live.toast(error.message, true));
  });
  // Clicks on the bell, inside its list, and on a pop-up; Settings answers its own notification switches.
  document.addEventListener('click', event => {
    const target = (event.target as Element).closest?.<HTMLElement>('[data-action^="nt-"]'); if (!target) return;
    const action = target.dataset.action!;
    if (action !== 'nt-panel' && !target.closest('.nt-pane, .nt-stack, .nt-pop')) return;
    event.preventDefault();
    void noticesAction(live, action, target).catch((error: Error) => live.toast(error.message, true));
  });
}
