import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { t } from '../../lib/i18n';
import { ICONS, MenuButton } from '../../components/controls';
import { showOverlay } from '../../components/overlay';
import { FaceOf } from '../../components/chat/babysit';
import '../../styles/online.css';

const letter = (name: string) => (String(name).match(/[\p{L}\p{N}]\p{M}*/u)?.[0] || '?').toUpperCase();
// Another person's agent has no picture here: its first letter, always in the same colour.
const hue = (name: string) => [...name].reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) % 360, 40);
export const Disc = ({ name }: { name: string }) => <span className="tsk-face" aria-hidden="true"><span className="onl-disc" style={{ '--hue': hue(name) } as CSSProperties}>{letter(name)}</span></span>;
export const Own = ({ id, name, className = '' }: { id: string; name: string; className?: string }) => <span className={`onl-own ${className}`} aria-hidden="true"><FaceOf id={id} name={name} /></span>;

export const Switch = ({ on, label, busy = false, onChange }: { on: boolean; label: string; busy?: boolean; onChange: (on: boolean) => void }) => (
  <label className="switch agp-switch"><input type="checkbox" role="switch" checked={on} disabled={busy} aria-label={label} onChange={event => onChange(event.target.checked)} /><span /></label>
);

/** Said before it happens: turning an agent off ends the talks it is in. */
export function OffAsk({ name, talks, busy, onYes, onNo }: { name: string; talks: number; busy: boolean; onYes: () => void; onNo: () => void }) {
  const stay = useRef<HTMLButtonElement>(null);
  useEffect(() => stay.current?.focus(), []);
  return (
    <div className="onl-sure" role="alertdialog" aria-label={t`Turn ${name} off?`}><p><b>{t`Turn ${name} off?`}</b> {talks === 1 ? t('This ends the 1 talk it is in.') : t`This ends the ${talks} talks it is in.`}</p>
      <div><button ref={stay} type="button" className="ctl" onClick={onNo}>{t('Keep it on')}</button><button type="button" className="ctl main danger" disabled={busy} onClick={onYes}>{t('Turn it off')}</button></div></div>
  );
}

export function PickAgent({ value, items, onPick }: { value: string; items: { agentId: string; name: string }[]; onPick: (id: string) => void }) {
  const now = items.find(item => item.agentId === value);
  return <div className="onl-sw"><span>{t('Connect as')}</span><MenuButton label={t`Connect as ${now?.name || ''}`} title={t('Connect as')} short button={<><span className="onl-cut">{now?.name}</span>{ICONS.down}</>}
    rows={items.map(item => ({ kind: 'switch' as const, label: item.name, on: item.agentId === value, onChange: () => onPick(item.agentId) }))} /></div>;
}

export function Box({ title, sub, face, end, close, children, foot, className = '' }: { title: string; className?: string; sub?: ReactNode; face?: ReactNode; end?: ReactNode; close: () => void; children: ReactNode; foot?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const before = document.activeElement as HTMLElement | null; return () => before?.focus?.(); }, []);
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); return; }
    if (event.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), textarea, summary') || [])].filter(item => item.offsetParent), edge = event.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? all[all.length - 1] : all[0])?.focus(); }
  };
  return (
    <div className="dialog-back bby-back onl-back" role="presentation" tabIndex={-1} onMouseDown={event => { if (event.target === event.currentTarget) close(); }} onKeyDown={keys}>
      <div ref={box} className={`bby-pick onl-dialog ${className}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>{face}<h2>{title}{sub ? <small>{sub}</small> : null}</h2>{end}<button type="button" className="ctl icon" aria-label={t('Close')} autoFocus onClick={close}>{ICONS.cross}</button></header>
        {children}{foot ? <footer>{foot}</footer> : null}
      </div>
    </div>
  );
}
export const showBox = (draw: (close: () => void) => ReactNode) => void showOverlay(draw);
