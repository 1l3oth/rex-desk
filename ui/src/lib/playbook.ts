import { t } from '../../../public/i18n.js';

// Playbooks: the row of steps a task moves through, who owns each step, and what happened to a task on the way.
export type Step = { id: string; name: string; owner?: string; doneWhen?: string; signal?: string };
export type Playbook = { slug?: string; kind?: string; source?: string; steps: Step[]; shadowClone?: boolean };
export type TrackState = { stepId?: string; round?: number; activity?: string; definition?: boolean };

export const ownerName = (owner: unknown) => {
  const key = String(owner || '').toLowerCase();
  if (key === 'you') return t`You`;
  if (key === 'agent') return t`Agent`;
  if (key === 'reviewer') return t`Reviewer`;
  return String(owner || '');
};
// The editor shows a role in words; typing those words (or the plain role word) saves the role again, never the shown text.
export const ownerKey = (value: unknown) => {
  const text = String(value || '').trim(), low = text.toLowerCase();
  for (const role of ['you', 'agent', 'reviewer']) if (low === role || text === ownerName(role)) return role;
  return text || 'agent';
};

// Default tracks (src/memory.js PLAYBOOK_TRACKS) are saved in English and shown translated; typed text stays as typed.
const defaultText = (): Record<string, string> => ({
  'Plan': t`Plan`, 'Do': t`Do`, 'Check': t`Check`, 'Your OK': t`Your OK`, 'Done': t`Done`, 'Find cause': t`Find cause`,
  'Build': t`Build`, 'Review': t`Review`, 'Ship': t`Ship`, 'Draft': t`Draft`, 'Deliver': t`Deliver`,
  'the plan is agreed': t`the plan is agreed`, 'the work is done': t`the work is done`, 'the work is checked': t`the work is checked`,
  'you approve': t`you approve`, 'the task is finished': t`the task is finished`, 'the cause is found': t`the cause is found`,
  'the tests pass': t`the tests pass`, 'the reviewer approves': t`the reviewer approves`,
  'the change is pushed or the pull request is open': t`the change is pushed or the pull request is open`,
  'the draft is ready': t`the draft is ready`, 'delivered to you': t`delivered to you`,
  'Fix': t`Fix`, 'Report': t`Report`, 'Pull request': t`Pull request`, 'PR review': t`PR review`, 'Merge': t`Merge`,
  'the real cause is found and shown': t`the real cause is found and shown`, 'the fix is in and the tests pass': t`the fix is in and the tests pass`,
  'the reviewer says OK; changes go back to Fix and become a lesson': t`the reviewer says OK; changes go back to Fix and become a lesson`,
  'you have a short report of the cause and the fix': t`you have a short report of the cause and the fix`, 'the pull request is open': t`the pull request is open`,
  'the pull request is approved; changes go back to Fix and become a lesson': t`the pull request is approved; changes go back to Fix and become a lesson`, 'it is merged': t`it is merged`,
  'the plan is written down': t`the plan is written down`, 'you approve the plan': t`you approve the plan`, 'it is built and the tests pass': t`it is built and the tests pass`,
  'the reviewer says OK; changes go back to Build and become a lesson': t`the reviewer says OK; changes go back to Build and become a lesson`, 'you have a short report with screenshots': t`you have a short report with screenshots`,
  'the pull request is open and reviewed': t`the pull request is open and reviewed`,
});
export const stepText = (text: unknown) => { const value = String(text || ''), known = defaultText(); return Object.hasOwn(known, value) ? known[value] : value; };
export const kindLabel = (kind?: string) => kind === 'bug' ? t('Bug fix') : kind === 'feature' ? t('Plan or feature') : t('Everyday task');

// The step row for one task: each step done, current or to do; the current one with its round and owner.
export type TrackView = { known: boolean; working: string; steps: { id: string; name: string; phase: 'done' | 'current' | 'todo'; round: number; owner: string; you: boolean }[] };
export function trackView(playbook: Playbook | null | undefined, state: TrackState = {}): TrackView {
  const steps = playbook?.steps || [];
  const index = state.stepId ? steps.findIndex(step => step.id === state.stepId) : -1, known = index >= 0;
  // No dots are drawn for an unknown step (an empty row reads as "nowhere"); only "Working" shows, nothing highlighted.
  const draw = known || state.definition;
  return {
    known, working: draw ? '' : `${t`Working`}${state.activity ? ` · ${state.activity}` : ''}`,
    steps: draw ? steps.map((step, i) => ({ id: step.id, name: stepText(step.name), phase: !known ? 'todo' : i < index ? 'done' : i === index ? 'current' : 'todo', round: i === index && Number(state.round) > 1 ? Number(state.round) : 0, owner: i === index ? ownerName(step.owner) : '', you: String(step.owner || '').toLowerCase() === 'you' })) : [],
  };
}

type TeamTask = { deskTaskId?: string; workerName?: string; managerName?: string; createdAt?: string; startedAt?: string; limitAt?: string; limitResumeAt?: string; endedAt?: string; state?: string };
export function timelineEvents(task: { id: string }, teamTasks: TeamTask[] = [], nowMs = Date.now()) {
  const out: { at?: string; text: string }[] = [];
  for (const item of (teamTasks || []).filter(entry => entry.deskTaskId && entry.deskTaskId === task.id)) {
    const who = item.workerName || t`An agent`, from = item.managerName ? ` ${t`by`} ${item.managerName}` : '';
    out.push({ at: item.createdAt, text: `${t`Handed to`} ${who}${from}` });
    if (item.startedAt) out.push({ at: item.startedAt, text: `${who} ${t`started`}` });
    if (item.limitAt) out.push({ at: item.limitAt, text: `${who} ${t`stopped on a usage limit`}` });
    if (item.limitResumeAt && Date.parse(item.limitResumeAt) <= nowMs && item.state === 'working') out.push({ at: item.limitResumeAt, text: `${who} ${t`carried on after the limit`}` });
    if (item.endedAt) {
      const word = ({ done: t`reported done`, failed: t`failed`, canceled: t`was stopped`, stalled: t`stalled`, 'needs-manager': t`has a question` } as Record<string, string>)[item.state || ''];
      if (word) out.push({ at: item.endedAt, text: `${who} ${word}` });
    }
  }
  return out.filter((event): event is { at: string; text: string } => Boolean(event.at)).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

// Center the current step by scrolling only the step row: scrollIntoView would also move the page.
export function centerTrack(root: ParentNode = document) {
  for (const track of root.querySelectorAll('.pbt .pbt-step.current')) {
    const steps = track.closest('.pbt-steps');
    if (!steps || steps.scrollWidth <= steps.clientWidth) continue;
    steps.classList.add('clipped');
    const box = steps.getBoundingClientRect(), cur = track.getBoundingClientRect();
    steps.scrollLeft += (cur.left - box.left) - (steps.clientWidth - cur.width) / 2;
  }
}

// The Progress section of a task page: the step row (when the task's playbook fits), a line on what is next, and what happened.
export type TaskTrackView = { track: TrackView | null; done: boolean; next: { doneWhen: string } | null; quiet: string; events: { at: string; text: string }[]; editSlug: string };
export function taskTrackView(task: { id: string; projectSlug?: string; status?: string; step?: string; stepRound?: number }, book: Playbook | null | undefined, teamTasks: Parameters<typeof timelineEvents>[1] = []): TaskTrackView {
  const slug = String(task.projectSlug || '');
  const fits = Boolean(book && String(book.slug || '').toLowerCase() === slug.toLowerCase().replace(/[^a-z0-9._-]/g, '') && (book.steps || []).length);
  const events = timelineEvents(task, teamTasks).slice(-8);
  if (!fits || !book) return { track: null, done: false, next: null, quiet: '', events, editSlug: slug };
  const translate = book.source ? book.source === 'default' : true, tr = (value?: string) => translate ? stepText(value) : String(value || '');
  const steps = book.steps, done = task.status === 'done', current = !done && task.step ? steps.find(step => step.id === task.step) : null;
  const track = trackView(book, done ? { stepId: steps.at(-1)!.id } : current ? { stepId: current.id, round: task.stepRound } : { definition: true });
  // A finished task checks every step; none is current.
  if (done) for (const step of track.steps) step.phase = 'done';
  return { track, done, next: current && current.doneWhen ? { doneWhen: tr(current.doneWhen) } : null, quiet: current ? '' : done ? t`This task is finished.` : t`Not on a step yet.`, events, editSlug: slug };
}
