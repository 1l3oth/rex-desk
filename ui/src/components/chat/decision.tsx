import { fileCard, signInCard, useCards } from '../../classic/cards';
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

  if (item.kind === 'file' || item.kind === 'terminal') return <ClassicCard item={item} />;
  if (item.kind === 'review') {
    return <div className="qcard"><div className="qtitle">{item.title || ''}</div><div className="row"><a className="btn small primary" href="#/inbox">{t('Open in Needs you')}</a></div></div>;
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

  // The classic card (public/chat.js decisionCard): same markup and classes.
  const fieldView = ({ key, field }: Question) => {
    const options = (field.options || (field.enum || []).map(label => ({ label, description: '' }))).slice(0, 8);
    const value = values[key] || '';
    const picked = value.split(', ').filter(Boolean);
    const pick = (label: string) => set(key, field.multiSelect ? (picked.includes(label) ? picked.filter(item => item !== label) : [...picked, label]).join(', ') : label);
    return (
      <label className="qfield" key={key}>
        <span>{field.title || key}</span>
        {options.length && field.type !== 'boolean' ? <div className="sugg" data-multi={field.multiSelect ? 1 : 0}>{options.map((option, index) => <button key={option.label} type="button" className={`sugg-chip${picked.includes(option.label) ? ' on' : ''}`} onClick={() => pick(option.label)}><span className="num">{index + 1}</span><span className="txt"><b>{option.label}</b>{option.description ? <small>{option.description}</small> : null}</span></button>)}<div className="sugg-other">{t('Or type your own answer below')}</div></div> : null}
        {field.type === 'boolean' ? (
          <div className="seg">
            <button type="button" className={value === 'true' ? 'on' : ''} onClick={() => set(key, 'true')}>{t('Yes')}</button>
            <button type="button" className={value === 'false' ? 'on' : ''} onClick={() => set(key, 'false')}>No</button>
          </div>
        ) : (
          <input className="qinput" type={['number', 'integer'].includes(field.type || '') ? 'number' : 'text'} value={value} placeholder={t('Type your answer…')} autoComplete="off" onChange={event => set(key, event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (slides && step < questions.length - 1) setStep(step + 1); else void answer('accept'); } }} />
        )}
      </label>
    );
  };
  const progress = slides ? <><span className="qcount">{t`Question ${step + 1} of ${questions.length}`}</span><span className="qdots" aria-hidden="true">{questions.map((_, index) => <i key={index} className={index === step ? 'on' : index < step ? 'done' : ''} />)}</span></> : null;

  return (
    <form className={`card ask qcard${slides ? ' sliding' : ''}`} onSubmit={event => { event.preventDefault(); void answer('accept'); }} aria-busy={sending} noValidate={slides}>
      <div className="qhead"><span className="qdot" />{ask ? (slides ? progress : t('Question')) : t('Needs your OK')} · {runTitle}</div>
      <div className="qtext md" dangerouslySetInnerHTML={{ __html: markdown(String(item.title || '').replace(/mcp__[a-z0-9_]+?__/gi, '')) }} />
      {detail ? <pre>{typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2).slice(0, 1500)}</pre> : null}
      {slides ? <div className="qslider">{questions.map((question, index) => <div key={question.key} className={`qslide${index === step ? ' on' : ''}`}>{fieldView(question)}</div>)}</div> : questions.map(fieldView)}
      <div className="row">
        {slides ? <><button type="button" className="btn small qback" hidden={!step} onClick={() => setStep(step - 1)}>{t('Back')}</button><button type="button" className="send-btn wide qnext" hidden={step >= questions.length - 1} onClick={() => setStep(step + 1)}>{t('Next')}</button></> : null}
        <button type="submit" className="send-btn wide qsend" hidden={slides && step < questions.length - 1} disabled={sending}>{ask ? (questions.length > 1 ? t('Send answers') : t('Send')) : t('Approve once')}</button>
        {request.allowAlways ? <button type="button" className="btn small" disabled={sending} onClick={() => void answer('always')}>{t('Always allow for this run')}</button> : null}
        <button type="button" className="btn small" disabled={sending} onClick={() => void answer('decline')}>{ask ? t('Skip') : t('Decline')}</button>
        {slides ? <small className="qhint">{t('Pick an answer or type one · Enter for next')}</small> : null}
      </div>
    </form>
  );
}

// A file to fill in, or a command to run or sign in with: the classic cards, redrawn when what they hold changes.
function ClassicCard({ item }: { item: Interaction }) {
  useCards((state: { n: number }) => state.n);
  return <div className="md-in" dangerouslySetInnerHTML={{ __html: item.kind === 'file' ? fileCard(item) : signInCard(item) }} />;
}
