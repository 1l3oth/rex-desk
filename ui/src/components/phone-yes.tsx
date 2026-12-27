import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { useInFront } from '../lib/in-front';
import { outsideEntries } from '../lib/inbox';
import { digits } from '../lib/phones';
import { queryClient } from '../lib/query';
import { useTaskUi } from '../lib/task-store';
import type { Snapshot } from '../lib/task-types';
import { useUi } from '../lib/ui-store';
import { nav } from '../classic/open';
import { again } from '../features/net/ai-bits';
import { showOverlay } from './overlay';
import { Quoted } from './quoted';
import '../styles/phone-door.css';

type Told = { state: 'came' | 'asks' | 'yes' | 'none'; number?: string; computer: string };
const LOOK_MS = 2000, SLOW_MS = 10_000, LATE_MS = 700;
const call = (action = '') => api<Told>('/phone-yes', { timeout: SLOW_MS, ...(action ? { method: 'POST', data: { action } } : {}) });

// With the yes, what waited opens here with all its words. The box is gone by then: a slow line keeps nobody in it, and who went on to another page stays there.
async function comeIn() {
  const page = location.hash, words = t('This phone is in.'), { say } = useUi.getState(), late = window.setTimeout(() => say(words), LATE_MS);
  await again(); clearTimeout(late);
  const snap = queryClient.getQueryData<Snapshot>(['state']), first = snap ? outsideEntries(snap)[0] : null;
  if (!first) { say(words); return; }
  if (location.hash !== page) return;
  // The open questions say it themselves, and nothing may lie over their answers.
  if (useUi.getState().toast?.text === words) useUi.setState({ toast: null });
  useTaskUi.getState().set({ picked: first.id, nyOpen: true }); nav.open?.('inbox');
}

function PhoneYes({ name, close }: { name: string; close: () => void }) {
  const [number, setNumber] = useState(''), [away, setAway] = useState(false), over = useRef(false), going = useRef<Promise<void> | null>(null);
  const cancel = () => {
    if (over.current) return; over.current = true; close();
    // After a question that is still on its way, or it would come up on the computer with nobody waiting for it.
    void Promise.resolve(going.current).then(() => call('stop')).catch(() => {});
  };
  const { box, back } = useInFront(cancel);
  useEffect(() => {
    let timer = 0, asked = false; over.current = false;
    const look = async () => {
      try {
        let told = await call(asked ? '' : 'ask');
        // Nobody answered for a long time and it left the computer's screen: this phone still waits, so it asks anew.
        if (told.state === 'came' && !over.current) told = await call('ask');
        if (over.current) return;
        if (told.state === 'yes') { over.current = true; close(); void comeIn(); return; }
        asked = Boolean(told.number); if (told.number) setNumber(told.number); setAway(!told.number);
      } catch { if (!over.current) setAway(true); }
    };
    const turn = () => {
      clearTimeout(timer); if (over.current || going.current || document.hidden) return;
      going.current = look().finally(() => { going.current = null; if (!over.current) timer = window.setTimeout(turn, LOOK_MS); });
    };
    turn(); document.addEventListener('visibilitychange', turn);
    return () => { over.current = true; clearTimeout(timer); document.removeEventListener('visibilitychange', turn); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div {...back}>
      <div ref={box} data-feature="phone-yes" className="pd" role="dialog" aria-modal="true" aria-labelledby="py-ask" aria-describedby="py-how" tabIndex={-1}>
        <h2 id="py-ask">{t`Now say yes on ${name}`}</h2>
        <p id="py-how"><Quoted text={t('It shows this same number. Press “Let it in” there.')} /></p>
        <p className="pd-number">{number ? digits(number) : '\u00a0'}</p>
        <p role="status">{away ? t`No answer from ${name}. Trying again.` : t`Waiting for ${name}`}</p>
        <div className="pd-acts"><button type="button" className="ctl" onClick={cancel}>{t('Cancel')}</button></div>
      </div>
    </div>
  );
}

/** A phone that was in use before phones needed a yes asks for it: the computer shows the same number. */
export const letThisPhoneIn = (name: string) => { if (!document.querySelector('[data-feature=phone-yes]')) showOverlay(close => <PhoneYes name={name} close={close} />); };
