import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { clonesOf } from '../../lib/clones';
import type { Agent, Run, Snapshot } from '../../lib/types';
import { Av } from '../../classic/av';

// Above an agent's chat: its clones at work, with Open and Kill; in a clone's own chat, what it works on, Hand back and Kill clone.
type Task = { id: string; taskNumber?: string | number; title: string; playbook?: string };
type Snap = Omit<Snapshot, 'tasks'> & { tasks?: Task[] };
type Live = { clone: string; step?: string; stepOf?: string; changedFiles?: string[]; on?: string; lastAction?: string };
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
type Clone = Agent & { shadowTask?: string };
const working = (agent?: Agent) => ['busy', 'replying', 'waiting'].includes(agent?.status?.state || '');
const taskOf = (snap: Snap, id?: string) => (snap.tasks || []).find(task => task.id === id) || null;

function Act({ className, children, title, job }: { className: string; children: string; title?: string; job: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return <button type="button" className={className} title={title} disabled={busy} onClick={() => { setBusy(true); void job().catch(error => { say((error as Error).message, true); }).finally(() => setBusy(false)); }}>{children}</button>;
}
const kill = async (clone: string) => {
  const done = await api<{ queued?: boolean; message?: string; agent?: string; task?: string }>('/shadow/kill', { method: 'POST', data: { clone } });
  say(done.queued ? done.message || '' : done.agent ? t`Clone stopped. ${done.agent} takes #${done.task} over.` : t`Clone stopped.`);
  void queryClient.invalidateQueries({ queryKey: ['shadow-view'] }); await refresh();
};
const stopAll = async (agent: string) => {
  const done = await api<{ asked?: boolean; removed: string[] }>('/shadow/stop-all', { method: 'POST', data: { agent } });
  say(done.asked && !done.removed.length ? t`Asked the other computer to stop its clones.` : done.removed.length === 1 ? t`Stopped 1 clone.` : t`Stopped ${done.removed.length} clones.`);
  void queryClient.invalidateQueries({ queryKey: ['shadow-view'] }); await refresh();
};

function ClonePanel({ snap, agent, clones }: { snap: Snap; agent: Agent; clones: Clone[] }) {
  const view = useQuery({ queryKey: ['shadow-view', agent.id], queryFn: () => api<{ clones?: Live[] }>(`/shadow/view?agent=${encodeURIComponent(agent.id)}`), refetchInterval: 3000 });
  const byId = new Map((view.data?.clones || []).map(item => [item.clone, item]));
  return (
    <div className="sc-panel"><div className="sc-panel-h"><b>{t`Clones of ${agent.name}`}</b><Act className="btn small danger" job={() => stopAll(agent.id)}>{t`Stop all clones`}</Act></div>
      <ul>{clones.map(clone => {
        const live = byId.get(clone.id), task = taskOf(snap, clone.shadowTask);
        const step = live?.step ? `${live.step}${live.stepOf ? ` (${live.stepOf})` : ''}` : '';
        const files = live?.changedFiles?.length ? t`${live.changedFiles.length} files changed` : '', where = live?.on ? t`on ${live.on}` : '';
        return (
          <li key={clone.id} className="sc-row"><span className={`sc-av${working(clone) ? ' on' : ''}`}><Av name={clone.name} agent={clone} size="xs" /></span>
            <span className="sc-main"><b>{task ? `#${task.taskNumber} ${task.title}` : t('No task')}</b><small>{[step, working(clone) ? t('Working') : t('Idle'), files, where].filter(Boolean).join(' · ')}</small>{live?.lastAction ? <small className="sc-last">{live.lastAction}</small> : null}</span>
            <span className="sc-acts"><button type="button" className="btn small" data-open="specialist" data-id={clone.id}>{t`Open`}</button><Act className="btn small danger" title={t`Stop this clone; ${agent.name} takes the task over from here`} job={() => kill(clone.id)}>{t`Kill`}</Act></span></li>
        );
      })}</ul>
    </div>
  );
}

export function CloneStrip({ snap: data, run }: { snap: Snapshot; run: Run & { roomOf?: string } }) {
  const snap = data as Snap, agents = (snap.specialists || []) as Clone[], me = agents.find(item => item.id === run.specialistId);
  if (me && !me.shadowOf && !run.roomOf) { const mine = clonesOf(snap, me.id); return mine.length ? <ClonePanel snap={snap} agent={me} clones={mine} /> : null; }
  if (!me?.shadowOf) return null;
  const parent = agents.find(item => item.id === me.shadowOf), task = taskOf(snap, me.shadowTask);
  const kind = task?.playbook === 'bug' ? t('Bug fix') : task?.playbook === 'feature' ? t('Plan or feature') : t('Everyday task');
  return (
    <div className="sc-strip"><span className="sc-who">{t`Clone of ${parent?.name || me.name}`}</span>
      {task ? <span className="sc-what"><a href="#" className="sc-title" title={`#${task.taskNumber} ${task.title}`} data-open="task" data-id={task.id}>#{task.taskNumber} {task.title}</a><span className="sc-kind">{kind}</span></span> : <span className="sc-what">{t`No task: it goes away soon.`}</span>}
      <span className="sc-btns">
        {task && parent ? <Act className="btn small" job={async () => { await api('/shadow/handover', { method: 'POST', data: { taskId: task.id, to: parent.id } }); say(t`Handed back.`); await refresh(); }}>{t`Hand back to ${parent.name}`}</Act> : null}
        <Act className="btn small danger" job={() => kill(me.id)}>{t`Kill clone`}</Act>
      </span>
    </div>
  );
}
