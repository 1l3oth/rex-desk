import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { SVG } from '../../classic/icons';
import { nav } from '../../classic/open';
import { ICONS, Pop } from '../../components/controls';
import { api } from '../../lib/api';
import { mainRun } from '../../lib/chat';
import { t } from '../../lib/i18n';
import { queryClient, stateQuery, useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { beginFirstJob, makeHabit, useFirstJob } from './first-job';
import { FirstJobNote } from './starters';
import { keepWelcome, useWelcome, type Mark, type Welcomed } from './store';
import { workOf, type Work } from './work';
import './week.css';

const ROWS: [Mark, string][] = [['job', t('Your first job')], ['agent', t('Your own agent')], ['phone', t('Rex Desk on your phone')], ['daily', t('A job that runs by itself')]];
const failed = (error: Error) => useUi.getState().say(error.message, true);

// asked: brought back with /setup, so a finished card stays until the person closes it.
const useWeek = create<{ asked: boolean }>(() => ({ asked: false }));
export const showWeek = () => { useWeek.setState({ asked: true }); void keepWelcome({ closed: false }).catch(failed); };
const shows = (welcome?: Welcomed | null) => Boolean(welcome?.began && !welcome.closed);
export const useWeekShows = () => shows(useSnapshot().data?.welcome);

async function party(count: number) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const { default: confetti } = await import('canvas-confetti');
  // It reads hex colours only; a canvas turns a token of any look into one.
  const paint = document.createElement('canvas').getContext('2d'), css = getComputedStyle(document.documentElement);
  if (!paint) return;
  const colors = ['--accent', '--good', '--warn', '--ink'].map(token => { paint.fillStyle = css.getPropertyValue(token).trim(); return String(paint.fillStyle); });
  const canvas = document.createElement('canvas');
  canvas.className = 'wlw-party';
  document.body.append(canvas);
  // No worker: it would come from a blob, which the page's safety rule refuses.
  const { create } = confetti as unknown as { create: (on: HTMLCanvasElement, options: { resize: boolean }) => typeof confetti };
  await create(canvas, { resize: true })({ particleCount: count, spread: 76, startVelocity: 38, origin: { x: 0.56, y: 0.5 }, colors });
  canvas.remove();
}

/** "Your first week", the small card in the side list. Always mounted, so a first job that waits for the free AI starts from here. */
export function WeekCard() {
  const snap = useSnapshot().data as (ReturnType<typeof useSnapshot>['data'] & { kept?: boolean; config?: { name?: string } }) | undefined;
  const welcome = snap?.welcome, stage = useWelcome(state => state.stage), error = useFirstJob(state => state.error);
  const due = Boolean(welcome?.began && welcome.job && !welcome.started && !welcome.list.job && !snap?.kept && stage !== 'questions');
  useEffect(() => {
    if (!due || error) return;
    void beginFirstJob();
    const timer = setInterval(() => void beginFirstJob(), 4000);
    return () => clearInterval(timer);
  }, [due, error]);
  // The first job done: once, seen as it happens, so never again after a reload.
  const had = useRef<boolean | undefined>(undefined), done = welcome && !snap?.kept ? welcome.list.job : undefined;
  const all = Boolean(welcome && Object.values(welcome.list).every(Boolean));
  useEffect(() => { if (done && had.current === false && !all) void party(70); if (done !== undefined) had.current = done; }, [done, all]);
  if (!welcome || !shows(welcome)) return null;
  const busy = Boolean(welcome.started && ['queued', 'starting', 'running'].includes(mainRun(snap)?.state || ''));
  return <Card welcome={welcome} name={snap?.config?.name || ''} busy={busy} />;
}

function Card({ welcome, name, busy }: { welcome: Welcomed; name: string; busy: boolean }) {
  const card = useRef<HTMLElement>(null), rows = useRef<Partial<Record<Mark, HTMLButtonElement | null>>>({}), asked = useWeek(state => state.asked);
  const [open, setOpen] = useState<Mark | ''>(''), { list } = welcome, count = ROWS.filter(([id]) => list[id]).length, all = count === ROWS.length;
  useEffect(() => {
    if (!all || asked) return;
    setOpen('');
    void party(170);
    const timer = setTimeout(() => void keepWelcome({ closed: true }).catch(failed), 2600);
    return () => clearTimeout(timer);
  }, [all, asked]);
  const close = () => { const row = open && rows.current[open]; setOpen(''); if (row) requestAnimationFrame(() => { if (document.activeElement === document.body) row.focus(); }); };
  const press = (id: Mark) => { if (id === 'job') nav.open?.('main'); else setOpen(open === id ? '' : id); };
  const shut = () => { useWeek.setState({ asked: false }); void keepWelcome({ closed: true }).catch(failed); };
  return (
    <section ref={card} data-spot="week" data-feature="first-week" className="wlw-card" aria-label={t('Your first week')}>
      <header>
        <span className="wlw-logo" aria-hidden="true">{ROWS.map(([id]) => <i key={id} className={list[id] ? 'on' : ''} />)}</span>
        <b aria-live="polite">{all ? (name ? t`All set, ${name}` : t('All set')) : t('Your first week')}</b>
        <span className="wlw-count">{t`${count} of 4`}</span>
        <button type="button" className="ctl icon wlw-close" aria-label={t('Close')} title={t('Close. Type /setup to open it again.')} onClick={shut}>{ICONS.cross}</button>
      </header>
      {ROWS.map(([id, label]) => <button key={id} ref={node => { rows.current[id] = node; }} type="button" data-mark={id} className={`wlw-row${list[id] ? ' ok' : ''}`} disabled={list[id]} aria-haspopup={id === 'job' ? undefined : 'dialog'} aria-expanded={id === 'job' ? undefined : open === id} onClick={() => press(id)}>
        <i role="img" aria-label={list[id] ? t('Done') : t('Not done yet')} className={id === 'job' && busy && !list[id] ? 'busy' : ''}>{list[id] ? TICK : null}</i><span>{label}</span>
      </button>)}
      <FirstJobNote />
      {open && !list[open] ? <Pop from={card} beside title={ROWS.find(([id]) => id === open)![1]} close={close} className="wlw-pop"><Ask key={open} id={open} work={workOf(welcome.work)} close={close} /></Pop> : null}
    </section>
  );
}

const TICK = <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5" /></svg>;
const CLOCK = <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 7v5l3.5 2M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z" /></svg>;

// A developer's agent needs their project, so Rex Agent makes it with them.
async function makeAgent(work: Work) {
  const { name, job } = work.agent;
  if (work.id === 'developer') {
    await api('/specialists/main/say', { method: 'POST', data: { text: `Make my own agent for my code project. Name it "${name}". Its job: ${job}. Ask me which project first.` } });
    nav.open?.('main');
  } else await api('/specialists', { method: 'POST', data: { name, projectSlug: '', purpose: job } });
  await queryClient.invalidateQueries({ queryKey: stateQuery.queryKey });
}

function Ask({ id, work, close }: { id: Mark; work: Work; close: () => void }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const what = {
    job: null,
    agent: { face: work.agent.name.charAt(0), title: work.agent.name, sub: work.agent.job, text: work.id === 'developer' ? t('Rex Agent makes it with you, because it needs your project.') : t('I picked the name and the job from what you do. Change it any time.'), yes: t('Make it'), run: () => makeAgent(work) },
    phone: { face: SVG.devices, title: t('Scan with your phone'), sub: t('The same chats, wherever you are'), text: '', yes: t('Show me'), run: async () => nav.open?.('devices') },
    daily: { face: CLOCK, title: work.habit.when, sub: work.habit.what, text: t('I do it by myself and tell you when it is ready.'), yes: t('Yes, do it'), run: () => makeHabit(work.habit) },
  }[id]!;
  const yes = () => { setBusy(true); setProblem(''); what.run().then(close, (error: Error) => { setProblem(error.message); setBusy(false); }); };
  return <div className="wlw-ask">
    <div className="wlw-who"><span className="wlw-face" aria-hidden="true">{what.face}</span><div><b>{what.title}</b><small>{what.sub}</small></div></div>
    {what.text ? <p>{what.text}</p> : null}
    {problem ? <p className="wlw-bad" role="alert">{problem}</p> : null}
    <div className="wlw-foot"><button type="button" className="btn quiet" onClick={close}>{t('Later')}</button><button type="button" className="btn primary" data-first disabled={busy} onClick={yes}>{what.yes}</button></div>
  </div>;
}
