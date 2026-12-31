import './design.css';
import '../styles/side-board.css';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Pop } from '../components/controls';
import { showOverlay } from '../components/overlay';
import { t } from '../lib/i18n';
import { Button, Buttons, CloseButton } from './controls';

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
