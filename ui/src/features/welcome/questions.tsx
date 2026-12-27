import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { LanguagePick } from '../../components/language-pick';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { AiStep, Chevron, useAi } from './ai-step';
import { LogoTile } from './logo';
import { EASE, RISE } from './motion';
import { RexCore } from '../../classic/av';
import { Preview } from './preview';
import { deskNow, keepWelcome, type Ending, type Welcomed } from './store';
import { OWN, WORK, ownJob, workOf, type Job } from './work';
import './questions.css';

type Step = 'who' | 'job' | 'ai';
const STEPS: Step[] = ['who', 'job', 'ai'];
const card = (index: number) => ({ custom: index, variants: RISE, initial: 'hidden', animate: 'shown', whileTap: { scale: 0.975 } });
const Icon = ({ d, size = 27 }: { d: string; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const kept = () => (deskNow() as { welcome?: Welcomed | null } | undefined)?.welcome;

/** The three questions of a new desk. only 'ai': this computer only needs its AI. The place comes back from the saved answers. */
export default function Questions({ only, done }: { only: '' | 'ai'; done: (end: Ending) => void }) {
  const person = (useSnapshot().data as { person?: string } | undefined)?.person || '', say = useUi(state => state.say);
  const [from] = useState(() => kept() || null);
  const [step, setStep] = useState<Step>(() => only ? 'ai' : !from?.work ? 'who' : !from.job ? 'job' : 'ai');
  const [work, setWork] = useState(from?.work || ''), [own, setOwn] = useState(from?.own || '');
  const chosen = workOf(work), jobs = chosen.jobs;
  const [job, setJob] = useState<Job | null>(() => from?.job ? workOf(from.work).jobs.find(item => item.say === from.job) || ownJob(from.job) : null);
  const [peek, setPeek] = useState(0), [touched, setTouched] = useState(false), [typing, setTyping] = useState(false), [text, setText] = useState('');
  const [hover, setHover] = useState<number | 'own'>(0), [words, setWords] = useState(''), [pin, setPin] = useState<[number, number] | null>(null);
  const over = useRef(false), page = useRef<HTMLDivElement>(null);

  const end = (look: boolean) => {
    if (over.current) return;
    over.current = true;
    done({ work: work || 'own', own, say: look || only ? '' : job?.say || '', look });
  };
  const ai = useAi(step === 'ai', () => end(false));
  const leave = () => { void ai.leave().catch(error => say((error as Error).message, true)).finally(() => end(true)); };

  // Until somebody points at a card, the picture walks through the kinds of work by itself.
  useEffect(() => {
    if (step !== 'who' || touched || typing) return undefined;
    const timer = setInterval(() => setPeek(now => (now + 1) % WORK.length), 2600);
    return () => clearInterval(timer);
  }, [step, touched, typing]);

  const save = (patch: Parameters<typeof keepWelcome>[0]) => void keepWelcome(patch).catch(error => say((error as Error).message, true));
  const go = (next: Step) => { setPin(null); setStep(next); };
  const answerWork = (id: string, said: string) => {
    setWork(id); setOwn(said); setJob(null); setHover(0); setWords(''); setTyping(false);
    save({ work: id, own: said, job: '' });
    go('job');
  };
  const answerJob = (next: Job) => { setJob(next); save({ job: next.say }); go('ai'); };
  const back = () => {
    if (step === 'ai') { ai.cancel(); setHover(Math.max(0, jobs.findIndex(item => item.label === job?.label))); go('job'); return; }
    const at = WORK.findIndex(item => item.id === work);
    if (at >= 0) { setPeek(at); setTouched(true); }
    go('who');
  };
  // An opening row must not move what stands above it: the page stops centring once an AI is picked.
  const holdPlace = () => {
    const parts = page.current?.querySelectorAll<HTMLElement>(':scope > section, :scope > .wlq-side');
    if (step === 'ai' && !pin && parts?.[1]) setPin([parts[0]!.offsetTop, parts[1].offsetTop]);
  };
  // The new question takes the focus, so a keyboard and a screen reader are on it.
  const heading = useCallback((node: HTMLHeadingElement | null) => {
    if (!node) return;
    node.closest('.wlc')!.scrollTop = 0;
    node.focus({ preventScroll: true });
  }, []);

  const at = STEPS.indexOf(step) + 1;
  const [title, sub] = step === 'who' ? [person ? t`What do you do, ${person}?` : t('What do you do?'), t('I set up your desk for it. You can change it any time.')]
    : step === 'job' ? [t('What should I do first?'), t('Pick one. I ask you a few short questions, then I start.')]
      : [t('Which AI do you use?'), t('I think with it. You sign in on its own page, we never see your password.')];
  const picked = step === 'who' ? WORK[peek]!.jobs[0]! : step === 'job' ? (hover === 'own' ? words.trim() ? ownJob(words.trim()) : jobs[0]! : jobs[hover]!) : job || jobs[0]!;
  const status = step !== 'ai' ? t('Working for you') : ai.job?.state === 'ok' ? t('Ready to start') : t('Needs an AI to think with');

  const who = typing ? (
    <form className="wlq-own" onSubmit={event => { event.preventDefault(); if (text.trim()) answerWork(OWN.id, text.trim()); }}>
      <label className="wlq-label" htmlFor="wlq-own">{t('Your work, in a few words')}</label>
      <input id="wlq-own" autoFocus maxLength={120} value={text} onChange={event => setText(event.target.value)} placeholder={t('I run a small music school')} />
      <div><button type="button" className="btn quiet" onClick={() => setTyping(false)}>{t('Back')}</button><button type="submit" className="btn primary" disabled={!text.trim()}>{t('Continue')}</button></div>
    </form>
  ) : (
    <div className="wlq-who">
      {WORK.map((item, index) => (
        <motion.button key={item.id} type="button" {...card(index)} className={`wlq-card${touched && peek === index ? ' on' : ''}`}
          onPointerEnter={() => { setTouched(true); setPeek(index); }} onFocus={() => { setTouched(true); setPeek(index); }} onClick={() => answerWork(item.id, '')}>
          <Icon d={item.icon} /><b>{item.name}</b>
        </motion.button>
      ))}
      <motion.button type="button" {...card(WORK.length)} className="wlq-card" onClick={() => setTyping(true)}><Icon d="M5.5 12h.01M12 12h.01M18.5 12h.01" /><b>{t('Something else')}</b></motion.button>
    </div>
  );
  const first = (
    <div className="wlq-list">
      {jobs.map((item, index) => (
        <motion.button key={item.label} type="button" {...card(index)} className={`wlq-row wlq-job${hover === index ? ' on' : ''}`} onPointerEnter={() => setHover(index)} onFocus={() => setHover(index)} onClick={() => answerJob(item)}>
          <b>{item.label}</b><Chevron />
        </motion.button>
      ))}
      <motion.form custom={3} variants={RISE} initial="hidden" animate="shown" className="wlq-say" onSubmit={event => { event.preventDefault(); if (words.trim()) answerJob(ownJob(words.trim())); }}>
        <span><label className="wlq-label" htmlFor="wlq-say">{t('Or say it in your own words')}</label>
          <input id="wlq-say" maxLength={300} value={words} onFocus={() => setHover('own')} onChange={event => { setWords(event.target.value); setHover('own'); }} /></span>
        <button type="submit" aria-label={t('Go on')} disabled={!words.trim()}><Icon d="M12 19V5M6 11l6-6 6 6" size={18} /></button>
      </motion.form>
    </div>
  );

  return (
    <motion.div className="wlc" data-feature="welcome" exit={{ opacity: 0 }} layoutScroll>
      <div className={`wlq${pin ? ' wlq-pinned' : ''}`} ref={page}>
        <div className="wlq-lang"><LanguagePick label={t('Language')} /></div>
        <section style={pin ? { marginTop: pin[0] } : undefined} onClickCapture={holdPlace}>
          <div className="wlq-top">
            <LogoTile lit={only ? 3 : at} label={only ? t('Rex Desk') : t`Step ${at} of 3`} />
            <span className="wlq-by"><span aria-hidden="true"><RexCore /></span>{t('Rex Agent')}</span>
          </div>
          <AnimatePresence mode="wait">
            <motion.div key={step + (typing ? '-own' : '')} data-step={step} initial={{ opacity: 0, x: 26 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -26 }} transition={{ duration: 0.24, ease: EASE }}>
              <h1 className="wlq-h" tabIndex={-1} ref={typing ? undefined : heading}>{title}</h1>
              <p className="wlq-sub">{sub}</p>
              {step === 'who' ? who : step === 'job' ? first : <AiStep ai={ai} />}
            </motion.div>
          </AnimatePresence>
          <div className="wlq-foot">
            {!only && step !== 'who' ? <button type="button" className="btn quiet" disabled={ai.connected} onClick={back}>{t('Back')}</button> : <span />}
            <button type="button" className="btn quiet" disabled={ai.connected} onClick={leave}>{only ? t('Later') : t('Look around first')}</button>
          </div>
        </section>
        <div className="wlq-side" style={pin ? { marginTop: pin[1] } : undefined}>
          <Preview job={picked} me={step === 'who' ? WORK[peek]!.name : ''} ai={step === 'ai' ? ai.ai : ''} fast={step !== 'who'} status={status} />
        </div>
      </div>
    </motion.div>
  );
}
