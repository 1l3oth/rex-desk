import { useEffect, useRef, useState } from 'react';
import { t } from '../lib/i18n';
import { answerPhone, digits, phoneLine } from '../lib/phones';
import { useTaskUi } from '../lib/task-store';
import type { PhoneAsk } from '../lib/task-types';
import { useDesk } from './tasks/bits';
import '../styles/phone-door.css';

// It opens by itself, maybe under a hand that is about to press something else: the first moment takes no press.
const SETTLE_MS = 600;
const seat = ({ id, code }: PhoneAsk) => `${id}:${code}`;

function Ask({ phone, onLater }: { phone: PhoneAsk; onLater: () => void }) {
  const { say, refresh } = useDesk(), box = useRef<HTMLDivElement>(null), since = useRef(0), [busy, setBusy] = useState(false), [wrong, setWrong] = useState('');
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null; since.current = Date.now(); box.current?.focus();
    return () => before?.focus?.();
  }, []);
  const press = async (yes: boolean) => {
    if (busy || !since.current || Date.now() - since.current < SETTLE_MS) return;
    setBusy(true); setWrong('');
    try { await answerPhone(phone, yes); say(yes ? t`${phone.name} is in.` : t`${phone.name} is signed out.`); await refresh(); }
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
        <h2 id="pd-ask">{t('Let this phone in?')}</h2>
        <p id="pd-from">{phoneLine(phone)}</p>
        <p className="pd-number">{digits(phone.code)}</p>
        <p id="pd-same">{t('Is it in your hand and shows this same number?')}</p>
        <div className="pd-acts"><button type="button" className="ctl main" aria-disabled={busy} onClick={() => void press(true)}>{t('Let it in')}</button><button type="button" className="ctl" aria-disabled={busy} onClick={() => void press(false)}>{t('Not my phone')}</button></div>
        {wrong ? <p className="pd-wrong" role="alert">{wrong}</p> : <p className="pd-foot">{t('“Not my phone” signs it out at once.')}</p>}
      </div>
    </div>
  );
}

// A new phone asks to come in: the question stands in front until it is answered. Put aside, it still waits in Needs you.
export function PhoneDoor() {
  const { snap } = useDesk(), { atDesk, line } = useTaskUi(), [aside, setAside] = useState<string[]>([]);
  const phone = (snap?.phones?.pending || []).find(item => !aside.includes(seat(item)));
  if (!phone || (atDesk && line[0] === `phone:${phone.id}`)) return null;
  return <Ask key={seat(phone)} phone={phone} onLater={() => setAside(list => [...list, seat(phone)])} />;
}
