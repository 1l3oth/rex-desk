import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { agentsById, doneCount, isLate, lanesView, linePlace, piecesOf, treeRows, waitNote, walkRows, type TreeRow } from '../../lib/tasks';
import { laneChange, moveInLane, saveTask, useDeskAction } from '../../lib/task-actions';
import { useTaskUi } from '../../lib/task-store';
import type { Agent, Snapshot, Task } from '../../lib/task-types';
import { ICONS, Segments } from '../controls';
import { BigFace, CloneTag, Face, StepBar, StepDots, TvStat, STATUS_TONE, XIcon, shortDay, useDesk } from './bits';

type Move = { action: 'now' | 'next' | 'place' | 'move'; agent?: string; position?: number };
export function useLaneMove() {
  const act = useDeskAction();
  return (id: string, data: Move) => act({ change: laneChange(id, data), call: () => moveInLane(id, data) }).catch(() => null);
}

export function ViewSwitch() {
  const view = useTaskUi(state => state.view), setView = useTaskUi(state => state.setView);
  return <Segments label={t('How to show tasks')} value={view} items={[['list', t('List')], ['lanes', t('Lanes')], ['tree', t('Tree')]]} onChange={setView} />;
}

function LaneButtons({ task, showNext }: { task: Task; showNext: boolean }) {
  const move = useLaneMove();
  return (
    <span className="tv-acts">
      {showNext ? <button type="button" className="ctl" onClick={() => void move(task.id, { action: 'next' })}>{t('Do next')}</button> : null}
      <button type="button" className="ctl" onClick={() => void move(task.id, { action: 'now' })}>{t('Do now')}</button>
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
      <div className="tv-card-top"><button type="button" className="tv-title" title={`#${task.taskNumber}`} onClick={() => open('task', task.id)}>{task.title}</button>{task.dueDate ? isLate(task) ? <span className="tv-due tsk-urgent">{t`late, ${shortDay(task.dueDate)}`}</span> : <span className="tv-due">{shortDay(task.dueDate)}</span> : null}</div>
      {parent ? <p className="tv-part">{t`part of ${parent.title}`}</p> : null}
      <div className="tv-card-mid">{(snap.specialists || []).some(item => item.shadowOf && item.shadowTask === task.id) ? clone : <Face agent={agent} snap={snap} />}<TvStat task={task} />{pieces.length ? <span className="tv-count">{t`${doneCount(pieces)} of ${pieces.length}`}</span> : null}</div>
      <StepBar snap={snap} task={task} />
      {pieces.length ? <button type="button" className="tv-link" onClick={() => open('task', task.id)}>{pieces.length === 1 ? t('See the 1 piece') : t`See the ${pieces.length} pieces`}</button> : null}
      {lane && index > 0 && !running ? <LaneButtons task={task} showNext={index !== nextAt} /> : null}
    </article>
  );
}

function Hidden({ count }: { count: number }) {
  const set = useTaskUi(state => state.set);
  return count ? <p className="tv-hidden">{t`${count} not planned yet`}<button type="button" className="ctl" onClick={() => set({ showBacklog: true })}>{t('Show')}</button></p> : null;
}

export function Lanes({ snap, local }: { snap: Snapshot; local: Task[] }) {
  const showBacklog = useTaskUi(state => state.showBacklog);
  const move = useLaneMove();
  const agents = agentsById(snap), { rows, loose, hidden } = lanesView(snap, local, { backlog: showBacklog });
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
  if (!rows.length && !loose.length) return <><div className="tsk-none"><h2>{t('No agent has work in its line')}</h2><p>{t('Give a task an agent (on the task, or in List) and it shows here as that agent\'s line: what it does now, next and later.')}</p></div><Hidden count={hidden} /></>;
  return (
    <div className="tv-lanes" onDragOver={over} onDrop={drop}>
      <div className="tv-lhead" aria-hidden="true"><span>{t('Agent')}</span><span>{t('Now')}</span><span>{t('Next')}</span><span>{t('Later')}</span></div>
      {rows.map(row => (
        <section key={row.id} className="tv-lane" data-lane-drop={row.id}>
          <div className="tv-who">{row.agent ? <BigFace agent={row.agent} snap={snap} /> : <span className="tsk-face" />}<span><b>{row.agent?.name || t('Unknown agent')}</b><small>{row.line}</small></span></div>
          <div className="tv-strip">{row.tasks.map((task, index) => <LaneCard key={task.id} snap={snap} task={task} all={local} agent={row.agent} index={index} lane={row.id} nextAt={row.nextAt} />)}</div>
        </section>
      ))}
      {loose.length ? (
        <section className="tv-lane tv-loose">
          <div className="tv-who"><span className="tsk-face" /><span><b>{t('Not in a line')}</b><small>{t('Drag one onto an agent\'s line')}</small></span></div>
          <div className="tv-strip">{loose.map((task, index) => <LaneCard key={task.id} snap={snap} task={task} all={local} agent={agents.get(task.assignee || '')} index={index} lane="" nextAt={0} />)}</div>
        </section>
      ) : null}
      <Hidden count={hidden} />
    </div>
  );
}

const FOLD_OPEN = 'M4 6l4 4 4-4', FOLD_SHUT = 'M6 4l4 4-4 4';
function TreeLine({ snap, row, unlink = false }: { snap: Snapshot; row: TreeRow; unlink?: boolean }) {
  const { open, refresh, say } = useDesk();
  const { fold, set, setView } = useTaskUi();
  const { task, depth, number, pieces, done } = row, agents = agentsById(snap);
  const note = waitNote(snap, task), inLine = (snap.lanes?.[task.assignee || ''] || []).includes(task.id);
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
      <button type="button" className="tv-name" title={`#${task.taskNumber}`} onClick={jump}>{task.title}{note ? <small title={note}>{note}</small> : null}</button>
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
  const hidden = showBacklog || chip ? 0 : local.filter(task => task.status === 'backlog' && !local.some(item => item.id === task.parentTaskId)).length, folds = rows.some(row => row.pieces);
  if (!rows.length) return <><div className="tsk-none"><h2>{chip ? t('Nothing matches') : t('No tasks yet')}</h2><p>{chip ? t('Try other words or filters.') : t('Add a task in List. Pieces of a task (its subtasks) grow under it here.')}</p></div><Hidden count={hidden} /></>;
  return <>{folds ? <p className="tv-hint">{t('Fold a branch with the arrow. Choose any task to jump to it in Lanes.')}</p> : null}<div className={`tv-tree${folds ? '' : ' flat'}`} role="tree">{rows.map(row => <TreeLine key={row.task.id} snap={snap} row={row} />)}</div><Hidden count={hidden} /></>;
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
      <h3>{t('Pieces')}{pieces.length ? <span>{t`${doneCount(pieces)} of ${pieces.length}`}</span> : null}</h3>
      {pieces.length ? <div className="tv-tree tv-unlink" role="tree">{rows.map(row => <TreeLine key={row.task.id} snap={snap} row={row} unlink={row.depth === 0} />)}</div> : <p className="lt-quiet">{t('No pieces yet. Split this task into smaller ones below; each gets its own agent and line.')}</p>}
      <form className="lt-new" onSubmit={event => void add(event)}><label>{ICONS.plus}<input name="title" type="text" maxLength={200} placeholder={t('Add a piece')} autoComplete="off" aria-label={t('Add a piece')} value={title} onChange={event => setTitle(event.target.value)} /></label></form>
    </section>
  );
}

export function LineBox({ snap, task }: { snap: Snapshot; task: Task }) {
  const place = linePlace(snap, task);
  if (!place || !place.index || task.status === 'in_progress') return null;
  return (
    <div className="lt-line">
      <span>{t`In ${place.agent?.name || ''}'s line`}: <b>{place.where}</b></span>
      <LaneButtons task={task} showNext={place.index > 1} />
    </div>
  );
}
