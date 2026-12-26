import { useEffect, useId, useRef, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../lib/i18n';
import '../styles/prove.css';

/** The app's small box with one thing to type in it. bad: what was wrong with it, at its field (describe it with badId). whole: enough was typed.
 * at: what is asked now; when it changes the keyboard goes to the new field. It is drawn in the body, as Settings is: inside the page it would lie behind it. */
export function AskBox({ feature, title, why, bad = '', ok, danger = false, busy, whole, at = '', onOk, onClose, children }: {
  feature: string; title: string; why: ReactNode; bad?: string; ok?: string; danger?: boolean; busy: boolean; whole: boolean; at?: string; onOk: () => void; onClose: () => void; children: (badId: string | undefined) => ReactNode;
}) {
  const id = useId(), box = useRef<HTMLFormElement>(null), off = busy || !whole;
  useEffect(() => { const before = document.activeElement as HTMLElement | null; return () => before?.focus?.(); }, []);
  useEffect(() => { box.current?.querySelector<HTMLElement>('input, .btn.primary')?.focus(); }, [at, busy]);
  const send = (event: FormEvent) => { event.preventDefault(); if (!off) onOk(); };
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); return; }
    if (event.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>('input, button') || [])], edge = event.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? all[all.length - 1] : all[0])?.focus(); }
  };
  return createPortal(
    <div className="dialog-back confirm-back" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={keys}>
      <form ref={box} data-feature={feature} className="dialog confirm prove" role="dialog" aria-modal="true" aria-labelledby={id} aria-describedby={`${id}-why`} onSubmit={send} noValidate>
        <p id={id} className="confirm-text">{title}</p>
        <p id={`${id}-why`} className="confirm-more" role="status">{why}</p>
        {children(bad ? `${id}-bad` : undefined)}
        <div className="confirm-foot"><button type="button" className="btn" onClick={onClose}>{t('Not now')}</button><button type="submit" className={`btn primary${danger ? ' danger-fill' : ''}`} aria-disabled={off}>{ok || t('Continue')}</button></div>
      </form>
    </div>, document.body);
}
export const Wrong = ({ id, text }: { id?: string; text: string }) => text ? <p id={id} className="prove-bad" role="alert">{text}</p> : null;
