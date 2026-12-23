import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { dateText, t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { stepText } from '../../lib/playbook';
import { stepDots } from '../../lib/tasks';
import type { Agent, Snapshot, Task } from '../../lib/task-types';
import { useClassicOpen } from '../../classic/open';
import { Av, RexCore } from '../../classic/av';

export const STATUS_TONE: Record<string, string> = { in_progress: 'working', in_review: 'warn', blocked: 'bad', done: 'good' };

export function useDesk() {
  const client = useQueryClient();
  const snap = (useSnapshot().data || null) as Snapshot | null;
  const say = useUi(state => state.say);
  const open = useClassicOpen();
  const refresh = () => client.invalidateQueries({ queryKey: ['state'] });
  const openAgent = (agent?: Agent | null) => { if (!agent) return; const runId = (agent as Agent & { runId?: string }).runId; if (runId) open('run', runId); else open('specialist', agent.id); };
  return { snap, say, open, refresh, openAgent };
}

export const useProjects = () => useQuery({ queryKey: ['memory'], queryFn: () => api<{ projects?: { slug: string }[] }>('/memory'), staleTime: 30_000 }).data?.projects || [];

export const shortDay = (day: string) => dateText(new Date(`${day}T00:00`), { month: 'short', day: 'numeric' });
export const dayTime = (value?: string) => value ? dateText(new Date(value), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

export const XIcon = () => <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>;

const others = (snap: Snapshot) => (snap.specialists || []).filter(item => item.kind !== 'main').length;
/** An agent's face at the size its place gives it. */
export const BigFace = ({ agent, snap }: { agent: Agent; snap: Snapshot }) => <span className="tsk-face">{agent.kind === 'main' || agent.id === 'main' ? <RexCore agents={others(snap)} /> : <Av name={agent.name} agent={agent} />}</span>;

export function StepBar({ snap, task }: { snap: Snapshot; task: Task }) {
  const dots = stepDots(snap, task);
  if (!dots || dots.total < 1) return null;
  return <div className="tsk-steps" role="img" aria-label={dots.label}>{Array.from({ length: dots.total }, (_, index) => <i key={index} className={dots.done || index < dots.index ? 'done' : index === dots.index ? 'now' : ''} />)}</div>;
}

export const ago = (at?: string) => {
  const minutes = at ? Math.round((Date.now() - new Date(at).getTime()) / 60000) : NaN;
  return !(minutes >= 0) ? '' : minutes < 1 ? t('just now') : minutes < 60 ? t`${minutes} min ago` : minutes < 1440 ? t`${Math.round(minutes / 60)} h ago` : dayTime(at);
};

export function Face({ agent, snap }: { agent?: Agent | null; snap: Snapshot }) {
  if (!agent) return <span className="tv-face none" />;
  return <span className="tv-face" title={agent.name}>{agent.kind === 'main' || agent.id === 'main' ? <RexCore size="xs" agents={others(snap)} /> : <Av name={agent.name} agent={agent} size="xs" />}</span>;
}

const working = (agent: Agent) => ['busy', 'replying', 'waiting'].includes(String(agent.status?.state || ''));
export function CloneTag({ snap, task, onOpen }: { snap: Snapshot; task: Task; onOpen: (agent: Agent) => void }) {
  const clone = (snap.specialists || []).find(item => item.shadowOf && item.shadowTask === task.id);
  if (!clone) return null;
  const step = snap.taskSteps?.[task.id]?.[3] || '', label = step ? t`Clone · ${stepText(step)}` : t('Clone');
  const go = (event: React.SyntheticEvent) => { event.preventDefault(); event.stopPropagation(); onOpen(clone); };
  return (
    <span className={`tk-clone${working(clone) ? ' on' : ''}`} role="link" tabIndex={0} title={t`${clone.name}, clone on #${task.taskNumber}`} onClick={go} onKeyDown={event => { if (event.key === 'Enter') go(event); }}>
      <Av name={clone.name} agent={clone} size="xs" /><span>{label}</span>
    </span>
  );
}

export function StepDots({ snap, task }: { snap: Snapshot; task: Task }) {
  const dots = stepDots(snap, task);
  if (!dots) return <span className="tv-steps none" />;
  return <span className="tv-steps" role="img" aria-label={dots.label} title={dots.label}>{Array.from({ length: dots.total }, (_, i) => <i key={i} className={dots.done || i < dots.index ? 'done' : i === dots.index ? 'current' : ''} />)}</span>;
}

const waitWord = (task: Task) => (task.waitingOn?.kind === 'ci' ? t('Waiting on CI') : t('Waiting on a background job'));
const STATUS_WORD = (): Record<string, string> => ({ in_progress: t('In progress'), in_review: t('In review'), todo: t('To do'), blocked: t('Blocked'), backlog: t('Not planned yet'), done: t('Done') });
export const TvStat = ({ task }: { task: Task }) => task.waitingOn && task.status !== 'done'
  ? <span className="tv-stat working" title={task.waitingOn.label || ''}>{waitWord(task)}</span>
  : <span className={`tv-stat ${STATUS_TONE[task.status || ''] || ''}`}>{task.statusName || STATUS_WORD()[task.status || ''] || task.status || ''}</span>;
