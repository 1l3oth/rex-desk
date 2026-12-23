import { t } from '../../../public/i18n.js';

// Shadow Clone: an agent's copies, one per task.
type AgentLike = { id: string; shadowOf?: string; shadowTask?: string; status?: { state?: string } };
type SnapLike = { specialists?: AgentLike[]; runs?: { id: string; specialistId?: string; main?: boolean; role?: string; state?: string }[]; config?: { shadowClone?: boolean } };
export const clonesOf = <A extends AgentLike>(snap: { specialists?: A[] } | undefined, agentId: string) => (snap?.specialists || []).filter(item => item.shadowOf === agentId);
const atWork = (agent: AgentLike) => ['busy', 'replying'].includes(agent.status?.state || '');
export const clonesAtWork = (snap: SnapLike | undefined, agentId: string) => clonesOf(snap, agentId).filter(atWork).length;
export const mainAtWork = (snap: SnapLike | undefined) => (snap?.runs || []).some(run => run.role === 'coordinator' && run.main && ['starting', 'running', 'queued', 'verifying'].includes(run.state || ''));
// Everyone at work, clones and Rex Agent too: the number at the top of the window and the Working filter both read it.
export const workingCount = (snap: SnapLike | undefined) => (snap?.specialists || []).filter(atWork).length + (mainAtWork(snap) ? 1 : 0);
// Only in an agent's own chat (Rex Agent and rooms cannot be cloned); never starts clones by itself: it puts /clone in the box.
export function cloneSlash(snap: SnapLike | undefined, view: { type?: string; id?: string } | undefined, put: () => void) {
  if (view?.type !== 'run' || snap?.config?.shadowClone === false) return null;
  const run = (snap?.runs || []).find(item => item.id === view.id);
  if (!run?.specialistId || run.main) return null;
  return { name: 'clone', hint: t('Shadow Clone, one per task: /clone L12 L13, list, stop, kill L12'), run: put, fill: '/clone ' };
}
