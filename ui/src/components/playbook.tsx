import { useState } from 'react';
import { create } from 'zustand';
import { t } from '../lib/i18n';
import { api } from '../lib/api';
import { useUi } from '../lib/ui-store';
import { ownerKey, ownerName, stepText, taskTrackView, type Playbook, type Step, type TrackView } from '../lib/playbook';
import { nav } from '../classic/open';

// The step row of a task, the Progress section of a task page, and a project's playbook with its editor.
export function Track({ view }: { view: TrackView }) {
  return (
    <div className={`pbt${view.known ? '' : ' unknown'}`} role="group" aria-label={t`Task progress`} data-current={view.known ? view.steps.findIndex(step => step.phase === 'current') : ''}>
      {view.working ? <span className="pbt-working">{view.working}</span> : null}
      <ol className="pbt-steps">{view.steps.map(step => (
        <li key={step.id} className={`pbt-step ${step.phase}`} aria-current={step.phase === 'current' ? 'step' : undefined} data-done={step.phase === 'done' ? '1' : undefined}>
          <span className="pbt-dot" aria-hidden="true" /><span className="pbt-name">{step.name}</span>
          {step.round && step.phase === 'current' ? <span className="pbt-round">{t`Round ${step.round}`}</span> : null}
          {step.owner && step.phase === 'current' ? <span className={`pbt-av${step.you ? ' you' : ''}`} title={step.owner} aria-label={step.owner}>{step.owner.trim().slice(0, 1).toUpperCase() || '?'}</span> : null}
        </li>
      ))}</ol>
    </div>
  );
}

// Which tab and which playbook a project page opens on.
export const useProjectView = create<{ tab: 'playbook' | 'memory'; kind: string }>(() => ({ tab: 'playbook', kind: 'task' }));
export const openProject = (slug: string, tab: 'playbook' | 'memory' = 'playbook', kind = 'task') => { useProjectView.setState({ tab, kind }); nav.open?.('project', slug); };

type TaskLike = { id: string; projectSlug?: string; status?: string; step?: string; stepRound?: number; taskNumber?: string | number; title?: string; playbook?: string; updatedAt?: string };
const clock = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
export function TaskTrack({ task, book, teamTasks, part = 'all' }: { task: TaskLike; book: Playbook | null | undefined; teamTasks?: Parameters<typeof taskTrackView>[2]; part?: 'all' | 'steps' | 'events' }) {
  const view = taskTrackView(task, book, teamTasks);
  if (part === 'steps' && !view.track) return null;
  const track = view.track ? <Track view={view.track} /> : null;
  const caption = !view.track ? null : view.next ? <p className="tp-track-next"><span>{t`Done when`}</span> {view.next.doneWhen}</p> : view.quiet ? <p className="tp-track-next tp-track-quiet">{view.quiet}</p> : null;
  const log = view.events.length ? <ol className="tp-events">{view.events.map((event, index) => <li key={index}><span className="tp-ev-text">{event.text}</span><time>{clock(event.at)}</time></li>)}</ol>
    : <p className="tp-track-next tp-track-quiet tp-events-none">{t`No steps yet. It fills in as agents work on this task.`}</p>;
  const head = <div className="tp-track-head"><h3>{t`Progress`}</h3>{view.editSlug ? <button type="button" className="btn small tp-edit-steps" onClick={() => openProject(view.editSlug, 'playbook', task.playbook || 'task')}>{t`Edit steps`}</button> : null}</div>;
  return <section className="tp-sec tp-track">{part === 'events' ? log : <>{head}{track}{caption}{part === 'all' ? log : null}</>}</section>;
}

const KEY = 'rex-playbook-seen';
const seenHint = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };
const EXAMPLE_ROLES = () => [t`Manager`, t`QA`, t`Developer`, t`Web developer`, t`Code reviewer`];
const USE_PROMPT = () => t`Set up an AI team and its first playbook for one of my projects, like the example team on the Playbook page. Ask me which project, then use the rex-setup-orchestration and rex-setup-playbook skills to plan the team and its workflow, show me the plan, and create the agents and rules once I say yes.`;
const say = (text: string, bad = false) => useUi.getState().say(text, bad);

// Save sends the whole list; each step's hidden signal is kept so editing text never changes tracking.
type Draft = Step & { key: number };
function Editor({ slug, kind, steps, translate, owners, done }: { slug: string; kind: string; steps: Step[]; translate: boolean; owners: string[]; done: (saved?: Playbook) => void }) {
  const tr = (value?: string) => translate ? stepText(value) : String(value || '');
  let next = 0;
  const [draft, setDraft] = useState<Draft[]>(() => steps.map(step => ({ ...step, name: tr(step.name), doneWhen: tr(step.doneWhen), owner: ownerName(step.owner || 'agent'), key: next++ })));
  const [seq, setSeq] = useState(steps.length);
  const field = (index: number, name: 'name' | 'owner' | 'doneWhen', value: string) => setDraft(list => list.map((step, at) => at === index ? { ...step, [name]: value } : step));
  const move = (index: number, by: number) => setDraft(list => { const copy = [...list], to = index + by; if (to < 0 || to >= copy.length) return list; [copy[index], copy[to]] = [copy[to], copy[index]]; return copy; });
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    // A default name or line left as shown keeps its saved English, so it stays translatable; typed text is saved as typed.
    const saved = new Map(steps.map(step => [step.id, step]));
    const out = draft.filter(step => step.name.trim()).map(({ key: _key, ...step }) => { const base = saved.get(step.id); const kept = (typed?: string, was?: string) => was && typed === stepText(was) ? was : typed || ''; return { ...step, name: kept(step.name, base?.name), owner: ownerKey(step.owner), doneWhen: kept(step.doneWhen, base?.doneWhen) }; });
    try { const book = await api<Playbook>('/playbook', { method: 'PUT', data: { project: slug, steps: out, kind } }); done(book); say(t`Playbook saved.`); }
    catch (error) { say((error as Error).message, true); }
  };
  return (
    <form className="pbe" onSubmit={event => void save(event)}>
      <datalist id="pbe-owners">{['you', 'agent', 'reviewer'].map(role => <option key={role} value={ownerName(role)} />)}{owners.map(name => <option key={`a-${name}`} value={name} />)}</datalist>
      <ol className="pbe-list">{draft.map((step, index) => (
        <li key={step.key} className="pbe-row">
          <div className="pbe-fields">
            <input className="pbe-name" value={step.name} onChange={event => field(index, 'name', event.target.value)} placeholder={t`Step name`} maxLength={60} aria-label={t`Step name`} />
            <input className="pbe-owner" value={step.owner} onChange={event => field(index, 'owner', event.target.value)} placeholder={t`Owner`} maxLength={60} list="pbe-owners" aria-label={t`Owner`} />
            <input className="pbe-done" value={step.doneWhen} onChange={event => field(index, 'doneWhen', event.target.value)} placeholder={t`Done when`} maxLength={120} aria-label={t`Done when`} />
          </div>
          <div className="pbe-ops">
            <button type="button" className="pbe-op" onClick={() => move(index, -1)} title={t`Move up`} aria-label={t`Move up`}>↑</button>
            <button type="button" className="pbe-op" onClick={() => move(index, 1)} title={t`Move down`} aria-label={t`Move down`}>↓</button>
            <button type="button" className="pbe-op" onClick={() => setDraft(list => list.filter((_, at) => at !== index))} title={t`Remove`} aria-label={t`Remove`}>✕</button>
          </div>
        </li>
      ))}</ol>
      <div className="pbe-foot">
        <button type="button" className="btn small" onClick={() => { setDraft(list => [...list, { id: '', name: '', owner: ownerName('agent'), doneWhen: '', signal: 'owner', key: seq }]); setSeq(seq + 1); }}>{t`Add step`}</button>
        <span className="pbe-count">{draft.length} {draft.length === 1 ? t`step` : t`steps`}</span>
        <span className="pbe-spacer" />
        <button type="button" className="btn small" onClick={() => done()}>{t`Cancel`}</button>
        <button type="submit" className="btn primary small">{t`Save`}</button>
      </div>
    </form>
  );
}

export function PlaybookView({ slug, playbook, rules, tasks, owners, askMain, saved }: { slug: string; playbook: Playbook; rules: string; tasks: TaskLike[]; owners: string[]; askMain: (text: string) => Promise<void>; saved: (book: Playbook) => void }) {
  const [editing, setEditing] = useState(false), [hint, setHint] = useState(!seenHint());
  const steps = playbook.steps || [], translate = playbook.source ? playbook.source === 'default' : true, tr = (value?: string) => translate ? stepText(value) : String(value || '');
  if (editing) return <div className="page pbp"><Editor slug={slug} kind={playbook.kind || 'task'} steps={steps} translate={translate} owners={owners} done={book => { setEditing(false); if (book) saved(book); }} /></div>;
  const onStep = (stepId: string) => tasks.filter(task => task.projectSlug === slug && task.status !== 'done' && task.step === stepId && (task.playbook || 'task') === (playbook.kind || 'task')).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  const anyTasks = steps.some(step => onStep(step.id).length);
  return (
    <div className="page pbp">
      {hint ? <p className="pbp-hint">{t`This is your project's playbook. Each dot is a step.`} <button type="button" className="pbp-hint-x" onClick={() => { try { localStorage.setItem(KEY, '1'); } catch { /* storage blocked */ } setHint(false); }} aria-label={t`Dismiss`}>{t`Got it`}</button></p> : null}
      <ol className="pbp-cards">{steps.map(step => { const chips = onStep(step.id); return (
        <li key={step.id} className="pbp-card"><div className="pbp-card-head"><span className="pbt-dot" aria-hidden="true" /><span className="pbp-card-name">{tr(step.name)}</span><span className="pbp-card-owner">{ownerName(step.owner)}</span></div>
          {step.doneWhen ? <p className="pbp-done">{t`Done when`}: {tr(step.doneWhen)}</p> : null}
          {chips.length ? <ul className="pbp-chips">{chips.map(task => <li key={task.id}><button type="button" className="pbp-chip" onClick={() => nav.open?.('task', task.id)} title={task.title || ''}><span className="pbp-chip-t">{task.taskNumber ? `#${task.taskNumber} ` : ''}{task.title || t`Untitled`}</span>{Number(task.stepRound) > 1 ? <span className="pbp-chip-r">{t`Round ${Number(task.stepRound)}`}</span> : null}</button></li>)}</ul> : null}
        </li>
      ); })}</ol>
      {steps.length && !anyTasks ? <p className="pbp-none">{t`No tasks are on this playbook yet.`}</p> : null}
      {!anyTasks ? <div className="pbp-example"><span className="pbp-example-t">{t`An example team: ${EXAMPLE_ROLES().join(', ')}.`}</span><button type="button" className="btn small" onClick={() => void askMain(USE_PROMPT()).catch((error: Error) => say(error.message, true))}>{t`Set up a team like this`}</button></div> : null}
      <div className="pbp-foot"><button type="button" className="btn small" onClick={() => setEditing(true)}>{t`Edit steps`}</button>{playbook.source === 'default' ? <span className="pbp-src">{t`Default track; no steps saved yet.`}</span> : null}</div>
      {rules ? <details className="pbp-rules"><summary>{t`Work rules`}</summary><div className="md" dangerouslySetInnerHTML={{ __html: rules }} /></details> : null}
    </div>
  );
}
