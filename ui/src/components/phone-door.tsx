import { useEffect, useState } from 'react';
import { t } from '../lib/i18n';
import { useInFront } from '../lib/in-front';
import { answerComputer, answerPhone, digits, phoneLine } from '../lib/phones';
import { useTaskUi } from '../lib/task-store';
import type { ComputerAsk, PhoneAsk } from '../lib/task-types';
import { Quoted } from './quoted';
import { useDesk } from './tasks/bits';
import '../styles/phone-door.css';

type Guest = { seat: string; line: string; name: string; from: string; number: string; ask: string; same: string; no: string; foot: React.ReactNode; answer: (yes: boolean) => Promise<unknown> };
const phoneGuest = (phone: PhoneAsk): Guest => ({ seat: `${phone.id}:${phone.code}`, line: `phone:${phone.id}`, name: phone.name, from: phoneLine(phone), number: digits(phone.code), ask: t('Let this phone in?'), same: t('Is it in your hand and shows this same number?'), no: t('Not my phone'), foot: <>{phone.known ? <>{t('Then it can also answer other AIs for you.')}<br /></> : null}<Quoted text={t('“Not my phone” signs it out at once.')} /></>, answer: yes => answerPhone(phone, yes) });
const computerGuest = (one: ComputerAsk): Guest => ({ seat: `${one.id}:${one.number}`, line: `computer:${one.id}`, name: one.name, from: phoneLine({ ...one, createdAt: one.at }), number: digits(one.number), ask: t('Let this computer in?'), same: t('Is it in front of you and shows this same number?'), no: t('Not my computer'), foot: <Quoted text={t('“Not my computer” signs it out at once.')} />, answer: yes => answerComputer(one, yes) });

function Ask({ guest, onLater }: { guest: Guest; onLater: () => void }) {
  const { say, refresh } = useDesk(), { box, settled, back } = useInFront(onLater), [busy, setBusy] = useState(false), [wrong, setWrong] = useState('');
  const press = async (yes: boolean) => {
    if (busy || !settled()) return;
    setBusy(true); setWrong('');
    try { await guest.answer(yes); say(yes ? t`${guest.name} is in.` : t`${guest.name} is signed out.`); await refresh(); }
    catch (error) { setWrong((error as Error).message); setBusy(false); void refresh(); }
  };
  return (
    <div {...back}>
      <div ref={box} data-feature="phone-door" className="pd" role="alertdialog" aria-modal="true" aria-labelledby="pd-ask" aria-describedby="pd-from pd-same" tabIndex={-1}>
        <small>{t('Needs you')}</small>
        <h2 id="pd-ask">{guest.ask}</h2>
        <p id="pd-from">{guest.from}</p>
        <p className="pd-number">{guest.number}</p>
        <p id="pd-same">{guest.same}</p>
        <div className="pd-acts"><button type="button" className="ctl" aria-disabled={busy} onClick={() => void press(true)}>{t('Let it in')}</button><button type="button" className="ctl" aria-disabled={busy} onClick={() => void press(false)}>{guest.no}</button></div>
        {wrong ? <p className="pd-wrong" role="alert">{wrong}</p> : <p className="pd-foot">{guest.foot}</p>}
      </div>
    </div>
  );
}

// A new phone or computer asks to come in: the question stands in front until it is answered. Put aside, it still waits in Needs you.
export function PhoneDoor() {
  const { snap } = useDesk(), { atDesk, line, set } = useTaskUi(), [aside, setAside] = useState<string[]>([]);
  const guest = [...(snap?.phones?.pending || []).map(phoneGuest), ...(snap?.computerAsks || []).map(computerGuest)].find(item => !aside.includes(item.seat));
  const shown = guest && !(atDesk && line[0] === guest.line) ? guest : null, atDoor = shown?.line || '';
  useEffect(() => { set({ atDoor }); return () => set({ atDoor: '' }); }, [atDoor, set]);
  if (!shown) return null;
  return <Ask key={shown.seat} guest={shown} onLater={() => setAside(list => [...list, shown.seat])} />;
}
