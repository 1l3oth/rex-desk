import './design.css';
import '../styles/side-board.css';
import { useId, type ReactNode } from 'react';
import { ICONS, Segments } from '../components/controls';
import { Choice as Slide } from '../side/choice';
import { useWide } from '../side/alive';
import { t } from '../lib/i18n';

export type ButtonKind = 'main' | 'plain' | 'quiet' | 'danger';
export const LOOK: Record<ButtonKind, string> = { main: ' main', plain: '', quiet: ' text', danger: ' danger' };
type ButtonProps = { children: ReactNode; onClick?: () => void; /** One main button on a page or in a popup, never two. */ kind?: ButtonKind; icon?: ReactNode; off?: boolean };
/** A button always has a word. */
export function Button({ children, onClick, kind = 'plain', icon, off = false }: ButtonProps) {
  return <button type="button" className={`ctl ds-btn${LOOK[kind]}`} disabled={off} onClick={onClick}>{icon}{children}</button>;
}
/** Buttons beside each other. The main one stands last, at the right. */
export const Buttons = ({ children, start = false }: { children: ReactNode; start?: boolean }) => <div className={`ds-btns${start ? ' start' : ''}`}>{children}</div>;
/** The X. It always closes. */
export const CloseButton = ({ onClose }: { onClose: () => void }) => <button type="button" className="ctl icon" aria-label={t('Close')} title={t('Close')} onClick={onClose}>{ICONS.cross}</button>;

type LineProps = { label: string; /** One short line under it, only when the label is not enough. */ hint?: string };
export function SwitchLine({ label, hint, on, onChange }: LineProps & { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="ds-line"><span>{label}{hint ? <small>{hint}</small> : null}</span>
      <label className="switch agp-switch"><input type="checkbox" role="switch" checked={on} aria-checked={on} aria-label={label} onChange={event => onChange(event.target.checked)} /><span /></label>
    </div>
  );
}
/** value: like 22:00. */
export function TimeLine({ label, hint, value, onChange, off = false }: LineProps & { value: string; onChange: (value: string) => void; off?: boolean }) {
  return (
    <div className="ds-line"><span>{label}{hint ? <small>{hint}</small> : null}</span>
      <span className="ctl-field ds-time"><input type="time" aria-label={label} value={value} disabled={off} onChange={event => onChange(event.target.value)} /></span>
    </div>
  );
}
/** One field with its name above it. */
export function TextField({ label, value, onChange, wrong = '' }: { label: string; value: string; onChange: (value: string) => void; /** What is wrong with it, in plain words. */ wrong?: string }) {
  const id = useId();
  return (
    <div className="ds-field"><label htmlFor={id}>{label}</label>
      <span className={`ctl-field${wrong ? ' missing' : ''}`}>
        <input id={id} type="text" autoComplete="off" value={value} aria-describedby={wrong ? `${id}-wrong` : undefined} onChange={event => onChange(event.target.value)} />
      </span>
      {wrong ? <p id={`${id}-wrong`} className="ctl-wrong" role="alert">{wrong}</p> : null}
    </div>
  );
}
type ChoiceProps = {
  label: string; value: string; /** What is kept, and its word. */ items: [string, string][]; onChange: (value: string) => void; /** As wide as its block. */ whole?: boolean;
};
/** One of two to five things. In Lively a drop of glass slides under what is picked. */
export function Choice({ label, value, items, onChange, whole = false }: ChoiceProps) {
  const wide = useWide(); if (!wide) return <Segments label={label} value={value} items={items} onChange={onChange} />;
  return <Slide label={label} whole={whole} at={value} pick={onChange} list={items.map(([id, name]) => ({ id, label: name }))} />;
}
