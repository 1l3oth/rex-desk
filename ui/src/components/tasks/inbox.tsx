import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { inboxEntries, settledEntry, type Entry } from '../../lib/inbox';
import { FACE, IN_VIEW, behindFirst, isNarrow, lineUp, shortAsk, standAt, toBack, toFront } from '../../lib/desk-line';
import { flushHeld, hold, undoHeld, useHeld } from '../../lib/held';
import { isPhone } from '../../lib/signing';
import { useTaskUi } from '../../lib/task-store';
import type { Snapshot } from '../../lib/task-types';
import { Av, RexCore } from '../../classic/av';
import { Stage } from '../../classic/stage';
import { useDesk } from './bits';
import { FrontAsk } from './desk-asks';
import { AskTile } from '../../features/net/ai-bits';
import { DeskContext, type Desk, type Send, type Way } from './desk-sheet';
import '../../styles/your-desk.css';

const TG_ICON = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 2 11 13" /><path d="M22 2 15 22l-4-9-9-4z" /></svg>;
const PHONE_ICON = <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></svg>;
const COMPUTER_ICON = <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>;
const CHECK = <svg viewBox="0 0 24 24" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
// Longer than a double click, so its second half never answers the next question.
const PAUSE = 500;
const CALM = { id: '', text: '' };
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function Face({ snap, entry, size = '' }: { snap: Snapshot; entry: Entry; size?: string }) {
  if (entry.tg) return <span className={`av ${size} icon`} aria-hidden="true">{TG_ICON}</span>;
  if (entry.phone || (entry.lost || entry.signin) && isPhone((entry.lost || entry.signin)!.name)) return <span className={`av ${size} ny-device`} aria-hidden="true">{PHONE_ICON}</span>;
  if (entry.computer || entry.lost || entry.signin) return <span className={`av ${size} ny-device`} aria-hidden="true">{COMPUTER_ICON}</span>;
  if (entry.outside) return <span className={`av ${size} ny-ai`}><AskTile ask={entry.outside} /></span>;
  const agent = entry.who.agent;
  if (agent?.kind === 'main' || (!agent && entry.who.name === 'Rex Agent')) return <RexCore size={size} agents={(snap.specialists || []).filter(item => item.kind !== 'main').length} />;
  return <Av name={entry.who.name} agent={agent || (snap.specialists || []).find(item => item.name === entry.who.name) || null} size={size} />;
}
const profileOf = (snap: Snapshot, entry: Entry) => (entry.who.agent || (snap.specialists || []).find(item => item.name === entry.who.name))?.id || '';

// "6 in line" opens everyone who waits, by name; one press brings that one to the front.
function WholeLine({ snap, line, bring }: { snap: Snapshot; line: Entry[]; bring: (id: string) => void }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape); };
  }, [open]);
  return (
    <span className="yd-count" ref={box}>
      <button type="button" className="yd-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{t`${line.length} in line`}</button>
      {open ? <span className="yd-all" role="group" aria-label={t('Everyone in line')}>{line.map((entry, index) => (
        <button key={entry.id} type="button" data-ny-pick={entry.id} aria-current={index === 0} onClick={() => { setOpen(false); bring(entry.id); }}><Face snap={snap} entry={entry} size="sm" /><span><b>{entry.who.name}</b><small>{entry.text}</small></span></button>
      ))}</span> : null}
    </span>
  );
}

// A long answer is cut to the letters that fit and three dots, right before the comma: CSS would leave a gap there.
function Cut({ text }: { text: string }) {
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const span = box.current; if (!span) return;
    const letters = [...new Intl.Segmenter().segment(text)].map(part => part.segment);
    const fit = () => {
      // Exact widths: scrollWidth is rounded, and half a pixel too much would be cut a second time.
      const words = span.firstChild as Text, all = document.createRange(); all.selectNodeContents(span);
      const fits = () => all.getBoundingClientRect().width <= span.getBoundingClientRect().width + .01;
      words.data = text; if (fits()) return;
      let low = 0, high = letters.length;
      while (low < high) { const middle = Math.ceil((low + high) / 2); words.data = `${letters.slice(0, middle).join('').trimEnd()}…`; if (fits()) low = middle; else high = middle - 1; }
      words.data = `${letters.slice(0, low).join('').trimEnd()}…`;
    };
    fit(); addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, [text]);
  return <span ref={box} className="long">{text}</span>;
}

function Undo() {
  const { who, about, said, kept, canUndo } = useHeld();
  // When the line is too long, a long answer is cut; a short one ("No") stays whole and a very long name is cut instead.
  const [before, after] = kept ? ['', ''] : said ? t`${'\n'}, sent to ${who}.`.split('\n') : ['', t`Sent to ${who}.`];
  return <span className="yd-undo" role="status">{who ? <><span>{about ? <b>{about}</b> : null}<small>{said ? (said.length > 14 ? <Cut text={before + said} /> : <span className="short">{before}{said}</span>) : null}<span>{after}</span></small></span>{canUndo ? <button type="button" onClick={undoHeld}>{t('Undo')}</button> : null}</> : null}</span>;
}

type Box = { width: number; height: number; top: number };
function Crowd({ snap, line, box, bring, leaving }: { snap: Snapshot; line: Entry[]; box: Box; bring: (id: string) => void; leaving: Entry | null }) {
  const [tip, setTip] = useState('');
  const shown = line.slice(0, IN_VIEW + 1), out = leaving && !line.some(entry => entry.id === leaving.id) ? leaving : null, over = line.length - IN_VIEW, told = shown.findIndex(entry => entry.id === tip);
  const put = (place: number, away = false) => { const spot = standAt(place, box); return { spot, style: { transform: `translate(${away ? -160 : spot.x}px, ${spot.y}px) scale(${spot.size})`, zIndex: 20 - place, opacity: away || place >= IN_VIEW ? 0 : 1 } }; };
  const last = over > 0 ? put(IN_VIEW - 1).spot : null;
  const at = told > 0 && told < IN_VIEW ? put(told).spot : null;
  return (
    <div className="yd-crowd">
      {[...(out ? [out] : []), ...shown].map(entry => {
        const place = shown.indexOf(entry), { style } = put(Math.max(place, 0), place < 0), face = <Face snap={snap} entry={entry} />;
        if (place < 1 || place >= IN_VIEW) return <span key={entry.id} className={`yd-agent${place === 0 ? ' front' : ''}${place < 0 ? ' bye' : ''}`} style={style} aria-hidden="true">{face}<i className="yd-ok">{CHECK}</i></span>;
        return <button key={entry.id} type="button" className="yd-agent" style={style} aria-label={`${entry.who.name}: ${entry.text}`} onClick={() => { setTip(''); bring(entry.id); }} onMouseEnter={() => setTip(entry.id)} onMouseLeave={() => setTip('')} onFocus={() => setTip(entry.id)} onBlur={() => setTip('')}>{face}</button>;
      })}
      {last ? <span className="yd-over" aria-hidden="true" style={{ bottom: box.height - last.y + FACE * last.size + 4 }}>+{over}</span> : null}
      {at && !isNarrow(box.width) ? <span className="yd-tip" aria-hidden="true" style={{ left: Math.max(8, Math.min(at.x - 110, box.width - 256)), bottom: box.height - at.y + FACE * at.size + 8 }}><b>{shown[told].who.name}</b>{shown[told].text}</span> : null}
    </div>
  );
}

// Needs you is the person's desk: the agents stand in line at it, the one in front asks one question, and the answers lie on the desk.
export function InboxPage({ linked = '' }: { linked?: string }) {
  const { snap } = useDesk();
  const { line: order, picked, nyOpen, set } = useTaskUi(), hidden = useHeld(state => state.hidden);
  const [settledId, setSettledId] = useState(''), [leaving, setLeaving] = useState<Entry | null>(null), [box, setBox] = useState<Box | null>(null), [warning, setWarning] = useState<{ id: string; text: string; way?: Way; boxed?: boolean }>(CALM);
  const flying = useRef(false), free = useRef(0), stage = useRef<HTMLDivElement | null>(null), gone = useRef(0), quiet = useRef(0);
  const all = useMemo(() => snap ? inboxEntries(snap) : [], [snap]);
  const names = lineUp(order, all.map(entry => entry.id)), line = names.filter(id => !hidden.includes(id)).map(id => all.find(entry => entry.id === id)!);
  const settled = snap && settledId ? settledEntry(snap, settledId) : null, front = settled || line[0];
  const pickedSettled = Boolean(snap && picked && !all.some(entry => entry.id === picked) && settledEntry(snap, picked));

  // The pill at the top stays away while the page is open. Before the first paint, so it never flashes over the title.
  useLayoutEffect(() => { set({ atDesk: true }); return () => set({ atDesk: false }); }, [set]);
  const signature = names.join('\n');
  useEffect(() => { if (snap && signature !== order.join('\n')) set({ line: signature ? signature.split('\n') : [] }); }, [snap, signature, order, set]);
  // A link that names a question (a chat in its own window sends one) picks it; the island's Open and a notification do the same. One already answered shows its outcome.
  useEffect(() => { if (linked) set({ picked: linked, nyOpen: true }); }, [linked, set]);
  useEffect(() => { if (!nyOpen || !snap) return; setSettledId(pickedSettled ? picked : ''); set({ nyOpen: false, line: all.some(entry => entry.id === picked) ? toFront(names, picked) : names }); }, [nyOpen, snap, picked, pickedSettled, set]); // eslint-disable-line react-hooks/exhaustive-deps
  // Leaving the page sends the answer that still could be undone.
  useEffect(() => flushHeld, []);

  const measure = useCallback((node: HTMLDivElement | null) => { stage.current = node; }, []);
  const showing = Boolean(front);
  useLayoutEffect(() => {
    const node = stage.current; if (!node) return;
    const size = () => { const top = node.querySelector<HTMLElement>('.yd-top')?.offsetTop || 0; setBox(old => old && old.width === node.clientWidth && old.height === node.clientHeight && old.top === top ? old : { width: node.clientWidth, height: node.clientHeight, top }); };
    const watch = new ResizeObserver(size), top = node.querySelector('.yd-top'); watch.observe(node); if (top) watch.observe(top); size();
    return () => watch.disconnect();
  }, [showing]);

  const rest = () => { free.current = Date.now() + PAUSE; }, short = () => (stage.current?.clientHeight || 0) <= 460;
  // Undo leaving from under a warning moves the answers too.
  const told = useHeld(state => state.who), warned = Boolean(warning.id);
  useEffect(() => { if (warned && short()) rest(); }, [told]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!snap) return null;
  const busy = () => flying.current || Date.now() < free.current;
  const calm = () => { clearTimeout(quiet.current); setWarning(CALM); }, pause = () => { rest(); calm(); };
  const bring = (id: string) => { if (busy()) return; setSettledId(''); pause(); set({ line: toFront(names, id) }); };
  const later = () => { if (!line.length) return; pause(); set({ line: toBack(names, line[0].id) }); };
  // The answer flies to the agent, who goes back to work; the next one steps up. A press meant for this one never lands on the next.
  const answer = (job: Send) => { if (busy() || !front) return false; calm(); flying.current = true; void give(job, front); return true; };
  const give = async ({ from, send, restore, now, next, about, said, kept }: Send, who: Entry) => {
    const land = hold(who.who.name, { id: who.id, send, restore, failed: () => set({ line: behindFirst(useTaskUi.getState().line, who.id) }) }, { now, about: about || shortAsk(who.text), said, kept });
    const face = stage.current?.querySelector('.yd-agent.front');
    if (from && face && !still()) {
      const a = from.getBoundingClientRect(), b = face.getBoundingClientRect(), zoom = a.width / (from.offsetWidth || a.width) || 1;
      face.classList.add('told');
      await from.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${(b.left + b.width / 2 - a.left - a.width / 2) / zoom}px, ${(b.top + b.height / 2 - a.top - a.height / 2) / zoom}px) scale(.12)`, opacity: .2 }], { duration: 420, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' }).finished.catch(() => {});
    }
    const current = useTaskUi.getState().line;
    if (next && current.includes(next)) set({ line: [who.id, ...toFront(current, next).filter(id => id !== who.id)] });
    land();
    setLeaving(who); clearTimeout(gone.current); gone.current = window.setTimeout(() => setLeaving(null), 700);
    flying.current = false; pause();
  };
  // The way out can come up where the finger is: the second half of a double tap never presses it.
  // In a short window (460 px, as in your-desk.css) a warning moves the answers when it comes and when it goes: a tap at that moment counts for nothing.
  const warn = (text: string, way?: Way, boxed = false) => { clearTimeout(quiet.current); setWarning({ id: front?.id || '', text, way, boxed }); if (way || short()) rest(); if (!way) quiet.current = window.setTimeout(() => { calm(); if (short()) rest(); }, 6000); };
  const changed = () => { if (!warning.boxed) return; calm(); if (short()) rest(); };
  const desk: Desk = { answer, later, count: settled ? 0 : line.length, busy, pause, warn, changed };
  const standing = settled ? [settled] : line;
  return (
    <Stage feature="needs-you" title={t('Needs you')} chips={line.length ? <WholeLine snap={snap} line={line} bring={bring} /> : null} top feedClass="yd-feed">
      <DeskContext.Provider value={desk}>
        <div className="yd" ref={measure}>
          <div className={`yd-in${front ? '' : ' clear'}`}>
            {front && box ? <Crowd snap={snap} line={standing} box={box} bring={bring} leaving={leaving} /> : null}
            <div className="yd-top" aria-hidden="true"><svg preserveAspectRatio="none" viewBox="0 0 100 100"><path className="yd-wood" d="M0 9 Q50 -7 100 9 V100 H0Z" /><path className="yd-edge" d="M0 9 Q50 -7 100 9" vectorEffect="non-scaling-stroke" /></svg></div>
            <div className="yd-told">{front && warning.id === front.id ? <div className="yd-warn" role="alert"><p>{warning.text}</p>{warning.way ? <button type="button" onClick={() => { if (!busy()) warning.way?.go(); }}>{warning.way.label}</button> : null}</div> : null}<Undo /></div>
            {front ? <FrontAsk key={front.id} snap={snap} entry={front} profile={profileOf(snap, front)} onDone={settled ? () => setSettledId('') : undefined} />
              : <div className="yd-clear"><h2>{t('Your desk is clear')}</h2><p>{t('Everyone is back at work. New questions come here by themselves.')}</p></div>}
          </div>
        </div>
      </DeskContext.Provider>
    </Stage>
  );
}
