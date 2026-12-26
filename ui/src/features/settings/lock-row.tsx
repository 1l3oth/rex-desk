import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { proven } from '../../components/prove';
import { t } from '../../lib/i18n';
import { dayOf, lock, lockNo, momentOf, nameOf, refusedText, type Done, type LockState, type Locking, type Stopped } from '../../lib/lock';
import { extra, put, refresh, toast, useSt } from './ctx';
import { LINK, Linked } from './lock-bits';
import { question, withPassword } from './lock-boxes';
import '../../styles/lock.css';

const heard = (call: () => void) => { addEventListener('online', call); addEventListener('offline', call); return () => { removeEventListener('online', call); removeEventListener('offline', call); }; };
const useOnline = () => useSyncExternalStore(heard, () => navigator.onLine);

const Meter = ({ percent }: { percent?: number }) => <progress className="pl-meter" max="100" value={percent} aria-label={t('Locking your cloud copy')}></progress>;
function Shown({ title, say, small, acts, children }: { title: ReactNode; say?: string; small?: ReactNode; acts?: ReactNode; children?: ReactNode }) {
  return <div className="st-account lk-row" data-feature="lock-row"><span><b>{title}</b>{children}{say ? <span className="lk-say">{say}</span> : null}{small ? <small role="status">{small}</small> : null}{acts ? <span className="lk-acts">{acts}</span> : null}</span></div>;
}

/** Who took the last try back, and the way to sign that one out when it was a stranger. When the plan had ended the app did it by itself. */
function StoppedBy({ by, on, from, busy, signOut }: { by?: Stopped; on: boolean; from?: string; busy: boolean; signOut: () => void }) {
  if (!by) return null;
  // A lock that is done forgets who stopped it, so with the lock on it can only have been a new copy.
  const at = momentOf(by.at), what = on ? t('The new cloud copy') : t('The locking'), where = by.mine && from === undefined ? t('this computer') : (by.mine && from) || nameOf(by.name);
  if (by.ended) return <span className="lk-say">{t`${what} was stopped on ${where}, ${at}, because your plan ended.`}</span>;
  return <span className="lk-say">{t`${what} was stopped on ${where}, ${at}.`}{by.id && from === undefined ? <>{' '}<Linked text={t`Not you? ${LINK}Sign that computer out${LINK}.`} to={{ name: 'end', busy, onClick: signOut }} /></> : null}</span>;
}

/** Stops a lock that is not finished, after the question. */
async function stopLock({ is, by, again, maker }: Locking) {
  const key = is === 'other' ? t`The key saved on ${nameOf(by)} will not work any more.` : maker ? t('The key you saved will not work any more, so throw it away.') : again ? '' : t('The key that was saved for it will not work any more.');
  if (!await question({ title: again ? t('Stop making a new cloud copy?') : t('Stop and undo the lock?'), more: [again ? t('The one up there stays as it is. Nothing is lost.') : t('Your cloud copy goes back to how it was before. Nothing is lost.'), key].filter(Boolean).join(' '), no: again ? t('Go on') : t('Keep locking'), yes: again ? t('Stop the new copy') : t('Stop locking'), safe: true })) return;
  const { ok, why } = await lock<Done>('undo'); if (!ok) toast(why === 'already_locked' ? maker ? t('It was done already, so your cloud copy stays locked. Keep the key you saved.') : t('It was done already, so your cloud copy stays locked.') : t('It is not stopped yet. Rex Desk goes on trying.'), true);
}
/** "Make a new cloud copy": what happens to the key is asked first, so the question can say it. */
async function newCopy() {
  const look = await withPassword(() => lock<Done>('again')); if (!look) return;
  const same = look.why === 'same', more = `${t('It takes the place of the one online. Your other computers join by themselves and add what only they have. Something you deleted may come back.')} ${same ? t('Your recovery key stays the same.') : t('You get a new recovery key. The old one stops working.')}`;
  if (!await question({ title: t('Make a new cloud copy from this computer?'), more, no: t('Not now'), yes: t('Make a new copy') })) return;
  if (!same) { put({ page: 'lock', again: true }); return; }
  const done = await proven(() => lock<Done & { key?: string }>('again', { sure: true }), t('This replaces your cloud copy, so we check it is really you.')); if (!done || done.ok) return;
  if (done.key) { await lock('drop'); put({ page: 'lock', again: true }); } else toast(refusedText(done.why, done.retryAfter) || t('It could not start. Try again in a moment.'), true);
}

/** The lock of the cloud copy in Account and backup: how it stands, and the way to it. A phone only sees how it stands. */
export function LockRow({ database }: { database: { configured?: boolean; lock?: LockState; locking?: Locking; unopened?: number } }) {
  const { lock: state, locking: now } = database, { go } = useSt(), online = useOnline(), [busy, setBusy] = useState(''), [asked, setAsked] = useState(false), way = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (extra().from === 'lock') { way.current?.focus(); put({ from: '' }); } }, []);
  if (!state && !now) return null;
  const from = state?.from, act = (name: string, work: () => Promise<unknown>) => () => {
    if (busy) return; setBusy(name); void work().catch(error => toast(lockNo(error), true)).finally(() => { setBusy(''); void refresh(); });
  };
  const button = (name: string, label: string, work: () => Promise<unknown>, main = false) => <button key={name} type="button" className={`btn small${main ? ' primary' : ''}`} data-do={name} aria-disabled={Boolean(busy) || undefined} onClick={act(name, work)}>{label}</button>;
  const side = (row: ReactNode, acts: ReactNode) => <div className="st-account lk-row" data-feature="lock-row">{row}{from === undefined ? acts : null}</div>;
  const stop = now ? button('undo', now.again ? t('Stop the new copy') : t('Stop locking'), () => stopLock(now)) : null;

  const by = state?.stopped, stopped = <StoppedBy by={by} on={Boolean(state?.on)} from={from} busy={Boolean(busy)} signOut={act('end', async () => { await lock('end', { id: by!.id }); toast(t`${nameOf(by!.name)} is signed out.`); })} />;

  if (now?.is === 'locking') return <Shown title={now.again ? t('Making a new cloud copy') : t('Locking your cloud copy')} small={from !== undefined ? now.again ? t`${from || t('Your computer')} is at it. Go on working, here too.` : t`${from || t('Your computer')} is at ${now.percent || 0}%. Go on working, here too.`
    : now.again ? t('Go on working. If this computer goes off, it carries on when Rex Desk is open again.') : t`${now.percent || 0}%. Go on working. If this computer goes off, it carries on when Rex Desk is open again.`}><Meter percent={now.again ? undefined : now.percent || 0} /></Shown>;
  if (now?.is === 'stopped') {
    const full = now.why === 'full', later = now.why === 'wait', away = !full && !later && !online && from === undefined;
    const reason = full ? t('Your cloud space is full. Nothing is lost, and nothing goes up unlocked.') : later ? `${now.again ? t('There were too many tries to make a new cloud copy.') : t('There were too many tries to lock the copy.')} ${t`It goes on by itself ${momentOf(now.until || Date.now())}.`} ${t('Nothing is lost, and nothing goes up unlocked.')}` : `${away ? t('This computer is offline.') : t('The cloud does not answer.')} ${t('Nothing is lost, and nothing goes up unlocked. It goes on by itself.')}`;
    return side(<span><b>{now.again ? t('The new cloud copy is not finished') : later ? now.percent ? t`Locking paused at ${now.percent}%` : t('Locking paused') : now.percent ? t`Locking stopped at ${now.percent}%` : t('Locking stopped')}</b>{now.again ? null : <Meter percent={now.percent || 0} />}<small role="status">{reason}</small></span>,
      away ? null : <>{full ? button('space', t('Get more space'), async () => go('plan')) : later ? null : button('turn', t('Try now'), () => lock('turn'))}{stop}</>);
  }
  if (now?.is === 'other' || (now?.is === 'faster' && from !== undefined)) return side(<span><b>{t`${nameOf(now.by)} is locking your cloud copy`}</b><small role="status">{now.long ? `${t`This takes longer than usual. Keep ${nameOf(now.by)} on and online.`} ` : ''}{t('Your changes wait here until it is done.')}</small></span>, now.long ? stop : null);
  if (now?.is === 'faster') return <Shown title={t`${nameOf(now.by)} is locking your cloud copy`} say={t`The key you saved on this computer will not work. Throw it away. Use the key ${nameOf(now.by)} made.`} small={t('Your changes wait here until it is done.')} />;
  if (now?.is === 'closed') {
    if (now.by !== undefined) return <Shown title={t`${nameOf(now.by)} is making a new cloud copy`} small={t('This computer joins by itself when it is done.')} />;
    if (from !== undefined) return <Shown title={t`${from || t('Your computer')} cannot open your cloud copy`} small={t('Your desk is safe there, and nothing is sent. Go on at that computer.')} />;
    return <Shown title={t('This computer cannot open your cloud copy')} small={asked ? t('Say yes on another computer. This one goes on by itself.') : t('Your desk is safe here, and nothing is sent. Say yes on another computer, or start the cloud copy again from this one.')}
      acts={<>{asked ? null : button('knock', t('Let this computer in'), async () => { const { at } = await lock<{ at?: string }>('knock'); if (at) location.hash = `#${at}`; else setAsked(true); }, true)}{button('again', t('Make a new cloud copy'), newCopy)}</>} />;
  }
  if (state?.on) return side(<span><b>{t('Your cloud copy is locked')}</b><small><span className="lk-good">{t('On')}</span>{' '}{state.since ? t`since ${dayOf(state.since)}.` : ''}{' '}{from === undefined ? t('Only your own computers can open it.') : t('What you do on the phone still passes through our server. Manage it on your computer.')}</small>{stopped}</span>,
    <button ref={way} type="button" className="btn small" data-do="lock" onClick={() => put({ page: 'lock' })}>{t('Manage')}</button>);
  if (!database.configured) return <Shown title={t('Lock your cloud copy')} small={t('Comes with cloud backup.')} />;
  if (!state?.offered) return null;
  return side(<span><b>{t('Lock your cloud copy')}</b><small>{from === undefined ? t('Off. Your files, saved passwords and AI keys are locked already. Your chats, tasks and notes are not.') : t('Off. Set it up on your computer: the key is never shown on a phone.')}</small>{stopped}</span>,
    <button ref={way} type="button" className="btn small" data-do="lock" onClick={() => put({ page: 'lock' })}>{t('Set up')}</button>);
}
