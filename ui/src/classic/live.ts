/* eslint-disable @typescript-eslint/no-explicit-any */
import { openAccounts } from '../lib/open-accounts';
// The classic app's shared helpers that are not a page of their own: notifications (the bell's list, pop-ups and sounds)
// and agent groups (New group, a group's menu, Move to group on a right click or long press). They are the classic
// modules, given a ctx that reads the desk from React's cache and opens pages through the React router.
import { syncIsland, wireIsland } from './island';
import { openFile } from '../components/files/window';
import { esc } from '../../../public/html.js';
import { avatarHtml } from './av';
import { initGroups } from '../components/groups';
import { watchForUpdates } from '../lib/update';
import { maybeInstallGuide } from '../../../public/install-guide.js';
import { api } from '../lib/api';
import { hhmm } from '../lib/chat';
import { markdown } from '../lib/rich';
import { queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { nav } from './open';
import { useHeld } from '../lib/held';
import { useTaskUi } from '../lib/task-store';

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
  avatar: (args: any) => avatarHtml(args, (queryClient.getQueryData(['avatars']) as { AVATARS?: string[] } | undefined)?.AVATARS),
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
  pending: (runId = '') => (ui.snap?.interactions || []).filter((item: any) => item.state === 'pending' && !item.heldBy && !useHeld.getState().hidden.includes(item.id) && (!runId || item.runId === runId)),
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
  // After each change of the desk, as the classic page did after each refresh: notices, the island, and a check for updates.
  let first = true;
  const seen = () => {
    const snap: any = queryClient.getQueryData(['state']); if (!snap) return; ui.snap = { ...snap }; // a copy: a classic module that sets ui.snap.sidebar must not change the cached state in place, or the redraw sees no change
    for (const step of [() => { if (snap.update?.supported) watchForUpdates(live.api); }, () => syncIsland(live)]) { try { step(); } catch (error) { console.error(error); } }
    if (first) { first = false; maybeInstallGuide(); }
  };
  queryClient.getQueryCache().subscribe(event => { if (event.query.queryKey[0] === 'state' && event.type === 'updated') seen(); });
  seen();
  wireIsland(live); addEventListener('hashchange', () => syncIsland(live));
  // Once the page's own update is over: the pill draws late inside one, and would be measured with its old words.
  useTaskUi.subscribe((now, was) => { if (now.front !== was.front || now.atDesk !== was.atDesk) queueMicrotask(() => syncIsland(live)); });
  initGroups();
  // A file link anywhere (a reply, a task, a card) opens in the file window, as classic wireFiles did.
  document.addEventListener('click', event => {
    const target = (event.target as Element).closest?.<HTMLElement>('[data-file-open]'); if (!target) return;
    event.preventDefault(); event.stopPropagation();
    const view = viewOf();
    void openFile(target.dataset.fileOpen || '', { run: target.dataset.fileRun || (view.type === 'run' ? view.id : ''), room: view.type === 'room' ? view.id : '' });
  }, true);
  // AI accounts (the phone menu's AI usage, the profile menu's AI provider, the setup list) open the classic accounts dialog.
  document.addEventListener('click', event => { if (!(event.target as Element).closest?.('[data-action="accounts"]')) return; event.stopPropagation(); void openAccounts(); }, true);
}
