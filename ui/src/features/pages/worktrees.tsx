/* eslint-disable @typescript-eslint/no-explicit-any */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { Stage } from '../../classic/stage';
import { useClassicOpen } from '../../classic/open';
import { api, refresh, toast } from '../settings/ctx';

const taskName = (task: any) => task.titleEn || task.title;
const taskNumber = (task: any) => String(task.taskNumber || task.externalId || '');
const Branch = () => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="6" cy="5" r="2.2" /><circle cx="6" cy="19" r="2.2" /><circle cx="18" cy="8" r="2.2" /><path d="M6 7.2v9.6M18 10.2c0 4-6 3.4-11.2 6.8" /></svg>;
const File = () => <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>;
const since = (at: string) => { if (!at) return ''; const minutes = Math.max(1, Math.round((Date.now() - Date.parse(at)) / 60000)); return minutes < 60 ? t`${minutes} min ago` : minutes < 2880 ? t`${Math.round(minutes / 60)} h ago` : t`${Math.round(minutes / 1440)} days ago`; };
const STATUS = (): Record<string, string> => ({ M: t('Changed'), A: t('Added'), U: t('New file'), D: t('Deleted'), R: t('Renamed') });

// Which worktrees the person folded or opened in a side panel, and the project filter of the page.
const useWt = create<{ project: string; folded: Set<string>; unfolded: Set<string>; set: (patch: any) => void }>(set => ({ project: '', folded: new Set(), unfolded: new Set(), set: patch => set(patch) }));

export function chatWorktrees(snap: any, { runId = '', agentId = '', roomId = '' }: { runId?: string; agentId?: string; roomId?: string }) {
  const tasks = new Map((snap?.tasks || []).map((task: any) => [task.id, task]));
  const mine = (item: any) => (runId && (item.chats || []).includes(`run:${runId}`)) || (roomId && (item.chats || []).includes(`room:${roomId}`))
    || (item.tasks || []).some((id: string) => { const task: any = tasks.get(id); return task && ((roomId && task.roomWork?.roomId === roomId) || (agentId && !roomId && task.chatWork?.agentId === agentId)); });
  return (snap?.worktrees || []).filter(mine).sort((left: any, right: any) => Number(left.state === 'gone') - Number(right.state === 'gone'));
}

// Clicks and picks inside a worktree card or side block; true when it was one of them.
export async function worktreeClick(target: HTMLElement, client: ReturnType<typeof useQueryClient>) {
  const act = target.dataset.wtAct; if (!act) return false;
  try {
    if (act === 'copy') { await navigator.clipboard.writeText(target.dataset.path || ''); toast(t('Folder copied.')); }
    else if (act === 'filter') useWt.getState().set({ project: target.dataset.project || '' });
    else if (act === 'rescan') { await api('/worktrees'); await refresh(); toast(t('Worktrees refreshed.')); }
    else if (act === 'changes') await client.refetchQueries({ queryKey: ['wt-changes', target.dataset.wt] });
    else if (act === 'remove') { await api(`/worktrees/${target.dataset.wt}/tasks`, { method: 'POST', data: { taskId: target.dataset.task, remove: true } }); await refresh(); }
  } catch (error) { toast((error as Error).message, true); }
  return true;
}
async function addTask(event: React.ChangeEvent<HTMLSelectElement>, id: string) {
  const select = event.target; if (!select.value) return;
  try { await api(`/worktrees/${id}/tasks`, { method: 'POST', data: { taskId: select.value } }); toast(t('Task added. Whoever works on it is told to work in this worktree.')); select.blur(); select.value = ''; await refresh(); }
  catch (error) { toast((error as Error).message, true); }
}

function TaskRow({ item, taskId, tasks }: { item: any; taskId: string; tasks: any[] }) {
  const task = tasks.find(entry => entry.id === taskId);
  const label = task ? `${taskName(task)}` : t('A task that is no longer here'), number = task ? taskNumber(task) : '';
  const inner = <>{number ? <span className="tnum">#{number}</span> : null}<span className="wt-task-name">{label}</span>{task?.status ? <span className="wt-task-state">{String(task.statusName || task.status).replace(/_/g, ' ')}</span> : null}</>;
  return <li className="wt-task">{task ? <button type="button" className="wt-task-open" data-open="task" data-id={task.id} title={t('Open the task')}>{inner}</button> : <span className="wt-task-open">{inner}</span>}
    <button type="button" className="wt-x" data-wt-act="remove" data-wt={item.id} data-task={taskId} title={t('Take this task out of the worktree')} aria-label={t`Take ${label} out of the worktree`}>×</button></li>;
}
function AddTask({ item, tasks }: { item: any; tasks: any[] }) {
  const free = tasks.filter(task => task.active && !task.demo && !(item.tasks || []).includes(task.id));
  if (item.state === 'gone' || !free.length) return null;
  return <label className="wt-add"><span className="sr">{t('Add a task to this worktree')}</span><select data-wt-add={item.id} defaultValue="" onChange={event => void addTask(event, item.id)}><option value="">{t('+ Add a task')}</option>{free.map(task => <option key={task.id} value={task.id}>#{taskNumber(task)} {String(taskName(task)).slice(0, 80)}</option>)}</select></label>;
}

export function WorktreeCard({ item, tasks, compact = false, side = false }: { item: any; tasks: any[]; compact?: boolean; side?: boolean }) {
  const gone = item.state === 'gone', list: string[] = item.tasks || [];
  const who = [item.project, item.createdBy ? t`made by ${item.createdBy}` : '', since(item.createdAt)].filter(Boolean).join(' · ');
  return <article className={`wt-card${gone ? ' gone' : ''}${compact ? ' compact' : ''}${side ? ' side' : ''}`} data-wt-id={item.id}>
    <header className="wt-head"><span className="wt-icon"><Branch /></span><div className="wt-title"><b title={item.branch || ''}>{item.branch || t('No branch (detached)')}</b><small>{who}</small></div>
      <span className={`chip ${gone ? '' : 'good'}`}>{gone ? t('Removed') : t('In use')}</span></header>
    <button type="button" className="wt-path" data-wt-act="copy" data-path={item.path} title={t('Copy the folder')}>{item.path}</button>
    <div className="wt-tasks"><span className="wt-label">{t('Tasks in it')} <span className="cnt">{list.length}</span></span>
      {list.length ? <ul>{list.map(taskId => <TaskRow key={taskId} item={item} taskId={taskId} tasks={tasks} />)}</ul> : <p className="muted small wt-none">{t('No task yet.')}</p>}
      <AddTask item={item} tasks={tasks} />
    </div>
    {compact ? <footer className="wt-foot"><button type="button" className="btn small" data-open="worktrees" data-id={item.id}>{t('All worktrees')}</button></footer> : null}
  </article>;
}

function ScmBlock({ item, tasks }: { item: any; tasks: any[] }) {
  const { folded, unfolded, set } = useWt();
  const gone = item.state === 'gone', list: string[] = item.tasks || [];
  const changes = useQuery({ queryKey: ['wt-changes', item.id], enabled: !gone, staleTime: 15000, queryFn: () => api<any>(`/worktrees/${item.id}/changes`).catch(error => ({ error: error.message, files: [] })) });
  const data = changes.data, status = STATUS();
  const lines = (plus: number, minus: number) => <span className="scm-n"><span className="plus">+{plus}</span> <span className="minus">-{minus}</span></span>;
  const open = folded.has(item.id) ? false : unfolded.has(item.id) ? true : !gone;
  const toggle = (event: React.SyntheticEvent<HTMLDetailsElement>) => {
    const now = event.currentTarget.open, nextFolded = new Set(folded), nextUnfolded = new Set(unfolded);
    if (now) { nextFolded.delete(item.id); nextUnfolded.add(item.id); } else { nextUnfolded.delete(item.id); nextFolded.add(item.id); }
    set({ folded: nextFolded, unfolded: nextUnfolded });
  };
  return <details className={`scm${gone ? ' gone' : ''}`} open={open} data-wt-id={item.id} onToggle={toggle}>
    <summary><span className="scm-branch"><span className="scm-bicon"><Branch /></span><b title={item.branch || ''}>{item.branch || t('No branch')}</b></span>{gone ? <span className="chip">{t('Removed')}</span> : data && !data.error ? lines(data.added, data.removed) : null}</summary>
    {data?.upstream ? <div className="scm-up"><span aria-hidden="true">→</span><b>{data.upstream}</b>{data.ahead || data.behind ? <span className="scm-sync" title={t('Commits not pushed / not pulled yet')}>{data.ahead ? `↑${data.ahead}` : ''}{data.behind ? ` ↓${data.behind}` : ''}</span> : null}</div> : null}
    <button type="button" className="scm-path" data-wt-act="copy" data-path={item.path} title={t('Copy the folder')}>{item.path}</button>
    <div className="scm-sec"><span>{t('Tasks')} <span className="cnt">{list.length}</span></span></div>
    {list.length ? <ul className="scm-tasks">{list.map(taskId => <TaskRow key={taskId} item={item} taskId={taskId} tasks={tasks} />)}</ul> : null}
    <AddTask item={item} tasks={tasks} />
    {gone ? null : <><div className="scm-sec"><span>{t('Changes')} <span className="cnt">{data?.files?.length ?? '…'}</span></span><button type="button" className="scm-refresh" data-wt-act="changes" data-wt={item.id} title={t('Read the changes again')} aria-label={t('Read the changes again')}>↻</button></div>
      {!data ? <p className="muted small scm-wait">{t('Reading changes…')}</p> : data.error ? <p className="muted small">{data.error}</p>
        : data.files.length ? <ul className="scm-files">{data.files.map((file: any) => <li key={file.path}><button type="button" className="scm-file" data-file-open={file.path} title={`${status[file.status] || ''}: ${file.dir ? `${file.dir}/` : ''}${file.name}`}><span className="scm-ficon"><File /></span><span className="scm-fname">{file.name}</span><span className="scm-dir">{file.dir}</span>{lines(file.added, file.removed)}<span className={`scm-st s-${file.status}`}>{file.status}</span></button></li>)}</ul>
          : <p className="muted small scm-clean">{t('No uncommitted changes.')}</p>}</>}
  </details>;
}

// The Worktrees tab of a chat's or room's side panel.
export function WorktreeSide({ list }: { list: any[] }) {
  const { data: snap } = useSnapshot();
  const client = useQueryClient();
  const tasks = (snap as any)?.tasks || [];
  const click = (event: React.MouseEvent) => { const target = (event.target as Element).closest<HTMLElement>('[data-wt-act]'); if (!target) return; event.preventDefault(); event.stopPropagation(); void worktreeClick(target, client); };
  return <div className="side-body wt-side" id="side-body" onClick={click}>{list.length ? list.map(item => <ScmBlock key={item.id} item={item} tasks={tasks} />)
    : <div className="side-empty"><Branch /><p>{t('No worktree in this chat yet. When an agent makes one or shows one here, it is listed in this tab with its tasks and changes.')}</p></div>}<div className="prow"><button className="btn small" data-open="worktrees" data-id="">{t('All worktrees')}</button></div></div>;
}

export default function Worktrees() {
  const { data: snap } = useSnapshot();
  const client = useQueryClient();
  const open = useClassicOpen();
  const filter = useWt(state => state.project);
  useQuery({ queryKey: ['worktrees-scan'], queryFn: async () => { await api('/worktrees'); await refresh(); return true; } });
  if (!snap) return null;
  const items: any[] = (snap as any).worktrees || [], tasks = (snap as any).tasks || [];
  const projects = [...new Set(items.map(item => item.project).filter(Boolean))].sort();
  const shown = items.filter(item => !filter || item.project === filter), active = shown.filter(item => item.state !== 'gone'), gone = shown.filter(item => item.state === 'gone');
  const grid = (list: any[]) => <div className="wt-grid">{list.map(item => <WorktreeCard key={item.id} item={item} tasks={tasks} />)}</div>;
  const click = (event: React.MouseEvent) => {
    const target = event.target as Element, act = target.closest<HTMLElement>('[data-wt-act]');
    if (act) { event.preventDefault(); void worktreeClick(act, client); return; }
    const link = target.closest<HTMLElement>('[data-open]'); if (link) { event.preventDefault(); open(link.dataset.open!, link.dataset.id || ''); }
  };
  return (
    <div className="md-in" onClick={click}>
      <Stage title={t('Worktrees')} meta={t`${active.length} in use · ${gone.length} removed`} actions={<span className="md-in"><button className="btn small" data-wt-act="rescan">{t('Refresh')}</button></span>} top>
        <div data-feature="worktrees" className="page wt-page">
          {projects.length > 1 ? <div className="wt-filter" role="group" aria-label={t('Project')}>{['', ...projects].map(name => <button type="button" key={name} className={`chip-btn small${name === filter ? ' on' : ''}`} data-wt-act="filter" data-project={name}>{name || t('All projects')}</button>)}</div> : null}
          {items.length ? null : <div className="empty"><h2>{t('No worktrees yet')}</h2><p>{t('Worktrees your agents make, and the ones Rex Desk finds in your projects, show here with the tasks that live in each one.')}</p></div>}
          {active.length ? <><h3 className="wt-sec">{t('In use')} <span className="cnt">{active.length}</span></h3>{grid(active)}</> : null}
          {gone.length ? <><h3 className="wt-sec">{t('History')} <span className="cnt">{gone.length}</span></h3><p className="muted small">{t('Worktrees that were removed. Their tasks stay listed so you can see where the work happened.')}</p>{grid(gone)}</> : null}
        </div>
      </Stage>
    </div>
  );
}
