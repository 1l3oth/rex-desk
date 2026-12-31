import './share.css';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Pop } from '../../components/controls';
import { Button, Choice } from '../../design';
import { GLIDE, move } from '../../design/line/moves';
import { calm, still } from '../../lib/calm';
import { t } from '../../lib/i18n';
import { useUi } from '../../lib/ui-store';
import { addressOf, closeShare, headingBy, keepOut, letIn, makeLink, opened, openShare, pageOf, shareOf, stopSharing, timeLeft, useCopied, useShareNews, useShareWindow, useShares, whyNot, type Page, type Share } from './data';
import { someone, wantsIn } from './words';
import { DEVICE, LESS, MORE, SHARE } from './icons';

// Share, in the chat and in the full view of a page: how many people, how long, a link. Then who came in, who knocks, and Stop.
const MOST = 50;
type Seat = { id: string; who: Share['came'][number] | undefined };
/** One ball for each person; it lights up when somebody comes in. */
function Seats({ people, came }: { people: number; came: Share['came'] }) {
  const seats = Array.from({ length: people }, (_, at): Seat => ({ id: `seat ${at + 1}`, who: came[at] })), size = people > 18 ? ' many' : ' few';
  return (
    <ul className={`shp-seats${people > 6 ? size : ''}`}>
      {seats.map(({ id, who }) => <li key={id} className={who ? 'in' : ''} title={who ? someone(who) : t('Free place')}>{DEVICE[who?.device || 'phone']}</li>)}
    </ul>
  );
}
/** One press, one more. Held down, it goes on. */
function Step({ by, label, onStep, off }: { by: number; label: string; onStep: (by: number) => void; off: boolean }) {
  const [held, setHeld] = useState(false), step = useRef(onStep);
  useEffect(() => { step.current = onStep; });
  useEffect(() => {
    if (!held) return undefined;
    let waited = 0; const timer = setInterval(() => { waited++; if (waited > 4) step.current(by); }, 90), stop = () => setHeld(false);
    // At the window: a button that got to its end is off and hears nothing itself.
    for (const name of ['pointerup', 'pointercancel', 'blur']) addEventListener(name, stop);
    return () => { clearInterval(timer); for (const name of ['pointerup', 'pointercancel', 'blur']) removeEventListener(name, stop); };
  }, [held, by]);
  return (
    <button type="button" aria-label={label} title={label} disabled={off} onClick={() => onStep(by)} onPointerDown={() => setHeld(true)}>
      {by < 0 ? LESS : MORE}
    </button>
  );
}

function Making({ page }: { page: Page }) {
  const [mode, setMode] = useState('some'), [people, setPeople] = useState(5), [days, setDays] = useState('7'), [busy, setBusy] = useState(false), [wrong, setWrong] = useState('');
  const make = async () => {
    setBusy(true); setWrong('');
    try { await makeLink(page, mode === 'some' ? people : null, Number(days)); } catch (error) { setWrong(whyNot(error)); }
    setBusy(false);
  };
  const step = (by: number) => setPeople(now => Math.min(MOST, Math.max(1, now + by)));
  return (
    <>
      <Choice whole label={t('Who can open it')} value={mode} onChange={setMode} items={[['some', t('Some people')], ['anyone', t('Anyone with the link')]]} />
      {mode === 'some' ? (
        <>
          <Seats people={people} came={[]} />
          <div className="shp-many">
            <Step by={-1} label={t('One less')} onStep={step} off={people === 1} />
            <b role="status">{people === 1 ? t('1 person') : t`${people} people`}</b>
            <Step by={1} label={t('One more')} onStep={step} off={people === MOST} />
          </div>
        </>
      ) : null}
      <div className="shp-till">
        <span>{t('Open for')}</span>
        <Choice whole label={t('Open for')} value={days} onChange={setDays} items={[['1', t('1 day')], ['7', t('7 days')], ['30', t('30 days')]]} />
      </div>
      {wrong ? <p className="shp-wrong" role="alert">{wrong}</p> : null}
      <Button kind="main" off={busy} onClick={() => void make()}>{busy ? t('Making the link…') : t('Make the link')}</Button>
    </>
  );
}

function Came({ share }: { share: Share }) {
  const last = share.came.at(-1);
  return <p className="shp-came" role="status"><b>{opened(share)}</b>{last ? t`The last one: ${someone(last)}.` : t('Send the link to them.')}</p>;
}
function Live({ share }: { share: Share }) {
  const { copied, copy } = useCopied(), link = useRef<HTMLInputElement>(null), [knock] = share.knocks;
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState('');
  const run = async (work: () => Promise<unknown>) => { setBusy(true); setWrong(''); try { await work(); } catch (error) { setWrong(whyNot(error)); } setBusy(false); };
  const onCopy = async () => { if (!await copy(share.url)) { link.current?.focus(); link.current?.select(); } };
  return (
    <>
      <div className="shp-link">
        <input ref={link} readOnly value={share.url.replace(/^https:\/\//, '')} aria-label={t('The link')} onFocus={event => event.target.select()} />
        <button type="button" onClick={() => void onCopy()}>{copied ? t('Copied') : t('Copy')}</button>
      </div>
      {share.people === null ? null : <Seats people={share.people} came={share.came} />}
      <Came share={share} />
      {knock ? (
        <div className="shp-door">
          <span><b>{wantsIn(share.count + 1)}</b>{someone(knock)}</span>
          <button type="button" className="quiet" disabled={busy} onClick={() => void run(() => keepOut(share, knock.id))}>{t('Keep out')}</button>
          <button type="button" disabled={busy} onClick={() => void run(() => letIn(share, knock.id))}>{t('Let in')}</button>
        </div>
      ) : null}
      {wrong ? <p className="shp-wrong" role="alert">{wrong}</p> : null}
      <footer>
        <span>{timeLeft(share)}</span>
        <button type="button" disabled={busy} onClick={() => void run(async () => { await stopSharing(share); closeShare(); })}>{t('Stop sharing')}</button>
      </footer>
    </>
  );
}

/** It opens out of its button, and grows or shrinks to what stands in it. */
function Pane({ title, mark, children }: { title: string; /** Another word when something else stands in it. */ mark: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), high = useRef(0);
  useLayoutEffect(() => {
    const node = box.current; if (!node || still()) return;
    if (calm()) node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
    else node.animate([{ opacity: 0, transform: 'scale(.86) translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 480, easing: GLIDE });
  }, []);
  useLayoutEffect(() => {
    const node = box.current; if (!node) return;
    const now = node.offsetHeight, was = high.current; high.current = now;
    if (was && was !== now && !calm() && !still()) move(node, [{ height: `${was}px` }, { height: `${now}px` }], { duration: 420 });
  }, [mark]);
  return <div ref={box} className="b-pop ds-pop shp"><header><h2>{title}</h2></header>{children}</div>;
}
export function SharePane({ page, share }: { page: Page; share: Share | undefined }) {
  const mark = share ? `${share.id} ${share.knocks.length > 0} ${share.people}` : 'making';
  return <Pane title={share ? t('Shared') : t('Share this page')} mark={mark}>{share ? <Live key={share.id} share={share} /> : <Making page={page} />}</Pane>;
}

/** Share, beside Download in the full view. */
export function ShareButton({ src, title }: { src: string; title: string }) {
  const { on, shares } = useShares(), node = useRef<HTMLButtonElement>(null), page = pageOf(src, title), share = page ? shareOf(shares, page) : undefined;
  if (!on || !page) return null;
  return (
    <button ref={node} type="button" className={`btn small shp-btn${share ? ' live' : ''}`} aria-haspopup="dialog" onClick={() => openShare(page, node.current)}>
      {SHARE}{share ? t('Shared') : t('Share')}{share?.knocks.length ? <i className="shp-dot" /> : null}
    </button>
  );
}

// The button under a page in the chat is part of the message's own text, and that is never drawn again. Which pages are shared is a rule for all of them.
const quoted = (text: string) => `"${CSS.escape(text)}"`;
function useChatButtons(on: boolean, shares: Share[]) {
  useEffect(() => {
    document.documentElement.toggleAttribute('data-share', on); if (!on) return undefined;
    const sheet = new CSSStyleSheet(), buttons = (list: Share[]) => list.map(one => `.md-share[data-page-share=${quoted(addressOf(one))}]`).join(',');
    const rule = (list: Share[], what: string, says: string) => { if (list.length) sheet.insertRule(`:is(${buttons(list)})${what}{${says}}`); };
    rule(shares, '', 'border-color:color-mix(in srgb,var(--good) 45%,transparent);background:color-mix(in srgb,var(--good) 16%,transparent);color:var(--good)');
    rule(shares, ' .is-not', 'display:none'); rule(shares, ' .is', 'display:inline'); rule(shares.filter(one => one.knocks.length), ' .shp-dot', 'display:block');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter(one => one !== sheet); };
  }, [on, shares]);
}
/** Once per window: the small window itself, and the Share buttons in the messages. */
export function ShareHost() {
  const { on, shares } = useShares(), { page, from } = useShareWindow(), share = page ? shareOf(shares, page) : undefined, at = useRef<HTMLElement | null>(null);
  useShareNews(Boolean(page)); useChatButtons(on, shares);
  useLayoutEffect(() => { at.current = from; }, [from]);
  useEffect(() => {
    const press = (event: MouseEvent) => {
      const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-page-share]') : null; if (!button || event.defaultPrevented) return;
      event.preventDefault(); const picked = pageOf(button.dataset.pageShare || '', headingBy(button));
      if (picked) openShare(picked, button); else useUi.getState().say(t('That did not work. Try again.'), true);
    };
    document.addEventListener('click', press); return () => document.removeEventListener('click', press);
  }, []);
  if (!on || !page) return null;
  return (
    <Pop key={`${page.run} ${page.file}`} from={from ? { current: from } : at} title={share ? t('Shared') : t('Share this page')} close={closeShare} className="ds-float shp-float">
      <SharePane page={page} share={share} />
    </Pop>
  );
}
