import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { still } from '../../lib/calm';
import { t } from '../../lib/i18n';
import { close, hasBegun, isOver, nextLook, nextOf, stillOf, useHere, useNews, type News } from './data';
import { Frame, type Told } from './frame';
import { isCovered, whenQuiet } from './quiet';
import './news.css';

const LEAVES = 200, STEADY = 500, LONGEST_WAIT = 60_000, UNKNOWN = 300;
const nameOf = ({ id, rev, lang }: News) => `${id}.${rev}.${lang}`;

/** The time, moved on when a planned banner comes near. A computer that sleeps stops its timers, so it looks at the clock every minute while one is planned. */
function useMoment(list: News[]) {
  const [now, setNow] = useState(() => Date.now()), next = nextLook(list, now);
  useEffect(() => {
    if (next === Infinity) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(next - Date.now(), 0) + 20, LONGEST_WAIT));
    return () => clearTimeout(timer);
  }, [next, now]);
  return now;
}

/** Over the app: the keyboard goes to the banner itself, so an Enter by accident presses nothing. It stays there, unless a dialog lies over it, and goes back to where it was. */
function useKeyboardIn(box: RefObject<HTMLElement | null>, on: boolean) {
  useLayoutEffect(() => {
    if (!on) return;
    const before = document.activeElement, take = () => box.current?.focus({ preventScroll: true });
    const hold = ({ target }: FocusEvent) => { if (target instanceof Element && target.closest('.chat-shell') && !isCovered()) take(); };
    // Only the X closes it (Rex, 12-30): Escape does nothing here, also not to what lies behind.
    const stays = (event: KeyboardEvent) => { if (event.key === 'Escape') event.stopPropagation(); }, own = box.current;
    take(); document.addEventListener('focusin', hold); own?.addEventListener('keydown', stays);
    return () => {
      document.removeEventListener('focusin', hold); own?.removeEventListener('keydown', stays);
      if (before instanceof HTMLElement && before.isConnected && !isCovered()) before.focus({ preventScroll: true });
    };
  }, [box, on]);
}

/** The pages of one banner: the one that is seen, and behind it a changed one until that is ready. */
function usePages(now: News) {
  const [told, setTold] = useState<Record<string, Told>>({}), [shown, setShown] = useState<News | null>(null), [turn, setTurn] = useState(0);
  const wanted = nameOf(now), state = told[wanted], isReady = shown !== null && nameOf(shown) === wanted, isEmpty = state?.shows === false;
  if (state?.shows && !isReady) { setShown(now); setTold({ [wanted]: state }); }
  // Nothing of it came, like a picture without internet: never an empty banner. It is tried again when the internet is back.
  useEffect(() => {
    if (!isEmpty) return;
    const again = () => { setTold({}); setTurn(count => count + 1); };
    addEventListener('online', again); return () => removeEventListener('online', again);
  }, [isEmpty]);
  const put = (name: string, each: Told) => setTold(all => ({ ...all, [name]: each }));
  return { shown, isReady, turn, told, put, pages: shown && !isReady ? [shown, now] : [now] };
}

/** Over the app it is a dialog; in the corner the app stays as usable as before. */
const roleOf = (over: boolean, name: string, up: boolean) => ({ role: over ? 'dialog' : 'region', 'aria-modal': over || undefined, 'aria-label': name, 'aria-hidden': !up || undefined });
const phaseOf = (up: boolean, leaving: boolean, steady: boolean) => { if (!up) return ' waits'; return `${leaving ? ' leaves' : ' up'}${steady ? '' : ' fresh'}`; };

/** beside: how often the person pressed next to it; each time the X lights up. */
function CloseButton({ beside, press }: { beside: number; press: () => void }) {
  return <button type="button" className="bn-x" aria-label={t('Close')} title={t('Close')} onClick={press}>
    {beside ? <i key={beside} className="bn-ring" aria-hidden="true" /> : null}
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
  </button>;
}

interface Asked {
  /** null: it goes. */
  item: News | null; last: News;
  /** The person opened it from Notifications. */
  asked: boolean;
  up: boolean; opened: (item: News) => void; gone: () => void;
}
/** One banner. Its page gets ready out of sight, then it waits for a quiet moment, then it stands there until the X. */
function Popup({ item, last, asked, up, opened, gone }: Asked) {
  const box = useRef<HTMLElement>(null), [steady, setSteady] = useState(false), [beside, setBeside] = useState(0), now = item || last, leaving = !item;
  const { shown, isReady, turn, told, put, pages } = usePages(now), face = shown || now, { size, place } = face.banner || { size: 'm', place: 'middle' }, over = up && place === 'middle';
  const open = useRef(opened), end = useRef(gone);
  useEffect(() => { open.current = opened; end.current = gone; });

  useEffect(() => {
    if (up || leaving || !isReady) return;
    if (asked) { open.current(now); return; }
    return whenQuiet(() => hasBegun(now, Date.now()) && !isOver(now, Date.now()), () => open.current(now));
  }, [up, leaving, isReady, asked, now]);
  useEffect(() => { if (!leaving) return; const timer = setTimeout(() => end.current(), still() ? 0 : LEAVES); return () => clearTimeout(timer); }, [leaving]);
  // A press that was meant for what stood there a moment ago does nothing.
  useEffect(() => { if (!up) return; const timer = setTimeout(() => setSteady(true), STEADY); return () => clearTimeout(timer); }, [up]);
  useLayoutEffect(() => { const { classList } = document.documentElement; classList.toggle('bn-here', up); return () => classList.remove('bn-here'); }, [up]);
  useKeyboardIn(box, over && !leaving);

  return <>
    {over ? <div className={`bn-back${leaving ? ' leaves' : ''}`} role="presentation" onMouseDown={event => { event.preventDefault(); setBeside(count => count + 1); }} /> : null}
    <section ref={box} data-feature="news-banner" className={`bn sz-${size} at-${place}${phaseOf(up, leaving, steady)}`} tabIndex={-1} {...roleOf(over, face.title, up)}>
      <CloseButton beside={beside} press={() => { if (item) void close(item); }} />
      <div className="bn-in">
        {pages.map(page => {
          const name = nameOf(page), height = told[name]?.height || UNKNOWN;
          return <div key={`${name}.${turn}`} className={`bn-page${shown && name !== nameOf(shown) ? ' waits' : ''}`} style={{ '--h': `${height}px` } as CSSProperties}>
            <Frame item={page} ready={each => put(name, each)} grown={tall => { if (told[name]) put(name, { ...told[name], height: tall }); }} />
          </div>;
        })}
      </div>
    </section>
    {up && !over && !leaving ? <p className="bn-sr" role="status">{face.title}</p> : null}
  </>;
}

export default function Banner({ stamp }: { stamp: string }) {
  const known = useNews(stamp), list = known?.list || [], now = useMoment(list), { asked: wish, closed } = useHere(), [open, setOpen] = useState<News | null>(null);
  const asked = (wish && list.find(item => item.id === wish && item.banner)) || null;
  let item = asked || open;
  if (!asked && known) item = open ? stillOf(open, known, closed) : nextOf(list, now);
  // The newest of the one that stands open is kept: it is still there when the list is not.
  if (open && item && item !== open && item.id === open.id) setOpen(item);
  const last = item || open;
  if (!last?.banner) return null;
  return <Popup key={last.id} item={item} last={last} asked={asked !== null} up={open?.id === last.id} opened={setOpen} gone={() => setOpen(null)} />;
}
