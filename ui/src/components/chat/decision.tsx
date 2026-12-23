import { FileCard, SignInCard, type CardItem } from './cards';
import { useRef, useState } from 'react';
import { answerNow, answerWithFeedback } from '../../lib/answer';
import { Composer, seedFiles } from './composer';
import { t } from '../../lib/i18n';
import { dropAskDraft, useAskForm, type Question } from '../../lib/ask-form';
import type { Interaction } from '../../lib/chat';
import { markdown } from '../../lib/rich';
import { useUi } from '../../lib/ui-store';
import { useTaskUi } from '../../lib/task-store';

// A question or an approval an agent is waiting on, answered right in the chat.
export function DecisionCard({ item, runTitle, note = '', onDone }: { item: Interaction; runTitle: string; note?: string; onDone: () => void }) {
  const say = useUi(state => state.say);
  const request = item.request || {}, form = useAskForm(item), { questions, picks, step, setStep, set, setPicks, answerOf, typed } = form;
  const [sending, setSending] = useState(false), single = questions.length < 2, card = useRef<HTMLFormElement>(null);
  useState(() => { if (single) seedFiles(`ask:${item.id}`, form.files()); });
  const ask = item.kind !== 'approval', slides = ask && questions.length > 1;
  // One question that only wants words: the message box is the whole answer, so nothing else sends it.
  const only = ask && questions.length === 1 && !request.questions?.length ? questions[0].field : null;
  const words = Boolean(only) && ['string', undefined].includes(only!.type) && !only!.options?.length && !only!.enum?.length;
  const detail = ask ? null : request.command || request.input || null;
  const done = () => { dropAskDraft(item.id); onDone(); };

  if (item.kind === 'file' || item.kind === 'terminal') return <ClassicCard item={item} />;
  if (item.kind === 'review' || item.memoryCheck?.items?.length) {
    return <div className="qcard"><div className="qtitle">{item.title || ''}</div><div className="row"><a className="btn small primary" href={`#/inbox?id=${encodeURIComponent(item.id)}`} onClick={() => useTaskUi.getState().set({ picked: item.id, nyOpen: true })}>{t('Open in Needs you')}</a></div></div>;
  }

  async function answer(decision: 'accept' | 'decline' | 'always') {
    if (decision !== 'decline') {
      const missing = form.missing(!ask);
      if (missing >= 0) {
        setStep(missing); say(ask ? t('Answer this one first, or press Skip.') : t('Answer this one first.'), true);
        if (!ask) card.current?.querySelectorAll('.qfield')[missing]?.querySelector<HTMLElement>('button,input')?.focus();
        return;
      }
    }
    setSending(true);
    // Words and files given on the Needs you page before the person came here go along too.
    const feedback = decision === 'decline' ? '' : form.feedback(), files = form.files();
    if (await answerNow(item, decision, { ...typed(), ...(feedback ? { feedback } : {}), ...(files.length ? { files } : {}) })) done();
    setSending(false);
  }
  // The chat's own message box under the card (L660): words, pasted or dropped pictures and files go to the agent with the answer.
  async function reply(text: string, files: string[]) {
    if (!text.trim() && !files.length) return false;
    setSending(true);
    // One question shares its box with the Needs you page, so its files are in it already; with several, each had its own.
    const sent = await answerWithFeedback(item, [form.feedback(), text.trim()].filter(Boolean).join('\n'), single ? files : [...new Set([...form.files(), ...files])], typed());
    setSending(false); if (sent) done();
    return sent;
  }

  // The classic card (public/chat.js decisionCard): same markup and classes.
  const fieldView = ({ key, field }: Question) => {
    const options = (field.options || (field.enum || []).map(label => ({ label, description: '' }))).slice(0, 8);
    const value = answerOf(key);
    const picked = picks[key] || [];
    const pick = (label: string) => setPicks(key, field.multiSelect ? (picked.includes(label) ? picked.filter(item => item !== label) : [...picked, label]) : [label]);
    return (
      <label className="qfield" key={key}>
        <span>{field.title || key}</span>
        {options.length && field.type !== 'boolean' ? <div className="sugg" data-multi={field.multiSelect ? 1 : 0}>{options.map((option, index) => <button key={option.label} type="button" className={`sugg-chip${picked.includes(option.label) ? ' on' : ''}`} aria-pressed={picked.includes(option.label)} onClick={() => pick(option.label)}><span className="num" aria-hidden="true">{picked.includes(option.label) ? '✓' : index + 1}</span><span className="txt"><b>{option.label}</b>{option.description ? <small>{option.description}</small> : null}</span></button>)}<div className="sugg-other">{t('Or type your own answer below')}</div></div> : null}
        {field.type === 'boolean' ? (
          <div className="seg">
            <button type="button" className={value === 'true' ? 'on' : ''} onClick={() => set(key, 'true')}>{t('Yes')}</button>
            <button type="button" className={value === 'false' ? 'on' : ''} onClick={() => set(key, 'false')}>No</button>
          </div>
        ) : slides || ['number', 'integer'].includes(field.type || '') ? (
          <input className="qinput" type={['number', 'integer'].includes(field.type || '') ? 'number' : 'text'} value={value} placeholder={t('Type your answer…')} autoComplete="off" onChange={event => set(key, event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (slides && step < questions.length - 1) setStep(step + 1); else void answer('accept'); } }} />
        ) : null}
      </label>
    );
  };
  const progress = slides ? <><span className="qcount">{t`Question ${step + 1} of ${questions.length}`}</span><span className="qdots" aria-hidden="true">{questions.map((_, index) => <i key={index} className={index === step ? 'on' : index < step ? 'done' : ''} />)}</span></> : null;

  const skip = <button type="button" className="btn small" disabled={sending} onClick={() => void answer('decline')}>{ask ? t('Skip') : t('Decline')}</button>;
  const label = words && only!.title && ![questions[0].key, 'Your answer', item.title].includes(only!.title) ? only!.title : '';

  return (
    <form ref={card} data-feature="decision" className={`card ask qcard${slides ? ' sliding' : ''}${words ? ' words' : ''}`} onSubmit={event => { event.preventDefault(); void answer('accept'); }} aria-busy={sending} noValidate={slides}>
      <div className="qhead"><span className="qdot" />{ask ? (slides ? progress : t('Question')) : t('Needs your OK')} · {runTitle}</div>
      {note ? <p className="qnote">{note}</p> : null}
      <div className="qtext md" dangerouslySetInnerHTML={{ __html: markdown(String(item.title || '').replace(/mcp__[a-z0-9_]+?__/gi, '')) }} />
      {detail ? <pre>{typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2).slice(0, 1500)}</pre> : null}
      {slides ? <div className="qslider">{questions.map((question, index) => <div key={question.key} className={`qslide${index === step ? ' on' : ''}`}>{fieldView(question)}</div>)}</div> : words ? (label ? <div className="qfield"><span>{label}</span></div> : null) : questions.map(fieldView)}
      {words ? null : <div className="row">
        {slides ? <><button type="button" className="btn small qback" hidden={!step} onClick={() => setStep(step - 1)}>{t('Back')}</button><button type="button" className="send-btn wide qnext" hidden={step >= questions.length - 1} onClick={() => setStep(step + 1)}>{t('Next')}</button></> : null}
        <button type="submit" className="send-btn wide qsend" hidden={slides && step < questions.length - 1} disabled={sending}>{ask ? (questions.length > 1 ? t('Send answers') : t('Send')) : t('Approve once')}</button>
        {request.allowAlways ? <button type="button" className="btn small" disabled={sending} onClick={() => void answer('always')}>{t('Always allow for this run')}</button> : null}
        {skip}
        {slides ? <small className="qhint">{t('Pick an answer or type one · Enter for next')}</small> : null}
      </div>}
      <div className="qreply" onSubmit={event => event.stopPropagation()}>
        <Composer embedded chatKey={`ask:${item.id}`} commands={[]} disabled={sending} onSend={reply} onRemove={form.takeOut}
          placeholder={ask ? t('Write your answer…') : t('Not this way? Tell the agent what you want…')} />
      </div>
      {words ? <div className="row">{skip}</div> : null}
    </form>
  );
}

// A file to fill in, or a command to run or sign in with: the classic cards, redrawn when what they hold changes.
function ClassicCard({ item }: { item: Interaction }) {
  return <div className="md-in">{item.kind === 'file' ? <FileCard item={item as CardItem} /> : <SignInCard item={item as CardItem} />}</div>;
}
