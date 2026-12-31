import { Children, cloneElement, Fragment, isValidElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Picker, type PickItem } from '../../components/picker';
import { TimeField } from '../../design/time';
import { t } from '../../lib/i18n';

export const ST_ICON: Record<string, React.ReactNode> = {
  tools: <path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L4 16.8V20h3.2l5.3-5.3a4 4 0 0 0 5.2-5.4l-2.4 2.4-2.6-.6-.6-2.6z" />,
  about: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  storage: <><ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" /></>,
  general: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  folders: <><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 11v5M9.5 13.5 12 16l2.5-2.5" /></>,
  notify: <><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></>,
  agents: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><circle cx="17.5" cy="9" r="2.5" /><path d="M16 14.5a5 5 0 0 1 5.5 5" /></>,
  projects: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  sources: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17" /></>,
  voice: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  schedule: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  signins: <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  devices: <><rect x="2" y="4" width="14" height="10" rx="1.5" /><path d="M6 18h6M9 14v4" /><rect x="17" y="8" width="5" height="12" rx="1" /></>,
  plan: <><rect x="2.5" y="5" width="19" height="14" rx="2" /><path d="M2.5 10h19M6.5 15h4" /></>,
  backup: <><path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 7.9" /><path d="M12 12v8M9 15l3-3 3 3" /></>,
  connect: <path d="M9 15l6-6M10 6l1-1a4.2 4.2 0 0 1 6 6l-1 1M14 18l-1 1a4.2 4.2 0 0 1-6-6l1-1" />,
};
ST_ICON.ai = ST_ICON.tools; ST_ICON.connectors = ST_ICON.connect;

export const Svg = ({ inner, size = 18, width = 2, className }: { inner: React.ReactNode; size?: number; width?: number; className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{inner}</svg>
);
export const StIcon = ({ id }: { id: string }) => <span className={`st-ic st-ic-${id}`} aria-hidden="true"><Svg inner={ST_ICON[id] || null} /></span>;
export const Chev = () => <svg className="st-chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;

export function Field({ label, help, children }: { label: ReactNode; help?: ReactNode; children: ReactNode }) {
  return <label className="st-field"><span>{label}</span>{children}{help ? <small>{help}</small> : null}</label>;
}
/** A time in the form: the form reads and saves it by its name, like 09:00. */
export function TimeOf({ name, at, label }: { name: string; at: string; label: string }) {
  const [value, setValue] = useState(at), kept = useRef<HTMLInputElement>(null), first = useRef(true);
  useEffect(() => { if (first.current) first.current = false; else kept.current?.dispatchEvent(new Event('change', { bubbles: true })); }, [value]);
  return <><input ref={kept} type="hidden" name={name} value={value} /><div className="st-time"><TimeField label={label} value={value} onChange={setValue} /></div></>;
}
export function Check({ name, on, label, help, data }: { name?: string; on: boolean; label: ReactNode; help?: ReactNode; data?: Record<string, string> }) {
  return <label className="st-check"><input type="checkbox" name={name} defaultChecked={on} {...data} /><span><b>{label}</b>{help ? <small>{help}</small> : null}</span></label>;
}
export function Tip({ id, text }: { id: string; text: string }) {
  return (
    <div className="st-tip"><Svg size={16} inner={<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z" />} />
      <span><b>{t('Best use')}</b> {text}</span><button type="button" className="btn small quiet" data-st-show={id}>{t('Show me')}</button></div>
  );
}
export const Select = ({ name, value, options, data }: { name?: string; value: string | number; options: [string | number, string][]; data?: Record<string, string> }) => (
  <select name={name} defaultValue={String(value)} {...data}>{options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
);

export type { PickItem };
// A picker inside a Settings form: the React picker, and a hidden field the form reads; a pick fires the field's change, so the form saves it.
export function Pick({ id, name, label, value, items, placeholder = t('Choose…'), compact = false }: { id: string; name?: string; label: string; value: string; items: PickItem[]; placeholder?: string; compact?: boolean }) {
  const [chosen, setChosen] = useState(value), field = useRef<HTMLInputElement>(null);
  useEffect(() => setChosen(value), [value]);
  const change = (next: string) => { setChosen(next); const box = field.current; if (!box) return; box.value = next; box.dispatchEvent(new Event('change', { bubbles: true })); };
  return <><Picker id={id} label={label || placeholder} value={chosen} items={items} placeholder={placeholder} compact={compact} field={false} onChange={change} /><input ref={field} type="hidden" id={id} name={name} value={chosen} readOnly /></>;
}

const isHead = (node: ReactElement) => {
  const type = typeof node.type === 'string' ? node.type : '';
  const cls = String((node.props as { className?: string }).className || '');
  return ['h2', 'h3', 'p', 'small'].includes(type) || Boolean((node.type as { settingsHead?: boolean }).settingsHead) || /(^|\s)(muted|error-text)(\s|$)/.test(cls);
};
// Each fragment level keeps its own key in front, or two fragments' first children both get key ".0" and React leaves stale copies behind.
const flat = (children: ReactNode, path = ''): ReactNode[] => Children.toArray(children).flatMap(child => !isValidElement(child) ? [child]
  : child.type === Fragment ? flat((child.props as { children?: ReactNode }).children, `${path}${child.key}/`) : [path ? cloneElement(child, { key: `${path}${child.key}` }) : child]);
// Fields between headings sit in one rounded box, as in the classic panel.
export function Panel({ children }: { children: ReactNode }) {
  const out: ReactNode[] = []; let box: ReactNode[] | null = null;
  for (const node of flat(children)) {
    if (!isValidElement(node)) { if (node) out.push(node); continue; }
    const cls = String((node.props as { className?: string }).className || '');
    if (/\bst-tip\b/.test(cls)) { out.push(node); continue; }
    if (/\bst-adv-top\b/.test(cls) || /\bst-box\b/.test(cls) || isHead(node) || node.type === Group) { box = null; out.push(node); continue; }
    if (!box) { box = []; out.push(<div className="st-box" key={`box-${out.length}`}>{box}</div>); }
    box.push(node);
  }
  return <>{out}</>;
}
export const Group = ({ children }: { children: ReactNode }) => <div className="st-box">{children}</div>;
