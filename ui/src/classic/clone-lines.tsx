import { t } from '../lib/i18n';
import type { Agent } from '../lib/types';
import { Av } from './av';

type Clone = Agent & { shadowTask?: string };
type Task = { id: string; title: string; status?: string; taskNumber?: string | number };

// Under an agent in the computer and phone lists: one line per clone with what it works on and, unless its ring turns, a word for its state. A click opens that clone.
// plain: without the word Clone, where the place already says it.
export function CloneLines({ clones, tasks, current, stateOf, open, plain = false }: { clones: Clone[]; tasks: Task[]; current: string; stateOf: (clone: Clone) => string; open: (id: string) => void; plain?: boolean }) {
  return <div className="cl-lines" role="group" aria-label={t('Clones')}>{clones.map(clone => {
    const task = tasks.find(item => item.id === clone.shadowTask), state = stateOf(clone), here = Boolean(clone.runId && clone.runId === current);
    const title = task ? task.title : clone.shadowTask ? '' : t('No task');
    const rest = state === 'stopped' ? t('Stopped') : clone.status?.state === 'offline' ? t('Offline') : task?.status === 'done' ? t('Done') : t('Asleep');
    return <button key={clone.id} type="button" className="cl-line" aria-current={here ? 'page' : undefined} onClick={() => open(clone.id)} title={[task ? t`${clone.name}, clone on #${task.taskNumber}` : t`${clone.name}, clone`, task?.title].filter(Boolean).join('\n')}>
      <span className={`mini${state === 'working' ? ' on' : state === 'waiting' ? ' ask' : ''}${here ? ' sel' : ''}`} {...(state === 'working' ? { role: 'img', 'aria-label': t('Working') } : {})}><Av name={clone.name} agent={clone} size="xs" /></span>
      {plain ? null : <span className="cl-word">{t('Clone')}</span>}<span className="cl-task">{title}</span>
      {state === 'waiting' ? <span className="cl-needs">{t('Needs you')}</span> : state === 'working' ? null : <span className="cl-rest">{rest}</span>}
    </button>;
  })}</div>;
}
