import { useState } from 'react';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import type { Field, Interaction } from '../../lib/chat';
import { markdown } from '../../lib/rich';
import { useUi } from '../../lib/ui-store';

type Question = { key: string; field: Field; required: boolean };

// A question or an approval an agent is waiting on, answered right in the chat.
export function DecisionCard({ item, runTitle, onDone }: { item: Interaction; runTitle: string; onDone: () => void }) {
  const say = useUi(state => state.say);
  const request = item.request || {}, properties = request.requestedSchema?.properties || {}, required = request.requestedSchema?.required || [];
  const questions: Question[] = [
    ...Object.entries(properties).map(([key, field]) => ({ key, field, required: required.includes(key) })),
    ...(request.questions || []).map(question => ({ key: question.id || question.question, field: { type: 'string', title: question.question, options: question.options, multiSelect: question.multiSelect }, required: true })),
  ];
  const [values, setValues] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0);
  const [sending, setSending] = useState(false);
  const ask = item.kind !== 'approval', slides = ask && questions.length > 1;
  const detail = ask ? null : request.command || request.input || null;
  const set = (key: string, value: string) => setValues(current => ({ ...current, [key]: value }));

  if (item.kind === 'review' || item.kind === 'file' || item.kind === 'terminal') {
    return <div className="card ask"><div className="ask-head"><i className="dot waiting" aria-hidden="true" />{t('Needs you')} · {runTitle}</div><div className="md" dangerouslySetInnerHTML={{ __html: markdown(item.title || '') }} /><div className="actions"><a className="btn small primary" href="/?classic=1#/inbox">{t('Open in the classic look')}</a></div></div>;
  }

  async function answer(decision: 'accept' | 'decline' | 'always') {
    if (decision !== 'decline') {
      const missing = questions.findIndex(question => question.required && !values[question.key]);
      if (missing >= 0) { setStep(missing); say(t('Answer this one first, or press Skip.'), true); return; }
    }
    const content: Record<string, unknown> = {};
    for (const { key, field } of questions) {
      const value = values[key]; if (value === undefined || value === '') continue;
      content[key] = field.type === 'boolean' ? value === 'true' : ['number', 'integer'].includes(field.type || '') ? Number(value) : value;
    }
    setSending(true);
    try {
      await api(`/interactions/${encodeURIComponent(item.id)}/answer`, { method: 'POST', data: { action: decision === 'always' ? 'accept' : decision, content: decision === 'always' ? { ...content, always: true } : content } });
      say(decision === 'decline' ? t('Declined.') : t('Sent to the agent.'));
      onDone();
    } catch (error) { say((error as Error).message, true); }
    finally { setSending(false); }
  }

  const fieldView = ({ key, field }: Question) => {
    const options = (field.options || (field.enum || []).map(label => ({ label, description: '' }))).slice(0, 8);
    const value = values[key] || '';
    const picked = value.split(', ').filter(Boolean);
    const pick = (label: string) => set(key, field.multiSelect ? (picked.includes(label) ? picked.filter(item => item !== label) : [...picked, label]).join(', ') : label);
    return (
      <div className="qfield" key={key}>
        <span className="qlabel">{field.title || key}</span>
        {field.type === 'boolean' ? (
          <div className="seg" role="group">
            <button type="button" aria-pressed={value === 'true'} onClick={() => set(key, 'true')}>{t('Yes')}</button>
            <button type="button" aria-pressed={value === 'false'} onClick={() => set(key, 'false')}>{t('No')}</button>
          </div>
        ) : (
          <>
            {options.length ? <div className="sugg">{options.map((option, index) => <button key={option.label} type="button" className={`sugg-chip${picked.includes(option.label) ? ' on' : ''}`} aria-pressed={picked.includes(option.label)} onClick={() => pick(option.label)}><span className="num">{index + 1}</span><span><b>{option.label}</b>{option.description ? <small>{option.description}</small> : null}</span></button>)}</div> : null}
            <input className="input" type={['number', 'integer'].includes(field.type || '') ? 'number' : 'text'} value={options.some(option => picked.includes(option.label)) ? '' : value} placeholder={options.length ? t('Or type your own answer') : t('Type your answer…')} autoComplete="off" onChange={event => set(key, event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (slides && step < questions.length - 1) setStep(step + 1); else void answer('accept'); } }} />
          </>
        )}
      </div>
    );
  };

  return (
    <form className="card ask" onSubmit={event => { event.preventDefault(); void answer('accept'); }} aria-busy={sending}>
      <div className="ask-head"><i className="dot waiting" aria-hidden="true" />{ask ? (slides ? t`Question ${step + 1} of ${questions.length}` : t('Question')) : t('Needs your OK')} · {runTitle}</div>
      <div className="md" dangerouslySetInnerHTML={{ __html: markdown(String(item.title || '').replace(/mcp__[a-z0-9_]+?__/gi, '')) }} />
      {detail ? <pre className="ask-detail">{typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2).slice(0, 1500)}</pre> : null}
      {slides ? fieldView(questions[step]) : questions.map(fieldView)}
      <div className="actions">
        {slides && step > 0 ? <button type="button" className="btn small" onClick={() => setStep(step - 1)}>{t('Back')}</button> : null}
        {slides && step < questions.length - 1
          ? <button type="button" className="btn small primary" onClick={() => setStep(step + 1)}>{t('Next')}</button>
          : <button type="submit" className="btn small primary" disabled={sending}>{ask ? (questions.length > 1 ? t('Send answers') : t('Send')) : t('Approve once')}</button>}
        {request.allowAlways ? <button type="button" className="btn small" disabled={sending} onClick={() => void answer('always')}>{t('Always allow for this run')}</button> : null}
        <button type="button" className="btn small quiet" disabled={sending} onClick={() => void answer('decline')}>{ask ? t('Skip') : t('Decline')}</button>
      </div>
    </form>
  );
}
