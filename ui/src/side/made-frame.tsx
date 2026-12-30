import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { addWords } from '../components/chat/composer';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { useSnapshot } from '../lib/query';
import { isOff, tryAgain, useRuns } from './made-run';
import { lettersAt } from './letters';
import { allow, isDark, lookAt, send, tellWhy, trouble, useLooks, wire, type Fill, type Hears, type Order } from './made-wire';
import { controls } from './made-words';
import { tellAgent } from './tell-agent';
import type { Colour, Made, Size } from './types';

// One widget an agent made, at work on the board: its page in a locked frame, fed with live data. It runs only while it is in sight.
// The question whether it may switch something stands outside of it, and so does what went wrong in it, for its agent to repair.
export type MadeProps = { widget: Made; runId: string; agentId: string; name: string; size: Size; colour: Colour };

const AWAY = 20_000, SOON = 2000, REST = 60, AGAIN = 10_000, BLINK = 500;
const MOST: Record<Size, number> = { s: 170, m: 320, l: 640 }, HIGH = 'rex-widgets-high';
// How high each one was: the board does not jump when it is opened again.
const highs = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(HIGH) || '{}') || {}; } catch { return {}; } };
const keepHigh = (key: string, high: number) => { try { localStorage.setItem(HIGH, JSON.stringify({ ...highs(), [key]: high })); } catch { /* private window: it opens with the usual height */ } };

/** Whether its place is in sight or close to it. It stays for a while after that, so scrolling up and down does not start it anew. */
export function useNear(box: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = box.current; if (!node) return;
    let clock = 0;
    const watch = new IntersectionObserver(([entry]) => {
      clearTimeout(clock);
      if (entry.isIntersecting) setNear(true); else clock = window.setTimeout(() => setNear(false), AWAY);
    }, { root: node.closest('.b-scroll'), rootMargin: '120px' });
    watch.observe(node); return () => { clearTimeout(clock); watch.disconnect(); };
  }, [box]);
  return near;
}

const DESK = new Set(['now', 'agents', 'tasks', 'limits', 'quiet']);
type Live = { data: Record<string, unknown>; computer: string; at?: string; again: number };
/** Its live data: again after the time the desk says, and soon after something it shows changed on the desk. */
function useLive({ id, changedAt, wants, valuesAt = '' }: Made, agentId: string) {
  const { dataUpdatedAt } = useSnapshot(), changed = wants.some(name => DESK.has(name)) ? dataUpdatedAt : 0, asked = useRef(0);
  const { data, refetch } = useQuery({
    queryKey: ['widget', id, changedAt, agentId], staleTime: 0,
    queryFn: () => { asked.current = Date.now(); return api<Live>(`/widgets/${id}/data?agent=${encodeURIComponent(agentId)}`, { timeout: 20_000 }); },
    // Without the time in it, an answer that says the same draws nothing.
    select: ({ data: live, computer }) => ({ live, computer }), refetchInterval: ({ state }) => (state.data?.again || REST) * 1000,
  });
  useEffect(() => {
    if (!asked.current) return;
    const clock = setTimeout(() => void refetch(), Math.max(0, asked.current + SOON - Date.now())); return () => clearTimeout(clock);
  }, [changed, valuesAt, refetch]);
  return data;
}

type Question = { names: string[]; done: (yes: boolean) => void };
function Ask({ names, computer, done }: Question & { computer: string }) {
  const box = useRef<HTMLDivElement>(null), since = useRef(0);
  useEffect(() => { since.current = performance.now(); box.current?.focus({ preventScroll: true }); }, []);
  // It takes the place of the widget under the pointer: the second half of a double click must not answer it.
  const press = (yes: boolean) => { if (performance.now() - since.current > BLINK) done(yes); };
  const words = t`May this widget control ${controls(names)} on ${computer}?`;
  return (
    <div className="b-ask" ref={box} role="group" aria-label={words} tabIndex={-1}>
      <p><b>{words}</b><small>{t('It asks only this once.')}</small></p>
      <div><button type="button" className="wk-word main" data-widget-yes onClick={() => press(true)}>{t('Yes, it may')}</button>
        <button type="button" className="wk-word" data-widget-no onClick={() => press(false)}>{t('Not now')}</button></div>
    </div>
  );
}

/** An order of the widget, with the question first when it needs a yes. One at a time. */
function useOrders(id: string) {
  const [question, setQuestion] = useState<Question | null>(null), busy = useRef(false), client = useQueryClient();
  const ask = (names: string[]) => new Promise<boolean>(done => { setQuestion({ names, done }); }).finally(() => setQuestion(null));
  async function carryOut(what: string, value: unknown) {
    const first = await send(id, what, value), names = first.ask || [what];
    if (first.why !== 'ask') return first;
    return await ask(names) && await allow(id, true, names) ? send(id, what, value) : { ok: false, why: 'no' };
  }
  async function take({ what, value, real, answer }: Order) {
    if (!real || busy.current) { answer(false, real ? 'often' : 'press'); return; }
    busy.current = true;
    const done = await carryOut(what, value); busy.current = false;
    tellWhy(done, what); answer(done.ok, done.why);
    if (done.ok) void client.invalidateQueries({ queryKey: ['widget'] });
  }
  return { question, take };
}

/** That something went wrong stands where the widget stands. The error itself is for its agent, who gets it with one press. */
function Broken({ widget, runId, name, text, says = '', again }: MadeProps & { text: string; says?: string; again: () => void }) {
  const [told, setTold] = useState(false);
  const repair = async () => { setTold(true); if (!await tellAgent(runId, t`Please fix the widget "${widget.title}" on the right side. It says: ${text}`)) setTold(false); };
  return (
    <div className="b-ask" role="status" data-widget-broken>
      <p><b>{t('Something in this widget broke.')}</b>{says ? <small>{says}</small> : null}</p>
      <div><button type="button" className="wk-word main" data-widget-fix disabled={told} onClick={() => void repair()}>{told ? t`${name} is on it` : t`Ask ${name} to fix it`}</button>
        <button type="button" className="wk-word" data-widget-again onClick={again}>{t('Try again')}</button></div>
    </div>
  );
}

// A wave that stands upright; it repeats every 64 px, so sliding it down by 64 has no seam.
const wave = (high: number, shift: number) => {
  const dots = Array.from({ length: 141 }, (_, at) => at * 5 - 64).map(down => `L${(Math.sin((down + shift) / 32 * Math.PI) * high).toFixed(2)} ${down}`);
  return `M-900 -64${dots.join('')}L-900 636z`;
};
const WAVES = [wave(4, 0), wave(3.4, 30)];
/** What the widget said with rex.fill, drawn on its pane: the frame itself ends before the edge. */
function Filled({ fill: { at, tone, going, cap } }: { fill: Fill }) {
  const style = { '--at': at, '--tone': `var(--${tone})` } as CSSProperties;
  return (
    <span className={`b-fill${going ? ' going' : ''}${cap ? ' cap' : ''}`} aria-hidden="true" style={style}>
      {WAVES.map(path => <span key={path}><b><svg><path d={path} /></svg></b></span>)}<i />
    </span>
  );
}

/** Hands the widget the letters of the look: once when it runs, and again when another look has other ones. */
function useLetters(frame: RefObject<HTMLIFrameElement | null>, line: RefObject<ReturnType<typeof wire> | null>, runs: boolean, looks: number) {
  const had = useRef('');
  useEffect(() => {
    const place = frame.current?.parentElement; if (!runs || !place) { had.current = ''; return; }
    let over = false;
    void lettersAt(place).then(letters => { if (over || letters.sans === had.current) return; had.current = letters.sans; line.current?.post({ kind: 'letters', ...letters }); });
    return () => { over = true; };
  }, [frame, line, runs, looks]);
}

type FrameProps = MadeProps & { high: number; onHeight: (height: number) => void };
function Frame({ high, onHeight, ...props }: FrameProps) {
  const { widget, runId, agentId, size, colour } = props;
  const frame = useRef<HTMLIFrameElement>(null), line = useRef<ReturnType<typeof wire> | null>(null);
  const [stage, setStage] = useState<'' | 'here' | 'ready'>(''), [turn, setTurn] = useState(() => ({ count: 0, dark: isDark() }));
  const [broken, setBroken] = useState(''), [fill, setFill] = useState<Fill | null>(null);
  const { question, take } = useOrders(widget.id), live = useLive(widget, agentId), looks = useLooks(), dark = isDark();
  // It starts in the look of that moment and hears of every other one, so a new look never starts it anew.
  const anew = () => setTurn(({ count }) => ({ count: count + 1, dark: isDark() }));
  const now: Hears = {
    here: () => setStage('here'), ready: () => setStage('ready'), height: onHeight, order: order => void take(order),
    write: text => addWords(runId, text), broke: setBroken, fill: setFill,
  };
  const hears = useRef(now), made = useRef(widget), asked = useRef(false);
  useLayoutEffect(() => { hears.current = now; });
  useLayoutEffect(() => {
    if (!frame.current) return;
    const mine = wire(frame.current, made.current, () => hears.current); line.current = mine;
    return () => { mine.end(); line.current = null; };
  }, [turn]);
  // The keyboard goes back to where the switch was pressed.
  useEffect(() => { if (asked.current && !question) frame.current?.focus({ preventScroll: true }); asked.current = Boolean(question); }, [question]);
  // The desk did not answer just then: the frame is empty, so it is loaded once more.
  useEffect(() => { if (stage) return; const clock = setTimeout(anew, AGAIN); return () => clearTimeout(clock); }, [stage, turn]);
  useEffect(() => {
    const place = frame.current?.parentElement;
    if (stage !== 'ready' || !live || !place) return;
    const worn = lookAt(place, size);
    line.current?.dress(worn.dark); line.current?.post({ kind: 'data', data: live.live, computer: live.computer, ...worn });
  }, [stage, live, size, colour, looks]);
  useLetters(frame, line, stage === 'ready', looks);
  const again = () => { setBroken(''); setFill(null); setStage(''); anew(); };
  const shown = stage === 'ready' && Boolean(live), src = `/api/widgets/${widget.id}/page?v=${encodeURIComponent(widget.changedAt)}&dark=${turn.dark ? 1 : 0}`;
  return (
    <>
      {fill && shown && !question ? <Filled fill={fill} /> : null}
      <div className={`b-run${shown && !question ? '' : ' away'}${broken ? ' broke' : ''}`} style={{ height: high }}>
        <iframe key={turn.count} ref={frame} className={dark ? 'dark' : ''} sandbox="allow-scripts" referrerPolicy="no-referrer" title={widget.title} src={src} />
      </div>
      {question ? <Ask {...question} computer={live?.computer || t('this computer')} /> : null}
      {shown || question || broken ? null : <p className="b-none b-late">{t('Loading…')}</p>}
      {broken && !question ? <Broken {...props} text={broken} again={again} /> : null}
    </>
  );
}

const HANGS = 'It stopped answering: an endless loop, or far too many messages at once.';
function Stopped(props: MadeProps) {
  const { id } = props.widget;
  useEffect(() => { trouble(id, HANGS); }, [id]);
  const says = t('It stopped answering.');
  return <Broken {...props} text={says} says={says} again={() => tryAgain(id)} />;
}
const Waits = () => (
  <div className="b-ask"><p>{t('This one waits, because another widget stopped answering.')}</p>
    <div><button type="button" className="wk-word" data-widget-reload onClick={() => tryAgain()}>{t('Reload')}</button></div>
  </div>
);

function Place(props: MadeProps) {
  const { widget, size } = props, box = useRef<HTMLDivElement>(null), near = useNear(box), [said, setSaid] = useState(0);
  const key = `${widget.id} ${size}`, fits = (height: number) => Math.max(24, Math.min(MOST[size], Math.round(height))), high = fits(said || highs()[key] || 84);
  const onHeight = (height: number) => { setSaid(height); keepHigh(key, fits(height)); };
  return (
    <div className="b-live" ref={box} style={{ minHeight: high }}>
      {near ? <Frame key={widget.changedAt} {...props} high={high} onHeight={onHeight} /> : null}
    </div>
  );
}
export function MadeFrame(props: MadeProps) {
  const { widget } = props, { off, stuck } = useRuns();
  if (isOff(off, widget.id, widget.changedAt)) return <Stopped {...props} />;
  return stuck ? <Waits /> : <Place {...props} />;
}
