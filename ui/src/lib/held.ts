import { create } from 'zustand';

// An answer given at the desk waits here for a few seconds before it is sent, so Undo is real: until then nobody was told anything.
// A new answer, leaving the page or closing the window sends the one before at once.
export const UNDO_MS = 6000;
type Job = { id: string; send: () => Promise<boolean>; restore?: () => void; failed?: () => void };

export const useHeld = create<{ who: string; about: string; said: string; kept: boolean; canUndo: boolean; hidden: string[] }>(() => ({ who: '', about: '', said: '', kept: false, canUndo: false, hidden: [] }));
// told: the one the line with Undo is about.
let job: Job | null = null, told: Job | null = null, timer = 0;

const show = (id: string) => useHeld.setState(state => ({ hidden: state.hidden.filter(other => other !== id) }));
const hide = (id: string) => useHeld.setState(state => ({ hidden: [...state.hidden.filter(other => other !== id), id] }));
const quiet = () => { clearTimeout(timer); timer = 0; told = null; useHeld.setState({ who: '', about: '', said: '', kept: false, canUndo: false }); };
function deliver(one: Job) {
  void one.send().catch(() => false).then(sent => { if (!sent) { if (told === one) quiet(); one.restore?.(); one.failed?.(); } show(one.id); });
}

export function flushHeld() {
  const one = job; job = null; quiet();
  if (one) deliver(one);
}
// now: it carries something Undo could not bring back (attached files), so it goes out at once.
// It is kept from the first moment; call what this returns when its tile has reached the agent. Closing in between still sends it.
// about: the question it answers, said: the answer, both for the line with Undo. kept: the answer is told to nobody, so the line does not say it was sent.
export function hold(who: string, one: Job, { now = false, about = '', said = '', kept = false } = {}) {
  flushHeld(); job = one;
  return () => {
    if (job !== one) return;
    hide(one.id);
    if (now) { job = null; deliver(one); }
    useHeld.setState({ who, about, said, kept, canUndo: !now }); told = one;
    timer = window.setTimeout(flushHeld, UNDO_MS);
  };
}
export function undoHeld() {
  const one = job; job = null; quiet();
  if (one) { one.restore?.(); show(one.id); }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushHeld(); });
  addEventListener('pagehide', flushHeld);
}
