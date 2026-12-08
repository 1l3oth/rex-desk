import { t } from '../../../public/i18n.js';
const COPY = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3.5 10.5h-.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
const DONE = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const copyButton = (extraClass = '') => `<button type="button" class="copy-reply ${extraClass}" data-copy-reply title="${t`Copy`}" aria-label="${t`Copy this message`}">${COPY}</button>`;

function block(node: any): string {
  const tag = node.nodeName;
  if (node.nodeType === 3) return node.textContent;
  if (node.nodeType !== 1 || node.matches('button:not(.md-page),video,.wt-embed')) return '';
  if (tag === 'BR') return '\n';
  if (tag === 'IMG') return node.alt || '';
  if (tag === 'PRE') return node.textContent.replace(/\n+$/, '');
  if (tag === 'HR') return '';
  if (tag === 'A') { const text = inline(node), href = node.getAttribute('href') || ''; return /^https?:|^mailto:/.test(href) && text.trim() !== href ? `${text} (${href.replace(/^mailto:/, '')})` : text; }
  if (tag === 'UL' || tag === 'OL') return list(node, 0);
  if (tag === 'TABLE') return [...node.rows].map(row => [...row.cells].map(cell => inline(cell).replace(/\s+/g, ' ').trim()).join('\t')).join('\n');
  return inline(node);
}
const BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'PRE', 'BLOCKQUOTE', 'DIV', 'TABLE', 'HR']);
function inline(node: any): string {
  const parts = []; let line = '';
  // Spaces around a line break inside one block go; a nested list's own indent (built by list()) stays.
  const tidy = (text: any) => text.replace(/[ \t]*\n[ \t]*/g, '\n').trim();
  for (const child of node.childNodes) {
    if (child.nodeType === 1 && BLOCKS.has(child.nodeName)) { if (line.trim()) parts.push(tidy(line)); line = ''; const text = block(child); if (text.trim()) parts.push(text); }
    else line += block(child);
  }
  if (line.trim()) parts.push(tidy(line));
  return parts.join('\n\n');
}
function list(node: any, depth: number): string {
  let number = 0;
  return [...node.children].filter(item => item.nodeName === 'LI').map(item => {
    number += 1;
    const own = [...item.childNodes].filter(child => !(child.nodeName === 'UL' || child.nodeName === 'OL'));
    const holder = document.createElement('span'); own.forEach(child => holder.append(child.cloneNode(true)));
    const text = inline(holder).replace(/\n/g, `\n${'  '.repeat(depth + 1)}`);
    const nested = [...item.children].filter(child => child.nodeName === 'UL' || child.nodeName === 'OL').map(child => list(child, depth + 1));
    return [`${'  '.repeat(depth)}${node.nodeName === 'OL' ? `${number}.` : '-'} ${text}`, ...nested].join('\n');
  }).join('\n');
}
// The React chat wraps a reply in span.md-in (it fades in): read inside it, or a nested list loses its indent.
export const plainText = (md: any) => (md ? inline(md.querySelector(':scope > .md-in') || md).trim() : '');

let shown: any = null;
function copied(button: any) {
  clearTimeout(shown?.timer); if (shown && shown.button !== button) { shown.button.classList.remove('done'); shown.button.innerHTML = COPY; }
  button.classList.add('done'); button.innerHTML = `${DONE}<span class="copy-note">${t`Copied`}</span>`;
  shown = { button, timer: setTimeout(() => { button.classList.remove('done'); button.innerHTML = COPY; shown = null; }, 1500) };
}
export function wireCopy(toast: any) {
  document.addEventListener('click', event => {
    const button = (event.target as any).closest?.('[data-copy-reply]'); if (!button) return;
    event.preventDefault(); event.stopPropagation();
    const text = plainText(button.closest('.bubble')?.querySelector(':scope > .md'));
    const write = navigator.clipboard?.writeText ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard'));
    write.then(() => copied(button), () => toast?.(t('Could not copy.'), true));
  }, true);
}
