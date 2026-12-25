import { useEffect, useRef, useState } from 'react';
import { t } from '../lib/i18n';
import { answerComputer, answerPhone, digits, phoneLine } from '../lib/phones';
import { useTaskUi } from '../lib/task-store';
import type { ComputerAsk, PhoneAsk } from '../lib/task-types';
import { useDesk } from './tasks/bits';
import '../styles/phone-door.css';

// It opens by itself, maybe under a hand that is about to press something else: the first moment takes no press.
const SETTLE_MS = 600;
type Guest = { seat: string; line: string; name: string; from: string; number: string; ask: string; same: string; no: string; foot: string; answer: (yes: boolean) => Promise<unknown> };
const phoneGuest = (phone: PhoneAsk): Guest => ({ seat: `${phone.id}:${phone.code}`, line: `phone:${phone.id}`, name: phone.name, from: phoneLine(phone), number: digits(phone.code), ask: t('Let this phone in?'), same: t('Is it in your hand and shows this same number?'), no: t('Not my phone'), foot: t('“Not my phone” signs it out at once.'), answer: yes => answerPhone(phone, yes) });
const computerGuest = (one: ComputerAsk): Guest => ({ seat: `${one.id}:${one.number}`, line: `computer:${one.id}`, name: one.name, from: phoneLine({ ...one, createdAt: one.at }), number: digits(one.number), ask: t('Let this computer in?'), same: t('Is it in front of you and shows this same number?'), no: t('Not my computer'), foot: t('“Not my computer” signs it out at once.'), answer: yes => answerComputer(one, yes) });

function Ask({ guest, onLater }: { guest: Guest; onLater: () => void }) {
  const { say, refresh } = useDesk(), box = useRef<HTMLDivElement>(null), since = useRef(0), [busy, setBusy] = useState(false), [wrong, setWrong] = useState('');
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null; since.current = Date.now(); box.current?.focus();
    return () => before?.focus?.();
  }, []);
  const press = async (yes: boolean) => {
    if (busy || !since.current || Date.now() - since.current < SETTLE_MS) return;
    setBusy(true); setWrong('');
    try { await guest.answer(yes); say(yes ? t`${guest.name} is in.` : t`${guest.name} is signed out.`); await refresh(); }
    catch (error) { setWrong((error as Error).message); setBusy(false); void refresh(); }
  };
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); onLater(); return; }
    if (event.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>('button') || [])], edge = event.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge || (event.shiftKey && document.activeElement === box.current)) { event.preventDefault(); (event.shiftKey ? all[all.length - 1] : all[0])?.focus(); }
  };
  return (
    <div className="dialog-back pd-back" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onLater(); }} onKeyDown={keys}>
      <div ref={box} data-feature="phone-door" className="pd" role="alertdialog" aria-modal="true" aria-labelledby="pd-ask" aria-describedby="pd-from pd-same" tabIndex={-1}>
        <small>{t('Needs you')}</small>
        <h2 id="pd-ask">{guest.ask}</h2>
        <p id="pd-from">{guest.from}</p>
        <p className="pd-number">{guest.number}</p>
        <p id="pd-same">{guest.same}</p>
        <div className="pd-acts"><button type="button" className="ctl main" aria-disabled={busy} onClick={() => void press(true)}>{t('Let it in')}</button><button type="button" className="ctl" aria-disabled={busy} onClick={() => void press(false)}>{guest.no}</button></div>
        {wrong ? <p className="pd-wrong" role="alert">{wrong}</p> : <p className="pd-foot">{guest.foot}</p>}
      </div>
    </div>
  );
}

// A new phone or computer asks to come in: the question stands in front until it is answered. Put aside, it still waits in Needs you.
export function PhoneDoor() {
  const { snap } = useDesk(), { atDesk, line } = useTaskUi(), [aside, setAside] = useState<string[]>([]);
  const guest = [...(snap?.phones?.pending || []).map(phoneGuest), ...(snap?.computerAsks || []).map(computerGuest)].find(item => !aside.includes(item.seat));
  if (!guest || (atDesk && line[0] === guest.line)) return null;
  return <Ask key={guest.seat} guest={guest} onLater={() => setAside(list => [...list, guest.seat])} />;
}
