import { Fragment, createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { waited, type Entry } from '../../lib/inbox';
import { isPhone } from '../../lib/signing';
import { splitAsk } from '../../lib/desk-line';
import { markdown } from '../../lib/rich';
import { phone } from '../../lib/keyboard';
import { openProfile } from '../../features/agents/store';

// What the page gives the question in front: how to send its answer, how to let it wait, and how many wait.
export type Send = { from?: HTMLElement | null; send: () => Promise<boolean>; restore?: () => void; now?: boolean; next?: string; /** The question it answers, when that is more than the one in front. */ about?: string; /** The answer in a few words. */ said?: string; /** It is told to nobody: the line with Undo does not say "sent to". */ kept?: boolean };
// A way out right under a warning.
export type Way = { label: string; go: () => void };
// warn: a line right above the answers, never on top of them. With a way out it stays until the question or what is in the box changes.
// boxed: it speaks of what is in the box, so it goes when that changes (changed).
// answer says whether it was taken. pause: the question changed, so a second click of the same press lands on nothing.
export type Desk = { answer: (job: Send) => boolean; later: () => void; count: number; busy: () => boolean; pause: () => void; warn: (text: string, way?: Way, boxed?: boolean) => void; changed: () => void };
export const DeskContext = createContext<Desk>({ answer: () => false, later: () => {}, count: 0, busy: () => false, pause: () => {}, warn: () => {}, changed: () => {} });
export const useDeskLine = () => useContext(DeskContext);

// hand: no number key presses it. For an answer that lets somebody in and goes out at once.
export type Tile = { key: string; label: React.ReactNode; note?: string; yes?: boolean; hand?: boolean; on?: boolean; pick?: boolean; press: (tile: HTMLButtonElement) => void };
const PHONE_ICON = <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></svg>;
const COMPUTER_ICON = <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>;
// A phone or computer has no face to stand at the desk: in front, its picture is beside the question.
export const deviceOf = ({ phone: door, computer, lost, signin }: Entry) => door || isPhone((lost || signin)?.name || '') ? PHONE_ICON : computer || lost || signin ? COMPUTER_ICON : null;

// Closed menus stay in the page, hidden: only one the person sees takes the keys.
const somethingOnTop = () => [...document.querySelectorAll('dialog[open],[role=dialog],[role=menu],[role=listbox],[aria-modal=true],.island.open,.yd-all')].some(node => node.getClientRects().length > 0);

function Tiles({ tiles, first }: { tiles: Tile[]; first: number }) {
  const desk = useDeskLine(), box = useRef<HTMLDivElement>(null);
  // 1 to 9 press a tile, never while the person types, holds a key down, or has something open on top.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || !/^[1-9]$/.test(event.key)) return;
      if ((event.target as Element | null)?.closest?.('input:not([type=range]),textarea,select,[contenteditable=true]') || somethingOnTop()) return;
      const tile = box.current?.querySelectorAll<HTMLButtonElement>('.yd-tile')[Number(event.key) - 1];
      if (tile && !tile.classList.contains('hand')) { event.preventDefault(); tile.click(); }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  return (
    <div className={`yd-tiles${tiles.length > 4 ? ' many' : tiles.length === 1 ? ' one' : ''}`} ref={box} style={{ '--yd-n': Math.min(tiles.length, 4) } as React.CSSProperties}>
      {tiles.map((tile, index) => (
        <button key={tile.key} type="button" className={`yd-tile${tile.yes ? ' yes' : ''}${tile.hand ? ' hand' : ''}${tile.on ? ' on' : ''}${typeof tile.label === 'string' && tile.label.length < 40 ? '' : ' long'}`} aria-pressed={tile.pick ? Boolean(tile.on) : undefined}
          onClick={event => { if (!desk.busy()) tile.press(event.currentTarget); }}>
          {!tile.hand && index + first < 10 ? <kbd className="yd-key" aria-hidden="true">{tile.on ? '✓' : index + first}</kbd> : null}<b>{tile.label}</b>{tile.note ? <small>{tile.note}</small> : null}
        </button>
      ))}
    </div>
  );
}

export type SheetProps = {
  entry: Entry; profile?: string; text: string; /** Small words under the question, after its own rest. */ more?: React.ReactNode; step?: string;
  paper?: React.ReactNode; tiles?: Tile[]; write?: React.ReactNode; big?: boolean; /** What the answer is, when the question above does not say it. */ label?: string; /** Buttons only this question has. */ row?: React.ReactNode; skip?: React.ReactNode; send?: React.ReactNode; /** Stands at the start of the row, the others at its end. */ lead?: React.ReactNode; children?: React.ReactNode;
};

// The row under the answers is the same everywhere: your own words, what only this question has, Skip, Later, Send.
// An approval or shared piece has no Skip: No, not now and Change it already say it, and the agent would hear the same.
// Later needs someone else in line. A phone, sign-in or room wake-up takes no words: no agent is there to read them.
// One question: big words beside the agent, and on the desk what it is about, the answers as tiles, and a box for your own words.
export function Sheet({ entry, profile = '', text, more = null, step = '', paper = null, tiles = [], write = null, big = false, label = '', row = null, skip = null, send = null, lead = null, children = null }: SheetProps) {
  const desk = useDeskLine(), named = useId(), { head, rest } = splitAsk(text), device = deviceOf(entry);
  const later = desk.count > 1 && !entry.there ? <button type="button" className="yd-quiet" onClick={() => { if (!desk.busy()) desk.later(); }} title={t('Let this one wait and take the next')}>{t('Later')}</button> : null;
  const facts = [waited(entry.at), step].filter(Boolean);
  return (
    <>
      <div className={`yd-say${entry.there ? ' yd-there' : ''}`} aria-live="polite">
        {entry.phone || entry.computer || entry.signin ? null : <p className="yd-who">{profile ? <button type="button" className="head-name" onClick={() => openProfile(profile)} title={t`Open ${entry.who.name}'s profile`}>{entry.who.name}</button> : <b>{entry.who.name}</b>}{entry.sub ? `, ${entry.sub}` : ''}{facts.map(fact => <Fragment key={fact}>, <span>{fact}</span></Fragment>)}</p>}
        {head ? <h2 className={`${head.length > 70 ? 'mid' : ''}${device ? ' yd-device' : ''}`}>{device}{device ? <span>{head}</span> : head}</h2> : null}
        {rest ? <div className={`yd-rest md${head ? '' : ' alone'}`} dangerouslySetInnerHTML={{ __html: markdown(rest) }} /> : null}
        {more ? <div className="yd-rest">{more}</div> : null}
      </div>
      <div className="yd-on" role={label ? 'group' : undefined} aria-labelledby={label ? named : undefined}>
        {children}
        {label ? <p className="yd-label" id={named}>{label}</p> : null}
        {paper || tiles.length ? <div className={`yd-main${paper ? ' with-paper' : ''}`}>{paper}{tiles.length ? <Tiles tiles={tiles} first={1} /> : null}</div> : null}
        {big && write ? <div className="yd-big">{write}</div> : null}
        <div className="yd-row">{lead ? <span className="yd-lead">{lead}</span> : null}{!big && write ? <div className="yd-write">{write}</div> : <span className="yd-gap" />}{lead ? <span className="yd-tail">{row}{skip}{later}{send}</span> : <>{row}{skip}{later}{send}</>}</div>
      </div>
    </>
  );
}

// A file or picture that an agent shows, a command it wants to run, a code to compare: it lies on the desk like a sheet of paper.
export function CommandPaper({ command }: { command: unknown }) {
  return <pre className="yd-paper yd-cmd" tabIndex={0} aria-label={t('What it wants to run')}>{typeof command === 'string' ? command : JSON.stringify(command, null, 2).slice(0, 4000)}</pre>;
}

// The person's own words for a whole note: it opens with everything the note says, because what is saved replaces it.
export function NoteEditor({ start, onSave, onCancel }: { start: string; onSave: (text: string, from: HTMLElement) => void; onCancel: () => void }) {
  const [text, setText] = useState(start), save = useRef<HTMLButtonElement>(null);
  const go = () => { if (text.trim() && save.current) onSave(text.trim(), save.current); };
  return (
    <div className="yd-edit">
      <label className="yd-sr" htmlFor="yd-note">{t('What should it say?')}</label>
      <textarea id="yd-note" value={text} autoFocus={!phone()} onChange={event => setText(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); go(); } }} />
      <div className="yd-row"><span className="yd-gap" /><button type="button" className="yd-quiet" onClick={onCancel}>{t('Cancel')}</button><button type="button" ref={save} className="btn primary" disabled={!text.trim()} onClick={go}>{t('Save')}</button></div>
    </div>
  );
}
