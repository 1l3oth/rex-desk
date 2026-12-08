import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { agentsById, doneCount, lanesView, linePlace, piecesOf, treeRows, walkRows, type TreeRow } from '../../lib/tasks';
import { laneChange, moveInLane, saveTask, useDeskAction } from '../../lib/task-actions';
import { useTaskUi, type TaskView } from '../../lib/task-store';
import type { Agent, Snapshot, Task } from '../../lib/task-types';
import { CloneTag, Face, StepDots, TvStat, STATUS_TONE, XIcon, shortDay, useDesk } from './bits';

type Move = { action: 'now' | 'next' | 'place' | 'move'; agent?: string; position?: number };
export function useLaneMove() {
  const act = useDeskAction();
  return (id: string, data: Move) => act({ change: laneChange(id, data), call: () => moveInLane(id, data) }).catch(() => null);
}

export function ViewSwitch() {
  const view = useTaskUi(state => state.view), setView = useTaskUi(state => state.setView);
  const labels: Record<TaskView, string> = { list: t('List'), lanes: t('Lanes'), tree: t('Tree') };
  return (
    <div className="tv-switch" role="tablist" aria-label={t('How to show tasks')}>
      {(['list', 'lanes', 'tree'] as TaskView[]).map(id => <button key={id} type="button" role="tab" aria-selected={view === id} className={view === id ? 'on' : ''} onClick={() => setView(id)}>{labels[id]}</button>)}
    </div>
  );
}

export function Chips({ local }: { local: Task[] }) {
  const { chip, showDone, showBacklog, set } = useTaskUi();
  const backlog = local.filter(task => task.status === 'backlog').length;
  const chips = [['', t('All')], ['in_progress', t('In progress')], ['todo', t('To do')], ['in_review', t('In review')], ['blocked', t('Blocked')]];
  return (
    <div className="tv-chips">
      {chips.map(([value, label]) => <button key={value} type="button" className={`tv-chip${chip === value ? ' on' : ''}`} aria-pressed={chip === value} onClick={() => set({ chip: value })}>{label}</button>)}
      <span className="tv-grow" />
      <button type="button" className={`tv-chip${showDone ? ' on' : ''}`} aria-pressed={showDone} onClick={() => set({ showDone: !showDone })}>{t('Show done')}</button>
      <button type="button" className={`tv-chip${showBacklog ? ' on' : ''}`} aria-pressed={showBacklog} onClick={() => set({ showBacklog: !showBacklog })}>{backlog ? t`Backlog (${backlog})` : t('Backlog')}</button>
    </div>
  );
}

function LaneButtons({ task, showNext }: { task: Task; showNext: boolean }) {
  const move = useLaneMove();
  return (
    <span className="tv-acts">
      {showNext ? <button type="button" className="btn small" onClick={() => void move(task.id, { action: 'next' })}>{t('Do next')}</button> : null}
      <button type="button" className="btn small" onClick={() => void move(task.id, { action: 'now' })}>{t('Do now')}</button>
    </span>
  );
}

let dragged = '';
function LaneCard({ snap, task, all, agent, index, lane, nextAt }: { snap: Snapshot; task: Task; all: Task[]; agent?: Agent; index: number; lane: string; nextAt: number }) {
  const { open, openAgent } = useDesk();
  const { chip, focus } = useTaskUi();
  const pieces = piecesOf(all, task), parent = task.parentTaskId ? all.find(item => item.id === task.parentTaskId) : null, running = task.status === 'in_progress';
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (focus !== task.id) return; box.current?.scrollIntoView({ block: 'center', inline: 'center' }); box.current?.querySelector<HTMLElement>('.tv-title')?.focus({ preventScroll: true }); }, [focus, task.id]);
  const clone = <CloneTag snap={snap} task={task} onOpen={openAgent} />;
  return (
    <article ref={box} className={`tv-card${running ? ' live' : ''}${!chip || task.status === chip ? '' : ' dim'}${focus === task.id ? ' focus' : ''}`} draggable data-lane-task={task.id} data-pos={index + 1}
      onDragStart={event => { dragged = task.id; event.currentTarget.classList.add('dragging'); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', task.id); }}
      onDragEnd={event => { event.currentTarget.classList.remove('dragging'); document.querySelectorAll('.tv-drop').forEach(item => item.classList.remove('tv-drop')); dragged = ''; }}>
      <div className="tv-card-top"><button type="button" className="tv-title" title={`#${task.taskNumber}`} onClick={() => open('task', task.id)}>{task.title}</button>{task.dueDate ? <span className="tv-due">{shortDay(task.dueDate)}</span> : null}</div>
      {parent ? <p className="tv-part">{t`part of ${parent.title}`}</p> : null}
      <div className="tv-card-mid">{(snap.specialists || []).some(item => item.shadowOf && item.shadowTask === task.id) ? clone : <Face agent={agent} snap={snap} />}<StepDots snap={snap} task={task} />{pieces.length ? <span className="tv-count">{t`${doneCount(pieces)} of ${pieces.length}`}</span> : null}</div>
      <TvStat task={task} />
      {pieces.length ? <button type="button" className="tv-link" onClick={() => open('task', task.id)}>{pieces.length === 1 ? t('See the 1 piece') : t`See the ${pieces.length} pieces`}</button> : null}
      {lane && index > 0 && !running ? <LaneButtons task={task} showNext={index !== nextAt} /> : null}
    </article>
  );
}

export function Lanes({ snap, local }: { snap: Snapshot; local: Task[] }) {
  const showBacklog = useTaskUi(state => state.showBacklog);
  const move = useLaneMove();
  const agents = agentsById(snap), { rows, loose } = lanesView(snap, local, { backlog: showBacklog });
  const over = (event: React.DragEvent) => {
    if (!dragged) return; const lane = (event.target as Element).closest('[data-lane-drop]'); if (!lane) return;
    event.preventDefault(); document.querySelectorAll('.tv-drop').forEach(item => item.classList.remove('tv-drop'));
    ((event.target as Element).closest('[data-lane-task]') || lane).classList.add('tv-drop');
  };
  const drop = (event: React.DragEvent) => {
    if (!dragged) return; const lane = (event.target as Element).closest<HTMLElement>('[data-lane-drop]'); if (!lane) return;
    event.preventDefault(); const id = dragged, onto = (event.target as Element).closest<HTMLElement>('[data-lane-task]'), to = lane.dataset.laneDrop || '';
    const task = local.find(item => item.id === id); dragged = '';
    document.querySelectorAll('.tv-drop').forEach(item => item.classList.remove('tv-drop'));
    const position = onto && onto.dataset.laneTask !== id ? Number(onto.dataset.pos) : null;
    if (!to) return;
    if (task && task.assignee === to && task.status !== 'backlog') { if (position) void move(id, { action: 'place', position }); }
    else void move(id, { action: 'move', agent: to, ...(position ? { position } : {}) });
  };
  if (!rows.length && !loose.length) return <div className="empty tv-empty"><h2>{t('No agent has work in its line')}</h2><p>{t('Give a task an agent (on the task, or in List) and it shows here as that agent\'s line: what it does now, next and later.')}</p></div>;
  return (
    <div className="tv-lanes" onDragOver={over} onDrop={drop}>
      <div className="tv-lhead" aria-hidden="true"><span>{t('Agent')}</span><span>{t('Now')}</span><span>{t('Next')}</span><span>{t('Later')}</span></div>
      {rows.map(row => (
        <section key={row.id} className="tv-lane" data-lane-drop={row.id}>
          <div className="tv-who"><Face agent={row.agent} snap={snap} /><span><b>{row.agent?.name || t('Unknown agent')}</b><small>{row.line}</small></span></div>
          <div className="tv-strip">{row.tasks.map((task, index) => <LaneCard key={task.id} snap={snap} task={task} all={local} agent={row.agent} index={index} lane={row.id} nextAt={row.nextAt} />)}</div>
        </section>
      ))}
      {loose.length ? (
        <section className="tv-lane tv-loose">
          <div className="tv-who"><span className="tv-face none" /><span><b>{t('Not in a line')}</b><small>{t('Drag one onto an agent\'s line')}</small></span></div>
          <div className="tv-strip">{loose.map((task, index) => <LaneCard key={task.id} snap={snap} task={task} all={local} agent={agents.get(task.assignee || '')} index={index} lane="" nextAt={0} />)}</div>
        </section>
      ) : null}
    </div>
  );
}

const FOLD_OPEN = 'M4 6l4 4 4-4', FOLD_SHUT = 'M6 4l4 4-4 4';
function TreeLine({ snap, row, unlink = false }: { snap: Snapshot; row: TreeRow; unlink?: boolean }) {
  const { open, refresh, say } = useDesk();
  const { fold, set, setView } = useTaskUi();
  const { task, depth, number, pieces, done } = row, agents = agentsById(snap);
  const inLine = (snap.lanes?.[task.assignee || ''] || []).includes(task.id);
  const jump = () => {
    if (!inLine) return open('task', task.id);
    setView('lanes'); set({ focus: task.id, chip: '' });
    setTimeout(() => { if (useTaskUi.getState().focus === task.id) set({ focus: '' }); }, 2400);
  };
  const unlinkPiece = async () => { try { await saveTask(task.id, { parentTaskId: '' }); await refresh(); } catch (error) { say((error as Error).message, true); } };
  return (
    <div className={`tv-row d${Math.min(depth, 3)}${task.status === 'in_progress' ? ' live' : ''}${task.status === 'done' ? ' done' : ''}`} role="treeitem" aria-level={depth + 1} aria-expanded={pieces ? row.open : undefined}>
      {pieces ? <button type="button" className="tv-fold" aria-expanded={row.open} aria-label={row.open ? t('Fold') : t('Unfold')} onClick={() => fold(task.id)}><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d={row.open ? FOLD_OPEN : FOLD_SHUT} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></button> : <span className="tv-fold" />}
      <span className="tv-num">{number}</span>
      <span className={`tv-dot ${STATUS_TONE[task.status || ''] || ''}`}>{task.status === 'done' ? <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M4 8.5l2.5 2.5L12 5.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}</span>
      <button type="button" className="tv-name" title={`#${task.taskNumber}`} onClick={jump}>{task.title}</button>
      <Face agent={agents.get(task.assignee || '')} snap={snap} />
      <StepDots snap={snap} task={task} />
      <span className="tv-count">{pieces ? t`${done} of ${pieces}` : ''}</span>
      <TvStat task={task} />
      {unlink ? <button type="button" className="ag-x tv-x" aria-label={t('Unlink this piece')} title={t('Unlink this piece')} onClick={() => void unlinkPiece()}><XIcon /></button> : null}
    </div>
  );
}

export function Tree({ snap, local }: { snap: Snapshot; local: Task[] }) {
  const { chip, showDone, showBacklog, folded } = useTaskUi();
  const rows = treeRows(snap, local, { status: chip, done: showDone, backlog: showBacklog, folded: new Set(folded) });
  if (!rows.length) return <div className="empty tv-empty"><h2>{chip ? t('Nothing matches') : t('No tasks yet')}</h2><p>{chip ? t('Try another status above.') : t('Add a task in List. Pieces of a task (its subtasks) grow under it here.')}</p></div>;
  return <><p className="tv-hint">{t('Fold a branch with the arrow. Click any task to jump to it in Lanes.')}</p><div className="tv-tree" role="tree">{rows.map(row => <TreeLine key={row.task.id} snap={snap} row={row} />)}</div></>;
}

export function Pieces({ snap, task, local }: { snap: Snapshot; task: Task; local: Task[] }) {
  const { refresh, say } = useDesk();
  const folded = useTaskUi(state => state.folded);
  const [title, setTitle] = useState('');
  const pieces = piecesOf(local, task), rows = walkRows(local, pieces, new Set(folded));
  const add = async (event: React.FormEvent) => {
    event.preventDefault(); const text = title.trim(); if (!text) return;
    try { await api('/local-tasks', { method: 'POST', data: { title: text, parentTaskId: task.id, project: task.projectSlug || '' } }); setTitle(''); await refresh(); } catch (error) { say((error as Error).message, true); }
  };
  return (
    <section className="lt-sec tv-pieces">
      <h3>{pieces.length ? t`Pieces of this task (${doneCount(pieces)} of ${pieces.length} done)` : t('Pieces of this task')}</h3>
      {pieces.length ? <div className="tv-tree tv-unlink" role="tree">{rows.map(row => <TreeLine key={row.task.id} snap={snap} row={row} unlink={row.depth === 0} />)}</div> : <p className="muted small">{t('No pieces yet. Split this task into smaller ones below; each gets its own agent and line.')}</p>}
      <form className="lt-inline" onSubmit={event => void add(event)}><input name="title" type="text" maxLength={200} placeholder={t('Add a piece…')} autoComplete="off" aria-label={t('Add a piece')} value={title} onChange={event => setTitle(event.target.value)} /></form>
    </section>
  );
}

export function LineBox({ snap, task }: { snap: Snapshot; task: Task }) {
  const place = linePlace(snap, task);
  if (!place) return null;
  return (
    <div className="lt-line">
      <span>{t`In ${place.agent?.name || ''}'s line`}: <b>{place.where}</b></span>
      {place.index > 0 && task.status !== 'in_progress' ? <LaneButtons task={task} showNext /> : null}
    </div>
  );
}
