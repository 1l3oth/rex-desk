/* eslint-disable @typescript-eslint/no-explicit-any */
import { AgentBot } from '../components/chat/agent-bot';
import { openProfile } from '../features/agents/store';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { SharedList, collectShared, withChatLinks, type ChatLink } from '../components/files/shared';
import { SubAgentCard, jumpToSub, saveSideTab, subagentsFromEvents } from '../components/chat/sidebits';
import { Terminal } from '../components/chat/activity';
import { api } from '../lib/api';
import { t, statusText } from '../lib/i18n';
import { hhmm, provider } from '../lib/chat';
import { markdown } from '../lib/rich';
import { queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { Picker } from '../components/picker';
import { openFile } from '../components/chat/viewer';
import { FolderIcon } from '../components/files/list';
import { PinnedList, chatPinsOf, pinClick } from '../components/chat/pins';
import { WorktreeSide, chatWorktrees } from '../features/pages/worktrees';
import { Av, RexCore, avatarHtml } from './av';
import { esc } from '../../../public/html.js';
import { agentTone, guardStopped, nowText, stateLabel, stateTone } from './rail';
import { useClassicOpen } from './open';
import { usePanes } from './panes';
import { Grip, NowBar, Tabs, sideTab, type Doing } from './side-frame';
import { showList } from '../components/files/window';
import type { HeadTask, Plan } from '../lib/chat-head';

// The right side of an agent's chat: what it does (Activity), what agents write to each other (Messages), Files, Terminal and About.
// Its frame is side-frame.tsx. What the classic page kept in its ui object lives here.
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


const TEAM_OPEN = new Set(['queued', 'working', 'needs-manager']);
const aiKey = (value: string) => ['codex', 'gemini', 'openrouter'].includes(value) ? value : 'claude';
const ago = (value: string) => { const minutes = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 60000)); return minutes < 1 ? t('now') : minutes < 60 ? t`${minutes}m` : minutes < 1440 ? t`${Math.round(minutes / 60)}h` : t`${Math.round(minutes / 1440)}d`; };
const OPEN_FULL = <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-8.5 8.5M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>;

function teamOf(snap: any, agentId: string) {
  const tasks = (snap.teamTasks || []).filter((task: any) => task.managerId === agentId || task.workerId === agentId);
  return { tasks, open: tasks.filter((task: any) => TEAM_OPEN.has(task.state)).length, owed: tasks.some((task: any) => task.state === 'needs-manager' && task.managerId === agentId) };
}
const TEAM_LABEL = (): Record<string, string> => ({ queued: t('Waiting its turn'), working: t('Working'), 'needs-manager': t('Has a question'), done: t('Done'), failed: t('Failed'), stalled: t('Stalled'), canceled: t('Canceled') });
const TEAM_TONE: Record<string, string> = { working: 'live', 'needs-manager': 'owed', done: 'done', failed: 'bad', stalled: 'bad', queued: '', canceled: '' };
type TeamTask = { id: string; title: string; state: string; managerId: string; workerId?: string; workerName?: string; managerName?: string; endedAt?: string; createdAt?: string; remote?: boolean; question?: string; answer?: string };
function TeamRow({ agent, task }: { agent: { id: string; name: string }; task: TeamTask }) {
  const [answer, setAnswer] = useState('');
  const mine = task.managerId === agent.id, other = mine ? task.workerName : task.managerName || t('its manager'), tone = TEAM_TONE[task.state] || '';
  const act = async (action: 'cancel' | 'answer') => {
    const say = useUi.getState().say;
    if (action === 'answer' && !answer.trim()) { say(t('Write the answer first.'), true); return; }
    try { await api(`/team/${encodeURIComponent(task.id)}`, { method: 'POST', data: { action, text: action === 'answer' ? answer.trim() : '' } }); say(action === 'cancel' ? t('Canceled.') : t('Sent.')); await queryClient.refetchQueries({ queryKey: ['state'] }); }
    catch (error) { say((error as Error).message, true); }
  };
  return (
    <li className={`tm-task ${tone}`}>
      <div className="tm-top"><span className={`tm-dot ${tone}`} aria-hidden="true" /><b>{task.title}</b><span className="tm-when">{hhmm(task.endedAt || task.createdAt)}</span></div>
      <p className="tm-who">{mine ? t`To ${other}` : t`From ${other}`}{task.remote ? ` · ${t('on your other computer')}` : ''} · <span className="tm-state">{TEAM_LABEL()[task.state] || task.state}</span></p>
      {task.state === 'needs-manager' && task.question ? <><blockquote>{task.question}</blockquote>{mine ? <div className="tm-answer"><input name="tm-answer" placeholder={t`Answer for ${agent.name}`} aria-label={t('Answer')} value={answer} onChange={event => setAnswer(event.target.value)} /><button type="button" className="btn small primary" onClick={() => void act('answer')}>{t('Send')}</button></div> : null}</> : null}
      {task.answer && ['done', 'failed'].includes(task.state) ? <details className="tm-result"><summary>{t('Result')}</summary><p>{task.answer}</p></details> : null}
      {mine && TEAM_OPEN.has(task.state) ? <button type="button" className="btn small tm-cancel" onClick={() => void act('cancel')}>{t('Cancel')}</button> : null}
    </li>
  );
}
const teamAt = (task: TeamTask) => String(task.endedAt || task.createdAt || '');
function TeamTasks({ agent, tasks }: { agent: { id: string; name: string }; tasks: TeamTask[] }) {
  const all = [...tasks].sort((left, right) => teamAt(right).localeCompare(teamAt(left)));
  const waits = all.filter(task => task.state === 'needs-manager'), open = all.filter(task => TEAM_OPEN.has(task.state) && task.state !== 'needs-manager'), past = all.filter(task => !TEAM_OPEN.has(task.state));
  const part = (title: string, list: TeamTask[], shown = list) => list.length ? <><h3 className="wk-h">{title}<span>{list.length}</span></h3><ul className="tm-list">{shown.map(task => <TeamRow key={task.id} agent={agent} task={task} />)}</ul></> : null;
  return <>{part(t('Waits for an answer'), waits)}{part(t('Now'), open)}{part(t('Finished'), past, past.slice(0, 30))}</>;
}
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="aps-row"><span>{label}</span><div>{children}</div></div>;
const Sec = ({ title, count = 0, children }: { title: string; count?: number; children: ReactNode }) => <section className="aps-sec"><h3>{title}{count ? <> <span className="aps-count">{count}</span></> : null}</h3>{children}</section>;
const SHARED_TABS = () => [['media', t('Media')], ['files', t('Sent files')], ['links', t('Links')], ['pinned', t('Pinned')]];

// The MCP servers and skills an agent has; asked for once per agent.
type ToolItem = { name: string; description?: string; error?: string; tools: string[] };
function Tools({ id }: { id: string }) {
  const { data } = useQuery({ queryKey: ['agent-tools', id], queryFn: () => api<{ servers?: ToolItem[]; skills?: ToolItem[]; more?: ToolItem[] }>(`/agents/tools?agent=${encodeURIComponent(id)}`), staleTime: Infinity });
  if (!data) return <details className="wk-fold"><summary>{t('Tools')}<span>{t('Checking…')}</span></summary></details>;
  const servers = data.servers || [], skills = data.skills || [], more = data.more || [];
  const skill = (item: ToolItem) => <li key={item.name}><b>{item.name}</b><small>{item.description || ''}</small></li>;
  const none = <li className="muted small">{t('None.')}</li>;
  return (
    <details className="wk-fold"><summary>{t('Tools')}<span>{more.length ? t`${servers.length} MCP · ${skills.length} skills + ${more.length} by search` : t`${servers.length} MCP · ${skills.length} skills`}</span></summary>
      <h4 className="tl-h">{t('MCP servers')}</h4><ul className="tl-list">{servers.length ? servers.map(item => <li key={item.name} className={item.error ? 'tl-failed' : ''}><b>{item.name}</b><small>{item.error ? `${t('Could not connect')} · ${item.error}` : item.tools.length ? item.tools.join(', ') : t('Its tools are listed the first time it is used.')}</small></li>) : none}</ul>
      <h4 className="tl-h">{t('Skills named in its instructions')}</h4><ul className="tl-list">{skills.length ? skills.map(skill) : none}</ul>
      {more.length ? <details className="tl-more"><summary>{t`${more.length} more it can find with search`}</summary><ul className="tl-list">{more.map(skill)}</ul></details> : null}
    </details>
  );
}
function EarlierChats({ snap, agent }: { snap: any; agent: any }) {
  const runs = (snap.runs || []).filter((run: any) => run.specialistId === agent.id && !run.roomAgent && !run.roomId && run.id !== agent.runId)
    .sort((left: any, right: any) => String(right.updatedAt || right.createdAt).localeCompare(String(left.updatedAt || left.createdAt))).slice(0, 12);
  if (!runs.length) return null;
  return <Sec title={t('Earlier chats')} count={runs.length}><ul className="tl-list">{runs.map((run: any) => <li key={run.id}><button type="button" className="link-btn" data-open="run" data-id={run.id}><b>{run.title || run.taskTitle || t('Chat')}</b></button><small>{ago(run.updatedAt || run.createdAt)}</small></li>)}</ul></Sec>;
}

// Where it works: the computer it runs on, and a switch between staying there and following you.
const PIN_ICON = <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3z" /><path d="M12 14v6" /></svg>;
const FOLLOW_ICON = <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h12M12 7l5 5-5 5" /><circle cx="20" cy="12" r="1.3" fill="currentColor" /></svg>;
function WhereLine({ snap, agent }: { snap: any; agent: any }) {
  const follows = agent.follows !== false && !agent.pinned, place = placeOf(snap, agent);
  const flip = () => void import('../features/agents/actions').then(({ followAgent }) => followAgent(agent)).catch(error => useUi.getState().say((error as Error).message, true));
  return (
    <div className="aps-row wh-line"><span>{t`Where it works`}</span><div><small className="wh-place">{place}</small>
      {agent.pinned ? <span className="wh-pill pin">{PIN_ICON}<span>{t`Pinned`}</span></span>
        : <button type="button" className={`wh-pill${follows ? '' : ' pin'}`} onClick={flip} title={follows ? t('Switch to stay on this computer') : t('Switch to follow you')}>{follows ? FOLLOW_ICON : PIN_ICON}<span>{follows ? t('Follows you') : t('Pinned')}</span></button>}
    </div></div>
  );
}

const readTab = () => { try { return localStorage.getItem('rex-side-tab-chat') || ''; } catch { return ''; } };
const readShared = () => { try { return localStorage.getItem('rex-side-shared-chat') || 'media'; } catch { return 'media'; } };
export const useSideTab = create<{ tab: string; part: string; set: (tab: string) => void; setPart: (part: string) => void }>(set => ({
  tab: readTab(), part: readShared(),
  set: tab => set({ tab: saveSideTab('chat', tab) }),
  setPart: part => { try { localStorage.setItem('rex-side-shared-chat', part); } catch { /* private window */ } set({ part }); },
}));

// One click handler for everything drawn from classic HTML in the side panel.
function useSideClicks(box: React.RefObject<HTMLElement | null>, { run, events }: { run: any; events: any[] }) {
  const open = useClassicOpen();
  useEffect(() => {
    const root = box.current; if (!root) return;
    const click = async (event: MouseEvent) => {
      const target = (event.target as Element).closest<HTMLElement>('[data-action],[data-open],[data-file-open],[data-copy]'); if (!target || !root.contains(target)) return;
      const action = target.dataset.action || '', ctx = classicCtx(queryClient.getQueryData(['state']), { view: { type: 'run', id: run.id }, events: new Map([[run.id, events]]) });
      try {
        if (target.dataset.fileOpen !== undefined) { event.preventDefault(); void openFile(target.dataset.fileOpen); return; }
        if (target.dataset.copy !== undefined) { await navigator.clipboard?.writeText(target.dataset.copy); ctx.toast(t('Path copied.')); return; }
        if (target.dataset.open) {
          event.preventDefault();
          const kind = target.dataset.open, id = target.dataset.id || '';
          open(kind, id);
          return;
        }
        if (action.startsWith('pin-')) await pinClick(action, target);
      } catch (error) { ctx.toast((error as Error).message, true); }
    };
    root.addEventListener('click', click);
    return () => root.removeEventListener('click', click);
  }, [box, run, events, open]);
}

// On a phone the side panel is a sheet over the chat, so Escape closes it as it does any sheet.
export function useSheetEscape(close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && matchMedia('(max-width: 760px)').matches && !document.querySelector('dialog[open], .dialog-back')) latest.current(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, []);
}

type SideProps = { snap: any; run: any; agent: any; events: any[]; shells: any[]; close: () => void; task?: HeadTask | null; plan?: Plan | null };
// The words and the step for the card on Activity and for the bar on the other tabs.
function doingNow(run: any, agent: any, working: boolean, plan: Plan | null | undefined, title: string): Doing {
  const own = run.workNotes?.plan, at = own?.steps?.length ? own.at : plan?.at, of = own?.steps?.length || plan?.of || 0;
  const asks = run.state === 'waiting' || Boolean(run.activity?.wait), tone = asks ? 'ask' : working ? 'on' : '';
  const line = asks ? t('Needs you') : guardStopped(run) ? t('Stopped') : working && nowText(run.activity) || statusText(agent.status?.label) || stateLabel(run);
  return { line, tone, step: [working && at && at <= of ? t`Step ${at} of ${of}` : '', title].filter(Boolean).join(', ') };
}

/** A closed panel draws nothing and reads nothing; it stays for the moment it slides away. */
export function ClassicSide(props: SideProps) {
  const on = usePanes(state => state.side), [there, setThere] = useState(on);
  useEffect(() => { if (on) { setThere(true); return; } const timer = setTimeout(() => setThere(false), 400); return () => clearTimeout(timer); }, [on]);
  return on || there ? <SideIn {...props} /> : null;
}

function SideIn({ snap, run, agent, events, shells, close, task, plan }: SideProps) {
  useTick(state => state.n);
  const box = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null);
  const { tab: saved, part, set } = useSideTab(), tab = sideTab(saved);
  useSideClicks(box, { run, events });
  useSheetEscape(close);
  const working = stateTone(run) === 'working', team = teamOf(snap, agent.id), title = String((task as any)?.titleEn || (task as any)?.title || '');
  const doing = doingNow(run, agent, working, plan, title);
  const face = agent.main ? <RexCore size="sm" agents={(snap.specialists || []).filter((item: any) => item.kind !== 'main').length} /> : <Av name={agent.name} agent={agent} size="sm" />;
  return (
    <div ref={box} data-feature="side-panel" className="md-in">
      <Grip />
      <Tabs tab={tab} waits={team.owed} pick={set} close={close} />
      <div ref={page} className="wk-page" id="side-page" role="tabpanel" aria-labelledby={`side-tab-${tab}`} key={tab}>
        {tab === 'activity' ? <ActivityTab snap={snap} run={run} agent={agent} events={events} working={working} title={title} doing={doing} face={face} />
          : tab === 'messages' ? <div className="side-body">{team.tasks.length ? <TeamTasks agent={agent} tasks={team.tasks} /> : <p className="wk-none">{t`Nothing yet. When ${agent.name} and another agent write to each other, you read it here.`}</p>}</div>
          : tab === 'files' ? <FilesTab snap={snap} run={run} agent={agent} />
          : tab === 'terminal' ? <Terminal entries={shells} />
          : <About snap={snap} run={run} agent={agent} events={events} part={part} connectors={saved === 'connectors'} />}
      </div>
      {tab === 'activity' ? null : <NowBar face={face} doing={doing} open={() => { set('activity'); requestAnimationFrame(() => document.getElementById('side-tab-activity')?.focus()); }} />}
    </div>
  );
}

const placeOf = (snap: any, agent: any) => { const self = snap.devices?.self || {}, node = agent.node || self.id || 'here'; return agent.device || (node === (self.id || 'here') ? self.name || t('This computer') : (snap.devices?.peers || []).find((peer: any) => peer.id === node)?.name || t('Another computer')); };
const modelOf = (snap: any, agent: any) => { const ai = aiKey(agent.provider); return agent.model ? ((snap.choices?.providers?.[ai] || snap.choices || {}).models || []).find((item: any) => item.id === agent.model)?.label || agent.model : t('Default'); };

function ActivityTab({ snap, run, agent, events, working, title, doing, face }: { snap: any; run: any; agent: any; events: any[]; working: boolean; title: string; doing: Doing; face: ReactNode }) {
  const subs = subagentsFromEvents(events, { runId: run.id }).reverse(), facts = [provider(agent.provider || 'claude'), agent.model ? modelOf(snap, agent) : '', placeOf(snap, agent)].filter(Boolean);
  return (
    <div className="side-body">
      <h2 className="wk-job">{title || agent.name}</h2>
      <button type="button" className="wk-facts" onClick={() => useSideTab.getState().set('about')} title={t('Its AI and computer')}>{facts.map((fact, index) => <span key={index} style={{ display: 'contents' }}>{index ? <i aria-hidden="true" /> : null}<span>{fact}</span></span>)}</button>
      <div className={`wk-live ${doing.tone}`} role="status"><span className={`wk-face ${doing.tone}`}>{face}</span><span className="wk-words"><b>{doing.line}</b>{doing.step && doing.step !== title ? <small>{doing.step.replace(`, ${title}`, '')}</small> : null}</span></div>
      {subs.length ? <section className="sa-list"><h3 className="wk-h">{t('Helpers')}<span>{subs.length}</span></h3>{subs.map(item => <SubAgentCard key={item.id} item={item} live={working} onJump={jumpToSub} />)}</section> : null}
    </div>
  );
}

function FilesTab({ snap, run, agent }: { snap: any; run: any; agent: any }) {
  const trees = chatWorktrees(snap, { runId: run.id, agentId: agent.id });
  return (
    <div className="side-body wk-files">
      {trees.length ? <WorktreeSide list={trees} /> : <p className="wk-none">{t`No own copy of the project yet. When ${agent.name} makes one, its changes show here.`}</p>}
      <button type="button" className="wk-all" onClick={showList}><FolderIcon size={18} /><span><b>{t('All files')}</b><small>{t('Opens the Files window')}</small></span><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg></button>
    </div>
  );
}

function About({ snap, run, agent, events, part: savedPart, connectors }: { snap: any; run: any; agent: any; events: any[]; part: string; connectors: boolean }) {
  const [bot, setBot] = useState(connectors);
  const accounts = useQuery({ queryKey: ['agents-accounts'], queryFn: () => api<any>('/agents'), staleTime: 60_000 });
  const part = ['media', 'files', 'links', 'pinned'].includes(savedPart) ? savedPart : 'media';
  const pinChat = `agent:${agent.id}`;
  const chatLinks = useQuery({ queryKey: ['chat-links', run.id, events.length], queryFn: () => api<ChatLink[]>(`/runs/${encodeURIComponent(run.id)}/links`), staleTime: 30_000, placeholderData: (previous, last) => last?.queryKey[1] === run.id ? previous : undefined });
  const shared = withChatLinks(collectShared(events, agent.name, (snap.artifacts || []).filter((item: any) => item.runId === run.id).map((item: any) => ({ ...item, from: agent.name }))), chatLinks.data, agent.name);
  const sources = (agent.taskSources || []).map((id: string) => id === 'local' ? t('Rex Desk tasks') : (snap.config?.sources || []).find((source: any) => source.id === id)?.name).filter(Boolean);
  const rooms = (snap.rooms || []).filter((room: any) => (room.members || []).some((member: any) => (member.id || member) === agent.id));
  const ai = aiKey(agent.provider);
  const lessons = [...(agent.lessons || [])].reverse();
  const counts: Record<string, number> = { media: shared.media.length, files: shared.files.length, links: shared.links.length, pinned: chatPinsOf(snap, pinChat).length };
  const profiles = (accounts.data?.[ai === 'codex' ? 'codex' : 'claude']?.profiles || []).filter((item: any) => item.loggedIn && (!item.sameAs || item.profile === (agent.profile || '')));
  const pickAccount = async (value: string) => {
    try { await api(`/specialists/${agent.id}`, { method: 'PUT', data: { profile: value } }); useUi.getState().say(value ? t`${agent.name} now uses that Claude account.` : t`${agent.name} uses the same account as everyone.`); await queryClient.refetchQueries({ queryKey: ['state'] }); }
    catch (error) { useUi.getState().say((error as Error).message, true); }
  };
  const stopped = guardStopped(run);
  const move = () => void import('../features/agents/actions').then(({ moveAgent }) => moveAgent(agent)).catch(error => useUi.getState().say((error as Error).message, true));
  return (
    <div className="side-body aps">
      <header className="aps-head">
        {agent.main ? <RexCore size="sm" agents={(snap.specialists || []).filter((item: any) => item.kind !== 'main').length} /> : agent.remote ? <Av name={agent.name} agent={agent} size="sm" /> : <button type="button" className="av-edit" onClick={() => void import('../components/avatar-picker').then(module => module.openAvatarPicker(agent))} title={t`Change ${agent.name}'s avatar`} aria-label={t`Change ${agent.name}'s avatar`}><Av name={agent.name} agent={agent} size="sm" /></button>}
        <div className="aps-who"><h2><button type="button" className="head-name" onClick={() => openProfile(agent.id)} title={t`Open ${agent.name}'s profile`}>{agent.name}</button></h2><p><span className={`dot ${stopped ? 'warn' : agent.status?.state ? agentTone(agent) : stateTone(run) === 'working' ? 'working' : ''}`} />{stopped ? t('Stopped') : statusText(agent.status?.label) || stateLabel(run)}{agent.main || !agent.projectSlug ? null : <> · <a href="#" data-open="project" data-id={agent.projectSlug}>{agent.projectSlug}</a></>}</p></div>
        <button type="button" className="aps-open" data-open="specialist" data-id={agent.id} data-profile="1" title={t('Open the full profile')} aria-label={t('Open the full profile')}>{OPEN_FULL}</button>
      </header>
      <span className="md-in">
        {agent.purpose ? <p className="aps-about">{t(agent.purpose)}</p> : null}
        <Sec title={t('Its AI and computer')}>
          <Row label="AI">{provider(agent.provider || 'claude')}</Row><Row label={t('Model')}>{modelOf(snap, agent)}</Row>
          <Row label={t('Account')}><Picker id="pp-profile" compact label={t('Account')} value={agent.profile || ''} onChange={value => void pickAccount(value)}
            items={[{ value: '', label: t('Same as everyone'), hint: t('The account chosen at the bottom left') }, ...profiles.map((item: any) => ({ value: item.profile, label: item.account || item.label, hint: [item.label, item.plan].filter(Boolean).join(' · ') }))]} /></Row>
          {agent.main ? null : <WhereLine snap={snap} agent={agent} />}
          <Row label={t('Tasks from')}>{sources.join(', ') || t('Not set yet')}</Row>
          {agent.remote && !agent.pinned ? <button type="button" className="btn small aps-wide" onClick={move}>{t('Move to this computer')}</button> : null}
        </Sec>
        <section className="aps-sec wk-uses"><h3>{t('What it can use and knows')}</h3></section>
        <details className="wk-fold" open={bot} onToggle={event => setBot(event.currentTarget.open)}><summary>{t('Connectors')}<span>Telegram</span></summary>{bot ? <AgentBot agent={agent} /> : null}</details>
        <Tools id={agent.main ? 'main' : agent.id} />
        {lessons.length ? <details className="wk-fold"><summary>{t('Lessons learned')}<span>{lessons.length}</span></summary><ul className="aps-list">{lessons.map((lesson: any, index: number) => <li key={index}>{lesson.text}</li>)}</ul></details> : null}
        <Sec title={t('Shared here')}><div className="pshared">
          <div className="pseg">{SHARED_TABS().map(([key, label]) => <button key={key} type="button" className={`tab ${part === key ? 'on' : ''}`} onClick={() => useSideTab.getState().setPart(key)}>{label}{counts[key] ? <span className="tcount quiet">{counts[key]}</span> : null}</button>)}</div>
          <div className="shared">{part === 'pinned' ? <PinnedList chat={pinChat} /> : <SharedList shared={shared} tab={part as 'media' | 'files' | 'links'} pinChat={pinChat} />}</div>
        </div></Sec>
        {rooms.length ? <Sec title={t('Meeting rooms')} count={rooms.length}><ul className="rtasks">{rooms.map((room: any) => <li key={room.id}><button type="button" className="rtask" data-open="room" data-id={room.id}><Av name={room.name} size="xs" members={(room.members || []).map((member: any) => member.id || member)} agents={snap.specialists || []} image={room.image} roomId={room.id} at={room.imageAt} /><span>{room.name}</span></button></li>)}</ul></Sec> : null}
        {agent.main ? null : <EarlierChats snap={snap} agent={agent} />}
      </span>
    </div>
  );
}
