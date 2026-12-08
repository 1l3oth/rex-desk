import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { t } from '../../lib/i18n';
import { useUi } from '../../lib/ui-store';

// A reply as plain text: headings and paragraphs apart, lists with their marks and indent, tables as tab-separated rows.
const BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'PRE', 'BLOCKQUOTE', 'DIV', 'TABLE', 'HR']);
function block(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
  if (!(node instanceof Element) || node.matches('button:not(.md-page),video,.wt-embed')) return '';
  const tag = node.nodeName;
  if (tag === 'BR') return '\n';
  if (tag === 'IMG') return (node as HTMLImageElement).alt || '';
  if (tag === 'PRE') return (node.textContent || '').replace(/\n+$/, '');
  if (tag === 'HR') return '';
  if (tag === 'A') { const text = inline(node), href = node.getAttribute('href') || ''; return /^https?:|^mailto:/.test(href) && text.trim() !== href ? `${text} (${href.replace(/^mailto:/, '')})` : text; }
  if (tag === 'UL' || tag === 'OL') return list(node, 0);
  if (tag === 'TABLE') return [...(node as HTMLTableElement).rows].map(row => [...row.cells].map(cell => inline(cell).replace(/\s+/g, ' ').trim()).join('\t')).join('\n');
  return inline(node);
}
function inline(node: Node): string {
  const parts: string[] = []; let line = '';
  // Spaces around a line break inside one block go; a nested list's own indent (built by list()) stays.
  const tidy = (text: string) => text.replace(/[ \t]*\n[ \t]*/g, '\n').trim();
  for (const child of node.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE && BLOCKS.has(child.nodeName)) { if (line.trim()) parts.push(tidy(line)); line = ''; const text = block(child); if (text.trim()) parts.push(text); }
    else line += block(child);
  }
  if (line.trim()) parts.push(tidy(line));
  return parts.join('\n\n');
}
const isList = (node: Node) => node.nodeName === 'UL' || node.nodeName === 'OL';
function list(node: Element, depth: number): string {
  let number = 0;
  return [...node.children].filter(item => item.nodeName === 'LI').map(item => {
    number += 1;
    const holder = document.createElement('span'); [...item.childNodes].filter(child => !isList(child)).forEach(child => holder.append(child.cloneNode(true)));
    const text = inline(holder).replace(/\n/g, `\n${'  '.repeat(depth + 1)}`);
    const nested = [...item.children].filter(isList).map(child => list(child, depth + 1));
    return [`${'  '.repeat(depth)}${node.nodeName === 'OL' ? `${number}.` : '-'} ${text}`, ...nested].join('\n');
  }).join('\n');
}
// The React chat wraps a reply in span.md-in (it fades in): read inside it, or a nested list loses its indent.
export const plainText = (md: Element | null | undefined) => (md ? inline(md.querySelector(':scope > .md-in') || md).trim() : '');

const COPY = <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M3.5 10.5h-.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
const DONE = <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;

// The copy icon under a reply: copies the reply as plain text and says Copied for a moment (one at a time).
let shown: (() => void) | null = null;
export function CopyButton({ className = '' }: { className?: string }) {
  const [done, setDone] = useState(false), timer = useRef(0);
  useEffect(() => () => { clearTimeout(timer.current); }, []);
  const click = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault(); event.stopPropagation();
    const text = plainText(event.currentTarget.closest('.bubble')?.querySelector(':scope > .md'));
    const write = navigator.clipboard?.writeText ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard'));
    write.then(() => {
      shown?.(); clearTimeout(timer.current); setDone(true);
      const hide = () => { clearTimeout(timer.current); setDone(false); if (shown === hide) shown = null; };
      shown = hide; timer.current = window.setTimeout(hide, 1500);
    }, () => useUi.getState().say(t('Could not copy.'), true));
  };
  return <button type="button" className={`copy-reply${className ? ` ${className}` : ''}${done ? ' done' : ''}`} data-copy-reply title={t`Copy`} aria-label={t`Copy this message`} onClick={click}>{done ? <>{DONE}<span className="copy-note">{t`Copied`}</span></> : COPY}</button>;
}
