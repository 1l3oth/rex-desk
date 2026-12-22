import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { dateText, t } from '../../lib/i18n';
import { stepText } from '../../lib/playbook';
import { dueWord, holderOf, isFiltering, isLate, listView, NO_FILTERS, projectOf, rowNote, stepDots, taskName } from '../../lib/tasks';
import { useTaskUi } from '../../lib/task-store';
import type { Agent, Snapshot, Task } from '../../lib/task-types';
import { ICONS, SearchField, usePhone } from '../controls';
import { Picker } from '../picker';
import { Stage } from '../../classic/stage';
import { nowText } from '../../classic/rail';
import { BigFace, StepBar, shortDay, useDesk, useProjects } from './bits';
import { TaskFilter } from './filter';
import { Lanes, Tree, ViewSwitch } from './lanes';
import '../../styles/tasks.css';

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

const dayWords = (day: string) => dueWord(day, dateText);

function Seat({ snap, task, agent, runId }: { snap: Snapshot; task: Task; agent: Agent; runId: string }) {
  const { open, openAgent } = useDesk();
  const steps = stepDots(snap, task), name = snap.taskSteps?.[task.id]?.[3] || '', waiting = agent.status?.state === 'waiting';
  const chat = () => { if (runId) open('run', runId); else if (agent.kind === 'main') open('main'); else openAgent(agent); };
  const urgent = task.priority === 'urgent' ? t('Urgent') : task.priority === 'high' ? t('High') : '', due = task.dueDate ? dayWords(task.dueDate) : '';
  return (
    <article className="tsk-seat">
      <BigFace agent={agent} snap={snap} />
      <div className="tsk-tile">
        <small className="tsk-line">{agent.name}{urgent ? <> · <span className={task.priority === 'urgent' ? 'tsk-urgent' : ''}>{urgent}</span></> : null}{due ? <>{urgent ? ', ' : ' · '}<span className={`tsk-due${isLate(task) ? ' tsk-urgent' : ''}`}>{due}</span></> : null}</small>
        <button type="button" className="tsk-name" onClick={() => open('task', task.id)}>{taskName(task)}</button>
        <StepBar snap={snap} task={task} />
        <div className="tsk-foot"><span>{waiting ? <span className="tsk-waits">{t('Waiting for you')}</span> : steps && steps.index >= 0 && name ? <><b>{stepText(name)}</b>, {t`${steps.index + 1} of ${steps.total}`}</> : nowText((agent.status as { now?: unknown } | undefined)?.now) || t('Working')}</span><button type="button" className="ctl" onClick={chat}>{t('Open chat')}</button></div>
      </div>
    </article>
  );
}

function Seats({ children, count }: { children: React.ReactNode; count: number }) {
  const row = useRef<HTMLDivElement>(null), [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const box = row.current; if (!box) return;
    const look = () => setMore(box.scrollWidth - box.clientWidth - box.scrollLeft > 8);
    look(); const watch = new ResizeObserver(look); watch.observe(box); box.addEventListener('scroll', look, { passive: true });
    return () => { watch.disconnect(); box.removeEventListener('scroll', look); };
  }, [count]);
  return <>
    <div ref={row} className={`tsk-seats${count > 3 ? ' many' : ''}${count === 1 ? ' one' : ''}${more ? ' more' : ''}`}>{children}</div>
    {more ? <button type="button" className="ctl icon tsk-more" aria-label={t('Show more agents')} title={t('Show more agents')} onClick={() => row.current?.scrollBy({ left: row.current.clientWidth * .7, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>{ICONS.more}</button> : null}
  </>;
}

function TaskRow({ snap, task }: { snap: Snapshot; task: Task }) {
  const { open } = useDesk();
  const { agent } = holderOf(snap, task), note = rowNote(snap, task);
  const urgent = task.status !== 'done' && (task.priority === 'urgent' || task.priority === 'high');
  return (
    <button type="button" className="tk-row" onClick={() => open('task', task.id)}>
      <i className={`tsk-dot ${task.status || ''}`} />
      <span className="tsk-text"><span>{taskName(task)}</span>{urgent ? <small className={task.priority === 'urgent' ? 'tsk-urgent' : ''}>{task.priority === 'urgent' ? t('Urgent') : t('High')}</small> : null}{note ? <small className="tsk-note" title={note}>{note}</small> : null}</span>
      <span className="tsk-who">{agent ? <><BigFace agent={agent} snap={snap} />{agent.name}</> : t('Nobody yet')}</span>
      <time className={isLate(task) ? 'tsk-urgent' : ''}>{task.dueDate ? shortDay(task.dueDate) : ''}</time>
    </button>
  );
}

function AddTask() {
  const { refresh, say } = useDesk();
  const projects = useProjects();
  const { addProject, filters, set } = useTaskUi();
  const [title, setTitle] = useState(''), [active, setActive] = useState(false), [missing, setMissing] = useState(false), [busy, setBusy] = useState(false);
  const box = useRef<HTMLInputElement>(null), form = useRef<HTMLFormElement>(null);
  const project = addProject || filters.project;
  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = title.trim(); if (!text) { setMissing(true); box.current?.focus(); return; }
    if (busy) return;
    setBusy(true);
    try { await api('/local-tasks', { method: 'POST', data: { title: text, project } }); setTitle(''); await refresh(); } catch (error) { say((error as Error).message, true); } finally { setBusy(false); box.current?.focus(); }
  };
  const left = (event: React.FocusEvent) => { const to = event.relatedTarget as Element | null; if (title || form.current?.contains(to) || to?.closest?.('.pop')) return; setActive(false); setMissing(false); };
  return (
    <form ref={form} className={`tadd${active ? ' on' : ''}`} onSubmit={event => void add(event)} onFocus={() => setActive(true)} onBlur={left}>
      <label>{ICONS.plus}<input ref={box} name="title" type="text" maxLength={200} placeholder={t('Add a task')} autoComplete="off" aria-label={t('New task title')} aria-invalid={missing || undefined} value={title} onChange={event => { setTitle(event.target.value); setMissing(false); }} /></label>
      {missing ? <span className="ctl-wrong" role="alert">{t('Write a name first')}</span> : null}
      {active ? <span className="tsk-add">{projects.length ? <Picker id="task-add-project" compact label={t('Project')} value={project} items={[{ value: '', label: t('No project') }, ...projects.map(item => ({ value: item.slug, label: item.slug }))]} onChange={value => set({ addProject: value })} /> : null}<button className="ctl main" disabled={busy}>{t('Add')}</button></span> : null}
    </form>
  );
}

// What to do when nobody works: a started task goes on from its own page, and only a task nobody has is given to an agent.
function nextStep(snap: Snapshot, groups: { key: string; tasks: Task[] }[]) {
  if (groups[0]?.key === 'started') return t('Open a started task to carry on.');
  return holderOf(snap, groups[0].tasks[0]).agent ? t('Open the first task below and press Start.') : t('Give the first task below to an agent and it starts.');
}

function ListView({ snap }: { snap: Snapshot }) {
  const { filters, setFilters } = useTaskUi();
  const view = listView(snap, filters), filtering = isFiltering(filters), count = view.working.length;
  useNames(view.shown);
  const local = filters.source === 'all' || filters.source === 'local';
  const active = view.working.filter(item => item.agent.status?.state !== 'waiting').length, held = count - active;
  const works = active === 1 ? t('1 agent is working') : active ? t`${active} agents are working` : '';
  const said = !count ? t('Nobody is working right now') : !active ? (held === 1 ? t('1 agent is waiting for you') : t`${held} agents are waiting for you`) : !held ? works : held === 1 ? t`${works}, 1 waits for you` : t`${works}, ${held} wait for you`;
  const none = filtering
    ? <div className="tsk-none"><h2>{t('Nothing matches')}</h2><p>{t('Try other words or filters.')}</p><button type="button" className="ctl" onClick={() => setFilters(NO_FILTERS)}>{t('Clear filters')}</button></div>
    : <div className="tsk-none"><h2>{t('No tasks yet')}</h2><p>{t('Add one above, or ask an agent to plan a project for you.')}</p></div>;
  return (
    <div className="tsk-in">
      {count || !filtering ? <section className="tsk-band" aria-label={said}>
        <h2>{said}</h2>
        {count ? <Seats count={count}>{view.working.map(item => <Seat key={item.agent.id} snap={snap} {...item} />)}</Seats> : view.groups.length ? <p>{nextStep(snap, view.groups)}</p> : null}
      </section> : null}
      <div className="tk-list">
        {local && filters.state !== 'done' ? <AddTask /> : null}
        {view.groups.map(group => <section key={group.key} className="tsk-group"><h3>{group.label}<span>{group.tasks.length}</span></h3>{group.tasks.map(task => <TaskRow key={task.id} snap={snap} task={task} />)}</section>)}
        {view.shown.length ? null : none}
      </div>
    </div>
  );
}

export function TasksPage() {
  const { snap } = useDesk(), phone = usePhone();
  const { view, filters, setFilters } = useTaskUi();
  const search = <SearchField id="task-filter" label={t('Search tasks')} value={filters.text} onChange={text => setFilters({ text })} />;
  const filter = snap ? <TaskFilter snap={snap} projects={listView(snap, NO_FILTERS).projects} /> : null;
  let body: React.ReactNode = null;
  if (snap && view === 'list') body = <ListView snap={snap} />;
  else if (snap) {
    const needle = filters.text.toLowerCase().replace(/#/g, '');
    const local = (snap.tasks || []).filter(task => task.local && !task.demo && (!filters.project || projectOf(task) === filters.project)).filter(task => !needle || `${task.taskNumber} ${task.title} ${(task.tags || []).join(' ')}`.toLowerCase().includes(needle));
    body = <div className="tsk-in">{view === 'lanes' ? <Lanes snap={snap} local={local} /> : <Tree snap={snap} local={local} />}</div>;
  }
  return (
    <Stage title={phone && view !== 'list' ? `${t('Tasks')} · ${view === 'lanes' ? t('Lanes') : t('Tree')}` : t('Tasks')} top actions={phone ? null : <>{search}{filter}<ViewSwitch /></>}>
      <div data-feature="tasks" className="page tk">{phone ? <div className="tsk-bar">{search}{filter}</div> : null}{body}</div>
    </Stage>
  );
}
