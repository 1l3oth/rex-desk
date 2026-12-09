import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { t, locale } from '../../lib/i18n';
import { markdown } from '../../lib/rich';
import { centerTrack } from '../../lib/playbook';
import { TaskTrack } from '../playbook';
import { agentOnTask, canWaitFor, PRIORITIES, priorityWord, STATUSES, statusWord, taskName, taskNumber } from '../../lib/tasks';
import { patchTask, saveTask, useDeskAction } from '../../lib/task-actions';
import type { Playbook, Snapshot, Task } from '../../lib/task-types';
import { Picker } from '../picker';
import { askConfirm } from '../files/confirm';
import { openPage } from '../chat/viewer';
import { Stage } from '../../classic/stage';
import { STATUS_TONE, XIcon, dayTime, useDesk, useProjects } from './bits';
import { LineBox, Pieces, useLaneMove } from './lanes';
import { useNames } from './list';

const Md = ({ text, className = 'md' }: { text: string; className?: string }) => <div className={className} dangerouslySetInnerHTML={{ __html: markdown(text) }} />;

// The playbook track, the same row the project page shows; the current step is centered in its row.
function Track({ snap, task, book, part = 'all' }: { snap: Snapshot; task: Task; book: Playbook | null | undefined; part?: 'all' | 'steps' | 'events' }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (box.current) centerTrack(box.current); });
  return <div ref={box} style={{ display: 'contents' }}><TaskTrack task={task as Parameters<typeof TaskTrack>[0]['task']} book={book as Parameters<typeof TaskTrack>[0]['book']} teamTasks={(snap as { teamTasks?: Parameters<typeof TaskTrack>[0]['teamTasks'] }).teamTasks} part={part} /></div>;
}

const criterionWord = (status: string) => ({ PASS: t('PASS'), FAIL: t('FAIL'), BLOCKED: t('BLOCKED') } as Record<string, string>)[status] || t('NOT TESTED');

function Evidence({ snap, task }: { snap: Snapshot; task: Task }) {
  const runs = new Set((snap.runs || []).filter(run => run.taskId === task.id).map(run => run.id));
  const items = (snap.artifacts || []).filter(item => item.taskId === task.id || runs.has(item.runId)).sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
  return (
    <section className="tp-sec lt-sec">
      <h3>{t('Test evidence')}{items.length ? <> <span>{items.length}</span></> : null}</h3>
      {items.length ? <ul className="tp-ev">{items.slice(0, 60).map(item => {
        const url = `/artifacts/${item.runId}/${encodeURIComponent(item.file)}`, type = item.type || '', result = item.result || (/^Passing/.test(item.title || '') ? 'passed' : /^Failing/.test(item.title || '') ? 'failed' : '');
        const look = /^image\//.test(type) ? <img src={url} alt={item.title} loading="lazy" /> : /^video\//.test(type) ? <video src={url} preload="metadata" muted /> : null;
        return (
          <li key={`${item.runId}/${item.file}`}>
            <a className={look ? 'ev-thumb' : 'ev-file'} href={url} target="_blank" rel="noopener noreferrer" onClick={event => { if (item.page) { event.preventDefault(); openPage(url, item.title || undefined); } }}>{look || (item.file.split('.').pop() || 'file').toUpperCase()}</a>
            {result === 'passed' || result === 'failed' ? <span className={`ev-res ${result}`}>{result === 'passed' ? t('Passed') : t('Failed')}</span> : null}
            <b>{item.title || item.file}</b>{item.note ? <small>{item.note}</small> : null}<small>{[item.from, dayTime(item.createdAt)].filter(Boolean).join(' · ')}</small>
          </li>
        );
      })}</ul> : <p className="muted small">{t('Nothing yet. When an agent tests this task, its screenshots, recordings and test results show here.')}</p>}
    </section>
  );
}

function Working({ snap, task }: { snap: Snapshot; task: Task }) {
  const { open } = useDesk();
  const on = agentOnTask(snap, task);
  if (!on?.agent) return null;
  return <p className="assigned"><span className="dot working" /><strong>{on.agent.name}</strong> {t('is working on this.')} <button className="btn small" onClick={() => open('run', on.run.id)}>{t('Open the work')}</button></p>;
}

const assignPicks: Record<string, { agent?: string; room?: string }> = {};
function Assign({ snap, task }: { snap: Snapshot; task: Task }) {
  const { refresh, say } = useDesk();
  const agents = snap.specialists || [], rooms = snap.rooms || [], kept = assignPicks[task.id] || {};
  const [agent, setAgent] = useState((kept.agent && agents.some(item => item.id === kept.agent) ? kept.agent : '') || agents.find(item => item.status?.state !== 'busy')?.id || '');
  const [room, setRoom] = useState(kept.room && rooms.some(item => item.id === kept.room) ? kept.room : '');
  if (agentOnTask(snap, task)?.agent) return <Working snap={snap} task={task} />;
  if (!agents.length) return <p className="muted">{t('Create an agent first (the + next to Agents), then assign this task to it.')}</p>;
  const keep = (change: { agent?: string; room?: string }) => { assignPicks[task.id] = { ...assignPicks[task.id], ...change }; };
  const assign = async () => {
    if (!agent) return say(t('Pick an agent first.'), true);
    try { const given = await api<{ queued?: boolean; message?: string }>(`/specialists/${agent}/assign`, { method: 'POST', data: { taskId: task.id, roomId: room } }); if (given?.queued && given.message) say(given.message); say(t('Assigned. The agent starts on it now.')); await refresh(); } catch (error) { say((error as Error).message, true); }
  };
  return (
    <div className="assign">
      <label>{t('Assign to')}<Picker id="assign-agent" label={t('Assign to')} searchable={agents.length > 6} value={agent} onChange={value => { setAgent(value); keep({ agent: value }); }}
        items={agents.map(item => ({ value: item.id, label: item.name, hint: item.projectSlug, meta: item.status?.state === 'busy' ? 'busy' : '', disabled: item.status?.state === 'busy' }))} /></label>
      <label>{t('Tell this room')}<Picker id="assign-room" label={t('Tell this room')} value={room} onChange={value => { setRoom(value); keep({ room: value }); }}
        items={[{ value: '', label: t('No room') }, ...rooms.map(item => ({ value: item.id, label: item.name, hint: t`${(item.members || []).length} agents` }))]} /></label>
      <button className="btn primary" onClick={() => void assign()}>{t('Assign')}</button>
    </div>
  );
}

function TrackerTask({ snap, task, book }: { snap: Snapshot; task: Task; book?: Playbook | null }) {
  useNames([task]);
  const source = (snap.config?.sources || []).find(item => item.id === task.sourceId) || { type: task.source || '', name: task.sourceName || '' };
  const when = (value?: string) => value ? new Date(value).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const fact = (label: string, value: React.ReactNode) => value ? <div className="tp-fact"><span>{label}</span><b>{value}</b></div> : null;
  const comments = (task.comments || []).filter(item => item && (item.text || item.content || item.body));
  return (
    <Stage title={`#${taskNumber(task)} ${taskName(task)}`} meta={task.statusName || task.status || ''} top>
      <div className="page tp">
        <div className="tp-main">
          <div className="tp-head"><span className="tnum">#{taskNumber(task)}</span><h1>{taskName(task)}</h1>{task.titleEn && task.titleEn !== task.title ? <p className="orig">{task.title}</p> : null}</div>
          <Track snap={snap} task={task} book={book} />
          <section className="tp-sec"><h3>{t('Description')}</h3><Md className="md tp-desc" text={String(task.description || t('No description.')).slice(0, 12000)} /></section>
          <Evidence snap={snap} task={task} />
          {comments.length ? <section className="tp-sec"><h3>{t('Comments')} <span>{comments.length}</span></h3><ol className="lt-comments">{comments.slice(-30).map((item, index) => <li key={index}><div><strong>{item.author || item.by || item.name || t('Someone')}</strong> <time>{when(item.createdAt || item.at || item.date)}</time></div><Md text={String(item.text || item.content || item.body).slice(0, 3000)} /></li>)}</ol></section> : null}
        </div>
        <aside className="tp-side">
          <section className="tp-box"><h3>{t('Work on it')}</h3><Assign snap={snap} task={task} /></section>
          <section className="tp-box">
            {fact(t('Status'), task.statusName || task.status || '')}
            {fact(t('Source'), <><span className={`src-mark mini ${source.type}`} aria-hidden="true">{(source.name || '?')[0]}</span> {source.name}</>)}
            {fact(t('Project'), task.projectName || '')}
            {fact(t('Reporter'), task.reporter || '')}
            {fact(t('Assignees'), (task.assignees || []).join(', '))}
            {fact(t('Due'), when(task.dueDate))}
            {fact(t('Created'), when(task.createdAt))}
            {task.url ? <a className="btn small tp-open" href={task.url} target="_blank" rel="noopener noreferrer">{t`Open in ${source.name || 'the task app'}`}</a> : null}
          </section>
        </aside>
      </div>
    </Stage>
  );
}

// A text box that saves when it loses focus; the person's typing is never replaced by a refresh while it has focus.
function useDraft(value: string) {
  const [draft, setDraft] = useState(value), [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setDraft(value); }, [value, editing]);
  return { draft, setDraft, editing, setEditing };
}

const historyOpen: Record<string, boolean> = {};
function LocalTask({ snap, task, book }: { snap: Snapshot; task: Task; book?: Playbook | null }) {
  const { open, refresh, say } = useDesk();
  const move = useLaneMove();
  const projects = useProjects();
  const agents = snap.specialists || [], tasks = (snap.tasks || []).filter(item => item.local);
  const parent = task.parentTaskId ? tasks.find(item => item.id === task.parentTaskId) : null;
  const blockers = (task.blockedBy || []).map(id => tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item));
  const title = useDraft(task.title), desc = useDraft(task.description || ''), tags = useDraft((task.tags || []).join(', '));
  const act = useDeskAction();
  const [step, setStep] = useState(''), [comment, setComment] = useState(''), [criterion, setCriterion] = useState('');
  const stillOpen = (data: Record<string, unknown>, error: Error) => data.status === 'done' && /^Still open:/.test(error.message);
  const save = async (data: Record<string, unknown>): Promise<void> => {
    const shown = Object.fromEntries(Object.entries(data).filter(([key]) => ['title', 'description', 'status', 'priority', 'dueDate', 'checklist', 'blockedBy', 'parentTaskId'].includes(key)));
    try { await act({ change: patchTask(task.id, shown), call: () => saveTask(task.id, data), quiet: error => stillOpen(data, error) }); }
    catch (error) {
      if (stillOpen(data, error as Error) && await askConfirm(t`${(error as Error).message.replace(/ Finish those first, or pass force\.$/, '')} Mark it done anyway?`)) return save({ ...data, force: true });
    }
  };
  const field = (label: string, control: React.ReactNode) => <label className="lt-field"><span>{label}</span>{control}</label>;
  const enterBlurs = (event: React.KeyboardEvent<HTMLElement>) => { if (event.key === 'Enter') { event.preventDefault(); (event.target as HTMLElement).blur(); } };
  const setAssignee = (value: string) => { if (value && !['done', 'backlog'].includes(task.status || '') && value !== task.assignee) void move(task.id, { action: 'move', agent: value }); else void save({ assignee: value }); };
  const addStep = async (event: React.FormEvent) => {
    event.preventDefault(); const text = step.trim(); if (!text) return;
    setStep(''); await saveTask(task.id, { checklist: [...(task.checklist || []), { text, done: false }] }).catch(error => say((error as Error).message, true)); await refresh();
  };
  const addComment = async (event?: React.FormEvent) => {
    event?.preventDefault(); const text = comment.trim(); if (!text) return;
    try { await api(`/local-tasks/${encodeURIComponent(task.id)}/comments`, { method: 'POST', data: { text } }); setComment(''); (document.activeElement as HTMLElement | null)?.blur(); await refresh(); } catch (error) { say((error as Error).message, true); }
  };
  const remove = async () => {
    if (!await askConfirm(t`Delete #${task.taskNumber}?\n\nIts comments go with it.`, { ok: t('Delete') })) return;
    try { await api(`/local-tasks/${encodeURIComponent(task.id)}`, { method: 'DELETE' }); open('tasks'); } catch (error) { say((error as Error).message, true); }
  };
  const start = async () => { try { await api(`/specialists/${task.assignee}/assign`, { method: 'POST', data: { taskId: task.id, roomId: '' } }); say(t('Started.')); await refresh(); } catch (error) { say((error as Error).message, true); } };
  const criteria = task.criteria || [];
  const addCriterion = async (event: React.FormEvent) => { event.preventDefault(); const text = criterion.trim(); if (!text) return; setCriterion(''); await save({ criteria: [...criteria.map(item => item.text), text] }); };
  const x = (label: string, run: () => void) => <button type="button" className="ag-x" aria-label={label} title={label} onClick={run}><XIcon /></button>;
  const linkRow = (item: Task, extra: React.ReactNode) => (
    <li key={item.id}><span className={`tstat ${STATUS_TONE[item.status || ''] || ''}`} title={item.statusName || ''} /><a href="#" onClick={event => { event.preventDefault(); open('task', item.id); }}><span className="tnum">#{item.taskNumber}</span> {item.title}</a><span className="lt-lstat">{item.statusName || ''}</span>{extra}</li>
  );
  const canBlock = canWaitFor(tasks, task), assignee = task.assignee ? agents.find(agent => agent.id === task.assignee) : null;
  const projectItems = [{ value: '', label: t('No project') }, ...projects.map(project => ({ value: project.slug, label: project.slug })), ...(task.projectSlug && !projects.some(project => project.slug === task.projectSlug) ? [{ value: task.projectSlug, label: task.projectSlug }] : [])];
  return (
    <Stage title={task.title} meta={task.projectSlug || t('Rex Desk task')} back={() => open('tasks')} top>
      <div className="page lt" data-lt={task.id}>
        <div className="lt-main">
          <Track snap={snap} task={task} book={book} part="steps" />
          {agentOnTask(snap, task)?.agent ? <Working snap={snap} task={task} /> : assignee ? <p className="lt-start"><button className="btn primary small" onClick={() => void start()}>{t`Start ${assignee.name} on this`}</button></p> : null}
          <LineBox snap={snap} task={task} />
          <Pieces snap={snap} task={task} local={tasks} />
          <section className="lt-sec"><h3>{t('Description')}</h3><textarea id="lt-desc" className="lt-desc" placeholder={t('What needs doing, and how to tell it is done.')} value={desc.draft} onFocus={() => desc.setEditing(true)} onChange={event => desc.setDraft(event.target.value)} onBlur={() => { desc.setEditing(false); if (desc.draft !== (task.description || '')) void save({ description: desc.draft }); }} /></section>
          <section className="lt-sec">
            <h3>{t('Acceptance criteria')}{criteria.length ? <> <span>{t`${criteria.filter(item => item.status === 'PASS').length} of ${criteria.length} PASS`}</span></> : null}</h3>
            <ul className="lt-crit">{criteria.map(item => (
              <li key={item.id}>
                <span className={`crit-st ${item.status.replace(' ', '-').toLowerCase()}`}>{criterionWord(item.status)}</span>
                <div><span>{item.text}</span>{item.note ? <small>{item.note}</small> : null}
                  {(item.evidence || []).length ? <small>{(item.evidence || []).map(id => (snap.artifacts || []).find(artifact => artifact.id === id)).filter(Boolean).map(artifact => <a key={artifact!.id} href={`/artifacts/${artifact!.runId}/${encodeURIComponent(artifact!.file)}`} target="_blank" rel="noopener noreferrer">{artifact!.title || artifact!.file}</a>)}</small> : null}
                </div>
                {x(t('Remove'), () => void save({ criteria: criteria.filter(entry => entry.id !== item.id).map(entry => entry.text) }))}
              </li>
            ))}</ul>
            <form className="lt-inline" onSubmit={event => void addCriterion(event)}><input name="text" type="text" maxLength={300} placeholder={t('Add a criterion: how to tell it works…')} autoComplete="off" aria-label={t('Add an acceptance criterion')} value={criterion} onChange={event => setCriterion(event.target.value)} /></form>
          </section>
          <section className="lt-sec">
            <h3>{t('Checklist')}{task.checklist?.length ? <> <span>{t`${task.checklist.filter(item => item.done).length} of ${task.checklist.length}`}</span></> : null}</h3>
            <ul className="lt-check">{(task.checklist || []).map((item, index) => (
              <li key={index}><label><input type="checkbox" checked={item.done} onChange={event => void save({ checklist: (task.checklist || []).map((entry, at) => at === index ? { ...entry, done: event.target.checked } : entry) })} /><span>{item.text}</span></label>{x(t('Remove'), () => void save({ checklist: (task.checklist || []).filter((_, at) => at !== index) }))}</li>
            ))}</ul>
            <form className="lt-inline" onSubmit={event => void addStep(event)}><input name="text" type="text" maxLength={300} placeholder={t('Add a step…')} autoComplete="off" aria-label={t('Add a checklist step')} value={step} onChange={event => setStep(event.target.value)} /></form>
          </section>
          <Evidence snap={snap} task={task} />
          <section className="lt-sec">
            <h3>{t('Linked tasks')}</h3>
            {parent ? <div className="lt-lgroup"><h4>{t('Part of')}</h4><ul className="lt-links">{linkRow(parent, x(t('Unlink from this task'), () => void save({ parentTaskId: '' })))}</ul></div> : null}
            <div className="lt-lgroup">
              <h4>{t('Waits for')}</h4>
              {blockers.length ? <ul className="lt-links">{blockers.map(blocker => linkRow(blocker, x(t('Stop waiting for this task'), () => void save({ blockedBy: (task.blockedBy || []).filter(id => id !== blocker.id) }))))}</ul> : null}
              {canBlock.length ? <Picker id="lt-block-add" label={t('Add a task it waits for')} value="" placeholder={t('Add a task it waits for…')} searchable={canBlock.length > 6} items={canBlock.map(item => ({ value: item.id, label: `#${item.taskNumber} ${item.title}`, hint: item.statusName }))} onChange={value => { if (value) void save({ blockedBy: [...(task.blockedBy || []), value] }); }} /> : null}
            </div>
          </section>
          <section className="lt-sec">
            <h3>{t('Comments')}</h3>
            {(task.comments || []).length ? <ol className="lt-comments">{(task.comments || []).map((item, index) => <li key={index}><div><strong>{item.by}</strong> <time>{dayTime(item.at)}</time></div><Md text={String(item.text || '')} /></li>)}</ol> : <p className="muted small">{t('No comments yet. Agents write here what they did and found.')}</p>}
            <form className="lt-inline" onSubmit={event => void addComment(event)}><textarea name="text" rows={2} placeholder={t('Write a comment…')} aria-label={t('Write a comment')} value={comment} onChange={event => setComment(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void addComment(); } }} /><button className="btn small">{t('Comment')}</button></form>
          </section>
          <details className="lt-sec tv-history" open={historyOpen[task.id] || undefined} onToggle={event => { historyOpen[task.id] = (event.target as HTMLDetailsElement).open; }}><summary>{t('History')}</summary><Track snap={snap} task={task} book={book} part="events" /></details>
        </div>
        <aside className="lt-side">
          {field(t('Task title'), <textarea id="lt-title" className="lt-title-field" rows={2} maxLength={200} aria-label={t('Task title')} value={title.draft} onFocus={() => title.setEditing(true)} onChange={event => title.setDraft(event.target.value)} onKeyDown={enterBlurs} onBlur={() => { title.setEditing(false); if (title.draft.trim() && title.draft.trim() !== task.title) void save({ title: title.draft }); }} />)}
          {field(t('Status'), <Picker id="lt-status" label={t('Status')} value={task.status || ''} items={STATUSES.map(value => ({ value, label: statusWord(value) }))} onChange={value => void save({ status: value })} />)}
          {field(t('Priority'), <Picker id="lt-priority" label={t('Priority')} value={task.priority || 'normal'} items={PRIORITIES.map(value => ({ value, label: priorityWord(value) }))} onChange={value => void save({ priority: value })} />)}
          {field(t('Agent'), <Picker id="lt-assignee" label={t('Agent')} value={task.assignee || ''} items={[{ value: '', label: t('Nobody yet') }, ...agents.map(agent => ({ value: agent.id, label: agent.name, hint: agent.projectSlug }))]} onChange={setAssignee} />)}
          {field(t('Project'), <Picker id="lt-project" label={t('Project')} value={task.projectSlug || ''} items={projectItems} onChange={value => void save({ project: value })} />)}
          {field(t('Due'), <input id="lt-due" type="date" value={task.dueDate || ''} onChange={event => void save({ dueDate: event.target.value })} />)}
          {field(t('Tags'), <input id="lt-tags" type="text" value={tags.draft} placeholder={t('ui, bug')} autoComplete="off" title={t('Separate tags with commas')} onFocus={() => tags.setEditing(true)} onChange={event => tags.setDraft(event.target.value)} onKeyDown={enterBlurs} onBlur={() => { tags.setEditing(false); if (tags.draft !== (task.tags || []).join(', ')) void save({ tags: tags.draft }); }} />)}
          <p className="lt-made">{t`Made by ${task.createdBy || 'you'} · ${dayTime(task.createdAt)}`}</p>
        </aside>
        <div className="lt-del"><button className="btn small danger" onClick={() => void remove()}>{t('Delete task')}</button></div>
      </div>
    </Stage>
  );
}

export function TaskPage({ id }: { id: string }) {
  const { snap } = useDesk();
  const task = (snap?.tasks || []).find(item => item.id === id);
  const book = useQuery({ queryKey: ['playbook', task?.projectSlug || '', task?.playbook || 'task'], queryFn: () => api<Playbook>(`/playbook?project=${encodeURIComponent(task?.projectSlug || '')}&kind=${encodeURIComponent(task?.playbook || 'task')}`).catch(() => null), enabled: Boolean(task), staleTime: 30_000 }).data;
  if (!snap) return null;
  if (!task) return <Stage title={t('Task')} meta=""><div className="empty"><h2>{t('That task is gone.')}</h2></div></Stage>;
  return task.local ? <LocalTask key={task.id} snap={snap} task={task} book={book} /> : <TrackerTask snap={snap} task={task} book={book} />;
}
