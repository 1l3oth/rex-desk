import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { t, locale } from '../../lib/i18n';
import { attachmentText, spokenText } from '../../lib/chat';
import { useSnapshot } from '../../lib/query';
import { markdown } from '../../lib/rich';
import { stepText } from '../../lib/playbook';
import { agentOnTask, agentsById, canWaitFor, holderOf, isLate, PRIORITIES, priorityWord, projectOf, STATUSES, statusWord, stepDots, taskName, taskNumber, workingNow } from '../../lib/tasks';
import { patchTask, saveTask, useDeskAction } from '../../lib/task-actions';
import type { Agent, Playbook, Snapshot, Task } from '../../lib/task-types';
import { DayField, ICONS, MenuButton, useNarrow, type MenuRow } from '../controls';
import { Picker } from '../picker';
import { openProject } from '../playbook';
import { Composer } from '../chat/composer';
import { askConfirm } from '../files/confirm';
import { Stage } from '../../classic/stage';
import { nowText } from '../../classic/rail';
import { Activity } from './activity';
import { BigFace, StepBar, XIcon, useDesk, useProjects } from './bits';
import { LineBox, Pieces, useLaneMove } from './lanes';
import { useNames } from './list';
import '../../styles/tasks.css';

const SIDE = 'rex-task-side';
const sideKept = () => { try { return localStorage.getItem(SIDE) !== '0'; } catch { return true; } };

/** A task page: the reading column in the middle of the room it has, its details on the right, and what the person can write floating at its foot. */
function Frame({ id, menu, details, box = null, children }: { id: string; menu: MenuRow[]; details: ReactNode; box?: ReactNode; children: (inline: ReactNode) => ReactNode }) {
  const { open } = useDesk();
  const narrow = useNarrow(), [side, setSide] = useState(sideKept);
  const toggle = () => { setSide(!side); try { localStorage.setItem(SIDE, side ? '0' : '1'); } catch { /* private window */ } };
  const actions = <>
    {narrow ? null : <button type="button" className="ctl icon" aria-pressed={side} aria-label={t('Details')} title={side ? t('Hide the details') : t('Show the details')} onClick={toggle}>{ICONS.pane}</button>}
    {menu.length ? <MenuButton label={t('More for this task')} title={t('More')} className="icon" short button={ICONS.dots} rows={menu} /> : null}
  </>;
  return (
    <Stage title={t('Tasks')} back={() => open('tasks')} top actions={actions}>
      <div data-feature="task" className={`page lt${box ? ' boxed' : ''}`} data-lt={id}>
        <div className="lt-room">
          <div className="lt-scroll"><div className="lt-main">{children(narrow ? details : null)}</div></div>
          {box ? <div className="lt-box">{box}</div> : null}
        </div>
        {!narrow && side ? <aside className="lt-side" aria-label={t('Details')}>{details}</aside> : null}
      </div>
    </Stage>
  );
}

const Prop = ({ label, mark = null, tone = '', children }: { label: string; mark?: ReactNode; tone?: string; children: ReactNode }) => <div className={`lt-prop ${tone}`}><span>{label}</span><div>{mark}{children}</div></div>;

// What the person writes in place: it grows with its words and saves when it loses focus; a refresh never replaces words being typed.
function Words({ id, label, value, placeholder, className, max, oneLine = false, must = false, onSave }: { id: string; label: string; value: string; placeholder?: string; className: string; max?: number; oneLine?: boolean; must?: boolean; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value), [editing, setEditing] = useState(false), area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (!editing) setDraft(value); }, [value, editing]);
  useLayoutEffect(() => {
    const box = area.current; if (!box) return;
    const fit = () => { box.style.height = 'auto'; box.style.height = `${box.scrollHeight}px`; };
    fit(); let width = box.clientWidth;
    const watch = new ResizeObserver(() => { if (box.clientWidth !== width) { width = box.clientWidth; fit(); } }); watch.observe(box);
    return () => watch.disconnect();
  }, [draft]);
  const done = () => { setEditing(false); if (must && !draft.trim()) setDraft(value); else if (draft !== value) onSave(oneLine ? draft.trim() : draft); };
  return <label className={className}><textarea ref={area} id={id} rows={1} maxLength={max} aria-label={label} placeholder={placeholder} value={draft} onFocus={() => setEditing(true)} onChange={event => setDraft(event.target.value)} onBlur={done}
    onKeyDown={event => { if (oneLine && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); } }} /></label>;
}

// Who has the task, what it is doing, and how far it is.
function Progress({ snap, task, book, start }: { snap: Snapshot; task: Task; book?: Playbook | null; start?: () => Promise<void> }) {
  const { open, openAgent } = useDesk(), [busy, setBusy] = useState(false);
  const { agent, runId } = holderOf(snap, task); if (!agent) return null;
  const on = workingNow(snap, snap.tasks || []).some(item => item.task.id === task.id), waiting = on && agent.status?.state === 'waiting', done = task.status === 'done';
  const dots = stepDots(snap, task), steps = book?.steps || [], fits = dots && dots.index >= 0 && steps.length === dots.total;
  const name = snap.taskSteps?.[task.id]?.[3] || (fits ? steps[dots.index].name : ''), next = fits ? steps[dots.index + 1]?.name : '', until = fits && !done ? stepText(steps[dots.index].doneWhen) : '';
  const where = done ? t('This task is finished.') : dots && dots.index >= 0 && name ? `${t`${stepText(name)}, step ${dots.index + 1} of ${dots.total}`}${Number(task.stepRound) > 1 ? `, ${t`round ${Number(task.stepRound)}`}` : ''}${next ? `. ${t`Next is ${stepText(next)}`}` : ''}` : on ? t('Working on this now') : t`${agent.name} has this task`;
  const say = done ? t`${agent.name} did this` : waiting ? t('Waiting for you') : on ? nowText((agent.status as { now?: unknown } | undefined)?.now) || t`${agent.name} is working on it` : ['in_progress', 'in_review'].includes(task.status || '') ? t`${agent.name} is paused` : t('Not started yet');
  const chat = () => { if (on && runId) open('run', runId); else if (agent.kind === 'main') open('main'); else openAgent(agent); };
  const go = async () => { setBusy(true); try { await start!(); } finally { setBusy(false); } };
  const canStart = start && !on && !done && agent.kind !== 'main' && !agent.shadowOf;
  return (
    <div className="lt-progress">
      <div className={`lt-now${dots ? '' : ' flat'}`}><BigFace agent={agent} snap={snap} /><span><b>{say}</b><small title={until ? `${t('Done when')} ${until}` : undefined}>{where}</small></span>
        {canStart ? <button type="button" className="ctl main" disabled={busy} aria-label={t`Start ${agent.name} on this`} onClick={() => void go()}>{task.status === 'in_progress' ? t('Carry on') : t('Start')}</button> : <button type="button" className="ctl" onClick={chat}>{t('Open chat')}</button>}</div>
      <StepBar snap={snap} task={task} />
      <p className="lt-where">{where}</p>
    </div>
  );
}

function FacePick({ snap, onPick }: { snap: Snapshot; onPick: (agent: Agent) => void }) {
  const agents = (snap.specialists || []).filter(agent => !agent.shadowOf && agent.kind !== 'main');
  return (
    <section className="lt-pick"><h3>{t('Who should do it?')}</h3>
      {agents.length ? <div className="lt-faces">{agents.map(agent => <button key={agent.id} type="button" title={agent.name} onClick={() => onPick(agent)}><BigFace agent={agent} snap={snap} /><span>{agent.name}</span></button>)}</div>
        : <p className="lt-quiet">{t('Create an agent first (the + next to Agents), then assign this task to it.')}</p>}
    </section>
  );
}

const assignPicks: Record<string, { agent?: string; room?: string }> = {};
function Assign({ snap, task, done }: { snap: Snapshot; task: Task; done?: () => void }) {
  const { refresh, say } = useDesk();
  const agents = snap.specialists || [], rooms = snap.rooms || [], kept = assignPicks[task.id] || {};
  const [agent, setAgent] = useState((kept.agent && agents.some(item => item.id === kept.agent) ? kept.agent : '') || task.assignee || agents.find(item => item.status?.state !== 'busy')?.id || '');
  const [room, setRoom] = useState(kept.room && rooms.some(item => item.id === kept.room) ? kept.room : '');
  if (!agents.length) return <p className="lt-quiet">{t('Create an agent first (the + next to Agents), then assign this task to it.')}</p>;
  const keep = (change: { agent?: string; room?: string }) => { assignPicks[task.id] = { ...assignPicks[task.id], ...change }; };
  const assign = async () => {
    if (!agent) return say(t('Pick an agent first.'), true);
    try { const given = await api<{ queued?: boolean; message?: string }>(`/specialists/${agent}/assign`, { method: 'POST', data: { taskId: task.id, roomId: room } }); if (given?.queued && given.message) say(given.message); say(t('Assigned. The agent starts on it now.')); await refresh(); done?.(); } catch (error) { say((error as Error).message, true); }
  };
  return (
    <div className="lt-assign">
      <label><span>{t('Assign to')}</span><Picker id="assign-agent" label={t('Assign to')} searchable={agents.length > 6} value={agent} onChange={value => { setAgent(value); keep({ agent: value }); }}
        items={agents.map(item => ({ value: item.id, label: item.name, hint: item.projectSlug, meta: item.status?.state === 'busy' ? t('Busy') : '', disabled: item.status?.state === 'busy' }))} /></label>
      <label><span>{t('Tell this room')}</span><Picker id="assign-room" label={t('Tell this room')} value={room} onChange={value => { setRoom(value); keep({ room: value }); }}
        items={[{ value: '', label: t('No room') }, ...rooms.map(item => ({ value: item.id, label: item.name, hint: t`${(item.members || []).length} agents` }))]} /></label>
      <span className="lt-go"><button type="button" className="ctl main" onClick={() => void assign()}>{t('Assign')}</button>{done ? <button type="button" className="ctl text" onClick={done}>{t('Cancel')}</button> : null}</span>
    </div>
  );
}

function TrackerTask({ snap, task, book }: { snap: Snapshot; task: Task; book?: Playbook | null }) {
  useNames([task]);
  const source = (snap.config?.sources || []).find(item => item.id === task.sourceId) || { type: task.source || '', name: task.sourceName || '' };
  const when = (value?: string) => value ? new Date(value).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const fact = (label: string, value?: string) => value ? <Prop label={label}><b>{value}</b></Prop> : null;
  const details = <div className="lt-props">{fact(t('Status'), task.statusName || task.status)}{fact(t('Source'), source.name)}{fact(t('Project'), task.projectName)}{fact(t('Reporter'), task.reporter)}{fact(t('Assignees'), (task.assignees || []).join(', '))}{fact(t('Due'), when(task.dueDate))}{fact(t('Created'), when(task.createdAt))}
    {task.url ? <a className="ctl lt-open" href={task.url} target="_blank" rel="noopener noreferrer">{t`Open in ${source.name || t('the task app')}`}</a> : null}</div>;
  return (
    <Frame id={task.id} menu={[]} details={details}>{inline => <>
      <p className="lt-id">{[projectOf(task) || source.name, taskNumber(task)].filter(Boolean).join(' · ')}</p>
      <h2 className="lt-h">{taskName(task)}</h2>
      {task.titleEn && task.titleEn !== task.title ? <p className="lt-quiet">{task.title}</p> : null}
      {agentOnTask(snap, task)?.agent ? <Progress snap={snap} task={task} book={book} /> : <Assign snap={snap} task={task} />}
      {inline}
      {task.description?.trim() ? <div className="md lt-text" dangerouslySetInnerHTML={{ __html: markdown(task.description.slice(0, 12000)) }} /> : <p className="lt-quiet lt-text">{t('No description.')}</p>}
      <Activity snap={snap} task={task} book={book} />
    </>}</Frame>
  );
}

type Extra = '' | 'pieces' | 'waits' | 'parent' | 'room';
function LocalTask({ snap, task, book }: { snap: Snapshot; task: Task; book?: Playbook | null }) {
  const { open, refresh, say } = useDesk(), move = useLaneMove(), act = useDeskAction(), projects = useProjects();
  const [step, setStep] = useState(''), [extra, setExtra] = useState<Extra>('');
  const agents = snap.specialists || [], tasks = (snap.tasks || []).filter(item => item.local), list = task.checklist || [], ticked = list.filter(item => item.done).length;
  const parent = task.parentTaskId ? tasks.find(item => item.id === task.parentTaskId) : null;
  const blockers = (task.blockedBy || []).map(id => tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item));
  const waiters = tasks.filter(item => item.blockedBy?.includes(task.id) && item.status !== 'done'), pieces = tasks.some(item => item.parentTaskId === task.id);
  const { agent } = holderOf(snap, task), assignee = task.assignee ? agentsById(snap).get(task.assignee) : null;
  const stillOpen = (data: Record<string, unknown>, error: Error) => data.status === 'done' && /^Still open:/.test(error.message);
  const save = async (data: Record<string, unknown>): Promise<void> => {
    const shown = Object.fromEntries(Object.entries(data).filter(([key]) => ['title', 'description', 'status', 'priority', 'dueDate', 'checklist', 'blockedBy', 'parentTaskId'].includes(key)));
    try { await act({ change: patchTask(task.id, shown), call: () => saveTask(task.id, data), quiet: error => stillOpen(data, error) }); }
    catch (error) {
      if (stillOpen(data, error as Error) && await askConfirm(t`${(error as Error).message.replace(/ Finish those first, or pass force\.$/, '')} Mark it done anyway?`)) return save({ ...data, force: true });
    }
  };
  const setAssignee = (value: string) => { if (value && !['done', 'backlog'].includes(task.status || '') && value !== task.assignee) void move(task.id, { action: 'move', agent: value }); else void save({ assignee: value }); };
  const startWith = async (id: string) => { try { await api(`/specialists/${id}/assign`, { method: 'POST', data: { taskId: task.id, roomId: '' } }); say(t('Started.')); await refresh(); } catch (error) { say((error as Error).message, true); } };
  // A free agent starts at once. A busy one, or a task that waits for another, only goes in line: starting it would push its own work aside.
  const give = async (picked: Agent) => {
    if (await move(task.id, { action: 'move', agent: picked.id }) === null) return;
    const free = !['busy', 'replying', 'waiting'].includes(String(picked.status?.state || '')) && !blockers.some(item => item.status !== 'done');
    if (free) await startWith(picked.id); else say(t`It is in ${picked.name}'s line.`);
  };
  const addStep = async (event: React.FormEvent) => {
    event.preventDefault(); const text = step.trim(); if (!text) return;
    setStep(''); await saveTask(task.id, { checklist: [...list, { text, done: false }] }).catch(error => { setStep(text); say((error as Error).message, true); }); await refresh();
  };
  const comment = async (text: string, files: string[]) => {
    try { await api(`/local-tasks/${encodeURIComponent(task.id)}/comments`, { method: 'POST', data: { text: `${spokenText(text).text.trim()}${attachmentText(files)}`.trim() } }); await refresh(); return true; } catch (error) { say((error as Error).message, true); return false; }
  };
  const remove = async () => {
    if (!await askConfirm(t`Delete #${task.taskNumber}?\n\nIts comments go with it.`, { ok: t('Delete') })) return;
    try { await api(`/local-tasks/${encodeURIComponent(task.id)}`, { method: 'DELETE' }); open('tasks'); } catch (error) { say((error as Error).message, true); }
  };
  const reveal = (what: Extra, target: string) => { setExtra(what); requestAnimationFrame(() => { const at = document.querySelector<HTMLElement>(target); at?.scrollIntoView({ block: 'center' }); at?.focus({ preventScroll: true }); }); };
  const under = (id: string): boolean => { for (let at = tasks.find(item => item.id === id), left = 20; at && left--; at = tasks.find(item => item.id === at!.parentTaskId)) if (at.id === task.id) return true; return false; };
  const parents = tasks.filter(item => item.status !== 'done' && item.id !== task.parentTaskId && !under(item.id)), canBlock = canWaitFor(tasks, task);
  const menu: MenuRow[] = [
    ...(task.projectSlug ? [{ kind: 'run' as const, label: t('Edit the steps'), run: () => openProject(task.projectSlug!, 'playbook', task.playbook || 'task') }] : []),
    { kind: 'run', label: t('Split into pieces'), run: () => reveal('pieces', '.tv-pieces input') },
    ...(canBlock.length ? [{ kind: 'run' as const, label: t('Wait for another task'), run: () => reveal('waits', '[data-pick="lt-block-add"] button') }] : []),
    ...(parents.length ? [{ kind: 'run' as const, label: t('Link a task'), run: () => reveal('parent', '[data-pick="lt-parent-add"] button') }] : []),
    ...((snap.rooms || []).length && task.status !== 'done' ? [{ kind: 'run' as const, label: t('Tell a room'), run: () => reveal('room', '[data-pick="assign-room"] button') }] : []),
    { kind: 'line' }, { kind: 'run', label: t('Delete task'), danger: true, run: () => void remove() },
  ];
  const x = (label: string, run: () => void) => <button type="button" className="ctl icon lt-x" aria-label={label} title={label} onClick={run}><XIcon /></button>;
  const linkRow = (word: string, item: Task, end: ReactNode = null) => <li key={`${word}${item.id}`}><span className="lt-mark">{ICONS.link}</span><span>{word} <a href="#" onClick={event => { event.preventDefault(); open('task', item.id); }}>{item.title}</a> <small>{statusWord(item.status)}</small></span>{end}</li>;
  const projectItems = [{ value: '', label: t('No project') }, ...projects.map(project => ({ value: project.slug, label: project.slug })), ...(task.projectSlug && !projects.some(project => project.slug === task.projectSlug) ? [{ value: task.projectSlug, label: task.projectSlug }] : [])];
  const details = (
    <div className="lt-props">
      <Prop label={t('Status')} mark={<i className={`tsk-dot ${task.status || ''}`} />}><Picker id="lt-status" label={t('Status')} value={task.status || ''} items={STATUSES.map(value => ({ value, label: statusWord(value) }))} onChange={value => void save({ status: value })} /></Prop>
      <Prop label={t('Priority')} tone={['urgent', 'high'].includes(task.priority || '') && task.status !== 'done' ? 'hot' : ''}><Picker id="lt-priority" label={t('Priority')} value={task.priority || 'normal'} items={PRIORITIES.map(value => ({ value, label: priorityWord(value) }))} onChange={value => void save({ priority: value })} /></Prop>
      <Prop label={t('Agent')} tone={task.assignee ? '' : 'none'} mark={assignee ? <BigFace agent={assignee} snap={snap} /> : null}><Picker id="lt-assignee" label={t('Agent')} value={task.assignee || ''} searchable={agents.length > 6} items={[{ value: '', label: t('Nobody yet') }, ...agents.map(item => ({ value: item.id, label: item.name, hint: item.projectSlug }))]} onChange={setAssignee} /></Prop>
      <Prop label={t('Due')} tone={isLate(task) ? 'hot' : task.dueDate ? '' : 'none'}><DayField id="lt-due" label={t('Due')} empty={t('No day')} value={task.dueDate || ''} onChange={value => void save({ dueDate: value })} /></Prop>
      <Prop label={t('Project')}><Picker id="lt-project" label={t('Project')} value={task.projectSlug || ''} items={projectItems} onChange={value => void save({ project: value })} /></Prop>
      <Prop label={t('Source')}><b>Rex Desk</b></Prop>
      <Prop label={t('Tags')}><Words id="lt-tags" className="lt-tags" label={t('Tags')} oneLine placeholder={t('Add tags')} value={(task.tags || []).join(', ')} onSave={value => void save({ tags: value })} /></Prop>
    </div>
  );
  const box = <Composer embedded chatKey={`task:${task.id}`} commands={[]} placeholder={t('Comment on this task')} onSend={comment} />;
  return (
    <Frame id={task.id} menu={menu} details={details} box={box}>{inline => <>
      <p className="lt-id">{[task.projectSlug, task.taskNumber].filter(Boolean).join(' · ')}</p>
      <h2 className="lt-h"><Words id="lt-title" className="lt-title" label={t('Task title')} max={200} oneLine must value={task.title} onSave={value => void save({ title: value })} /></h2>
      {agent ? <Progress snap={snap} task={task} book={book} start={task.assignee ? () => startWith(task.assignee!) : undefined} /> : task.status === 'done' ? null : <FacePick snap={snap} onPick={picked => void give(picked)} />}
      <LineBox snap={snap} task={task} />
      {extra === 'room' ? <Assign snap={snap} task={task} done={() => setExtra('')} /> : null}
      {inline}
      <Words id="lt-desc" className="lt-text" label={t('Description')} placeholder={t('Say what needs doing, and how to tell it is done.')} value={task.description || ''} onSave={value => void save({ description: value })} />
      <section className="lt-sec">
        {list.length ? <h3>{t('Checklist')}<span>{t`${ticked} of ${list.length}`}</span><progress value={ticked} max={list.length} aria-label={t('Checklist')} /></h3> : null}
        <ul className="lt-check">{list.map((item, index) => (
          <li key={index}><label><input type="checkbox" checked={item.done} onChange={event => void save({ checklist: list.map((entry, at) => at === index ? { ...entry, done: event.target.checked } : entry) })} /><span>{item.text}</span></label>{x(t('Remove'), () => void save({ checklist: list.filter((_, at) => at !== index) }))}</li>
        ))}<li><form onSubmit={event => void addStep(event)}><label>{ICONS.plus}<input name="text" type="text" maxLength={300} placeholder={list.length ? t('Add a step') : t('Add a checklist')} autoComplete="off" aria-label={t('Add a checklist step')} value={step} onChange={event => setStep(event.target.value)} /></label></form></li></ul>
      </section>
      {pieces || extra === 'pieces' ? <Pieces snap={snap} task={task} local={tasks} /> : null}
      {parent || blockers.length || waiters.length || extra === 'waits' || extra === 'parent' ? <section className="lt-sec">
        <h3>{t('Linked tasks')}</h3>
        <ul className="lt-links">
          {parent ? linkRow(t('Part of'), parent, x(t('Unlink from this task'), () => void save({ parentTaskId: '' }))) : null}
          {blockers.map(item => linkRow(t('Waits for'), item, x(t('Stop waiting for this task'), () => void save({ blockedBy: (task.blockedBy || []).filter(id => id !== item.id) }))))}
          {waiters.map(item => linkRow(t('Starts after this:'), item))}
        </ul>
        {canBlock.length && (blockers.length || extra === 'waits') ? <Picker id="lt-block-add" label={t('Add a task it waits for')} value="" placeholder={t('Add a task it waits for…')} searchable={canBlock.length > 6} items={canBlock.map(item => ({ value: item.id, label: `#${item.taskNumber} ${item.title}`, hint: statusWord(item.status) }))} onChange={value => { if (value) void save({ blockedBy: [...(task.blockedBy || []), value] }); }} /> : null}
        {extra === 'parent' ? <Picker id="lt-parent-add" label={t('Make this a part of')} value="" placeholder={t('Make this a part of…')} searchable={parents.length > 6} items={parents.map(item => ({ value: item.id, label: `#${item.taskNumber} ${item.title}`, hint: statusWord(item.status) }))} onChange={value => { if (value) { setExtra(''); void save({ parentTaskId: value }); } }} /> : null}
      </section> : null}
      <Activity snap={snap} task={task} book={book} />
    </>}</Frame>
  );
}

function Blank({ children }: { children: ReactNode }) {
  const { open } = useDesk();
  return <Stage title={t('Tasks')} back={() => open('tasks')} top><div data-feature="task" className="page tk"><div className="tsk-in">{children}</div></div></Stage>;
}

export function TaskPage({ id }: { id: string }) {
  const { snap, open } = useDesk(), query = useSnapshot();
  const task = (snap?.tasks || []).find(item => item.id === id);
  const book = useQuery({ queryKey: ['playbook', task?.projectSlug || '', task?.playbook || 'task'], queryFn: () => api<Playbook>(`/playbook?project=${encodeURIComponent(task?.projectSlug || '')}&kind=${encodeURIComponent(task?.playbook || 'task')}`).catch(() => null), enabled: Boolean(task), staleTime: 30_000 }).data;
  if (!snap) return query.isError
    ? <Blank><div className="tsk-none"><h2>{t('This task did not load')}</h2><p>{t('Your computer did not answer. Nothing is lost.')}</p><button type="button" className="ctl main" disabled={query.isFetching} onClick={() => void query.refetch()}>{query.isFetching ? t('Trying…') : t('Try again')}</button></div></Blank>
    : <Blank><div className="lt-main tsk-wait" role="status" aria-label={t('Loading the task')}><i /><b /><i /><i /></div></Blank>;
  if (!task) return <Blank><div className="tsk-none"><h2>{t('That task is gone.')}</h2><button type="button" className="ctl" onClick={() => open('tasks')}>{t('See all tasks')}</button></div></Blank>;
  return task.local ? <LocalTask key={task.id} snap={snap} task={task} book={book} /> : <TrackerTask key={task.id} snap={snap} task={task} book={book} />;
}
