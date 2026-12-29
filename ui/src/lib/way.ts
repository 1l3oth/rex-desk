// The line on Activity: what was done, where the agent is, what comes next (classic/side-activity.tsx draws it). Rows and steps
// come from src/doings.js. Only types are imported: the node tests load it as it is.
import type { Line } from './tool-line';

export type DoneStep = { id: string; at: string; verb: string; line: Line; file?: string; added?: number; removed?: number; shell?: boolean; out?: string; failed?: boolean; pass?: number; fail?: number };
export type Who = { id: string; name: string };
export type DoneRow = { id: string; rev: number; kind: 'you' | 'did' | 'answer' | 'trouble' | 'sent' | 'back' | 'got'; at: string; end?: string; text?: string; title?: Line; state?: string; steps?: DoneStep[]; earlier?: number; who?: Who; to?: Who };
export type PlanStep = { text: string; seconds?: number; from?: string };
export type WayPlan = { from: string; at: number; changedAt?: string; steps: PlanStep[] };
export type Doings = { list: string; rev: number; whole?: boolean; rows: DoneRow[]; plan: WayPlan | null; moved?: string; now?: string };
/** One stop on the line. lead: the row it is made of, when the work has no steps with names. */
export type Stop = { key: string; kind: 'done' | 'now' | 'next'; name: string; seconds?: number; lead?: DoneRow; rows: DoneRow[]; answer?: Who | true };
export type Way = { began: string; ended: string; stops: Stop[] };

const starts = (row: DoneRow) => row.kind === 'you' || row.kind === 'got';

/** What came in since the last read, put into what the page has. */
export function joinDoings(had: Doings | undefined, news: Doings): Doings {
  if (!had || news.whole || had.list !== news.list) return news;
  if (!news.rows.length) return { ...news, rows: had.rows };
  const rows = new Map(had.rows.map(row => [row.id, row])); for (const row of news.rows) rows.set(row.id, row);
  return { ...news, rows: [...rows.values()].sort((left, right) => left.at.localeCompare(right.at)) };
}

// The work it is on, or the last one it finished: from the message or task that began it, up to the answer.
function lastWork(rows: DoneRow[], busy: boolean) {
  const answered = rows.findLastIndex(row => row.kind === 'answer');
  if (busy || rows.slice(answered + 1).some(starts)) return answered + 1;
  return rows.slice(0, Math.max(0, answered)).findLastIndex(row => row.kind === 'answer') + 1;
}

export function wayOf({ rows, plan: given = null, busy }: { rows: DoneRow[]; plan?: WayPlan | null; busy: boolean }): Way {
  // Steps that are all done belong to the work before the newest task.
  const over = given && given.at > given.steps.length && rows.some(row => starts(row) && row.at > (given.changedAt || ''));
  const plan = given?.steps.length && !over ? given : null;
  let from = lastWork(rows, busy);
  const first = plan?.steps.map(step => step.from || '').filter(Boolean).sort()[0];
  if (first) {
    const asked = rows.findLastIndex(row => starts(row) && row.at <= first), next = rows.findIndex(row => row.at >= first);
    from = Math.min(from, asked >= 0 ? asked : next >= 0 ? next : from);
  }
  const work = rows.slice(from), last = work.at(-1), began = work[0]?.at || first || '', ended = last?.end || last?.at || '';
  return { began, ended, stops: plan ? planned(plan, work) : told(work, busy) };
}

function planned(plan: WayPlan, work: DoneRow[]): Stop[] {
  const on = Math.min(plan.at, plan.steps.length) - 1, stops = plan.steps.map((step, index): Stop => ({ key: `s${index}`, kind: index < plan.at - 1 ? 'done' : index === plan.at - 1 ? 'now' : 'next', name: step.text, seconds: step.seconds, rows: [] }));
  const known = plan.steps.flatMap((step, index) => step.from && index <= on ? [{ index, at: step.from }] : []).sort((left, right) => left.at.localeCompare(right.at));
  // Work from before the first step anybody noted stands at the step before it.
  const before = known.length ? Math.max(0, known[0].index - 1) : on;
  for (const row of work) stops[known.findLast(step => step.at <= row.at)?.index ?? before].rows.push(row);
  return stops;
}

function told(work: DoneRow[], busy: boolean): Stop[] {
  const stops = work.filter(row => !busy || row.state !== 'now').map((row): Stop => ({ key: row.id, kind: 'done', name: '', lead: row, rows: [] }));
  if (!busy) return stops;
  const giver = work.findLast(starts);
  return [...stops, { key: 'now', kind: 'now', name: '', rows: work.filter(row => row.state === 'now') }, { key: 'answer', kind: 'next', name: '', rows: [], answer: giver?.kind === 'got' && giver.who ? giver.who : true }];
}

/** The step it is on right now, when something of it can be shown. */
export const stepNow = (rows: DoneRow[]): DoneStep | null => rows.findLast(row => row.state === 'now')?.steps?.at(-1) || null;
/** A change, or a command with what came back. */
export const canShow = (step?: DoneStep | null) => Boolean(step && (step.file || step.shell));
/** Whether a step hands the work to the person, so it carries their letter. */
export const forYou = (name: string) => /\byou\b|អ្នក|보여|당신/i.test(name);
