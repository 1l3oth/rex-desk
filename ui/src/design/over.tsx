import './design.css';
import '../styles/side-board.css';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ICONS, Pop } from '../components/controls';
import { showOverlay } from '../components/overlay';
import { t } from '../lib/i18n';
import { Button, Buttons, CloseButton, LOOK, type ButtonKind } from './controls';

type PaneProps = { title: string; onClose: () => void; children: ReactNode; /** Buttons, the main one last. */ foot?: ReactNode };
/** What a popup looks like. Use Popup; this one is for showing it on a page. */
export function PopupPane({ title, onClose, children, foot }: PaneProps) {
  return <div className="b-pop ds-pop"><header><h2>{title}</h2><CloseButton onClose={onClose} /></header>{children}{foot ? <footer>{foot}</footer> : null}</div>;
}
/** Opens at the button in `from`; on a phone it is a sheet from the bottom. The button keeps whether it is open. */
export function Popup({ from, ...pane }: PaneProps & { from: RefObject<HTMLElement | null> }) {
  return <Pop from={from} title={pane.title} close={pane.onClose} className="ds-float"><PopupPane {...pane} /></Pop>;
}

export type Asked = {
  /** The question, one short sentence. */ title: string; /** Only what the person cannot know. */ why?: string; /** What happens, as a word: Delete, Turn it off. */ yes: string;
  /** It takes something away: "Go back" stands first and is the blue one. */ danger?: boolean;
};
export function QuestionPane({ title, why, yes, danger = false, id, onYes, onNo }: Asked & { id?: string; onYes: () => void; onNo: () => void }) {
  const stay = <Button key="no" kind={danger ? 'main' : 'plain'} onClick={onNo}>{danger ? t('Go back') : t('Not now')}</Button>;
  const go = <Button key="yes" kind={danger ? 'danger' : 'main'} onClick={onYes}>{yes}</Button>;
  return <div className="b-pop ds-pop ask"><h2 id={id}>{title}</h2>{why ? <p>{why}</p> : null}<footer><Buttons>{stay}{go}</Buttons></footer></div>;
}
function Question({ asked, end }: { asked: Asked; end: (yes: boolean) => void }) {
  const id = useId(), box = useRef<HTMLDivElement>(null);
  useEffect(() => { const before = document.activeElement; box.current?.querySelector<HTMLElement>('.main')?.focus(); return () => { if (before instanceof HTMLElement) before.focus(); }; }, []);
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); end(false); }
    if (event.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>('button') || [])], on = all.findIndex(one => one === document.activeElement);
    event.preventDefault(); all[(on + (event.shiftKey ? all.length - 1 : 1)) % all.length]?.focus();
  };
  return createPortal(
    <div className="dialog-back confirm-back" role="presentation" onKeyDown={keys}>
      <div ref={box} role={asked.danger ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby={id}><QuestionPane {...asked} id={id} onYes={() => end(true)} onNo={() => end(false)} /></div>
    </div>, document.body);
}
/** Asks the person and gives back true or false: if (await ask({ title, yes })) ... */
export const ask = (asked: Asked) => new Promise<boolean>(done => { showOverlay(close => <Question asked={asked} end={yes => { close(); done(yes); }} />); });

type PopupButtonProps = {
  /** The word on the button, and the title of what opens. */ word: string; icon?: ReactNode; kind?: ButtonKind;
  /** What stands in the popup. close() closes it. */ children: (close: () => void) => ReactNode;
  /** Buttons at the foot, only when something must be saved. */ foot?: (close: () => void) => ReactNode;
};
/** A button and the popup it opens. On a phone the popup is a sheet from the bottom. */
export function PopupButton({ word, icon, kind = 'plain', children, foot }: PopupButtonProps) {
  const from = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false), close = () => setOpen(false);
  return (
    <>
      <button ref={from} type="button" className={`ctl ds-btn${LOOK[kind]}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>{icon}{word}</button>
      {open ? <Popup from={from} title={word} onClose={close} foot={foot?.(close)}>{children(close)}</Popup> : null}
    </>
  );
}
export type MenuLine = { kind: 'run'; label: string; run: () => void; danger?: boolean } | { kind: 'switch'; label: string; on: boolean; onChange: (on: boolean) => void } | { kind: 'line' };
const STEP: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
function walk(event: KeyboardEvent<HTMLElement>) {
  const step = STEP[event.key], rows = [...event.currentTarget.querySelectorAll<HTMLElement>('.ctl-row')], at = rows.findIndex(row => row === document.activeElement); if (!step) return;
  event.preventDefault(); rows[(at + step + rows.length) % rows.length]?.focus();
}
function MenuRow({ row, close }: { row: MenuLine; close: () => void }) {
  if (row.kind === 'line') return <hr />;
  if (row.kind === 'run') return <button type="button" role="menuitem" className={`ctl-row${row.danger ? ' danger' : ''}`} onClick={() => { close(); row.run(); }}><span>{row.label}</span></button>;
  return <button type="button" role="menuitemcheckbox" aria-checked={row.on} className="ctl-row" onClick={() => row.onChange(!row.on)}><span>{row.label}</span>{row.on ? ICONS.tick : null}</button>;
}
/** A button and its menu: every row does one thing at once. */
export function Menu({ word, icon, rows }: { word: string; icon?: ReactNode; rows: MenuLine[] }) {
  const from = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false), close = () => setOpen(false);
  return (
    <>
      <button ref={from} type="button" className="ctl ds-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{icon}{word}</button>
      {open ? (
        <Pop from={from} title={word} close={close}><div className="ds-menu" role="menu" tabIndex={-1} onKeyDown={walk}>
          {rows.map((row, at) => <MenuRow key={'label' in row ? row.label : `line after ${JSON.stringify(rows[at - 1])}`} row={row} close={close} />)}
        </div></Pop>
      ) : null}
    </>
  );
}
