import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { calm } from '../../lib/calm';
import { t } from '../../lib/i18n';
import { ARROW, SmallIcon, WorkIcon } from './icons';
import { countOf, failedOf, timeParts, whenDone, whileItWorks, type WorkKind, type WorkStep } from './count';
import { comeHome, comeUp, dock, fadeIn, leave, makeRoom, move, slideFrom, unroll } from './moves';
import { Swap } from './swap';

// One light line in the chat instead of three dots and a grey list: a moving picture for the kind of work, what it does in words, the
// finished steps as small pictures at the right and the time. When the turn ends the same pictures come home in front of "6 steps".
// Looks: public/work-line.css. Movements: moves.ts.
export function timeWords(seconds: number) {
  const { form, first, second } = timeParts(seconds);
  if (form === 's') return t`${first} s`;
  if (!second) return form === 'min' ? t`${first} min` : t`${first} h`;
  return form === 'min' ? t`${first} min ${second} s` : t`${first} h ${second} min`;
}
/** Counts by itself, so a second that passes draws nothing else. ahead: how far the clock of the computer it works on is before this one, in ms. */
function Clock({ since, ahead }: { since: string; ahead: number }) {
  const node = useRef<HTMLTimeElement>(null), words = () => timeWords((Date.now() + ahead - Date.parse(since)) / 1000);
  useEffect(() => { const timer = setInterval(() => { if (node.current && !document.hidden) node.current.textContent = words(); }, 1000); return () => clearInterval(timer); });
  return <time ref={node}>{words()}</time>;
}

const Light = ({ words }: { words: string }) => <span className="wl-lit">{words}<i aria-hidden="true"><b data-words={words} /></i></span>;

// ---- The steps under the line
type ListProps = { steps: WorkStep[]; live: boolean; more: (step: WorkStep) => ReactNode; behind?: (step: WorkStep) => ReactNode };
function Item({ step, live, more }: { step: WorkStep } & Pick<ListProps, 'live' | 'more'>) {
  const [open, setOpen] = useState(false), node = useRef<HTMLLIElement>(null), { state, changed, took = 0 } = step;
  const press = () => {
    if (node.current) unroll({ from: node.current, change: () => flushSync(() => setOpen(!open)), fresh: () => node.current?.querySelector('.wl-open') || null, follow: live, duration: 480 });
  };
  return (
    <li ref={node} className={`step${state === 'failed' ? ' bad' : ''}`}>
      <button type="button" aria-expanded={open} onClick={press} title={step.time ? `${step.time} · ${step.words}` : step.words}>
        <SmallIcon one={{ id: step.id, kind: step.kind, failed: state === 'failed' }} /><span className="wl-t">{step.words}</span>
        {changed ? <span className="wl-chg"><b>+{changed[0]}</b><i>−{changed[1]}</i></span> : null}
        {state === 'failed' ? <small className="tstate bad">{t('failed')}</small> : null}{state === 'runs' ? <small className="tstate run">{t('running…')}</small> : null}
        {took >= 1 ? <small>{timeWords(took)}</small> : null}
      </button>
      {open ? <div className="wl-open">{step.time ? <small className="wl-at">{step.time}</small> : null}{more(step)}</div> : null}
    </li>
  );
}
function List({ steps, live, more, behind }: ListProps) {
  const list = useRef<HTMLUListElement>(null), had = useRef(steps.length);
  useLayoutEffect(() => {
    const last = list.current?.lastElementChild, came = steps.length - had.current; had.current = steps.length;
    if (!live || !last || came < 1 || came > 3) return;
    makeRoom(last); if (calm()) fadeIn(last); else move(last, [{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 460 });
  }, [steps.length, live]);
  const row = (step: WorkStep) => {
    if (step.behind === undefined) return <Item key={step.id} step={step} live={live} more={more} />;
    return behind ? <li key={step.id} className="step behind">{behind(step)}</li> : null;
  };
  return <ul className="wl-list" ref={list}>{steps.map(row)}</ul>;
}
// Which lines are open. The line that worked and the one that is done are two, and one that is open stays open when the turn ends.
// Known by its first and its last step: older steps are read in front of the one, new ones come behind the other.
const opened = new Set<string>();
function useOpen(steps: WorkStep[], live: boolean) {
  const place = useRef<HTMLDivElement>(null), known = steps.filter(step => step.behind === undefined), first = known[0]?.id || '', last = known.at(-1)?.id || '';
  const [open, setOpen] = useState(() => opened.has(first) || opened.has(last));
  useEffect(() => { if (open && last) opened.add(first).add(last); }, [open, first, last]);
  const press = () => {
    if (!open && !steps.length) return;
    if (open) for (const step of steps) opened.delete(step.id);
    if (place.current) unroll({ from: place.current, change: () => flushSync(() => setOpen(!open)), fresh: () => place.current?.querySelector('.wl-list') || null, follow: live });
  };
  return { place, open: open && steps.length > 0, press };
}

type Shared = {
  /** What stands in an opened step. */ more?: (step: WorkStep) => ReactNode; /** The place of steps not read yet. */ behind?: (step: WorkStep) => ReactNode;
  /** Its name in the chat's own bookkeeping. */ name?: string;
};
const nothing = () => null;

type LineProps = Shared & {
  kind: WorkKind; words: string; /** Finished steps, the oldest first. */ steps?: WorkStep[]; /** The step it is on, when it can be looked into already. */ now?: WorkStep;
  /** When the turn began; without it no time stands there. */ since?: string; ahead?: number; /** It waits: nothing moves. */ rests?: boolean;
};
/** While an agent works. */
export function WorkLine({ kind, words, steps = [], now, since, ahead = 0, rests = false, more = nothing, behind, name }: LineProps) {
  const all = now ? [...steps, now] : steps, { place, open, press } = useOpen(all, true), { before, icons } = whileItWorks(steps), stands = useRef<Map<string, number> | null>(null);
  const key = icons.map(one => one.id).join('|'), ids = useRef<string[]>([]);
  useLayoutEffect(() => { ids.current = all.map(step => step.id); });
  useLayoutEffect(() => {
    const row = place.current; if (!row) return undefined;
    makeRoom(row); comeUp(row);
    return () => { const line = row.querySelector<HTMLElement>('.wl'); if (line) leave(line, ids.current); };
  }, [place]);
  useLayoutEffect(() => {
    const row = place.current, big = row?.querySelector<HTMLElement>('.wl-i'), was = stands.current; if (!row || !big) return;
    const small = [...row.querySelectorAll<HTMLElement>('.wl-d>.wl-sm')].filter(one => one.offsetWidth), idOf = (one: HTMLElement) => one.dataset.step || '';
    stands.current = new Map(small.map(one => [idOf(one), one.offsetLeft]));
    // A chat that opens in the middle of a turn shows what is done already; only what ends from now on glides.
    const known = small.findLastIndex(one => was?.has(idOf(one))), fresh = small.slice(known + 1); if (!was || fresh.length > 3) return;
    for (const one of small) { const from = was.get(idOf(one)); if (from !== undefined) slideFrom(one, from - one.offsetLeft, 0, 620); }
    for (const one of fresh) dock(one, big.offsetLeft - one.offsetLeft, big.offsetTop - one.offsetTop);
  }, [key, place]);
  return (
    <div className="steps live" ref={place} data-steps={name}>
      <button type="button" className={`wl live${rests ? ' rests' : ''}`} aria-expanded={open} onClick={press} title={all.length ? t('Show the steps') : undefined}>
        <Swap className="wl-i" id={`${kind} ${rests}`} ms={620} into="scale(.45) rotate(-24deg)" away="scale(.45)"><WorkIcon kind={kind} still={rests} /></Swap>
        <Swap className="wl-w" id={words} ms={560} into="translateY(15px)" away="translateY(-15px)" status><Light words={words} /></Swap>
        <span className="wl-d">{before > 0 ? <span className="wl-before">+{before}</span> : null}{icons.map(one => <SmallIcon key={one.id} one={one} />)}</span>
        {since && !Number.isNaN(Date.parse(since)) ? <Clock since={since} ahead={ahead} /> : null}
      </button>
      {open ? <List steps={all} live more={more} behind={behind} /> : null}
    </div>
  );
}
const countWords = (count: number, failed: number) => {
  const all = count === 1 ? t('1 step') : t`${count} steps`;
  return failed ? <>{all}, <b className="wl-bad">{t`${failed} failed`}</b></> : all;
};
/** When it is done: the same steps as one quiet line. */
export function WorkDone({ steps, seconds, more = nothing, behind, name }: Shared & { steps: WorkStep[]; seconds?: number }) {
  const { place, open, press } = useOpen(steps, false);
  useLayoutEffect(() => { if (place.current) comeHome(place.current, steps.map(step => step.id)); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- it comes home once
  return (
    <div className="steps" ref={place} data-steps={name}>
      <button type="button" className="wl did" aria-expanded={open} onClick={press} title={t('Show the steps')}>
        <span className="wl-d">{whenDone(steps).map(one => <SmallIcon key={one.id} one={one} />)}</span>
        <span className="wl-n count">{countWords(countOf(steps), failedOf(steps))}</span>{seconds === undefined ? null : <time>{timeWords(seconds)}</time>}<span className="wl-more">{ARROW}</span>
      </button>
      {open ? <List steps={steps} live={false} more={more} behind={behind} /> : null}
    </div>
  );
}
