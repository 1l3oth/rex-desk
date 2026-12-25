import { useCallback, useEffect, useState } from 'react';
import { proven } from '../../components/prove';
import { t } from '../../lib/i18n';
import { dayOf, lastSeen, lock, lockNo, longAway, nameOf, notSince, type Done, type Manage } from '../../lib/lock';
import { Group } from './bits';
import { refresh, toast } from './ctx';
import { Do, Inner, useRun } from './inner';
import { KeyRow, leave, LINK, Linked, MachineRow } from './lock-bits';
import { checkMyKey, lastFour, withPassword } from './lock-boxes';
import { KeyBox } from './lock-key';

const isBusy = (by: string) => t`${by === '-' ? t('Another computer') : by} is making a new cloud copy. Make a new key when it is done.`;

function NewKey({ value, back }: { value: string; back: () => void }) {
  const { busy, run } = useRun();
  useEffect(() => () => { void lock('drop').catch(() => {}); }, []);
  const saved = run(async () => {
    const answer = await lastFour({ title: t('Do you have your new key?'), more: t('Look at your paper or file and type the last 4 letters and numbers of your new key.'), stay: t('After this, your old key stops working. Throw it away.'), yes: t('Use the new key'), press: typed => proven(() => lock<Done>('confirmNew', { typed }), t('This replaces your recovery key, so we check it is really you.')) });
    if (!answer) return;
    if (answer.ok && answer.waits) toast(t('The cloud does not answer yet. Rex Desk goes on by itself and tells you when your new key works. Keep both keys until then.'));
    else if (answer.ok) toast(t('Your new recovery key works now. The old one no longer does.'));
    else if (answer.why === 'locking') toast(isBusy(nameOf(answer.by)), true);
    else if (answer.why !== 'left') toast(answer.why === 'faster' ? t('Another computer just made a new recovery key. Throw the one you just saved away.') : t('The new key was not used. Your old key still works. Throw the new one away.'), true);
    back();
  });
  return (
    <Inner feature="lock-new-key" back={t('Your cloud copy is locked')} onBack={back} title={t('Your new recovery key')} lead={t('Save this key first. Then your old key stops working.')}>
      <KeyBox value={value} />
      <p className="lk-ink">{t('Keep it on paper or on another device, and throw the old one away.')}</p>
      <div className="lk-end"><button type="button" className="btn primary" data-do="saved" aria-disabled={busy || undefined} onClick={saved}>{t('I saved my key')}</button><button type="button" className="btn" data-do="keep-old" onClick={back}>{t('Keep the old one')}</button></div>
    </Inner>
  );
}

/** The locked copy: its recovery key, and the computers that can open it. */
export function LockManage() {
  const { busy, run } = useRun(), [now, setNow] = useState<Manage | null>(null), [bad, setBad] = useState(''), [fresh, setFresh] = useState('');
  const load = useCallback(() => lock<Manage>('manage').then(answer => { setBad(''); setNow(answer); }, error => setBad(lockNo(error))), []);
  useEffect(() => { void load(); }, [load]);
  if (fresh) return <NewKey value={fresh} back={() => { setFresh(''); void load(); void refresh(); }} />;
  const make = run(async () => {
    try {
      const answer = await withPassword(() => lock<{ ready: boolean; key?: string }>('newKey')); if (!answer) return;
      if (answer.key) setFresh(answer.key); else toast(t('The cloud does not answer. Try again in a moment.'), true);
    } catch (error) { toast(lockNo(error), true); }
  });
  const one = now?.computers.length === 1, away = now?.computers.some(item => !item.this && longAway(item.at));
  return (
    <Inner feature="lock-manage" back={t('Account and backup')} onBack={leave} title={t('Your cloud copy is locked')} lead={now?.since ? t`Since ${dayOf(now.since)}. We cannot read it, and only your own computers can open it.` : t('We cannot read it, and only your own computers can open it.')}>
      {bad ? <><p className="lk-ink" role="alert">{bad}</p><div className="lk-end"><button type="button" className="btn primary" data-do="go-on" onClick={() => void load()}>{t('Try again')}</button></div></> : !now ? <p role="status">{t('Looking at your computers…')}</p> : <>
        <h3>{t('When all your computers are gone')}</h3>
        <Group><KeyRow title={t('Recovery key')} text={now.made ? t`Made ${dayOf(now.made)}. Rex Desk does not have it.` : t('Rex Desk does not have it.')}><Do id="check-key" onClick={() => void checkMyKey()}>{t('Check my key')}</Do><Do id="new-key" busy={busy || Boolean(now.busy)} onClick={make}>{t('Make a new one')}</Do></KeyRow></Group>
        {now.busy ? <p className="lk-ink" role="status">{isBusy(now.busy)}</p> : null}
        <h3>{t('Computers that can open it')}</h3>
        <Group>{now.computers.map(item => <MachineRow key={item.node} here={item.this} name={item.name} text={item.this ? t('This computer') : longAway(item.at) ? <Linked text={t`Not used since ${notSince(item.at)}. Sign it out in ${LINK}Devices${LINK} if it is gone.`} to={{ section: 'devices' }} /> : lastSeen(item.at)} />)}</Group>
        {one ? <p className="lk-ink">{t('Only this computer can open it now. If you lose it, only your recovery key is left.')}</p> : null}
        <p>{one ? t('A new computer asks this one for a yes, or you type the recovery key there.') : t('A new computer asks one of these for a yes, or you type the recovery key there.')}</p>
        {one ? null : <p>{away ? t('Signing a computer out does not wipe it: whoever has it can still read what is on it.') : <Linked text={t`Lost one? Sign it out in ${LINK}Devices${LINK}. That does not wipe it: whoever has it can still read what is on it.`} to={{ section: 'devices' }} />}</p>}
        {now.goneBy ? <p>{t`Older copies from before the lock are gone from our storage by ${dayOf(now.goneBy)}.`}</p> : null}
      </>}
    </Inner>
  );
}
