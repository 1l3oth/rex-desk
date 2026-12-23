import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { answerNow, answerWithFeedback } from '../../lib/answer';
import { api } from '../../lib/api';
import type { Interaction } from '../../lib/chat';
import { language, t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import type { Snapshot } from '../../lib/types';
import { AiLogo } from '../ai-logo';
import { ModelPick, modelLabel } from '../model-pick';
import { Picker, type PickItem } from '../picker';
import { Composer } from './composer';
import { EFFORT_HINT, EFFORT_LABEL, LOCAL, aiName, choicesFor, effortsOf, isLocalId, sentProvider } from './options';
import '../../styles/clone-card.css';

export type AiPick = { provider: string; model: string; effort: string };
type Row = AiPick & { taskId: string; number: string; title: string; why?: string; waits?: boolean };
export type ClonePlan = { agent: AiPick & { id: string; name: string }; by: string; why?: string; rows: Row[]; count: number; kept?: { number: string; title: string }[]; limits: { perAgent: number; onComputer: number; full: 'agent' | 'computer' } };
type AiState = { provider: string; ok: boolean; why?: string; until?: number };

const kindOf = (pick: AiPick) => pick.provider === 'claude' && isLocalId(pick.model) ? LOCAL : pick.provider;
// "Opus 5.6 · High": the model's own name, or the AI's name while it is on that AI's default.
export function aiText(snap: Snapshot | undefined, pick: Partial<AiPick>) {
  const full = { provider: pick.provider || 'claude', model: pick.model || '', effort: pick.effort || '' }, kind = kindOf(full);
  const chosen = full.model || (snap as { config?: { models?: Record<string, string> } } | undefined)?.config?.models?.[full.provider] || '';
  const found = chosen && chosen !== 'default' ? choicesFor(snap, kind).models.find(item => item.id === chosen) : null;
  return [found ? modelLabel(found).replace(/ \(.*\)$/, '') : full.model && full.model !== 'default' ? full.model : aiName(kind), full.effort ? EFFORT_LABEL[full.effort] || full.effort : ''].filter(Boolean).join(' · ');
}
function modelGone(snap: Snapshot | undefined, pick: AiPick) {
  const models = choicesFor(snap, kindOf(pick)).models;
  return Boolean(pick.model && models.length && !models.some(item => item.id === pick.model));
}
function problemOf(state?: AiState) {
  if (!state || state.ok) return '';
  if (state.why === 'not-installed') return t('Not installed on this computer');
  if (state.why === 'no-usage') return t`No usage left until ${new Date(state.until || 0).toLocaleDateString(language(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`;
  return t('Not signed in');
}

// The card that asks for clones: one line per task with the AI it runs on, which the person can change before they start.
export function CloneCard({ item, plan, runTitle, onDone }: { item: Interaction; plan: ClonePlan; runTitle: string; onDone: () => void }) {
  const snap = useSnapshot().data;
  const [changed, setChanged] = useState<Record<string, AiPick>>({});
  const [editing, setEditing] = useState('');
  const [sending, setSending] = useState(false);
  const known = useQuery({ queryKey: ['clone-ais', plan.agent.id], queryFn: () => api<{ ais: AiState[]; claudeOnly: string[] }>(`/shadow/ais?agent=${encodeURIComponent(plan.agent.id)}`), staleTime: 60000 });
  const stateOf = (provider: string) => known.data?.ais.find(entry => entry.provider === provider);
  const pickOf = (row: Row): AiPick => changed[row.taskId] || { provider: row.provider, model: row.model, effort: row.effort };
  const other = plan.rows.filter(row => pickOf(row).provider !== plan.agent.provider);
  const blocked = other.some(row => stateOf(pickOf(row).provider)?.ok === false) || plan.rows.some(row => modelGone(snap, pickOf(row)));
  const waiting = plan.rows.length - plan.count, name = plan.agent.name;
  const title = waiting ? t`Start ${plan.count} clones of ${name} now, and ${waiting} more as places come free?` : plan.count === 1 ? t`Start a clone of ${name} for this task?` : t`Start ${plan.count} clones of ${name}, so ${plan.count} tasks run at the same time?`;
  const full = plan.limits.full === 'agent' ? t`Waits: ${plan.limits.perAgent} clones at most for one agent` : t`Waits: ${plan.limits.onComputer} clones at most on this computer`;
  const content = () => Object.keys(changed).length ? { clones: changed } : {};
  const answer = async (decision: 'accept' | 'decline') => { setSending(true); if (await answerNow(item, decision, decision === 'accept' ? content() : {})) onDone(); setSending(false); };
  const reply = async (text: string, files: string[]) => { if (!text.trim() && !files.length) return false; setSending(true); const sent = await answerWithFeedback(item, text, files); setSending(false); if (sent) onDone(); return sent; };
  const reason = (row: Row) => {
    if (changed[row.taskId]) return t('Your pick');
    if (row.why) return row.why;
    return row.provider === plan.agent.provider && row.model === plan.agent.model && row.effort === plan.agent.effort ? t`Same as ${name}` : '';
  };
  return (
    <form data-feature="clone-card" className="card ask qcard" aria-busy={sending} onSubmit={event => { event.preventDefault(); if (!blocked) void answer('accept'); }}>
      <div className="qhead"><span className="qdot" />{t('Needs your OK')} · {runTitle}</div>
      <div className="qtext">{title}</div>
      <ul className="cc-list">{plan.rows.map(row => {
        const pick = pickOf(row), open = editing === row.taskId, problem = pick.provider === plan.agent.provider ? '' : problemOf(stateOf(pick.provider)), label = aiText(snap, pick), gone = !problem && modelGone(snap, pick);
        return (
          <li key={row.taskId} className="cc-row">
            <span className="cc-task"><b>#{row.number} {row.title}</b>{[row.waits ? full : '', reason(row)].filter(Boolean).map(text => <small key={text}>{text}</small>)}{problem ? <small className="cc-bad" role="alert">{t`${aiName(kindOf(pick))}: ${problem}. Pick another AI.`}</small> : null}{gone ? <small className="cc-bad" role="alert">{t`${aiName(kindOf(pick))} does not offer this model now. Pick another one.`}</small> : null}</span>
            <button type="button" className="btn small cc-ai" aria-expanded={open} aria-label={t`AI for #${row.number}: ${label}`} disabled={sending} onClick={() => setEditing(open ? '' : row.taskId)}><AiLogo id={pick.provider} size={14} />{label}<svg className="cc-caret" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></button>
            {open ? <Change snap={snap} id={row.number} pick={pick} own={plan.agent.provider} stateOf={stateOf} onChange={next => setChanged(current => ({ ...current, [row.taskId]: next }))} /> : null}
          </li>
        );
      })}</ul>
      {plan.kept?.length ? <p className="cc-note">{t`${name} keeps ${plan.kept.map(task => `#${task.number}`).join(', ')}: it works on it now.`}</p> : null}
      <p className="cc-note">{plan.why ? `${t`${plan.by} proposes it:`} ${plan.why.replace(/[.\s]+$/, '')}. ` : `${t`${plan.by} proposes it.`} `}{t`Uses about ${plan.count + 1} times one agent.`}</p>
      {other.length ? <Missing rows={other} names={known.data?.claudeOnly || []} /> : null}
      <div className="row">
        <button type="submit" className="send-btn wide qsend" disabled={sending || blocked}>{plan.count === 1 ? t('Start the clone') : t`Start ${plan.count} clones`}</button>
        <button type="button" className="btn small" disabled={sending} onClick={() => void answer('decline')}>{t('Not now')}</button>
      </div>
      <div className="qreply" onSubmit={event => event.stopPropagation()}><Composer embedded chatKey={`ask:${item.id}`} commands={[]} disabled={sending} onSend={reply} placeholder={t('Not this way? Tell the agent what you want…')} /></div>
    </form>
  );
}

const NAMES = 6;
function Missing({ rows, names }: { rows: Row[]; names: string[] }) {
  const tasks = rows.map(row => `#${row.number}`).join(', ');
  return (
    <details className="cc-missing"><summary>{rows.length === 1 ? t`${tasks} runs on another AI: what it does not get` : t`${tasks} run on another AI: what they do not get`}</summary>
      <p><b>{t('Gets')}</b> {t('Memory, rules, lessons, playbook, the task and its own folder.')}</p>
      <p><b>{t('Does not get')}</b> {t('The talk so far, files already read, unfinished thinking.')}</p>
      {names.length ? <p><b>{t('Only on Claude Code')}</b> {names.slice(0, NAMES).join(', ')}{names.length > NAMES ? ` ${t`and ${names.length - NAMES} more`}` : ''}</p> : null}
    </details>
  );
}

function Change({ snap, id, pick, own, stateOf, onChange }: { snap?: Snapshot; id: string; pick: AiPick; own: string; stateOf: (provider: string) => AiState | undefined; onChange: (pick: AiPick) => void }) {
  const kind = kindOf(pick), choices = choicesFor(snap, kind), efforts = effortsOf(choices, pick.model), local = choicesFor(snap, LOCAL).models.some(model => isLocalId(model.id));
  const ais: PickItem[] = ['claude', 'codex', 'gemini', 'openrouter', ...(local ? [LOCAL] : [])].map(value => {
    const problem = value === own || value === LOCAL ? '' : problemOf(stateOf(value));
    return { value, label: aiName(value), hint: problem || undefined, disabled: Boolean(problem) };
  });
  const usesDefault = choices.models.some(model => model.id === 'default');
  const chooseAi = (value: string) => onChange({ provider: sentProvider(value), model: value === LOCAL ? choicesFor(snap, LOCAL).models[0]?.id || '' : '', effort: value !== LOCAL && choicesFor(snap, value).efforts.includes(pick.effort) ? pick.effort : '' });
  const chooseModel = (model: string) => onChange({ ...pick, model, effort: effortsOf(choices, model).includes(pick.effort) ? pick.effort : '' });
  return (
    <div className="cc-change">
      <div className="set-row"><div className="set-label">{t('AI')}</div><Picker id={`cc-ai-${id}`} field={false} label={t('AI')} value={kind} items={ais} onChange={chooseAi} /></div>
      <div className="set-row"><div className="set-label" id={`cc-model-name-${id}`}>{t('Model')}</div><ModelPick key={kind} id={`cc-model-${id}`} labelId={`cc-model-name-${id}`} field={false} ai={sentProvider(kind)} aiLabel={aiName(kind)} value={pick.model || (usesDefault ? 'default' : '')} models={choices.models} error={choices.modelsError} lead={usesDefault || kind === LOCAL ? [] : [{ value: '', label: t('Default') }]} onChange={chooseModel} /></div>
      {efforts.length ? <div className="set-row"><div className="set-label">{t('Effort')}</div><div className="set-seg" role="radiogroup" aria-label={t('Effort')}>{efforts.map(level => <button key={level} type="button" role="radio" aria-checked={pick.effort === level} className={pick.effort === level ? 'on' : ''} title={EFFORT_HINT[level]} onClick={() => onChange({ ...pick, effort: level })}>{EFFORT_LABEL[level] || level}</button>)}</div></div> : null}
    </div>
  );
}
