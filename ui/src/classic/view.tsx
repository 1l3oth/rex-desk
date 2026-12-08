/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from '@tanstack/react-router';
import { create } from 'zustand';
import { esc } from '../../../public/html.js';
import { agentStage, agentAction, initAgentCard, wireLoop } from '../../../public/chat-agents.js';
import { tasksStage, taskStage, roomAction, initRoomInfo, initLocalTasks, avatarHtml, newRoomDialog } from '../../../public/chat-rooms.js';
import { devicesStage, devicesAction, initDevices } from '../../../public/chat-devices.js';
import { marketStage, marketAction, loadMarket, initMarket } from '../../../public/chat-market.js';
import { monitorStage, monitorAction } from '../../../public/chat-monitor.js';
import { netStage, loadNet, wireNet } from '../../../public/chat-net.js';
import { expStage } from '../../../public/chat-exp.js';
import { playbooksStage, wirePlaybook } from '../../../public/chat-playbook.js';
import { worktreesStage, wireWorktrees } from '../../../public/chat-worktrees.js';
import { pinsAction } from '../../../public/chat-pins.js';
import { inboxStage, wireInbox } from '../../../public/chat-inbox.js';
import { DecisionCard } from '../components/chat/decision';
import { t } from '../lib/i18n';
import { stateLabel } from './rail';
import { initPickers } from '../../../public/chat-pick.js';
import { wireLanes } from '../../../public/chat-lanes.js';
import { api } from '../lib/api';
import { hhmm } from '../lib/chat';
import { markdown } from '../lib/rich';
import { queryClient, useSnapshot } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { Stage } from './stage';

// Pages of the classic app drawn by the classic app's own modules (public/chat-*.js), so they look and work the same:
// the module draws the page from the desk, its own click handlers run, and React only routes and redraws.
export const classicUi: any = { view: { type: '', id: '' }, events: new Map(), picks: {}, outbox: new Map() };
const useTick = create<{ n: number; bump: () => void }>(set => ({ n: 0, bump: () => set(state => ({ n: state.n + 1 })) }));
const redraw = () => useTick.getState().bump();
let navigate: ((type: string, id?: string) => void) | null = null;

const mainRun = () => (classicUi.snap?.runs || []).find((run: any) => run.role === 'coordinator' && run.main && !run.roomAgent && run.computer === classicUi.snap?.computer) || (classicUi.snap?.runs || []).find((run: any) => run.main);
export const runTitle = (run: any) => { const task = run?.taskId ? (classicUi.snap?.tasks || []).find((item: any) => item.id === run.taskId) : null; return task?.titleEn || run?.title || run?.branch || t`Run ${String(run?.id || '').slice(0, 8)}`; };
export const personalAgent = (run: any) => {
  if (!run || run.roomAgent) return null;
  if (run.role === 'coordinator' && run.main) return { id: 'main', name: t('Rex Agent'), projectSlug: 'all projects', purpose: t('Knows every project and agent, and helps you decide who does what.'), main: true, status: { label: stateLabel(run) } };
  return run.specialistId ? (classicUi.snap?.specialists || []).find((agent: any) => agent.id === run.specialistId && agent.runId === run.id) || null : null;
};
const runById = (id: string) => (classicUi.snap?.runs || []).find((run: any) => run.id === id);
export const ctx: any = {
  get ui() { return classicUi; },
  api: (path: string, options?: any) => api(path, options), esc, markdown, hhmm,
  toast: (text: string, bad = false) => useUi.getState().say(text, bad),
  refresh: async () => { await queryClient.refetchQueries({ queryKey: ['state'] }); classicUi.snap = queryClient.getQueryData(['state']); redraw(); },
  render: redraw, renderAll: redraw,
  open: (type: string, id = '') => navigate?.(type, id),
  openChatFor: (agentId: string) => { const agent = (classicUi.snap?.specialists || []).find((item: any) => item.id === agentId); navigate?.(agent?.runId ? 'run' : agentId === 'main' || !agentId ? 'main' : 'specialist', agent?.runId || agentId); },
  openSettings: (section = '') => navigate?.('settings', section),
  askMain: async (text: string) => { const run = mainRun(); if (run) await api(`/runs/${run.id}/say`, { method: 'POST', data: { text } }); else await api('/main', { method: 'POST', data: { prompt: text } }); navigate?.('main'); },
  avatar: (args: any) => avatarHtml(ctx, args),
  mainRun, runById, isCollapsed: () => false, currentRunId: () => '', draftKey: () => `${classicUi.view.type}:${classicUi.view.id}`,
  pending: (runId: string) => (classicUi.snap?.interactions || []).filter((item: any) => item.state === 'pending' && (!runId || item.runId === runId)),
  bubble: () => '', note: (text: string) => `<div class="note">${text}</div>`, typing: () => '', tokenText: () => '',
  railItem: () => '', commands: {}, send: () => {}, micBusy: () => false,
};

// Each page: how it is drawn, what it loads first, and which clicks it answers.
const PAGES: Record<string, { stage: (ctx: any) => any; load?: (id: string) => Promise<unknown>; acts?: (action: string) => boolean; run?: (ctx: any, action: string, target: HTMLElement) => unknown }> = {
  // A question or an OK in Needs you is the chat's own card, put into the classic page where the classic one sat.
  inbox: { stage: c => inboxStage(c, { decisionCard: (item: any) => `<div class="dc-slot" data-dc="${esc(item.id)}"></div>`, personalAgent, runTitle }) },
  market: { stage: marketStage, load: () => loadMarket(ctx), acts: action => action.startsWith('mk-'), run: marketAction },
  tasks: { stage: tasksStage, acts: action => action === 'task-assign', run: roomAction },
  task: { stage: taskStage, load: async id => { const task = (classicUi.snap?.tasks || []).find((item: any) => item.id === id); classicUi.taskPlaybook = await api(`/playbook?project=${encodeURIComponent(task?.projectSlug || '')}&kind=${encodeURIComponent(task?.playbook || 'task')}`).catch(() => null); }, acts: action => action === 'task-assign', run: roomAction },
  specialist: { stage: agentStage, acts: action => action.startsWith('spec-') || action === 'chat-pick', run: agentAction as any },
  devices: { stage: devicesStage, acts: action => action.startsWith('dev-'), run: devicesAction },
  monitor: { stage: monitorStage, load: async () => { classicUi.monitor = await api('/monitor'); }, acts: action => action.startsWith('mo-'), run: monitorAction },
  worktrees: { stage: worktreesStage, load: () => api('/worktrees') },
  net: { stage: netStage, load: () => loadNet(ctx) },
  exp: { stage: expStage, load: () => loadNet(ctx) },
  playbooks: { stage: playbooksStage, load: async () => { classicUi.playbooksList = (await api<any>('/playbooks')).playbooks || []; } },
};
export const classicPages = new Set(Object.keys(PAGES));

// The classic modules' own listeners (pickers, forms, typing boxes) are set up once, with the shared ctx.
let wired = false;
function wireOnce() {
  if (wired) return; wired = true;
  // Each one on its own, so one that fails on this desk's data does not leave the others unwired.
  for (const init of [initPickers, initRoomInfo, initAgentCard, wireLoop, initLocalTasks, wireLanes, initDevices, initMarket, wireWorktrees, wireInbox, wireNet, wirePlaybook]) { try { (init as any)?.(ctx); } catch (error) { console.error('Classic page setup failed:', init?.name, error); } }
}

export function useClassicOpen() {
  const go = useNavigate();
  navigate ||= (type: string, id = '') => open(type, id);
  const open = (type: string, id = '') => {
    if (type === 'main') return void go({ to: '/chat' });
    if (type === 'room-new') { wireOnce(); return void newRoomDialog(ctx); }
    if (type === 'agent-new') { wireOnce(); return void agentAction(ctx, 'spec-new').catch((error: Error) => ctx.toast(error.message, true)); }
    if (type === 'run') return void go({ to: '/chat/$runId', params: { runId: id } });
    if (type === 'room' && id) return void go({ to: '/room/$roomId', params: { roomId: id } });
    if (type === 'specialist' && !id) return open('agent-new');
    if (type === 'settings') return void go({ to: '/$section', params: { section: 'settings' }, search: id ? { tab: id } as any : undefined });
    if (classicPages.has(type)) return void go({ to: '/$section', params: { section: type }, search: id ? { id } as any : undefined });
    location.href = `/?classic=1#/${type}${id ? `/${encodeURIComponent(id)}` : ''}`;
  };
  return open;
}

export function ClassicView({ type, id = '' }: { type: string; id?: string }) {
  useTick(state => state.n);
  const { data } = useSnapshot();
  const open = useClassicOpen();
  navigate = open;
  classicUi.snap = data;
  if (classicUi.view.type !== type || classicUi.view.id !== id) classicUi.view = { type, id };
  const page = PAGES[type];
  const box = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<HTMLElement[]>([]);
  useLayoutEffect(() => { const found = [...(box.current?.querySelectorAll<HTMLElement>('[data-dc]') || [])]; setSlots(current => current.length === found.length && current.every((slot, index) => slot === found[index]) ? current : found); });
  useEffect(() => { wireOnce(); }, []);
  useEffect(() => { if (data && page?.load) void page.load(id).catch(() => {}).finally(redraw); }, [type, id, Boolean(data)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data || !page) return null;
  let model: any;
  try { model = page.stage(ctx); } catch (error) { model = { title: type, feed: `<div class="page"><p class="muted">${esc((error as Error).message)}</p></div>` }; }
  const click = async (event: React.MouseEvent) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-open],[data-action]'); if (!target) return;
    if (target.dataset.open) {
      event.preventDefault();
      const kind = target.dataset.open, to = target.dataset.id || '';
      if (kind === 'specialist' && !target.dataset.profile) { const agent = (data as any).specialists?.find((item: any) => item.id === to); if (agent?.runId) return open('run', agent.runId); }
      return open(kind, to);
    }
    const action = target.dataset.action || '';
    try {
      if (page.acts?.(action)) await page.run?.(ctx, action, target);
      else if (action.startsWith('pin-')) await pinsAction(ctx, action, target);
      else if (action.startsWith('spec-')) await (agentAction as any)(ctx, action, target);
      else if (action === 'new-room') newRoomDialog(ctx);
      else if (action === 'settings-open') open('settings');
      else return;
      redraw();
    } catch (error) { ctx.toast((error as Error).message, true); }
  };
  const html = (value?: string) => value ? <span className="md-in" dangerouslySetInnerHTML={{ __html: value }} /> : null;
  return (
    <div className="md-in" ref={box} onClick={event => void click(event)}>
      <Stage title={model.title || ''} meta={model.meta || ''} chips={html(model.chips)} actions={html(model.actions)} back={model.back ? () => open(model.back) : undefined}
        members={html(model.members)} banner={html(model.banner)} side={html(model.side)} sideClass={model.sideClass || ''} top={model.top} start={model.start} feedClass={model.feedClass || ''} feedHtml={model.feed || ''} />
      {slots.map(slot => { const item = ((data as any).interactions || []).find((entry: any) => entry.id === slot.dataset.dc); return item ? createPortal(<DecisionCard item={item} runTitle={runTitle(runById(item.runId))} onDone={() => void ctx.refresh()} />, slot, item.id) : null; })}
    </div>
  );
}
