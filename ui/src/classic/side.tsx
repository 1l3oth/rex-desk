/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { esc } from '../../../public/html.js';
import { collectShared, sharedTabsHtml } from '../../../public/chat-media.js';
import { chatPins, pinsAction } from '../../../public/chat-pins.js';
import { crewHtml, saveSideTab, sideTabsHtml } from '../../../public/chat-sidetabs.js';
import { terminalHtml } from '../../../public/chat-activity.js';
import { chatWorktrees, worktreeSideHtml } from '../../../public/chat-worktrees.js';
import { whereLine } from '../../../public/chat-where.js';
import { subagentsFromEvents, subagentsPanel } from '../../../public/chat-subagents.js';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { hhmm, provider } from '../lib/chat';
import { markdown } from '../lib/rich';
import { queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { Picker } from '../components/picker';
import { openFile } from '../components/chat/viewer';
import { Av, avatarHtml } from './av';
import { wireShadow } from '../../../public/chat-shadow.js';
import { classicHref, guardStopped, stateLabel, stateTone } from './rail';
import { useClassicOpen } from './open';

// The classic side panel of a chat (public/chat.js personalSide): Profile, Connectors, Team, Worktrees and Terminal tabs,
// drawn by the classic page's own helpers so it looks the same. What the classic page keeps in its ui object lives here.
const memo: any = {};
const useTick = create<{ n: number; bump: () => void }>(set => ({ n: 0, bump: () => set(state => ({ n: state.n + 1 })) }));
export function classicCtx(snap: any, extra: Record<string, unknown> = {}) {
  Object.assign(memo, { snap, ...extra });
  return {
    ui: memo, esc, hhmm, markdown,
    api: (path: string, options?: any) => api(path, options),
    toast: (text: string, bad = false) => useUi.getState().say(text, bad),
    refresh: () => queryClient.refetchQueries({ queryKey: ['state'] }),
    render: () => useTick.getState().bump(),
    avatar: (options: any) => avatarHtml(options, (queryClient.getQueryData(['avatars']) as any)?.AVATARS),
    mainRun: () => (snap?.runs || []).find((run: any) => run.role === 'coordinator' && run.main && !run.roomAgent),
  };
}

// The classic clone buttons (Kill, Stop all clones, Hand back) answer clicks anywhere on the page, once.
let shadowWired = false;
export function useShadowClicks(snap: any) { useEffect(() => { if (shadowWired) return; shadowWired = true; wireShadow(classicCtx(snap)); }, [snap]); }

const TEAM_OPEN = new Set(['queued', 'working', 'needs-manager']);
const aiKey = (value: string) => ['codex', 'gemini', 'openrouter'].includes(value) ? value : 'claude';
const ago = (value: string) => { const minutes = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 60000)); return minutes < 1 ? t('now') : minutes < 60 ? t`${minutes}m` : minutes < 1440 ? t`${Math.round(minutes / 60)}h` : t`${Math.round(minutes / 1440)}d`; };
const TEAM_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3.5 19c.8-3 3-4.6 5.5-4.6s4.7 1.6 5.5 4.6"/><path d="M15.5 5.2a3 3 0 0 1 0 5.6M17.5 14.8c1.5.6 2.6 1.9 3 4.2"/></svg>';
const CLOSE = () => `<button type="button" class="side-x" data-action="chat-info-close" aria-label="${t('Close the side panel')}" title="${t('Close')}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>`;
const OPEN_FULL = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-8.5 8.5M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';

function teamOf(snap: any, agentId: string) {
  const tasks = (snap.teamTasks || []).filter((task: any) => task.managerId === agentId || task.workerId === agentId);
  return { tasks, open: tasks.filter((task: any) => TEAM_OPEN.has(task.state)).length, owed: tasks.some((task: any) => task.state === 'needs-manager' && task.managerId === agentId) };
}
function teamPanel(agent: any, team: any) {
  const label: Record<string, string> = { queued: t('Waiting its turn'), working: t('Working'), 'needs-manager': t('Has a question'), done: t('Done'), failed: t('Failed'), stalled: t('Stalled'), canceled: t('Canceled') };
  const tone: Record<string, string> = { working: 'live', 'needs-manager': 'owed', done: 'done', failed: 'bad', stalled: 'bad', queued: '', canceled: '' };
  const row = (task: any) => {
    const mine = task.managerId === agent.id, other = mine ? task.workerName : task.managerName || t('its manager'), when = hhmm(task.endedAt || task.createdAt);
    return `<li class="tm-task ${tone[task.state] || ''}"><div class="tm-top"><span class="tm-dot ${tone[task.state] || ''}" aria-hidden="true"></span><b>${esc(task.title)}</b><span class="tm-when">${esc(when)}</span></div>
      <p class="tm-who">${mine ? t`To ${esc(other)}` : t`From ${esc(other)}`}${task.remote ? ` · ${t('on your other computer')}` : ''} · <span class="tm-state">${label[task.state] || esc(task.state)}</span></p>
      ${task.state === 'needs-manager' && task.question ? `<blockquote>${esc(task.question)}</blockquote>${mine ? `<div class="tm-answer"><input name="tm-answer" placeholder="${t`Answer for ${esc(agent.name)}`}" aria-label="${t('Answer')}"><button type="button" class="btn small primary" data-action="team-answer" data-task="${esc(task.id)}">${t('Send')}</button></div>` : ''}` : ''}
      ${task.answer && ['done', 'failed'].includes(task.state) ? `<details class="tm-result"><summary>${t('Result')}</summary><p>${esc(task.answer)}</p></details>` : ''}
      ${mine && TEAM_OPEN.has(task.state) ? `<button type="button" class="btn small tm-cancel" data-action="team-cancel" data-task="${esc(task.id)}">${t('Cancel')}</button>` : ''}</li>`;
  };
  const open = team.tasks.filter((task: any) => TEAM_OPEN.has(task.state)), past = team.tasks.filter((task: any) => !TEAM_OPEN.has(task.state));
  if (!team.tasks.length) return '';
  return `<div class="side-body tm">${open.length ? `<h3 class="tm-sec">${t('Now')}<span class="cnt">${open.length}</span></h3><ul class="tm-list">${open.map(row).join('')}</ul>` : ''}${past.length ? `<h3 class="tm-sec">${t('Finished')}<span class="cnt">${past.length}</span></h3><ul class="tm-list">${past.slice(0, 30).map(row).join('')}</ul>` : ''}</div>`;
}
function sharedTabButtons(shared: any, tab: string, pinned = 0) {
  const count: Record<string, number> = { media: shared.media.length, files: shared.files.length, links: shared.links.length, pinned };
  return [['media', t('Media')], ['files', t('Files')], ['links', t('Links')], ['pinned', t('Pinned')]].map(([key, label]) => `<button type="button" class="tab ${tab === key ? 'on' : ''}" data-action="chat-shared" data-tab="${key}">${label}${count[key] ? `<span class="tcount quiet">${count[key]}</span>` : ''}</button>`).join('');
}
function toolsHtml(id: string) {
  const tools = memo.tools?.[id];
  if (!tools || tools.loading) {
    memo.tools ||= {};
    if (!tools) { memo.tools[id] = { loading: true }; void api<any>(`/agents/tools?agent=${encodeURIComponent(id)}`).then(found => { memo.tools[id] = found; useTick.getState().bump(); }).catch(() => {}); }
    return `<section class="aps-sec"><h3>${t('Tools')}</h3><p class="aps-faint">${t('Checking…')}</p></section>`;
  }
  const servers = tools.servers || [], skills = tools.skills || [], more = tools.more || [];
  const server = (item: any) => `<li class="${item.error ? 'tl-failed' : ''}"><b>${esc(item.name)}</b><small>${item.error ? `${t('Could not connect')} · ${esc(item.error)}` : item.tools.length ? esc(item.tools.join(', ')) : t('Its tools are listed the first time it is used.')}</small></li>`;
  const skill = (item: any) => `<li><b>${esc(item.name)}</b><small>${esc(item.description || '')}</small></li>`;
  const count = more.length ? t`${servers.length} MCP · ${skills.length} skills + ${more.length} by search` : t`${servers.length} MCP · ${skills.length} skills`;
  return `<details class="aps-tools"><summary><h3>${t('Tools')}</h3><span class="aps-faint">${count}</span></summary>
    <h4 class="tl-h">${t('MCP servers')}</h4><ul class="tl-list">${servers.map(server).join('') || `<li class="muted small">${t('None.')}</li>`}</ul>
    <h4 class="tl-h">${t('Skills named in its instructions')}</h4><ul class="tl-list">${skills.map(skill).join('') || `<li class="muted small">${t('None.')}</li>`}</ul>
    ${more.length ? `<details class="tl-more"><summary>${t`${more.length} more it can find with search`}</summary><ul class="tl-list">${more.map(skill).join('')}</ul></details>` : ''}</details>`;
}
function earlierChats(snap: any, agent: any) {
  const runs = (snap.runs || []).filter((run: any) => run.specialistId === agent.id && !run.roomAgent && !run.roomId && run.id !== agent.runId)
    .sort((left: any, right: any) => String(right.updatedAt || right.createdAt).localeCompare(String(left.updatedAt || left.createdAt))).slice(0, 12);
  if (!runs.length) return '';
  return `<section class="aps-sec"><h3>${t('Earlier chats')} <span class="aps-count">${runs.length}</span></h3><ul class="tl-list">${runs.map((run: any) => `<li><button type="button" class="link-btn" data-open="run" data-id="${esc(run.id)}"><b>${esc(run.title || run.taskTitle || t('Chat'))}</b></button><small>${esc(ago(run.updatedAt || run.createdAt))}</small></li>`).join('')}</ul></section>`;
}

// A room's two faces (or its own picture), as the classic avatarHtml draws them in the xs size.
function roomAvatar(room: any) {
  const faces = (queryClient.getQueryData(['avatars']) as any)?.AVATARS, list = (memo.snap?.specialists || []);
  if (room.image) return `<span class="av xs"><img src="/api/rooms/${encodeURIComponent(room.id)}/image?v=${encodeURIComponent(room.imageAt || '')}" alt=""></span>`;
  const pics = (room.members || []).map((member: any) => list.find((agent: any) => agent.id === (member.id || member))).filter(Boolean).slice(0, 2).map((agent: any) => avatarHtml({ name: agent.name, agent }, faces).replace(/^<span[^>]*>|<\/span>$/g, ''));
  return pics.length === 2 ? `<span class="av av-pair xs" aria-hidden="true">${pics.join('')}</span>` : avatarHtml({ name: room.name, size: 'xs' }, faces);
}
const readTab = () => { try { return localStorage.getItem('rex-side-tab-chat') || 'profile'; } catch { return 'profile'; } };
const readShared = () => { try { return localStorage.getItem('rex-side-shared-chat') || 'media'; } catch { return 'media'; } };
export const useSideTab = create<{ tab: string; part: string; set: (tab: string) => void; setPart: (part: string) => void }>(set => ({
  tab: readTab(), part: readShared(),
  set: tab => set({ tab: saveSideTab('chat', tab) }),
  setPart: part => { try { localStorage.setItem('rex-side-shared-chat', part); } catch { /* private window */ } set({ part }); },
}));

// One click handler for everything drawn from classic HTML in the side panel.
function useSideClicks(box: React.RefObject<HTMLElement | null>, { close, run, agent, events }: { close: () => void; run: any; agent: any; events: any[] }) {
  const open = useClassicOpen();
  const { set, setPart } = useSideTab();
  useEffect(() => {
    const root = box.current; if (!root) return;
    const click = async (event: MouseEvent) => {
      const target = (event.target as Element).closest<HTMLElement>('[data-action],[data-open],[data-file-open],[data-wt-act],[data-copy]'); if (!target || !root.contains(target)) return;
      const action = target.dataset.action || '', ctx = classicCtx(queryClient.getQueryData(['state']), { view: { type: 'run', id: run.id }, events: new Map([[run.id, events]]) });
      try {
        if (target.dataset.fileOpen !== undefined) { event.preventDefault(); void openFile(target.dataset.fileOpen); return; }
        if (target.dataset.copy !== undefined) { await navigator.clipboard?.writeText(target.dataset.copy); ctx.toast(t('Path copied.')); return; }
        if (target.dataset.wtAct) {
          event.preventDefault();
          const act = target.dataset.wtAct;
          if (act === 'copy') { await navigator.clipboard.writeText(target.dataset.path || ''); ctx.toast(t('Folder copied.')); }
          else if (act === 'rescan') { await api('/worktrees'); await ctx.refresh(); ctx.toast(t('Worktrees refreshed.')); }
          else if (act === 'changes') { memo.wtChanges?.delete(target.dataset.wt); ctx.render(); }
          else if (act === 'remove') { await api(`/worktrees/${target.dataset.wt}/tasks`, { method: 'POST', data: { taskId: target.dataset.task, remove: true } }); await ctx.refresh(); }
          return;
        }
        if (target.dataset.open) {
          event.preventDefault();
          const kind = target.dataset.open, id = target.dataset.id || '';
          open(kind, id);
          return;
        }
        if (action === 'chat-tab') set(target.dataset.tab || 'profile');
        else if (action === 'chat-shared') setPart(target.dataset.tab || 'media');
        else if (action === 'chat-info-close') close();
        else if (action.startsWith('pin-')) await pinsAction(ctx, action, target);
        else if (action === 'team-cancel' || action === 'team-answer') {
          const text = action === 'team-answer' ? target.closest('.tm-task')?.querySelector<HTMLInputElement>('[name="tm-answer"]')?.value.trim() || '' : '';
          if (action === 'team-answer' && !text) { ctx.toast(t('Write the answer first.'), true); return; }
          await api(`/team/${encodeURIComponent(target.dataset.task || '')}`, { method: 'POST', data: { action: action === 'team-cancel' ? 'cancel' : 'answer', text } });
          ctx.toast(action === 'team-cancel' ? t('Canceled.') : t('Sent.')); await ctx.refresh();
        } else if (action === 'spec-follow') {
          await api(`/specialists/${agent.id}/follow`, { method: 'POST', data: { on: agent.follows === false } });
          ctx.toast(agent.follows !== false ? t('It stays on its own computer now.') : t('It now works on whichever computer you write to it from.')); await ctx.refresh();
        } else if (action === 'avatar-pick') { const [{ ctx: viewCtx }, { openAvatarPicker }] = await Promise.all([import('./view'), import('../../../public/chat-avatar.js')]); openAvatarPicker(viewCtx, agent); }
        else if (action === 'spec-move') { target.dataset.agentId = agent.id; const [{ ctx: viewCtx }, { agentAction }] = await Promise.all([import('./view'), import('../../../public/chat-agents.js')]); await (agentAction as any)(viewCtx, 'spec-move', target); }
        else if (action === 'connectors-classic') location.href = classicHref(`#/specialist/${encodeURIComponent(agent.id)}`);
      } catch (error) { ctx.toast((error as Error).message, true); }
    };
    root.addEventListener('click', click);
    return () => root.removeEventListener('click', click);
  }, [box, close, run, agent, events, open, set, setPart]);
}

export function ClassicSide({ snap, run, agent, events, shells, close }: { snap: any; run: any; agent: any; events: any[]; shells: any[]; close: () => void }) {
  useTick(state => state.n);
  const box = useRef<HTMLDivElement>(null);
  const { tab: saved, part: savedPart } = useSideTab();
  const accounts = useQuery({ queryKey: ['agents-accounts'], queryFn: () => api<any>('/agents'), staleTime: 60_000 });
  useSideClicks(box, { close, run, agent, events });
  const [slot, setSlot] = useState<Element | null>(null);
  const ctx = classicCtx(snap, { accounts: accounts.data, view: { type: 'run', id: run.id } });

  const trees = chatWorktrees(memo, { runId: run.id, agentId: agent.id });
  const subs = subagentsFromEvents(events, { runId: run.id });
  const team = teamOf(snap, agent.id), working = stateTone(run) === 'working';
  const tab = saved === 'terminal' && shells.length ? 'terminal' : ['connectors', 'worktrees'].includes(saved) ? saved : saved === 'team' || saved === 'subagents' ? 'team' : 'profile';
  const part = ['media', 'files', 'links', 'pinned'].includes(savedPart) ? savedPart : 'media';
  const tabs = sideTabsHtml(esc, { action: 'chat-tab', current: tab, close: CLOSE(), tabs: [
    { id: 'profile', label: t('Profile'), group: 'about' },
    { id: 'connectors', label: t('Connectors'), group: 'about' },
    { id: 'team', label: t('Team'), count: team.open + (working ? subs.filter((item: any) => !item.done).length : 0), owed: team.owed, group: 'work' },
    { id: 'worktrees', label: t('Worktrees'), count: trees.length, group: 'code' },
    ...(shells.length ? [{ id: 'terminal', label: t('Terminal'), count: shells.length, group: 'code' }] : [])] });

  let body = '';
  if (tab === 'connectors') body = `<div class="side-body aps cn"><section class="aps-sec"><h3>${t('What this is')}</h3><p class="cn-note">${t`A connector gives ${esc(agent.name)} its own Telegram bot. People message the bot and ${esc(agent.name)} answers, like a chat in this app.`}</p><button type="button" class="btn small cn-wide" data-action="connectors-classic" title="${t('Opens in the classic look')}">${t('Set up Telegram')} ↗</button></section></div>`;
  else if (tab === 'worktrees') body = worktreeSideHtml(ctx, trees);
  else if (tab === 'team') body = crewHtml({ taskBody: teamPanel(agent, team), taskCount: team.tasks.length, subBody: subagentsPanel(subs, ctx, { live: (() => working) as () => false, jump: true }), subCount: subs.length, labels: { tasks: t('Team tasks'), subs: t('Sub-agents') },
    empty: `<div class="side-body"><div class="side-empty">${TEAM_ICON}<p>${t`No team work yet. When ${esc(agent.name)} hands work to another agent or runs a sub-agent, it shows here.`}</p></div></div>` });
  else if (tab === 'terminal') body = terminalHtml(shells, { esc, hhmm }).replace(/^<div class="side-head">[\s\S]*?<\/div>(?=<div class="tl-bar)/, '');

  const entries = events.filter(event => ['human-message', 'app-message', 'message', 'agent-text'].includes(event.kind)).map(event => ({ from: event.kind === 'human-message' || event.kind === 'app-message' ? t('You') : agent.name, at: event.createdAt, text: event.text || event.message || '' }));
  const pinChat = `agent:${agent.id}`;
  const shared = tab === 'profile' ? collectShared(entries, (snap.artifacts || []).filter((item: any) => item.runId === run.id).map((item: any) => ({ ...item, from: agent.name }))) : null;
  const sources = (agent.taskSources || []).map((id: string) => id === 'local' ? t('Rex Desk tasks') : (snap.config?.sources || []).find((source: any) => source.id === id)?.name).filter(Boolean);
  const rooms = (snap.rooms || []).filter((room: any) => (room.members || []).some((member: any) => (member.id || member) === agent.id));
  const ai = aiKey(agent.provider);
  const model = agent.model ? ((snap.choices?.providers?.[ai] || snap.choices || {}).models || []).find((item: any) => item.id === agent.model)?.label || agent.model : t('Default');
  const row = (label: string, value: string) => `<div class="aps-row"><span>${label}</span><div>${value}</div></div>`;
  const sec = (title: string, inner: string, count = 0) => `<section class="aps-sec"><h3>${title}${count ? ` <span class="aps-count">${count}</span>` : ''}</h3>${inner}</section>`;
  const lessons = (agent.lessons || []).slice(-3).reverse();
  const profileHtml = shared ? [
    agent.purpose ? `<p class="aps-about">${esc(agent.purpose)}</p>` : '',
    sec(t('Media, files and links'), `<div class="pshared"><div class="pseg">${sharedTabButtons(shared, part, chatPins(memo, pinChat).length)}</div><div class="shared">${sharedTabsHtml(ctx, shared, part, pinChat)}</div></div>`),
    agent.main ? '' : sec(t('Setup'), [row('AI', esc(provider(agent.provider || 'claude'))), row(t('Model'), esc(model)), row(t('Account'), '<span id="pp-slot"></span>'), whereLine(ctx, agent), row(t('Tasks from'), esc(sources.join(', ') || t('Not set yet')))].join('')
      + (agent.remote && !agent.pinned ? `<button class="btn small aps-wide" data-action="spec-move">${t('Move to this computer')}</button>` : '')),
    toolsHtml(agent.main ? 'main' : agent.id),
    lessons.length ? sec(t('Lessons learned'), `<ul class="aps-list">${lessons.map((lesson: any) => `<li>${esc(lesson.text)}</li>`).join('')}</ul>`, agent.lessons.length) : '',
    rooms.length ? sec(t('Meeting rooms'), `<ul class="rtasks">${rooms.map((room: any) => `<li><button class="rtask" data-open="room" data-id="${esc(room.id)}" title="${t('Opens in the classic look')}">${roomAvatar(room)}<span>${esc(room.name)}</span></button></li>`).join('')}</ul>`, rooms.length) : '',
    agent.main ? '' : earlierChats(snap, agent),
  ].join('') : '';
  useLayoutEffect(() => { setSlot(box.current?.querySelector('#pp-slot') || null); }, [profileHtml]);

  const profiles = (accounts.data?.[ai === 'codex' ? 'codex' : 'claude']?.profiles || []).filter((item: any) => item.loggedIn && (!item.sameAs || item.profile === (agent.profile || '')));
  const pickAccount = async (value: string) => {
    try { await api(`/specialists/${agent.id}`, { method: 'PUT', data: { profile: value } }); useUi.getState().say(value ? t`${agent.name} now uses that Claude account.` : t`${agent.name} uses the same account as everyone.`); await queryClient.refetchQueries({ queryKey: ['state'] }); }
    catch (error) { useUi.getState().say((error as Error).message, true); }
  };
  const stopped = guardStopped(run);
  return (
    <div ref={box} className="md-in">
      <span className="md-in" dangerouslySetInnerHTML={{ __html: tabs }} />
      {tab === 'profile' ? (
        <div className="side-body aps">
          <header className="aps-head">
            {agent.remote ? <Av name={agent.name} agent={agent} size="sm" /> : <button type="button" className="av-edit" data-action="avatar-pick" title={t`Change ${agent.name}'s avatar`} aria-label={t`Change ${agent.name}'s avatar`}><Av name={agent.name} agent={agent} size="sm" /></button>}
            <div className="aps-who"><h2>{agent.name}</h2><p><span className={`dot ${stopped ? 'warn' : stateTone(run) === 'working' ? 'working' : 'good'}`} />{stopped ? t('Stopped') : agent.status?.label || stateLabel(run)}{agent.main || !agent.projectSlug ? null : <> · <a href="#" data-open="project" data-id={agent.projectSlug} title={t('Opens in the classic look')}>{agent.projectSlug}</a></>}</p></div>
            {agent.main ? null : <button type="button" className="aps-open" data-open="specialist" data-id={agent.id} data-profile="1" title={t('Open the full profile')} aria-label={t('Open the full profile')} dangerouslySetInnerHTML={{ __html: OPEN_FULL }} />}
          </header>
          <span className="md-in" dangerouslySetInnerHTML={{ __html: profileHtml }} />
          {slot ? createPortal(<Picker id="pp-profile" compact label={t('Account')} value={agent.profile || ''} onChange={value => void pickAccount(value)}
            items={[{ value: '', label: t('Same as everyone'), hint: t('The account chosen at the bottom left') }, ...profiles.map((item: any) => ({ value: item.profile, label: item.account || item.label, hint: [item.label, item.plan].filter(Boolean).join(' · ') }))]} />, slot) : null}
        </div>
      ) : <span className="md-in" dangerouslySetInnerHTML={{ __html: body }} />}
    </div>
  );
}
