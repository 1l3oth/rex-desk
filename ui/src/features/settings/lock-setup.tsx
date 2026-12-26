import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { proven } from '../../components/prove';
import { nameList, t } from '../../lib/i18n';
import { lock, lockNo, machineLine, nameOf, refusedText, type Done, type Look, type Machine } from '../../lib/lock';
import { signing } from '../../lib/signing';
import { Group } from './bits';
import { refresh, toast, useSt } from './ctx';
import { Do, Foot, Inner, useRun } from './inner';
import { leave, LINK, Linked, MachineRow, WithMail } from './lock-bits';
import { lastFour, question, withPassword } from './lock-boxes';
import { KeyBox } from './lock-key';

const LOOK_MS = 20000, SOON_MS = 2000;
const why = () => t('Locking is a big change, so we check it is really you.');
const stays = () => t('Once locked, it stays locked. You cannot turn this off later.');
const lineOf = (one: Machine) => one.this ? t('This computer') : machineLine(one);

const Covers = () => <div className="st-box lk-two"><div><b>{t('What the lock covers')}</b><p>{t('The copy of your desk that is kept online. Only your own computers can open it. We cannot read it, and we cannot open it for you.')}</p></div><div><b>{t('What it does not cover')}</b><p>{t('What you read and write on your phone, and what you share with other AIs. That passes through our server, and there it is not locked.')}</p></div></div>;
type Act = { busy: boolean; run: (work: () => Promise<unknown>) => () => void; again: () => Promise<void> };

/** What stands in the way of the lock, with the way out of it next to each. */
function InTheWay({ look, busy, run, again }: Act & { look: Look }) {
  const { go } = useSt(), me = look.computers.find(one => one.this), mine = (text: ReactNode, end?: ReactNode) => me ? <MachineRow name={me.name} text={text}>{end}</MachineRow> : null;
  const press = (ask: Parameters<typeof question>[0], call: () => Promise<unknown>) => run(async () => { if (!await question(ask)) return; try { await call(); } catch (error) { toast(lockNo(error), true); } await again(); });
  if (look.desks.length) {
    const named = look.desks.map(one => ({ ...one, name: nameList(one.computers) || one.name || t('Another computer') })), all = nameList(named.map(one => one.name));
    return <><h3>{t('First, take one desk out')}</h3><p className="lk-ink">{t`The lock works for one desk. Take ${all} out to go on.`}</p><Group>
      {mine(t('This computer. Its desk gets the lock.'))}
      {named.map(({ workspace, name }) => <MachineRow key={workspace} name={name} text={t('Keeps a separate desk in this cloud copy.')}><Do id="take-out" busy={busy} label={t`Take ${name} out`} onClick={press({ title: t`Take the desk of ${name} out of the cloud?`, more: t`It stays on ${name}, but it is no longer backed up online, and ${name} is signed out. This happens at once, also when ${name} is off.`, no: t('Keep it'), yes: t('Take it out') }, () => lock('takeOut', { workspace }))}>{t('Take it out')}</Do></MachineRow>)}</Group></>;
  }
  if (look.twice.length) {
    const pair = look.twice[0], end = (id: string) => run(async () => { try { await lock('end', { id }); } catch (error) { toast(lockNo(error), true); } await again(); });
    const next = look.then === 'password' ? t`Not yours? Sign it out, then ${LINK}change the password of your account${LINK}.` : look.then === 'step' ? t`Not yours? Sign it out, then ${LINK}turn on the second step${LINK}.` : '';
    return <><h3>{t('First, sign one out')}</h3><p className="lk-ink">{t`Two computers use the name ${pair.name}. One may not be yours. Sign out the one you do not know.`}</p><Group>
      {pair.here ? null : mine(t('This computer'))}
      {pair.signIns.map((one, at) => <MachineRow key={one.id} name={pair.name} text={<>{lineOf(one)}{at === pair.signIns.length - 1 && !one.this ? <span className="lk-warn2">{next ? <Linked text={next} to={{ onClick: () => go('signing') }} /> : t('Not yours? Sign it out.')}</span> : null}</>}>{one.this ? null : <Do id="end" busy={busy} label={t`Sign out ${pair.name}, ${machineLine(one)}`} onClick={end(one.id)}>{t('Sign out')}</Do>}</MachineRow>)}</Group></>;
  }
  if (look.stray.length) return <><h3>{t('First, look at your computers')}</h3><p className="lk-ink">{t('This one is signed in, but it has not opened this desk yet. Open Rex Desk on it once, or sign it out.')}</p><Group>
    {mine(t('This computer'))}
    {look.stray.map(one => <MachineRow key={one.id} name={one.name} text={machineLine(one)}><Do id="end" busy={busy} label={t`Sign out ${one.name}, ${machineLine(one)}`} onClick={run(async () => { try { await lock('end', { id: one.id }); } catch (error) { toast(lockNo(error), true); } await again(); })}>{t('Sign out')}</Do></MachineRow>)}</Group></>;
  if (look.old.length) {
    const ready = <small className="lk-good">{t('Ready')}</small>, others = look.computers.filter(one => !one.this), last = look.old.length + others.length === 1;
    return <><h3>{t('First, update your other computers')}</h3><p className="lk-ink">{t('An older Rex Desk cannot open a locked copy. The lock waits until every computer here is ready.')}</p><Group>
      {mine(t('This computer'), ready)}
      {others.map(one => <MachineRow key={one.id} name={one.name} text={machineLine(one)}>{ready}</MachineRow>)}
      {look.old.map(({ node, name }) => <MachineRow key={node} name={name} text={<><span className="lk-warn">{t('Needs the update.')}</span>{' '}{t('Open Rex Desk on it once, it updates by itself.')}</>}><Do id="remove" busy={busy} label={t`Remove ${name}`} onClick={press({ title: t`Remove ${name}?`, more: `${t('It is signed out, and its desk is no longer backed up online. What is on it stays there. To use it again, update it and sign in.')}${last && me ? ` ${t`After that, only ${me.name} has your desk.`}` : ''}`, no: t('Keep it'), yes: t('Remove') }, () => lock('remove', { node }))}>{t('Remove this computer')}</Do></MachineRow>)}</Group></>;
  }
  return <p className="lk-ink" role="alert">{look.why === 'table' ? t('There is something in your cloud copy that this version does not know. Update Rex Desk, then try again.') : t('The cloud does not answer. Try again in a moment.')}</p>;
}

/** Who can open it afterwards, the key, and the check that it was saved. again: a new cloud copy instead of the lock. first: a new desk that opens only once this is done. */
export function LockSetup({ again = false, first = false }: { again?: boolean; first?: boolean }) {
  const { go } = useSt(), { busy, run } = useRun(), [look, setLook] = useState<Look | null>(null), [bad, setBad] = useState(''), [note, setNote] = useState(''), [stale, setStale] = useState(false), [refused, setRefused] = useState(''), [seen, setSeen] = useState(false);
  const box = useRef<HTMLDivElement>(null), begun = useRef(false), here = useRef(true), done = useRef(false), key = look?.ready ? look.key : undefined;
  const take = useCallback((next: Look) => { if (!here.current) return; setBad(''); setStale(false); setLook(next); }, []);
  // Who it is comes first, so nothing is in the way at the last press.
  const load = useCallback(async () => {
    setBad('');
    try {
      if (!await proven(() => signing('who'), why())) { if (first) setBad(why()); else leave(); return; }
      const next = await withPassword(() => lock<Look & Done>(again ? 'again' : 'setup', again ? { sure: true } : {})); if (!next) { if (first) setBad(t('Type the password of this computer to go on.')); else leave(); return; }
      if (again && next.ok) { done.current = true; leave(); await refresh(); return; }
      take(next);
    } catch (error) { if (here.current) setBad(lockNo(error)); }
  }, [again, first, take]);
  useEffect(() => { here.current = true; if (!begun.current) { begun.current = true; void load(); } return () => { here.current = false; }; }, [load]);
  // The key is forgotten with the page.
  useEffect(() => () => { if (!done.current) setTimeout(() => { if (!here.current) void lock('drop').catch(() => {}); }, 0); }, []);
  // A computer that updates or signs out meanwhile is noticed here by itself. A new copy only goes on by a press.
  const waits = Boolean(look && !look.ready && !stale && !again), coming = first && look?.why === 'not_connected';
  useEffect(() => {
    if (!waits) return; const timer = setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.confirm-back')) void lock<Look>('setup').then(take, () => { if (here.current && !first) setStale(true); }); }, first ? SOON_MS : LOOK_MS);
    return () => clearInterval(timer);
  }, [waits, first, take]);
  // On a small window the key is below the edge: the blue button brings it up first.
  useEffect(() => {
    setSeen(false); const node = box.current; if (!key || !node) return;
    const root = node.closest('[data-st-panel]'), bar = root?.querySelector<HTMLElement>('.in-foot')?.offsetHeight || 0;
    const watch = new IntersectionObserver(items => { if (items.some(item => item.isIntersecting)) setSeen(true); }, { root, rootMargin: `0px 0px -${bar}px 0px`, threshold: .95 }); watch.observe(node); return () => watch.disconnect();
  }, [key]);

  const show = () => box.current?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const names = nameList([...new Set((look?.computers || []).map(one => one.name).filter(Boolean)), t('this key')]);
  const saved = run(async () => {
    setNote('');
    const answer = await lastFour({ title: t('Do you have your key?'), more: t('Look at your paper or file and type its last 4 letters and numbers.'), stay: again ? t('After this, your old key stops working. Throw it away.') : first ? t`After this, only ${names} can open your desk.` : `${t`After this, only ${names} can open it.`} ${stays()}`, yes: again ? t('Make a new copy') : first ? t('Open my desk') : t('Lock my copy'), no: first ? t('Go back') : undefined,
      press: typed => proven(() => lock<Done>('confirm', { typed }), why()) });
    if (!answer || (first && answer.why === 'left')) { show(); return; }
    if (answer.ok) done.current = true;
    if (answer.ok || answer.why === 'left') { leave(); await refresh(); return; }
    if (answer.why === 'changed' || answer.why === 'gone') { setLook(null); setNote(answer.why === 'gone' ? t('That key was on the screen for too long. Here is a new one. Throw the first one away.') : t('Your computers changed meanwhile. Look at them once more. Throw the key you saved away: it does not work.')); await load(); return; }
    const no = refusedText(answer.why, answer.retryAfter);
    if (no && !(first && answer.why !== 'wait')) { setLook(null); setRefused(answer.why || ''); setNote(`${no} ${t('Your key was not used, so throw it away.')}`); return; }
    toast(no ? `${no} ${t('Your key was not used, so throw it away.')}` : (answer.why === 'faster' ? t`${nameOf(answer.by)} is locking your cloud copy` : answer.why === 'already_locked' ? t('Your cloud copy is locked already. Throw the key you just saved away.') : t('It could not start. Throw the key you just saved away and try again.')), true);
    if (first) await load(); else leave();
    await refresh();
  });
  const act = { busy, run, again: load }, others = (look?.computers.length || 0) > 1;
  // Before a new desk opens there is no Devices page to go to, so it is done right here. The key goes by who can open the desk: a new one is shown.
  const signOut = (id: string) => run(async () => { try { await lock('end', { id }); } catch (error) { toast(lockNo(error), true); return; } setLook(null); setNote(t('Your computers changed meanwhile. Look at them once more. Throw the key you saved away: it does not work.')); await load(); });
  const who = key && !again && (!first || others) ? <><h3>{t('Who can open it afterwards')}</h3><Group>{look!.computers.map(one => <MachineRow key={one.id} name={one.name} text={lineOf(one)}>{first && !one.this ? <Do id="end" busy={busy} label={t`Sign out ${one.name}, ${machineLine(one)}`} onClick={signOut(one.id)}>{t('Sign out')}</Do> : null}</MachineRow>)}</Group>
    {others ? <p>{first ? t('One of them is not yours? Sign it out before you save the key.') : <Linked text={t`One of them is not yours? Sign it out in ${LINK}Devices${LINK} first.`} to={{ section: 'devices' }} />}</p> : null}</> : null;
  return (
    <Inner feature="lock" back={first ? undefined : t('Account and backup')} onBack={leave} title={first ? t('Your new desk needs its own key') : again ? t('Make a new cloud copy') : t('Lock your cloud copy')} lead={first ? t('You started fresh, so your old recovery key opens nothing any more. Save the new one, then your desk opens.') : again ? t('Save your new recovery key first. Then the new copy is made.') : t('Your files, saved passwords and AI keys are locked already. This locks your chats, tasks and notes too.')}>
      {again || first ? null : <Covers />}
      {note ? <p className="lk-ink" role="status"><WithMail text={note} /></p> : null}
      {bad ? <p className="lk-ink" role="alert">{bad}</p> : null}
      {coming ? <p role="status">{t('Making your new cloud copy…')}</p> : null}
      {look && !look.ready && !coming ? <InTheWay look={look} {...act} /> : null}
      {!look && !bad && !refused ? <p role="status">{t('Looking at your computers…')}</p> : null}
      {who}
      {key ? <><h3>{t('Your recovery key')}</h3><p className="lk-ink">{t('Lose all your computers and this key, and the copy is gone for good. Keep it on paper or on another device, not just here.')}</p><KeyBox value={key} at={box} />
        {first ? <details className="lk-more"><summary>{t('What does the lock cover?')}</summary><Covers /></details> : null}
        <Foot>{again || first ? null : <p className="lk-last">{stays()}</p>}<button type="button" className="btn primary" data-do={seen ? 'saved' : 'show'} aria-disabled={busy || undefined} onClick={seen ? saved : show}>{seen ? t('I saved my key') : t('Show my key')}</button>{first ? null : <button type="button" className="btn" data-do="not-now" onClick={leave}>{t('Not now')}</button>}</Foot></>
        : refused ? <div className="lk-end">{refused === 'needs_plan' ? <button type="button" className="btn primary" data-do="plan" onClick={() => go('plan')}>{t('See plans')}</button> : null}{first ? <button type="button" className="btn primary" data-do="go-on" aria-disabled={busy || undefined} onClick={run(async () => { setNote(''); setRefused(''); await load(); })}>{t('Try again')}</button> : <button type="button" className={`btn${refused === 'needs_plan' ? '' : ' primary'}`} data-do="not-now" onClick={leave}>{refused === 'needs_plan' ? t('Not now') : t('OK')}</button>}</div>
        : <div className="lk-end"><button type="button" className="btn primary" data-do="go-on" aria-disabled={!(bad || stale || (again && look)) || busy || undefined} onClick={() => { if (bad || stale || (again && look)) run(load)(); }}>{bad ? t('Try again') : t('Continue')}</button>{first ? null : <button type="button" className="btn" data-do="not-now" onClick={leave}>{t('Not now')}</button>}</div>}
    </Inner>
  );
}
