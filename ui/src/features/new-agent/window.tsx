import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as Key, type PointerEvent as Point } from 'react';
import { AnimatePresence, MotionConfig, animate, motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react';
import { nav } from '../../classic/open';
import { agentPicture, useFaces } from '../../classic/av';
import { AiLogo } from '../../components/ai-logo';
import { Picker } from '../../components/picker';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { GREETING, refresh } from '../agents/actions';
import { EASE, SPRING } from '../welcome/motion';
import { Flight, placesOf, planOf, type Plan } from './flight';
import { Maker, Person, SPOTS, mod, useOwn, wrap } from './lineup';
import { makeAgent, readAis, readProjects, tell, type Ai, type Made, type Project } from './make';
import { freeName, kindOf } from './own-words';
import { TEAM, helperFor, type Helper } from './team';
import './new-agent.css';

const SignIn = lazy(() => import('./sign-in'));
const PHONE = matchMedia('(max-width:760px)');
const usePhone = () => { const [phone, set] = useState(PHONE.matches); useEffect(() => { const look = () => set(PHONE.matches); PHONE.addEventListener('change', look); return () => PHONE.removeEventListener('change', look); }, []); return phone; };
// The window as it was drawn, and how big it may grow on a big screen.
const WIDE = { w: 920, h: 640, most: 1.25 };
const BAR = document.documentElement.classList.contains('has-win-bar') ? 40 : 0;
const sizeNow = () => Math.min(WIDE.most, Math.max(1, Math.min(innerWidth / 1280, innerHeight / 800)), (innerWidth - 32) / WIDE.w, (innerHeight - BAR - 24) / WIDE.h);
const useSize = () => { const [size, set] = useState(sizeNow); useEffect(() => { const look = () => set(sizeNow()); addEventListener('resize', look); return () => removeEventListener('resize', look); }, []); return size; };

// The part of the screen the phone's keyboard leaves free: the sheet stands in it, so the person sees who comes while they type.
interface Room { bottom: number; height: number }
const useKeys = (phone: boolean) => {
  const [room, set] = useState<Room | null>(null);
  useEffect(() => {
    const view = visualViewport; if (!phone || !view) return;
    const look = () => set(view.scale > 1.01 || innerHeight - view.height < 120 ? null : { bottom: Math.max(0, Math.round(innerHeight - view.offsetTop - view.height)), height: Math.round(view.height) });
    for (const kind of ['resize', 'scroll']) view.addEventListener(kind, look);
    return () => { for (const kind of ['resize', 'scroll']) view.removeEventListener(kind, look); };
  }, [phone]);
  return room;
};

const Icon = ({ d, size = 20, wide = 1.8 }: { d: string; size?: number; wide?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={wide} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const CLOSE = 'M18 6 6 18M6 6l12 12', LEFT = 'm15 18-6-6 6-6', RIGHT = 'm9 18 6-6-6-6', UP = 'm5 12 7-7 7 7M12 19V5', PEN = 'M21.2 6.8a2.8 2.8 0 0 0-4-4L3.8 16.2 2 22l5.8-1.800zM15 5l4 4', TUNE = 'M21 5h-7M10 5H3M21 12h-9M8 12H3M21 19h-5M12 19H3M14 3v4M8 10v4M16 17v4';
const Play = () => <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M7 4.800v14.400a1 1 0 0 0 1.530.850l11.500-7.200a1 1 0 0 0 0-1.700L8.530 3.950A1 1 0 0 0 7 4.800z" /></svg>;

function Name({ value, change }: { value: string; change: (name: string) => void }) {
  const [edit, setEdit] = useState(false), byKey = useRef(false);
  // Ended with a key: the pen has the focus again. Ended with a press elsewhere: that has it.
  if (!edit) return <h3 className="na-name"><span>{value}</span><button type="button" className="na-pen" autoFocus={byKey.current} aria-label={t('Rename')} title={t('Rename')} onClick={() => { byKey.current = false; setEdit(true); }}><Icon d={PEN} size={17} /></button></h3>;
  const save = (input: HTMLInputElement) => { setEdit(false); change(input.value.trim() || value); };
  const keys = (event: Key<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault(); byKey.current = true;
    if (event.key === 'Enter') save(event.currentTarget); else setEdit(false);
  };
  return <div className="na-name"><input autoFocus defaultValue={value} maxLength={40} aria-label={t('Name')} onFocus={event => event.target.select()} onBlur={event => save(event.target)} onKeyDown={keys} /></div>;
}

/** What was pressed: who it is, what the agent is for, and the first words. key: which button, so it can show that it works. */
interface Start { who: Helper; key: string; purpose: string; say: string; hello?: boolean; words: HTMLElement | null }

function Panel({ phone, keys, size, from, project: asked, close, start }: { phone: boolean; keys: string; size: number; from: DOMRect | null; project: string; close: () => void; start: (plan: Plan | null) => void }) {
  const snap = useSnapshot().data, faces = useFaces().data?.AVATARS, still = useReducedMotion() ?? false;
  const src = (who: Helper) => agentPicture({ avatar: `a:${who.face}` }, faces), tint = (who: Helper) => /<rect[^>]*fill="(#[0-9a-f]{6})"/i.exec(faces?.[who.face] || '')?.[1] || 'var(--accent)';
  const [first] = useState(() => Math.max(0, TEAM.findIndex(item => item.id === snap?.welcome?.work)));
  const count = TEAM.length, spots = phone ? SPOTS.phone : SPOTS.wide, at = useMotionValue(still ? first : first - 3.4), aside = useSpring(0, { stiffness: 170, damping: 25 }), aim = useRef(first);
  const [current, setCurrent] = useState(first), [way, setWay] = useState(1), [names, setNames] = useState<Record<string, string>>({}), [text, setText] = useState(''), [home, setHome] = useState({ x: -280, y: 390 });
  const [more, setMore] = useState(false), [projects, setProjects] = useState<Project[] | null>(null), [project, setProject] = useState(asked), [ais, setAis] = useState<Ai[] | null>(null), [ai, setAi] = useState('');
  const [busy, setBusy] = useState(''), [gone, setGone] = useState(false), [error, setError] = useState(''), [signIn, setSignIn] = useState<Start | null>(null);
  const panel = useRef<HTMLElement>(null), line = useRef<HTMLDivElement>(null), spot = useRef<HTMLElement>(null), logo = useRef<HTMLSpanElement>(null), field = useRef<HTMLInputElement>(null);
  const own = useOwn(text), who = own.on ? (own.phase === 'face' ? own.guess : null) : TEAM[current]!;
  // Made once: pressing again after an error goes on with the agent that is there already. Its own name is not a taken one.
  const made = useRef<{ mark: string; agent: Made } | null>(null), taken = (snap?.specialists || []).filter(item => item.id !== made.current?.agent.id).map(item => item.name), nameOf = (helper: Helper) => freeName(names[helper.id] || helper.name, taken);
  const leanX = useSpring(0, { stiffness: 90, damping: 16 }), leanY = useSpring(0, { stiffness: 90, damping: 16 }), lean = useMemo(() => ({ x: leanX, y: leanY }), [leanX, leanY]);

  useEffect(() => { void readAis().then(setAis, () => {}); }, []);
  useEffect(() => { if ((more || asked) && !projects) void readProjects().then(setProjects, () => setProjects([])); }, [more, asked, projects]);
  const chosen = ais?.find(item => item.id === ai) || ais?.[0];

  // The ring turns in from the side until the one that fits the person's work stands in the middle.
  useEffect(() => { if (still) return; const run = animate(at, first, { type: 'spring', stiffness: 46, damping: 12.5, delay: 0.06 }); return () => run.stop(); }, [at, first, still]);
  const turn = useCallback((target: number, velocity = 0) => {
    setWay(target >= aim.current ? 1 : -1); aim.current = target; setCurrent(mod(target, count)); setError('');
    if (still) at.set(target); else animate(at, target, { type: 'spring', stiffness: 150, damping: 21, velocity });
  }, [at, count, still]);
  useEffect(() => { if (still) aside.jump(own.on ? 1 : 0); else aside.set(own.on ? 1 : 0); }, [own.on, aside, still]);
  useLayoutEffect(() => {
    if (!spot.current || !logo.current) return;
    const middle = spot.current.getBoundingClientRect(), mark = logo.current.getBoundingClientRect(), scale = middle.width / spot.current.offsetWidth || 1;
    setHome({ x: (mark.left + mark.width / 2 - middle.left - middle.width / 2) / scale, y: (mark.top + mark.height / 2 - middle.top - middle.height / 2) / scale });
  }, [own.on]);

  // The first job has the focus when the window opens and after each arrow key, so Enter starts it; a letter goes to the field.
  const wantsJob = useRef(true), firstJob = useCallback((button: HTMLButtonElement | null) => { if (button && wantsJob.current) { wantsJob.current = false; button.focus({ preventScroll: true }); } }, []);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const box = panel.current; if (!box || event.defaultPrevented || event.isComposing || (event.target as Element).closest?.('.pop')) return;
      const typing = event.target instanceof HTMLInputElement, inField = event.target === field.current;
      if (event.key === 'Tab') {
        const stops = [...box.querySelectorAll<HTMLElement>('button:not([tabindex="-1"],:disabled),input:not([type=hidden]),a[href]')].filter(item => item.getClientRects().length), now = document.activeElement as HTMLElement;
        const end = event.shiftKey ? stops[0] : stops.at(-1);
        if (now === end || !stops.includes(now)) { event.preventDefault(); (event.shiftKey ? stops.at(-1) : stops[0])?.focus(); }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (busy) return;
        if (signIn) setSignIn(null); else if (more) setMore(false); else if (text) setText(''); else close();
        return;
      }
      if (signIn || busy || event.ctrlKey || event.metaKey || event.altKey) return;
      if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && !text && (!typing || inField)) { event.preventDefault(); wantsJob.current = !inField; turn(aim.current + (event.key === 'ArrowRight' ? 1 : -1)); return; }
      if (!typing && event.key.length === 1 && event.key !== ' ') field.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', keys); return () => document.removeEventListener('keydown', keys);
  }, [busy, close, more, signIn, text, turn]);
  useEffect(() => {
    const row = line.current; if (!row) return;
    let sum = 0, hold = 0;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (performance.now() < hold || row.classList.contains('na-off')) return;
      sum += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(sum) < 30) return;
      turn(aim.current + Math.sign(sum)); sum = 0; hold = performance.now() + 190;
    };
    row.addEventListener('wheel', wheel, { passive: false }); return () => row.removeEventListener('wheel', wheel);
  }, [turn, signIn]);
  // The one in the middle leans a little toward the mouse.
  useEffect(() => {
    if (phone || still) return;
    const move = (event: PointerEvent) => {
      const middle = spot.current?.getBoundingClientRect(); if (!middle) return;
      leanX.set(Math.max(-13, Math.min(13, (event.clientX - middle.left - middle.width / 2) / 26))); leanY.set(Math.max(-10, Math.min(10, (middle.top + middle.height / 2 - event.clientY) / 26)));
    };
    addEventListener('pointermove', move); return () => removeEventListener('pointermove', move);
  }, [phone, still, leanX, leanY]);

  // A drag moves the ring with the hand and lets it run on a little.
  const drag = useRef<{ x: number; from: number; moved: boolean; last: [number, number][]; scale: number } | null>(null), dragged = useRef(false);
  const down = (event: Point) => { if (event.button || own.on || busy) return; drag.current = { x: event.clientX, from: 0, moved: false, last: [], scale: line.current!.getBoundingClientRect().width / line.current!.offsetWidth }; };
  const move = (event: Point) => {
    const now = drag.current; if (!now) return;
    const far = (event.clientX - now.x) / now.scale;
    if (!now.moved) { if (Math.abs(far) < 6) return; now.moved = true; at.stop(); now.from = at.get() + far / spots.step; line.current!.setPointerCapture(event.pointerId); }
    const place = now.from - far / spots.step, next = Math.round(place);
    at.set(place); now.last = [...now.last.slice(-5), [event.timeStamp, event.clientX]];
    if (next !== aim.current) { setWay(next > aim.current ? 1 : -1); aim.current = next; setCurrent(mod(next, count)); }
  };
  const up = () => {
    const now = drag.current; drag.current = null; if (!now?.moved) return;
    const start = now.last[0]!, end = now.last.at(-1)!, speed = (end[1] - start[1]) / Math.max(8, end[0] - start[0]) / now.scale;
    turn(Math.max(aim.current - 2, Math.min(aim.current + 2, Math.round(at.get() - speed * 130 / spots.step))), -speed * 1000 / spots.step);
    dragged.current = true; setTimeout(() => { dragged.current = false; }, 30);
  };
  const pick = useCallback((index: number) => { if (dragged.current || line.current?.classList.contains('na-off')) return; const step = wrap(index - mod(aim.current, count), count); if (step) turn(aim.current + step); }, [count, turn]);

  const begin = async (what: Start) => {
    if (busy) return;
    const name = nameOf(what.who);
    setBusy(what.key); setError(''); setMore(false);
    try {
      // No answer about the AIs is no reason to stop: the chat itself then says what is missing. "None" is looked at again: the person may have just signed in.
      const known = await readAis().catch(() => null), ready = known && !known.length ? await readAis(0).catch(() => null) : known;
      if (ready) setAis(ready);
      if (ready && !ready.length) { setBusy(''); setSignIn(what); return; }
      const mark = JSON.stringify([name, what.purpose, project, ai]);
      if (made.current?.mark !== mark) made.current = { mark, agent: await makeAgent({ name, face: what.who.face, purpose: what.purpose, project, ai: ready?.some(item => item.id === ai) ? ai : ready?.[0]?.id || '' }) };
      const { agent } = made.current, chat = await tell(agent, what.hello ? { text: GREETING, greeting: true } : { text: what.say });
      await refresh(); nav.open?.('run', chat.id);
      const places = still ? null : await placesOf(agent, chat.id, !what.hello), face = panel.current?.querySelector('.na-front .na-face, .na-maker .na-face, .na-sign .na-face');
      setGone(true); start(places && face ? planOf(src(what.who), face, what.words, places) : null);
    } catch (failed) { setBusy(''); setSignIn(null); setError(t((failed as Error).message)); }
  };
  const send = () => { if (own.words && !busy) void begin({ who: own.guess || helperFor(kindOf(own.words)), key: 'own', purpose: own.words, say: own.words, words: field.current }); };
  const job = (helper: Helper, index: number, button: HTMLElement) => void begin({ who: helper, key: `job${index}`, purpose: own.on ? own.words : helper.line, say: helper.jobs[index]!.say, words: button.querySelector('b') });

  // The sheet follows a finger that pulls it down by its top, and goes when it is let go far enough down.
  const pull = useRef<{ y: number; at: number } | null>(null);
  const sheet = phone ? {
    onPointerDown: (event: Point<HTMLElement>) => { if (!busy && !(event.target as Element).closest('button')) { pull.current = { y: event.clientY, at: event.timeStamp }; event.currentTarget.setPointerCapture(event.pointerId); } },
    onPointerMove: (event: Point<HTMLElement>) => { if (pull.current && panel.current) { panel.current.style.transition = 'none'; panel.current.style.translate = `0 ${Math.max(0, event.clientY - pull.current.y)}px`; } },
    onPointerUp: (event: Point<HTMLElement>) => {
      const from = pull.current; pull.current = null; if (!from || !panel.current) return;
      const far = event.clientY - from.y;
      if (far > 120 || far / Math.max(1, event.timeStamp - from.at) > 0.6) close(); else { panel.current.style.transition = 'translate .3s var(--spring)'; panel.current.style.translate = ''; }
    },
  } : {};

  const person = (snap?.person || '').trim(), called = person.length > 16 ? person.split(/\s+/)[0] : person;
  const title = called ? t`Who do you need, ${called}?` : t('Who do you need?'), none = ais !== null && !ais.length;
  const settle = { opacity: 1, x: 0, transition: { duration: 0.24, ease: EASE } }, changed = Boolean(project || (ai && ai !== ais?.[0]?.id));
  const origin = from && !phone ? { originX: (from.x + from.width / 2 - (innerWidth - WIDE.w * size) / 2) / (WIDE.w * size), originY: (from.y + from.height / 2 - (innerHeight + BAR - WIDE.h * size) / 2) / (WIDE.h * size) } : {};
  const enter = still ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : phone ? { initial: { transform: 'translateY(104%)' }, animate: { transform: 'translateY(0%)' }, exit: { transform: 'translateY(104%)', transition: { duration: 0.32, ease: [0.4, 0, 0.7, 0.2] as const } }, transition: { type: 'spring', stiffness: 210, damping: 28 } as const }
      : { initial: { opacity: 0, transform: 'scale(0.34)' }, animate: { opacity: 1, transform: 'scale(1)' }, exit: { opacity: 0, transform: 'scale(0.965)', transition: { duration: 0.2 } }, transition: { type: 'spring', stiffness: 175, damping: 23, opacity: { duration: 0.16 } } as const };

  const tune = <button type="button" className={`na-tune${more ? ' on' : ''}`} aria-expanded={more} disabled={Boolean(busy)} onClick={() => setMore(!more)}><Icon d={TUNE} size={16} /><span>{changed ? [project || t('No project'), chosen?.name].filter(Boolean).join(', ') : t('Project and AI')}</span></button>;
  const choose = (
    <motion.div key="more" className="na-more" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8, transition: { duration: 0.12 } }} transition={SPRING}>
      <div><span>{t('Project')}</span><Picker id="newagent-project" label={t('Project')} searchable={(projects?.length || 0) > 6} value={project} onChange={setProject} items={[{ value: '', label: t('No project') }, ...(projects || (project ? [{ slug: project }] : [])).map(item => ({ value: item.slug, label: item.slug }))]} /></div>
      {ais?.length ? <div role="group" aria-label={t('AI')}><span aria-hidden="true">{t('AI')}</span>{ais.map(item => <button key={item.id} type="button" className={item === chosen ? 'on' : ''} aria-pressed={item === chosen} onClick={() => setAi(item.id)}><AiLogo id={item.logo} size={17} />{item.name}</button>)}</div> : null}
    </motion.div>
  );
  const jobs = (helper: Helper) => helper.jobs.map((item, index) => <motion.button key={item.label} ref={index ? undefined : firstJob} type="button" className="na-job" disabled={Boolean(busy)} data-busy={busy === `job${index}` || undefined} initial={{ opacity: 0, y: 9 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING, delay: 0.03 + index * 0.04 }} whileTap={{ scale: 0.985 }} onClick={event => job(helper, index, event.currentTarget)}><b>{item.label}</b><span className="na-play">{busy === `job${index}` ? <i className="na-spin" /> : <Play />}</span></motion.button>);

  return (
    <motion.section ref={panel} className={`na-win${keys}`} role="dialog" aria-modal="true" aria-labelledby="na-title" data-feature="new-agent" {...enter} style={origin}
      onKeyDownCapture={event => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }} onPointerDownCapture={event => { if (more && !(event.target as Element).closest('.na-more,.na-tune,.pop')) setMore(false); }}>
      {phone ? <i className="na-grab" aria-hidden="true" /> : null}
      <button type="button" className="na-close" aria-label={t('Close')} title={t('Close')} disabled={Boolean(busy)} onClick={close}><Icon d={CLOSE} size={18} /></button>
      {signIn ? <Suspense fallback={null}><SignIn name={nameOf(signIn.who)} src={src(signIn.who)} away={gone} sheet={sheet} back={() => { if (!busy) setSignIn(null); }} done={() => void begin({ ...signIn, words: null })} /></Suspense> : <>
        <header {...sheet}><h2 id="na-title">{title}</h2><p>{none ? t('No AI is connected yet. Press a job, sign in once, and it starts.') : phone ? t('Pick one and give it a first job.') : t('Pick one and give it a first job. It starts right away.')}</p></header>
        <p className="na-sr" role="status">{who ? `${nameOf(who)}. ${who.line}` : ''}</p>
        <div className={`na-line${own.on || busy ? ' na-off' : ''}`} ref={line} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <i className="na-spot" ref={spot} />
          {TEAM.map((item, index) => <div key={item.id} className={`na-seat${index === current && !own.on ? ' na-front' : ''}`}><Person name={nameOf(item)} src={src(item)} tint={tint(item)} index={index} count={count} at={at} aside={aside} spots={spots} lean={lean} pick={pick} away={gone && !own.on && index === current} delay={0.1 + Math.abs(wrap(index - first, count)) * 0.055} /></div>)}
          <AnimatePresence>{own.on ? <Maker key="maker" own={own} src={own.guess ? src(own.guess) : ''} tint={own.guess ? tint(own.guess) : ''} home={home} size={phone ? 0.94 : 1} away={gone} /> : null}</AnimatePresence>
        </div>
        <motion.div className="na-about" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3, duration: 0.35, ease: EASE }}>
          {phone || own.on ? null : <><button type="button" className="na-step na-back-one" aria-label={t('The one before')} disabled={Boolean(busy)} onClick={() => turn(aim.current - 1)}><Icon d={LEFT} /></button><button type="button" className="na-step na-next-one" aria-label={t('The next one')} disabled={Boolean(busy)} onClick={() => turn(aim.current + 1)}><Icon d={RIGHT} /></button></>}
          <AnimatePresence mode="wait" initial={false}>
            {who ? <motion.div key={who.id} initial={{ opacity: 0, x: own.on ? 0 : way * 26 }} animate={settle} exit={{ opacity: 0, x: own.on ? 0 : way * -20, transition: { duration: 0.09 } }}>
              <Name value={nameOf(who)} change={value => { setError(''); setNames(now => ({ ...now, [who.id]: value })); }} /><p className="na-does">{who.line}</p><div className="na-jobs">{jobs(who)}</div></motion.div>
              : <motion.div key="new" initial={{ opacity: 0 }} animate={settle} exit={{ opacity: 0, transition: { duration: 0.09 } }}><h3 className="na-name"><span>{t('Somebody new')}</span></h3><p className="na-does">{t('Go on, I am listening')}</p><div className="na-jobs na-waiting" aria-hidden="true"><i /><i /><i /></div></motion.div>}
          </AnimatePresence>
        </motion.div>
        <div className="na-under">
          {error ? <p className="na-error" role="alert">{error}</p> : more && !phone ? choose : own.on ? <span className="na-hint">{phone ? t('Press the arrow') : t('Press Enter to start')}</span>
            : <button type="button" className="na-quiet" disabled={Boolean(busy)} onClick={() => void begin({ who: TEAM[current]!, key: 'hello', purpose: TEAM[current]!.line, say: '', hello: true, words: null })}>{busy === 'hello' ? <i className="na-spin" /> : null}{t('Just say hello')}</button>}
          {phone ? tune : null}<AnimatePresence>{more && phone ? choose : null}</AnimatePresence>
        </div>
        <div className="na-field">
          <span className={`na-logo${own.on ? ' na-empty' : ''}`} ref={logo} aria-hidden="true"><i /><i /><i /><i /></span>
          <span className="na-say"><label htmlFor="na-own">{t('Or in your own words')}</label><input id="na-own" ref={field} value={text} maxLength={4000} autoComplete="off" placeholder={t('Answer my emails every morning')} disabled={Boolean(busy)} onChange={event => { setText(event.target.value); setError(''); }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }} /></span>
          {phone ? null : tune}<button type="button" className="na-send" aria-label={t('Make it and start')} title={t('Make it and start')} disabled={!own.words || Boolean(busy)} onClick={send}>{busy === 'own' ? <i className="na-spin" /> : <Icon d={UP} size={19} wide={2.1} />}</button>
        </div>
      </>}
    </motion.section>
  );
}

/** The window for a new agent, and the flight from it into the new chat. It leaves the page once both are over. */
export function NewAgent({ from, project, close: leave }: { from: DOMRect | null; project: string; close: () => void }) {
  const phone = usePhone(), size = useSize(), room = useKeys(phone), [open, setOpen] = useState(true), [plan, setPlan] = useState<Plan | null>(null), [left, setLeft] = useState(false);
  const close = useCallback(() => setOpen(false), []), landed = useCallback(() => setPlan(null), []);
  useEffect(() => { if (left && !plan) leave(); }, [left, plan, leave]);
  return (
    <MotionConfig reducedMotion="user">
      <div className={`dialog-back na-back${open ? '' : ' na-leaving'}`}>
        <AnimatePresence onExitComplete={() => setLeft(true)}>
          {open ? <motion.i key="dim" className="na-dim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.4 } }} transition={{ duration: 0.3, ease: EASE }} onClick={close} /> : null}
          {open ? <motion.div key="fit" className="na-fit" style={!phone ? { width: WIDE.w, height: WIDE.h, scale: size } : room ? { bottom: room.bottom, height: Math.min(780, room.height - 14) } : {}}><Panel phone={phone} keys={room ? ` na-keys${room.height < 480 ? ' na-low' : ''}` : ''} size={size} from={from} project={project} close={close} start={next => { setPlan(next); setOpen(false); }} /></motion.div> : null}
        </AnimatePresence>
      </div>
      {plan ? <Flight plan={plan} done={landed} /> : null}
    </MotionConfig>
  );
}
