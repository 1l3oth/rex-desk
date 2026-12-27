import { useState } from 'react';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { beginFirstJob, makeHabit, retryFirstJob, useFirstJob } from './first-job';
import { keepWelcome } from './store';
import { workOf } from './work';
import './week.css';

const Line = ({ d, size = 20, className }: { d: string; size?: number; className?: string }) => <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

// Why the first job is not on its way yet.
export function FirstJobNote() {
  const welcome = useSnapshot().data?.welcome, { wait, percent, error } = useFirstJob();
  if (!welcome || welcome.list.job) return null;
  if (wait && !welcome.started) return <p className="wlw-note" role="status">{percent === null ? t('Your first job starts when the free AI is ready') : t`Your first job starts when the free AI is ready, ${percent} %`}</p>;
  const failed = welcome.started ? welcome.failed : welcome.job ? error : '';
  return failed ? <div className="wlw-note" role="alert"><span className="wlw-bad">{failed}</span><button type="button" className="btn small" onClick={() => void retryFirstJob()}>{t('Try again')}</button></div> : null;
}

// A job pressed in the empty chat is the first job from then on.
async function take(say: string, picked: Parameters<typeof beginFirstJob>[0]) {
  await keepWelcome({ job: say, look: false });
  await beginFirstJob({ ...picked, say });
}

// The three jobs of the person's own kind of work, in the empty chat with Rex Agent.
export function FirstJobs({ go, picked }: { go: (text: string) => void; picked?: () => Parameters<typeof beginFirstJob>[0] }) {
  const snap = useSnapshot().data, welcome = snap?.welcome, say = useUi(state => state.say), { wait, error } = useFirstJob();
  const work = workOf(welcome?.work), first = Boolean(welcome?.began && !welcome.started && !welcome.list.job);
  const press = (text: string) => { if (first) void take(text, picked?.()).catch((error: Error) => say(error.message, true)); else go(text); };
  // A picked job is on its way, or it started and its chat is not here yet: nothing to pick from, however long a slow computer needs.
  if (welcome?.job && (first ? !wait && !error : welcome.started && !welcome.failed && !snap?.runs?.length)) return null;
  return <>
    <div className="starters" role="group" aria-label={t('Rex Agent')}>{work.jobs.map(job => <button key={job.label} type="button" className="starter" onClick={() => press(job.say)}>
      <span className="starter-icon"><Line d={work.icon} /></span><span className="starter-text"><b>{job.label}</b></span><Line className="starter-go" d="m9 6 6 6-6 6" size={16} /></button>)}</div>
    <FirstJobNote />
  </>;
}

// Built like a message with its face left out, so it stands under the answer's text in every look of the chat.
const Under = ({ children }: { children: React.ReactNode }) => <div className="msg wlw-under"><div className="avatar" aria-hidden="true" /><div className="bubble">{children}</div></div>;

// Under the last answer, once the first job is done and nothing repeats yet.
export function HabitOffer() {
  const welcome = useSnapshot().data?.welcome, say = useUi(state => state.say), [made, setMade] = useState(false), [busy, setBusy] = useState(false);
  if (!welcome?.began || !welcome.list.job || !welcome.job) return null;
  const { habit } = workOf(welcome.work), when = habit.when.charAt(0).toLocaleLowerCase() + habit.when.slice(1);
  if (made) return <Under><p className="wlw-offer wlw-set" role="status"><Line d="m5 12.5 4.5 4.5L19 7.5" size={16} />{t`${habit.when}, by itself`}</p></Under>;
  if (welcome.noHabit || welcome.list.daily) return null;
  const make = () => { setBusy(true); void makeHabit(habit).then(() => setMade(true), (error: Error) => say(error.message, true)).finally(() => setBusy(false)); };
  return <Under><div className="wlw-offer" data-feature="first-habit">
    <button type="button" className="btn small" disabled={busy} onClick={make}>{`${habit.what}, ${when}`}</button>
    <button type="button" className="btn small quiet" onClick={() => void keepWelcome({ noHabit: true }).catch((error: Error) => say(error.message, true))}>{t('Not now')}</button>
  </div></Under>;
}
