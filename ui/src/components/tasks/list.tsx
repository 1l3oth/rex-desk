import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { agentOnTask, isFiltering, listView, NO_FILTERS, PRIORITIES, priorityWord, taskName, taskNumber, isLate } from '../../lib/tasks';
import { useTaskUi } from '../../lib/task-store';
import type { Snapshot, Task } from '../../lib/task-types';
import { Picker } from '../picker';
import { Stage } from '../../classic/stage';
import { CloneTag, STATUS_TONE, shortDay, useDesk, useProjects } from './bits';
import { Chips, Lanes, Tree, ViewSwitch } from './lanes';

const asked = new Set<string>();
// A tracker task written in another language gets an English name made for it, a few at a time.
export function useNames(tasks: Task[]) {
  const { refresh } = useDesk();
  const missing = tasks.filter(task => !task.local && !task.titleEn && !asked.has(task.id)).slice(0, 4).map(task => task.id);
  const key = missing.join(',');
  useEffect(() => {
    if (!key) return;
    for (const id of missing) asked.add(id);
    void Promise.all(missing.map(id => api(`/tasks/${id}/name`, { method: 'POST', data: {} }).catch(() => null))).then(() => refresh());
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

const SYNC_ICON = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" /><path d="M3 21v-5h5" /><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" /><path d="M21 3v5h-5" /></svg>;
const ago = (at?: string) => { const minutes = Math.round((Date.now() - new Date(at || 0).getTime()) / 60000); return !at ? t('never synced') : minutes < 1 ? t('synced just now') : minutes < 60 ? t`synced ${minutes} min ago` : minutes < 1440 ? t`synced ${Math.round(minutes / 60)} h ago` : t`synced ${Math.round(minutes / 1440)} d ago`; };

function TaskRow({ snap, task }: { snap: Snapshot; task: Task }) {
  const { open, openAgent } = useDesk();
  const on = agentOnTask(snap, task), assignee = task.assignee ? (snap.specialists || []).find(agent => agent.id === task.assignee) : null;
  const source = task.local ? { type: 'local', name: t('Rex Desk') } : (snap.config?.sources || []).find(item => item.id === task.sourceId) || { type: task.source || '', name: task.sourceName || '' };
  const hasClone = (snap.specialists || []).some(item => item.shadowOf && item.shadowTask === task.id);
  const project = task.local ? task.projectSlug || '' : task.projectName || source.name || '';
  return (
    <button className="tk-row" onClick={() => open('task', task.id)}>
      <span className={`tstat ${task.local ? STATUS_TONE[task.status || ''] || '' : 'tracker'}`} title={t(task.statusName || task.status || '')} />
      <span className="tnum">#{taskNumber(task)}</span>
      <span className="tk-title">
        {task.priority === 'urgent' || task.priority === 'high' ? <span className={`tprio ${task.priority}`}>{task.priority === 'urgent' ? t('Urgent') : t('High')}</span> : null}
        <span className="tk-name">{taskName(task)}</span>
        {task.checklist?.length ? <span className="tk-check" title={t('Checklist')}>{task.checklist.filter(item => item.done).length}/{task.checklist.length}</span> : null}
        {task.local && (task.blockedBy || []).length ? <span className="tk-check" title={t('Waits for other tasks')}>{t`waits for ${task.blockedBy!.length}`}</span> : null}
        {task.local ? null : <span className="tk-check">{task.statusName || task.status || ''}</span>}
      </span>
      <span className="tk-src">{task.local ? null : <span className={`src-mark mini ${source.type}`} aria-hidden="true">{(source.name || '?')[0]}</span>}{project}</span>
      {hasClone ? <span className="tk-who clone"><CloneTag snap={snap} task={task} onOpen={openAgent} /></span>
        : on?.agent ? <span className="tk-who working" title={t`${on.agent.name} is working on it`}><span className="dot working" />{on.agent.name}</span>
          : assignee ? <span className="tk-who">{assignee.name}</span> : <span className="tk-who none" />}
      {task.dueDate ? <span className={`tk-due${isLate(task) ? ' late' : ''}`}>{shortDay(task.dueDate)}</span> : <span className="tk-due none" />}
    </button>
  );
}

function AddTask() {
  const { refresh, say } = useDesk();
  const projects = useProjects();
  const { addProject, filters, set, setFilters } = useTaskUi();
  const [title, setTitle] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = title.trim(); if (!text) { say(t('Type a task title first.'), true); box.current?.focus(); return; }
    try { await api('/local-tasks', { method: 'POST', data: { title: text, project: addProject } }); setTitle(''); if (filters.source !== 'all') setFilters({ source: 'local' }); await refresh(); box.current?.focus(); } catch (error) { say((error as Error).message, true); }
  };
  return (
    <form className="tadd" onSubmit={event => void add(event)}>
      <input ref={box} name="title" type="text" maxLength={200} placeholder={t('Add a task and press Enter')} autoComplete="off" aria-label={t('New task title')} value={title} onChange={event => setTitle(event.target.value)} />
      {projects.length ? <Picker id="task-add-project" compact label={t('Project')} value={addProject} items={[{ value: '', label: t('No project') }, ...projects.map(project => ({ value: project.slug, label: project.slug }))]} onChange={value => set({ addProject: value })} /> : null}
      <button className="btn primary small">{t('Add')}</button>
    </form>
  );
}

function Sources({ snap, sources }: { snap: Snapshot; sources: ReturnType<typeof listView>['sources'] }) {
  const { open, refresh, say } = useDesk();
  const { filters, setFilters, syncing, set } = useTaskUi();
  const syncs = new Map((snap.sync || []).map(item => [item.sourceId, item]));
  const connected = snap.config?.sources || [];
  const sync = async (id: string) => {
    set({ syncing: id });
    try { const [result] = await api<{ name?: string; error?: string }[]>('/sync', { method: 'POST', data: { sourceId: id } }); say(result?.error ? t`Sync failed: ${result.error}` : `${result?.name || t('Tracker')} synced.`, Boolean(result?.error)); } catch (error) { say((error as Error).message, true); } finally { set({ syncing: '' }); await refresh(); }
  };
  const item = (source: (typeof sources)[number], extra: React.ReactNode = null) => (
    <button key={source.id} className={`tk-source${filters.source === source.id ? ' on' : ''}`} aria-pressed={filters.source === source.id} onClick={() => setFilters({ source: source.id })}>
      <span className={`src-mark mini ${source.type}`} aria-hidden="true">{source.name[0]}</span><span className="tk-sname">{source.name}</span>{extra}<span className="tk-count">{source.count}</span>
    </button>
  );
  return (
    <aside className="tk-side">
      <h3>{t('Sources')}</h3>
      {sources.slice(0, 2).map(source => item(source))}
      {sources.slice(2).map(source => {
        const state = syncs.get(source.id), busy = syncing === source.id;
        return (
          <div key={source.id} className="tk-srow">
            {item(source, state?.error ? <span className="dot bad" title={state.error} /> : null)}
            <button type="button" className={`tk-sync${busy ? ' busy' : ''}`} disabled={busy} onClick={() => void sync(source.id)} aria-label={t`Sync ${source.name}`}
              title={t`Sync ${source.name} now · ${state?.error ? t`last sync failed: ${state.error}` : ago(state?.at)}`}>{SYNC_ICON}</button>
          </div>
        );
      })}
      <button className="btn small tk-manage" onClick={() => open('settings', 'connectors')}>{connected.length ? t('Manage connectors') : t('Add connector')}</button>
    </aside>
  );
}

function ListView({ snap }: { snap: Snapshot }) {
  const { filters, setFilters } = useTaskUi();
  const view = listView(snap, filters), filtering = isFiltering(filters);
  useNames(view.shown);
  const empty = filters.source === 'local' && !filtering
    ? <div className="empty"><h2>{t('No Rex Desk tasks yet')}</h2><p>{t('Add one above, or ask an agent to make tasks for a project.')}</p></div>
    : filtering ? <div className="empty"><h2>{t('Nothing matches')}</h2><p>{t('Try other words or filters.')}</p><button className="btn small" onClick={() => setFilters({ ...NO_FILTERS, source: filters.source })}>{t('Clear filters')}</button></div>
      : <div className="empty"><h2>{t('No tasks')}</h2><p>{t('Add one above, or connect a task app on the left. Each one syncs with the arrows beside its name.')}</p></div>;
  return (
    <div data-feature="tasks" className="page tk">
      <Sources snap={snap} sources={view.sources} />
      <div className="tk-main">
        {filters.source === 'all' || filters.source === 'local' ? <AddTask /> : null}
        {view.shown.length ? (
          <div className={`tk-list${view.shown.some(task => task.local ? task.projectSlug : task.projectName || task.sourceId) ? '' : ' no-project'}`}>
            <div className="tk-head" aria-hidden="true"><span /><span>#</span><span>{t('Task')}</span><span>{t('Project')}</span><span>{t('Agent')}</span><span>{t('Due')}</span></div>
            {view.groups.map(group => <section key={group.key} className="tk-group"><h3>{group.label} <span>{group.tasks.length}</span></h3>{group.tasks.map(task => <TaskRow key={task.id} snap={snap} task={task} />)}</section>)}
          </div>
        ) : empty}
      </div>
    </div>
  );
}

function Search() {
  const text = useTaskUi(state => state.filters.text), setFilters = useTaskUi(state => state.setFilters);
  return <input id="task-filter" type="search" placeholder={t('Search tasks, numbers, tags…')} value={text} autoComplete="off" aria-label={t('Search tasks')} onChange={event => setFilters({ text: event.target.value })} />;
}

export function TasksPage() {
  const { snap } = useDesk();
  const { view, filters, setFilters, project, set } = useTaskUi();
  if (!snap) return null;
  if (view !== 'list') {
    const every = (snap.tasks || []).filter(task => task.local && !task.demo), slugs = [...new Set(every.map(task => task.projectSlug || '').filter(Boolean))].sort();
    const picked = slugs.includes(project) ? project : '', only = !picked && slugs.length === 1 && every.every(task => task.projectSlug) ? slugs[0] : '';
    const local = picked ? every.filter(task => task.projectSlug === picked) : every, needle = filters.text.toLowerCase().replace(/#/g, '');
    const found = local.filter(task => !needle || `${task.taskNumber} ${task.title} ${(task.tags || []).join(' ')}`.toLowerCase().includes(needle));
    const projectPick = slugs.length > 1 || (slugs.length && !only) ? <Picker id="task-filter-project" compact label={t('Project')} value={picked} items={[{ value: '', label: t('All projects') }, ...slugs.map(slug => ({ value: slug, label: slug }))]} onChange={value => set({ project: value })} /> : null;
    return (
      <Stage title={t('Tasks')} meta={picked || only || t('All projects')} top members={<div className="members tbar tk-bar"><Search />{projectPick}<span className="tv-grow" /><ViewSwitch /></div>}>
        <div className={`page tk tv tv-${view}`}><Chips local={local} />{view === 'lanes' ? <Lanes snap={snap} local={found} /> : <Tree snap={snap} local={found} />}</div>
      </Stage>
    );
  }
  const agents = snap.specialists || [], open = listView(snap, NO_FILTERS).open;
  const filtersRow = <>
    <Picker id="task-filter-state" compact label={t('Status')} value={filters.state} items={[{ value: 'open', label: t('Open tasks') }, { value: 'done', label: t('Done tasks') }, { value: 'all', label: t('All tasks') }]} onChange={value => setFilters({ state: value as typeof filters.state })} />
    <Picker id="task-filter-agent" compact label={t('Agent')} value={filters.agent} searchable={agents.length > 6} items={[{ value: '', label: t('Any agent') }, { value: 'none', label: t('No agent') }, ...agents.map(agent => ({ value: agent.id, label: agent.name, hint: agent.projectSlug }))]} onChange={value => setFilters({ agent: value })} />
    <Picker id="task-filter-priority" compact label={t('Priority')} value={filters.priority} items={[{ value: '', label: t('Any priority') }, ...PRIORITIES.map(value => ({ value, label: priorityWord(value) }))]} onChange={value => setFilters({ priority: value })} />
  </>;
  return (
    <Stage title={t('Tasks')} meta={open === 1 ? t('1 task') : t`${open} tasks`} top members={<div className="members tbar tk-bar"><Search />{filtersRow}<span className="tv-grow" /><ViewSwitch /></div>}>
      <ListView snap={snap} />
    </Stage>
  );
}
