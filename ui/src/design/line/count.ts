// What the light line counts and which small pictures it shows. No page needed, so a test reads it as it is.
export type WorkKind = 'think' | 'read' | 'web' | 'write' | 'run' | 'talk' | 'look';
export type WorkStep = {
  id: string; kind: WorkKind; words: string; /** Time of day, ready to read. */ time?: string;
  /** Seconds, when they are known. */ took?: number; state?: 'runs' | 'failed'; /** Lines it added and took away. */ changed?: [added: number, removed: number];
  /** Not read yet: how many stand here. */ behind?: number;
};
export type Small = { id: string; kind: WorkKind; failed: boolean };

export const MOST = 8;
const small = ({ id, kind, state }: WorkStep): Small => ({ id, kind, failed: state === 'failed' });
export const countOf = (steps: WorkStep[]) => steps.reduce((sum, step) => sum + (step.behind ?? 1), 0);
export const failedOf = (steps: WorkStep[]) => steps.filter(step => step.state === 'failed').length;
const known = (steps: WorkStep[]) => steps.filter(step => step.behind === undefined);

/** While it works: the last eight, one each, and how many came before them. */
export function whileItWorks(steps: WorkStep[]) {
  const all = known(steps), last = all.slice(-MOST);
  return { before: countOf(steps) - last.length, icons: last.map(small) };
}
/** When it is done: up to eight steps one each; more, and every kind stands there once, red when one of them failed. */
export function whenDone(steps: WorkStep[]): Small[] {
  const all = known(steps);
  if (countOf(steps) <= MOST) return all.map(small);
  const kinds = new Map<WorkKind, Small>();
  for (const step of all) { const had = kinds.get(step.kind); kinds.set(step.kind, { ...small(step), failed: step.state === 'failed' || Boolean(had?.failed) }); }
  return [...kinds.values()];
}
const PAUSE = 15 * 60_000, gap = (from?: string, to?: string) => Date.parse(to || '') - Date.parse(from || '');
/**
 * When a group of steps began and ended. said: when the row before it came, if that was not the agent's; next: its answer. A turn can begin with
 * something the chat does not show, long after that row, and a turn that was cut off has its answer hours later: a long pause is no work.
 */
export function spanOfSteps({ said, first, last, next }: { said?: string; first: string; last?: string; next?: string }) {
  return { began: said && gap(said, first) < PAUSE ? said : first, ended: next && gap(last, next) < PAUSE ? next : last };
}
/** "13 s", "1 min 7 s", "2 h 5 min": the parts, for the words around them. */
export function timeParts(seconds: number): { form: 's' | 'min' | 'h'; first: number; second: number } {
  const all = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  if (all < 60) return { form: 's', first: all, second: 0 };
  return all < 3600 ? { form: 'min', first: Math.floor(all / 60), second: all % 60 } : { form: 'h', first: Math.floor(all / 3600), second: Math.floor(all / 60) % 60 };
}
